// The "free AI" layer. Providers are tried in the user's order; the first one
// that answers wins, so the rest of the extension never cares which one it was.
// Answers are grounded: the model only sees facts the user chose to share, and
// is told to say NEEDS_INFO instead of inventing anything.

import { PROVIDERS, PROVIDER_ORDER, buildChatUrl } from './providers.js';
import { sanitizeImport } from './schema.js';
import { truncate } from './util.js';

export class AIError extends Error {
  constructor(message, { status = 0, provider = '' } = {}) {
    super(message);
    this.status = status;
    this.provider = provider;
  }
}

// ---------- provider calls ----------

export function isConfigured(settings, id) {
  const ai = settings.ai;
  const p = PROVIDERS[id];
  if (!p || !ai.enabled[id]) return false;
  if (p.needsKey && !ai.keys[id]) return false;
  if (!ai.models[id]) return false;
  if ((p.custom || p.local) && !buildChatUrl(ai.endpoints[id])) return false;
  return true;
}

export function configuredProviders(settings) {
  return settings.ai.order.filter((id) => PROVIDER_ORDER.includes(id) && isConfigured(settings, id));
}

async function readError(res) {
  let detail = '';
  try {
    const j = await res.json();
    detail = j?.error?.message || j?.message || (typeof j?.error === 'string' ? j.error : '');
  } catch {
    /* body was not JSON */
  }
  return detail || res.statusText || `HTTP ${res.status}`;
}

async function callOne(id, settings, { system, user, temperature, maxTokens }, fetchImpl, signal) {
  const p = PROVIDERS[id];
  const model = settings.ai.models[id];
  const key = settings.ai.keys[id];

  let url;
  let headers = { 'Content-Type': 'application/json' };
  let body;

  if (p.kind === 'gemini') {
    url = `${p.base}/models/${encodeURIComponent(model)}:generateContent`;
    headers['x-goog-api-key'] = key;
    body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature, maxOutputTokens: Math.max(maxTokens, 1024) },
    };
  } else {
    url = buildChatUrl(settings.ai.endpoints[id]);
    if (key) headers.Authorization = `Bearer ${key}`;
    if (id === 'openrouter') headers['X-Title'] = 'Pre-Txt';
    body = {
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      temperature,
      max_tokens: maxTokens,
    };
  }

  let res;
  try {
    res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
  } catch (e) {
    const timedOut = e?.name === 'AbortError';
    throw new AIError(timedOut ? 'timed out' : `could not connect (${e?.message || 'network error'})`, { provider: id });
  }
  if (!res.ok) throw new AIError(await readError(res), { status: res.status, provider: id });

  let json;
  try {
    json = await res.json();
  } catch {
    throw new AIError('the reply was not valid JSON', { provider: id });
  }

  let text = '';
  if (p.kind === 'gemini') {
    text = (json?.candidates?.[0]?.content?.parts || []).map((x) => x?.text || '').join('');
    if (!text.trim()) {
      const reason = json?.promptFeedback?.blockReason || (json?.candidates?.[0]?.finishReason === 'SAFETY' ? 'SAFETY' : '');
      if (reason) throw new AIError(`the model blocked this request (${reason})`, { provider: id });
    }
  } else {
    const c = json?.choices?.[0]?.message?.content;
    text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => x?.text || '').join('') : '';
  }
  text = text.trim();
  if (!text) throw new AIError('the model returned an empty answer', { provider: id });
  return { text, provider: id, model, providerLabel: p.short || p.label };
}

// Tries every configured provider in order. Throws one AIError listing why each failed.
export async function complete(settings, req, { fetchImpl = fetch, only = null, timeoutMs } = {}) {
  const ids = only ? [only].filter((id) => isConfigured(settings, id)) : configuredProviders(settings);
  if (!ids.length) {
    throw new AIError(
      only
        ? `${PROVIDERS[only]?.label || only} is not set up yet. Turn it on and add its details.`
        : 'No AI provider is set up. Open the AI tab in the Pre-Txt dashboard to add a free one.',
    );
  }
  const full = { temperature: 0.4, maxTokens: 700, ...req };
  const failures = [];
  for (const id of ids) {
    const ctl = new AbortController();
    const limit = timeoutMs ?? (PROVIDERS[id].local ? 90_000 : 30_000);
    const timer = setTimeout(() => ctl.abort(), limit);
    try {
      return await callOne(id, settings, full, fetchImpl, ctl.signal);
    } catch (e) {
      failures.push(`${PROVIDERS[id].label}: ${e.message}`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new AIError(failures.join(' | '));
}

// ---------- grounding: the facts the model may use ----------

const span = (a, b, cur) => [a, cur ? 'present' : b].filter(Boolean).join(' to ');

// Builds the plain-text facts sent to the model. Contact details, addresses and
// ID numbers are never included.
export function profileFacts(profile, question = '', { maxChars = 6000 } = {}) {
  const f = profile.fields || {};
  const lines = [];
  const name = [f.firstName, f.lastName].filter(Boolean).join(' ');
  if (name) lines.push(`Name: ${name}`);
  if (f.summary) lines.push(`Summary: ${f.summary}`);
  if (f.skills) lines.push(`Skills: ${f.skills}`);
  if (f.languages) lines.push(`Languages: ${f.languages}`);

  if (profile.experience.length) {
    lines.push('Work experience (most recent first):');
    for (const e of profile.experience.slice(0, 8)) {
      const head = [e.title, e.company && `at ${e.company}`].filter(Boolean).join(' ');
      const when = span(e.startDate, e.endDate, e.current);
      lines.push(`- ${head}${when ? ` (${when})` : ''}${e.location ? `, ${e.location}` : ''}${e.description ? `: ${truncate(e.description, 600)}` : ''}`);
    }
  }
  if (profile.education.length) {
    lines.push('Education:');
    for (const e of profile.education.slice(0, 5)) {
      const head = [e.degree, e.field && `in ${e.field}`, e.school && `at ${e.school}`].filter(Boolean).join(' ');
      const when = span(e.startDate, e.endDate, false);
      lines.push(`- ${head}${when ? ` (${when})` : ''}${e.gpa ? `, grade ${e.gpa}` : ''}`);
    }
  }

  const q = String(question).toLowerCase();
  if (/salary|compensation|pay\b|expectation/.test(q) && f.salaryExpectation) lines.push(`Salary expectation: ${f.salaryExpectation}`);
  if (/notice|availab|start date|when can you start/.test(q) && f.noticePeriod) lines.push(`Availability: ${f.noticePeriod}`);
  if (/authori[sz]ed|work permit|eligible to work|visa|sponsor/.test(q)) {
    if (f.workAuthorization) lines.push(`Authorized to work: ${f.workAuthorization}`);
    if (f.requiresSponsorship) lines.push(`Needs visa sponsorship: ${f.requiresSponsorship}`);
  }
  for (const c of profile.custom || []) {
    if (c.sensitive || !c.value || !q) continue;
    const terms = [c.name, ...String(c.aliases || '').split(',')].map((x) => x.trim().toLowerCase()).filter((x) => x.length >= 2);
    if (terms.some((t) => q.includes(t))) lines.push(`${c.name}: ${c.value}`);
  }

  return truncate(lines.join('\n'), maxChars);
}

// ---------- prompts ----------

export const FORM_SYSTEM = `You write answers to application-form questions on behalf of the applicant, in the first person.
Rules:
- Use ONLY the facts listed under APPLICANT FACTS. Never invent employers, job titles, dates, numbers, degrees, projects or achievements.
- If the facts are not enough to answer honestly, reply with exactly: NEEDS_INFO: <one short sentence naming what is missing>
- Plain text only: no markdown, no bullet symbols, no greeting or sign-off, no quotation marks around the answer.
- Match the requested length. Be specific and natural, not generic.`;

export const FORM_SYSTEM_NO_FACTS = `You write answers to application-form questions on behalf of the applicant, in the first person.
No personal facts were shared with you. Write a short answer template and put anything personal in square brackets, such as [your most relevant project].
Plain text only: no markdown, no greeting or sign-off.`;

export function buildFormPrompt({ question, maxLength, page, facts, shareFacts = true }) {
  const length = maxLength > 0 ? `at most ${maxLength} characters` : 'about 80 to 150 words';
  const ctx = page?.context ? truncate(page.context, 1500) : '';
  const user = [
    `QUESTION: ${question}`,
    `LENGTH: ${length}`,
    page?.title || page?.host ? `PAGE: ${[page.title, page.host && `(${page.host})`].filter(Boolean).join(' ')}` : '',
    ctx ? `FORM OR JOB CONTEXT (may be noisy):\n${ctx}` : '',
    shareFacts ? `APPLICANT FACTS:\n${facts || '(none saved yet)'}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  return { system: shareFacts ? FORM_SYSTEM : FORM_SYSTEM_NO_FACTS, user };
}

export const ASK_SYSTEM = `You answer questions about the user's own saved profile, using ONLY the facts provided.
If the facts do not contain the answer, say so plainly and name what is missing. Do not guess. Keep answers short and plain, with no markdown.`;

export const FREE_SYSTEM = `You help the user write text for forms and applications. Be concise and natural. Plain text only, no markdown.`;

// ---------- cleaning model output ----------

export function cleanAnswer(text) {
  let t = String(text || '').replace(/\r\n/g, '\n').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  t = t.replace(/^```[a-z]*\n?|\n?```$/gi, '').trim();
  t = t.replace(/^(?:Answer|Draft)\s*:\s*/i, '');
  t = t.replace(/\*\*(.*?)\*\*/g, '$1').replace(/^#{1,6}\s+/gm, '').replace(/^\s*[-*•]\s+/gm, '');
  if (/^["“].*["”]$/s.test(t)) t = t.slice(1, -1).trim();
  return t.trim();
}

// Cuts at the last full sentence that fits; falls back to the last word.
export function fitToLength(text, max) {
  if (!max || max <= 0 || text.length <= max) return { text, trimmed: false };
  const cut = text.slice(0, max);
  const sentence = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '), /[.!?]$/.test(cut) ? cut.length - 1 : -1);
  if (sentence > max * 0.3) return { text: cut.slice(0, sentence + 1).trim(), trimmed: true };
  const space = cut.lastIndexOf(' ');
  return { text: (space > 0 ? cut.slice(0, space) : cut).trim(), trimmed: true };
}

// ---------- high-level operations ----------

// Drafts an answer for a form question. Returns { ok, answer?, needsInfo?, provider, model, trimmed }.
export async function answerFormQuestion(settings, profile, { question, maxLength = 0, page = null }, opts) {
  const shareFacts = settings.ai.shareProfileFacts;
  const pageCtx = settings.ai.sharePageContext ? page : page && { title: page.title, host: page.host };
  const { system, user } = buildFormPrompt({
    question,
    maxLength,
    page: pageCtx,
    facts: shareFacts ? profileFacts(profile, question) : '',
    shareFacts,
  });
  const r = await complete(settings, { system, user, maxTokens: maxLength > 0 ? Math.min(900, Math.ceil(maxLength / 2) + 200) : 700 }, opts);
  const text = cleanAnswer(r.text);
  const needs = /^NEEDS_INFO\s*:?\s*(.*)$/is.exec(text);
  if (needs) return { ok: false, needsInfo: needs[1].trim() || 'Some details are missing from your profile.', provider: r.provider, providerLabel: r.providerLabel, model: r.model };
  const fit = fitToLength(text, maxLength);
  return { ok: true, answer: fit.text, trimmed: fit.trimmed, provider: r.provider, providerLabel: r.providerLabel, model: r.model };
}

// Free-form question from the dashboard, optionally grounded in the profile.
export async function askQuestion(settings, profile, { question, grounded = true }, opts) {
  const facts = grounded ? profileFacts(profile, question, { maxChars: 8000 }) : '';
  const system = grounded ? ASK_SYSTEM : FREE_SYSTEM;
  const user = grounded ? `QUESTION: ${question}\n\nSAVED FACTS:\n${facts || '(nothing saved yet)'}` : question;
  const r = await complete(settings, { system, user, maxTokens: 800 }, opts);
  return { ok: true, answer: cleanAnswer(r.text), provider: r.provider, providerLabel: r.providerLabel, model: r.model };
}

export const PARSE_SYSTEM = `You extract personal profile data from pasted text and reply with JSON only (no prose, no code fences).
Use exactly this shape and omit anything you cannot find. Never guess or invent values. Dates are "YYYY-MM-DD" (or "YYYY-MM" when only month and year are known).
{
 "fields": { "namePrefix":"", "firstName":"", "middleName":"", "lastName":"", "preferredName":"", "dateOfBirth":"", "gender":"", "pronouns":"", "nationality":"", "summary":"", "skills":"comma, separated", "languages":"", "workAuthorization":"", "salaryExpectation":"", "noticePeriod":"" },
 "emails": [{"value":"","label":""}],
 "phones": [{"value":"","label":""}],
 "addresses": [{"label":"","line1":"","line2":"","city":"","state":"","postalCode":"","country":""}],
 "links": [{"kind":"linkedin|github|twitter|portfolio|website|other","url":""}],
 "education": [{"school":"","degree":"","field":"","startDate":"","endDate":"","gpa":""}],
 "experience": [{"company":"","title":"","location":"","startDate":"","endDate":"","current":false,"description":""}]
}
List education and experience most recent first.`;

export function extractJson(text) {
  const t = String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```[a-z]*\n?|\n?```$/gim, '')
    .trim();
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a === -1 || b <= a) throw new AIError('The model did not return JSON. Try again or use the offline reader.');
  try {
    return JSON.parse(t.slice(a, b + 1));
  } catch {
    throw new AIError('The model returned JSON that could not be read. Try again.');
  }
}

export async function parseWithAI(settings, text, opts) {
  const r = await complete(
    settings,
    { system: PARSE_SYSTEM, user: truncate(text, 12000), temperature: 0, maxTokens: 2500 },
    { timeoutMs: 60_000, ...opts },
  );
  return { imported: sanitizeImport(extractJson(r.text)), provider: r.provider, model: r.model };
}
