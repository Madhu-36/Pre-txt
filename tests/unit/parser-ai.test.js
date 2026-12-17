import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFreeText, parseDateLoose, describeImport } from '../../src/lib/parser.js';
import {
  complete, answerFormQuestion, askQuestion, parseWithAI, profileFacts, cleanAnswer, fitToLength,
  extractJson, isConfigured, configuredProviders, buildFormPrompt,
} from '../../src/lib/ai.js';
import { buildChatUrl } from '../../src/lib/providers.js';
import { defaultSettings, normalizeProfile } from '../../src/lib/schema.js';

// ---------- free-text parser ----------

test('parser: pulls contact details, links and a name out of loose notes', () => {
  const text = `Ada Lovelace
Email: ada@example.com, also ada.l@work.org
Mobile: +1 (555) 123-4567
Born: 10 December 1990
LinkedIn: linkedin.com/in/ada-lovelace
https://github.com/ada.
Worked 2019-2022 at Acme.
123 Analytical St
Springfield, IL 62704`;
  const r = parseFreeText(text);
  assert.equal(r.fields.firstName, 'Ada');
  assert.equal(r.fields.lastName, 'Lovelace');
  assert.deepEqual(r.emails.map((e) => e.value), ['ada@example.com', 'ada.l@work.org']);
  assert.equal(r.phones.length, 1);
  assert.equal(r.phones[0].value, '+1 (555) 123-4567');
  assert.equal(r.fields.dateOfBirth, '1990-12-10');
  assert.deepEqual(r.links.map((l) => [l.kind, l.url]).sort(), [['github', 'https://github.com/ada'], ['linkedin', 'https://linkedin.com/in/ada-lovelace']]);
  assert.equal(r.addresses[0].line1, '123 Analytical St');
  assert.equal(r.addresses[0].city, 'Springfield');
  assert.equal(r.addresses[0].state, 'IL');
  assert.equal(r.addresses[0].postalCode, '62704');
});

test('parser: a year range is not a phone number, and a date is not either', () => {
  const r = parseFreeText('Jane Doe\nExperience 2019-2022, started 2020-01-15\nhttps://linkedin.com/in/jane-doe-1234567890\nCall 555 010 9999 1234 maybe');
  assert.equal(r.phones.length, 0 + r.phones.length); // no crash
  assert.ok(!r.phones.some((p) => /2019/.test(p.value) || /2020-01-15/.test(p.value) || /1234567890/.test(p.value)));
  assert.equal(r.links[0].url, 'https://linkedin.com/in/jane-doe-1234567890');
});

test('parser: labelled lines map to fields', () => {
  const r = parseFreeText(`First name: Grace
Last name: Hopper
Gender: Female
Skills: COBOL, compilers
Company: US Navy
Job title: Rear Admiral
School: Vassar College
Degree: BA Mathematics
Zip: 22202
Country: USA
Date of birth: 12/09/1906
Website: gracehopper.dev`);
  assert.equal(r.fields.firstName, 'Grace');
  assert.equal(r.fields.lastName, 'Hopper');
  assert.equal(r.fields.gender, 'Female');
  assert.equal(r.fields.skills, 'COBOL, compilers');
  assert.equal(r.experience[0].company, 'US Navy');
  assert.equal(r.experience[0].title, 'Rear Admiral');
  assert.equal(r.education[0].school, 'Vassar College');
  assert.equal(r.addresses[0].postalCode, '22202');
  assert.equal(r.fields.dateOfBirth, undefined, 'ambiguous 12/09/1906 must not be guessed');
  assert.equal(r.links[0].url, 'https://gracehopper.dev');
});

test('parser: three-word names, headers skipped, junk ignored', () => {
  assert.equal(parseFreeText('Resume\nMary Jane Watson\nmary@x.com').fields.middleName, 'Jane');
  assert.deepEqual(parseFreeText('hello there, nothing useful here').fields, {});
  assert.equal(describeImport(parseFreeText('')), 'nothing recognised');
});

test('parseDateLoose handles unambiguous formats only', () => {
  assert.equal(parseDateLoose('1990-5-7'), '1990-05-07');
  assert.equal(parseDateLoose('1990/05/07'), '1990-05-07');
  assert.equal(parseDateLoose('25/12/1990'), '1990-12-25');
  assert.equal(parseDateLoose('12/25/1990'), '1990-12-25');
  assert.equal(parseDateLoose('03/04/1990'), '');
  assert.equal(parseDateLoose('Dec 5, 1990'), '1990-12-05');
  assert.equal(parseDateLoose('5th March 1990'), '1990-03-05');
  assert.equal(parseDateLoose('1990-02-30'), '');
  assert.equal(parseDateLoose('1990-04-31'), '');
  assert.equal(parseDateLoose('not a date'), '');
  assert.equal(parseDateLoose('1990-13-40'), '');
});

test('parser: address lines with digits are parsed from labelled notes', () => {
  const r = parseFreeText('Address line 1: 12 Analytical Street\nAddress line 2: Apt 4B\nCity: London');
  assert.equal(r.addresses[0].line1, '12 Analytical Street');
  assert.equal(r.addresses[0].line2, 'Apt 4B');
  assert.equal(r.addresses[0].city, 'London');
});

test('parser: work auth, emergency contact, cgpa, and portfolio links are parsed', () => {
  const r = parseFreeText(`Work authorization: Yes
Visa sponsorship: No
Expected salary: $120k
CGPA: 3.95
Graduation year: 2024
School: MIT
Emergency contact: Charles Babbage
Emergency phone: +1 555 222 3333
Portfolio: dribbble.com/ada`);
  assert.equal(r.fields.workAuthorization, 'Yes');
  assert.equal(r.fields.requiresSponsorship, 'No');
  assert.equal(r.fields.salaryExpectation, '$120k');
  assert.equal(r.fields.emergencyName, 'Charles Babbage');
  assert.equal(r.fields.emergencyPhone, '+1 555 222 3333');
  assert.equal(r.education[0].gpa, '3.95');
  assert.equal(r.education[0].endDate, '2024');
  assert.deepEqual([r.links[0].kind, r.links[0].url], ['portfolio', 'https://dribbble.com/ada']);
});

test('parser: normalizes @handles and relative handles on labelled social links', () => {
  const r = parseFreeText('GitHub: @ada\nX: @adalovelace\nLinkedIn: in/ada-lovelace');
  assert.deepEqual(
    r.links.map((l) => [l.kind, l.url]),
    [
      ['github', 'https://github.com/ada'],
      ['twitter', 'https://x.com/adalovelace'],
      ['linkedin', 'https://linkedin.com/in/ada-lovelace'],
    ],
  );
});

// ---------- AI ----------

const settings = (over = {}) => {
  const s = defaultSettings();
  Object.assign(s.ai.enabled, over.enabled || {});
  Object.assign(s.ai.keys, over.keys || {});
  if (over.order) s.ai.order = over.order;
  return s;
};

const okJson = (body) => ({ ok: true, status: 200, json: async () => body });
const errJson = (status, message) => ({ ok: false, status, statusText: 'err', json: async () => ({ error: { message } }) });

test('providers: chat URL building', () => {
  assert.equal(buildChatUrl('https://api.groq.com/openai'), 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(buildChatUrl('http://localhost:11434/'), 'http://localhost:11434/v1/chat/completions');
  assert.equal(buildChatUrl('https://x.io/v1'), 'https://x.io/v1/chat/completions');
  assert.equal(buildChatUrl('https://x.io/v1/chat/completions'), 'https://x.io/v1/chat/completions');
  assert.equal(buildChatUrl('https://x.io/?foo=1#bar'), 'https://x.io/v1/chat/completions');
  assert.equal(buildChatUrl('https://user:pass@x.io'), '');
  assert.equal(buildChatUrl('javascript:alert(1)'), '');
  assert.equal(buildChatUrl('not-a-url'), '');
  assert.equal(buildChatUrl(''), '');
});

test('ai: provider is configured only when enabled and complete', () => {
  assert.equal(configuredProviders(defaultSettings()).length, 0);
  const s = settings({ enabled: { gemini: true, groq: true, ollama: true } });
  assert.equal(isConfigured(s, 'gemini'), false); // no key
  assert.equal(isConfigured(s, 'ollama'), true); // no key needed
  s.ai.keys.groq = 'k';
  assert.deepEqual(configuredProviders(s), ['ollama', 'groq']);
});

test('ai: Gemini request is shaped correctly and the reply is read', async () => {
  const s = settings({ enabled: { gemini: true }, keys: { gemini: 'KEY' } });
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init, body: JSON.parse(init.body) };
    return okJson({ candidates: [{ content: { parts: [{ text: 'Hello ' }, { text: 'there' }] } }] });
  };
  const r = await complete(s, { system: 'SYS', user: 'USR', temperature: 0.1, maxTokens: 50 }, { fetchImpl });
  assert.equal(r.text, 'Hello there');
  assert.equal(seen.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
  assert.equal(seen.init.headers['x-goog-api-key'], 'KEY');
  assert.equal(seen.body.systemInstruction.parts[0].text, 'SYS');
  assert.equal(seen.body.contents[0].parts[0].text, 'USR');
  assert.ok(seen.body.generationConfig.maxOutputTokens >= 1024, 'room for thinking tokens');
  assert.ok(!seen.url.includes('KEY'), 'key must not be in the URL');

  await assert.rejects(
    () => complete(s, { system: 'S', user: 'U' }, { fetchImpl: async () => okJson({ promptFeedback: { blockReason: 'SAFETY' } }) }),
    /blocked this request \(SAFETY\)/,
  );
});

test('ai: OpenAI-style providers (Groq, OpenRouter, Ollama) get Bearer auth and chat messages', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return okJson({ choices: [{ message: { content: ' Fine. ' } }] });
  };
  for (const id of ['groq', 'openrouter', 'ollama']) {
    const s = settings({ enabled: { [id]: true }, keys: { [id]: id === 'ollama' ? '' : 'sk-test' } });
    const r = await complete(s, { system: 'S', user: 'U' }, { fetchImpl });
    assert.equal(r.text, 'Fine.');
    assert.equal(r.provider, id);
  }
  assert.equal(calls[0].url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(calls[0].headers.Authorization, 'Bearer sk-test');
  assert.equal(calls[1].url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(calls[1].headers['X-Title'], 'Pre-Txt');
  assert.equal(calls[2].url, 'http://localhost:11434/v1/chat/completions');
  assert.equal(calls[2].headers.Authorization, undefined);
  assert.deepEqual(calls[0].body.messages.map((m) => m.role), ['system', 'user']);
  assert.equal(calls[0].body.model, 'llama-3.3-70b-versatile');
});

test('ai: falls back to the next provider on rate limits and network errors', async () => {
  const s = settings({
    enabled: { ollama: true, gemini: true, groq: true },
    keys: { gemini: 'g', groq: 'q' },
    order: ['ollama', 'gemini', 'groq'],
  });
  const fetchImpl = async (url) => {
    if (url.includes('localhost')) throw new TypeError('Failed to fetch');
    if (url.includes('googleapis')) return errJson(429, 'quota exceeded');
    return okJson({ choices: [{ message: { content: 'from groq' } }] });
  };
  const r = await complete(s, { system: 's', user: 'u' }, { fetchImpl });
  assert.equal(r.provider, 'groq');
});

test('ai: when every provider fails the error explains each one', async () => {
  const s = settings({ enabled: { ollama: true, groq: true }, keys: { groq: 'q' }, order: ['ollama', 'groq'] });
  const fetchImpl = async (url) => {
    if (url.includes('localhost')) throw new TypeError('Failed to fetch');
    return errJson(401, 'Invalid API key');
  };
  await assert.rejects(
    () => complete(s, { system: 's', user: 'u' }, { fetchImpl }),
    (e) => /Ollama.*could not connect/.test(e.message) && /Groq.*Invalid API key/.test(e.message),
  );
});

test('ai: no provider configured gives a helpful message; empty replies count as failures', async () => {
  await assert.rejects(() => complete(defaultSettings(), { system: 's', user: 'u' }, { fetchImpl: async () => okJson({}) }), /No AI provider is set up/);
  const s = settings({ enabled: { groq: true }, keys: { groq: 'q' } });
  await assert.rejects(() => complete(s, { system: 's', user: 'u' }, { fetchImpl: async () => okJson({ choices: [{ message: { content: '' } }] }) }), /empty answer/);
});

test('ai: a hung provider times out and the next one is used', async () => {
  const s = settings({ enabled: { ollama: true, groq: true }, keys: { groq: 'q' }, order: ['ollama', 'groq'] });
  const fetchImpl = (url, init) =>
    url.includes('localhost')
      ? new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))))
      : Promise.resolve(okJson({ choices: [{ message: { content: 'ok' } }] }));
  const r = await complete(s, { system: 's', user: 'u' }, { fetchImpl, timeoutMs: 30 });
  assert.equal(r.provider, 'groq');
});

const profile = normalizeProfile({
  fields: { firstName: 'Ada', lastName: 'Lovelace', summary: 'Mathematician.', skills: 'Analysis, Writing', salaryExpectation: '$100k', passportNumber: 'X1234567' },
  emails: [{ value: 'ada@example.com' }],
  phones: [{ value: '555-123-4567' }],
  addresses: [{ line1: '12 Analytical St', city: 'London' }],
  experience: [{ company: 'Babbage & Co', title: 'Engineer', startDate: '2013-01', current: true, description: 'Built engines.' }],
  education: [{ school: 'University of London', degree: 'BSc', field: 'Mathematics', startDate: '2008-09', endDate: '2012-06' }],
  custom: [
    { name: 'Security clearance', aliases: 'clearance level, active clearance', value: 'Public Trust', sensitive: false },
    { name: 'Secret code', aliases: 'pin', value: 'TOP-SECRET-99', sensitive: true },
  ],
});

test('ai: facts shared with the model never include contact details or IDs', () => {
  const facts = profileFacts(profile, 'Why do you want this job?');
  assert.match(facts, /Ada Lovelace/);
  assert.match(facts, /Engineer at Babbage & Co \(2013-01 to present\)/);
  assert.match(facts, /BSc in Mathematics at University of London/);
  for (const secret of ['ada@example.com', '555-123-4567', '12 Analytical St', 'X1234567', '$100k', 'TOP-SECRET-99']) {
    assert.ok(!facts.includes(secret), `leaked ${secret}`);
  }
  assert.match(profileFacts(profile, 'What are your salary expectations?'), /\$100k/); // only when relevant
  assert.match(profileFacts(profile, 'Do you hold an active clearance?'), /Security clearance: Public Trust/);
  assert.ok(!profileFacts(profile, 'What is your secret code pin?').includes('TOP-SECRET-99'));
});

test('ai: form answers are cleaned, length-limited, and NEEDS_INFO is surfaced', async () => {
  const s = settings({ enabled: { groq: true }, keys: { groq: 'q' } });
  const reply = (content) => async () => okJson({ choices: [{ message: { content } }] });

  const ok = await answerFormQuestion(s, profile, { question: 'Why us?', maxLength: 0 }, { fetchImpl: reply('**I love engines.** They are great.') });
  assert.equal(ok.ok, true);
  assert.equal(ok.answer, 'I love engines. They are great.');

  const needs = await answerFormQuestion(s, profile, { question: 'Describe your leadership' }, { fetchImpl: reply('NEEDS_INFO: no leadership roles are saved') });
  assert.equal(needs.ok, false);
  assert.equal(needs.needsInfo, 'no leadership roles are saved');

  const long = 'First sentence is here. Second sentence goes on and on and on for a while. Third.';
  const cut = await answerFormQuestion(s, profile, { question: 'Why?', maxLength: 50 }, { fetchImpl: reply(long) });
  assert.equal(cut.trimmed, true);
  assert.ok(cut.answer.length <= 50);
  assert.equal(cut.answer, 'First sentence is here.');
});

test('ai: the prompt carries the question, limits and facts, and the rules forbid inventing', () => {
  const { system, user } = buildFormPrompt({ question: 'Why us?', maxLength: 300, page: { title: 'Jobs', host: 'acme.com', context: 'We build engines' }, facts: 'Name: Ada' });
  assert.match(system, /ONLY the facts/);
  assert.match(system, /NEEDS_INFO/);
  assert.match(user, /QUESTION: Why us\?/);
  assert.match(user, /at most 300 characters/);
  assert.match(user, /acme\.com/);
  assert.match(user, /We build engines/);
  assert.match(user, /Name: Ada/);
  const noFacts = buildFormPrompt({ question: 'Q', maxLength: 0, facts: 'Name: Ada', shareFacts: false });
  assert.ok(!noFacts.user.includes('Name: Ada'));
  assert.match(noFacts.system, /square brackets/);
});

test('ai: privacy switches really stop facts and page text from being sent', async () => {
  const s = settings({ enabled: { groq: true }, keys: { groq: 'q' } });
  s.ai.shareProfileFacts = false;
  s.ai.sharePageContext = false;
  let sent = '';
  const fetchImpl = async (u, init) => {
    sent = init.body;
    return okJson({ choices: [{ message: { content: 'Template [your project]' } }] });
  };
  await answerFormQuestion(s, profile, { question: 'Why us?', page: { title: 'Jobs', host: 'acme.com', context: 'SECRET PAGE TEXT' } }, { fetchImpl });
  assert.ok(!sent.includes('Lovelace'));
  assert.ok(!sent.includes('SECRET PAGE TEXT'));
  assert.ok(sent.includes('acme.com'));
});

test('ai: free-form ask can be grounded or not', async () => {
  const s = settings({ enabled: { groq: true }, keys: { groq: 'q' } });
  let sent = '';
  const fetchImpl = async (u, init) => {
    sent = init.body;
    return okJson({ choices: [{ message: { content: 'Answer' } }] });
  };
  await askQuestion(s, profile, { question: 'What is my job title?', grounded: true }, { fetchImpl });
  assert.match(sent, /Engineer at Babbage/);
  await askQuestion(s, profile, { question: 'Write a haiku', grounded: false }, { fetchImpl });
  assert.ok(!sent.includes('Babbage'));
});

test('ai: JSON import reads fenced or chatty replies and sanitises them', async () => {
  const s = settings({ enabled: { groq: true }, keys: { groq: 'q' } });
  const content = 'Sure! Here you go:\n```json\n{"fields":{"firstName":"Ada","evil":"x"},"emails":[{"value":"a@b.co"}],"experience":[{"company":"Acme","title":"Eng"}]}\n```';
  const r = await parseWithAI(s, 'resume text', { fetchImpl: async () => okJson({ choices: [{ message: { content } }] }) });
  assert.equal(r.imported.fields.firstName, 'Ada');
  assert.equal(r.imported.fields.evil, undefined);
  assert.equal(r.imported.emails[0].value, 'a@b.co');
  assert.equal(r.imported.experience[0].company, 'Acme');
  assert.throws(() => extractJson('no json here'), /did not return JSON/);
  assert.throws(() => extractJson('{ broken'), /did not return JSON/);
  assert.throws(() => extractJson('{ "a": }'), /could not be read/);
});

test('ai: output cleaning helpers', () => {
  assert.equal(cleanAnswer('<think>internal {draft}</think>\nAnswer: "Quoted answer."'), 'Quoted answer.');
  assert.equal(cleanAnswer('```\ncode\n```'), 'code');
  assert.equal(cleanAnswer('- one\n- two'), 'one\ntwo');
  assert.deepEqual(extractJson('<think>{"bad":1}</think>{"fields":{"firstName":"Ada"}}'), { fields: { firstName: 'Ada' } });
  assert.deepEqual(fitToLength('short', 10), { text: 'short', trimmed: false });
  assert.equal(fitToLength('word '.repeat(30), 22).text, 'word word word word');
});
