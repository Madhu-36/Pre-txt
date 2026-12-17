// The shape of everything Pre-Txt stores, plus the code that keeps stored data
// well-formed. The dashboard UI is generated from PROFILE_SECTIONS.

import { uid, normHost, clampInt } from './util.js';
import { PROVIDER_ORDER, PROVIDERS } from './providers.js';

export const SCHEMA_VERSION = 1;
export const SITE_RULES = ['ask', 'auto', 'never'];

export const LINK_KINDS = [
  ['linkedin', 'LinkedIn'],
  ['github', 'GitHub'],
  ['twitter', 'X / Twitter'],
  ['portfolio', 'Portfolio'],
  ['website', 'Website'],
  ['other', 'Other'],
];
export const DOC_KINDS = [
  ['resume', 'Résumé / CV'],
  ['coverLetter', 'Cover letter'],
  ['other', 'Other'],
];

export const MAX_DOC_BYTES = 3 * 1024 * 1024;

export const PROFILE_SECTIONS = [
  {
    id: 'identity',
    title: 'Identity',
    kind: 'scalar',
    fields: [
      { key: 'namePrefix', label: 'Title', placeholder: 'Mr, Ms, Dr' },
      { key: 'firstName', label: 'First name' },
      { key: 'middleName', label: 'Middle name' },
      { key: 'lastName', label: 'Last name' },
      { key: 'preferredName', label: 'Preferred name' },
      { key: 'dateOfBirth', label: 'Date of birth', type: 'date' },
      { key: 'gender', label: 'Gender' },
      { key: 'pronouns', label: 'Pronouns', placeholder: 'she/her' },
      { key: 'nationality', label: 'Nationality' },
    ],
  },
  {
    id: 'emails',
    title: 'Email addresses',
    singular: 'Email',
    kind: 'list',
    listKey: 'emails',
    addLabel: 'Add email',
    defaultable: true,
    itemFields: [
      { key: 'value', label: 'Email', type: 'email' },
      { key: 'label', label: 'Label', placeholder: 'Personal, Work' },
    ],
  },
  {
    id: 'phones',
    title: 'Phone numbers',
    singular: 'Phone',
    kind: 'list',
    listKey: 'phones',
    addLabel: 'Add phone',
    defaultable: true,
    itemFields: [
      { key: 'value', label: 'Phone', type: 'tel' },
      { key: 'label', label: 'Label', placeholder: 'Mobile, Work' },
    ],
  },
  {
    id: 'addresses',
    title: 'Addresses',
    singular: 'Address',
    kind: 'list',
    listKey: 'addresses',
    addLabel: 'Add address',
    defaultable: true,
    itemFields: [
      { key: 'label', label: 'Label', placeholder: 'Home, Work' },
      { key: 'line1', label: 'Street address' },
      { key: 'line2', label: 'Apartment, suite, unit' },
      { key: 'city', label: 'City' },
      { key: 'state', label: 'State / province' },
      { key: 'postalCode', label: 'Postal code' },
      { key: 'country', label: 'Country' },
    ],
  },
  {
    id: 'links',
    title: 'Links',
    singular: 'Link',
    kind: 'list',
    listKey: 'links',
    addLabel: 'Add link',
    itemFields: [
      { key: 'kind', label: 'Type', type: 'select', options: LINK_KINDS },
      { key: 'url', label: 'URL', type: 'url' },
    ],
  },
  {
    id: 'education',
    title: 'Education',
    singular: 'School',
    kind: 'list',
    listKey: 'education',
    addLabel: 'Add school',
    hint: 'Most recent first. A form with several school blocks is filled in this order.',
    itemFields: [
      { key: 'school', label: 'School' },
      { key: 'degree', label: 'Degree' },
      { key: 'field', label: 'Field of study' },
      { key: 'startDate', label: 'Start', type: 'month' },
      { key: 'endDate', label: 'End', type: 'month' },
      { key: 'gpa', label: 'GPA / grade' },
    ],
  },
  {
    id: 'experience',
    title: 'Work experience',
    singular: 'Job',
    kind: 'list',
    listKey: 'experience',
    addLabel: 'Add job',
    hint: 'Most recent first. "Current employer" fields use the first entry.',
    itemFields: [
      { key: 'company', label: 'Employer' },
      { key: 'title', label: 'Job title' },
      { key: 'location', label: 'Location' },
      { key: 'startDate', label: 'Start', type: 'month' },
      { key: 'endDate', label: 'End', type: 'month' },
      { key: 'current', label: 'I work here now', type: 'checkbox' },
      { key: 'description', label: 'What you did', type: 'textarea' },
    ],
  },
  {
    id: 'about',
    title: 'About you',
    kind: 'scalar',
    fields: [
      { key: 'summary', label: 'Professional summary', type: 'textarea' },
      { key: 'skills', label: 'Skills', type: 'textarea', placeholder: 'Comma-separated' },
      { key: 'languages', label: 'Languages spoken', placeholder: 'English, Spanish' },
      { key: 'workAuthorization', label: 'Authorized to work?', placeholder: 'Yes or No' },
      { key: 'requiresSponsorship', label: 'Need visa sponsorship?', placeholder: 'Yes or No' },
      { key: 'salaryExpectation', label: 'Salary expectation' },
      { key: 'noticePeriod', label: 'Notice period / availability' },
    ],
  },
  {
    id: 'emergency',
    title: 'Emergency contact',
    kind: 'scalar',
    fields: [
      { key: 'emergencyName', label: 'Name' },
      { key: 'emergencyRelationship', label: 'Relationship' },
      { key: 'emergencyPhone', label: 'Phone', type: 'tel' },
    ],
  },
  {
    id: 'ids',
    title: 'Government and financial IDs',
    kind: 'scalar',
    sensitive: true,
    hint: 'Protected: Pre-Txt asks for your master password before filling any of these.',
    fields: [
      { key: 'passportNumber', label: 'Passport number' },
      { key: 'nationalId', label: 'National ID / SSN' },
      { key: 'taxId', label: 'Tax ID' },
      { key: 'driversLicense', label: 'Driver’s license number' },
    ],
  },
];

export const LIST_SECTIONS = PROFILE_SECTIONS.filter((s) => s.kind === 'list');
export const SCALAR_SECTIONS = PROFILE_SECTIONS.filter((s) => s.kind === 'scalar');

export const SENSITIVE_SCALARS = new Set(
  SCALAR_SECTIONS.filter((s) => s.sensitive).flatMap((s) => s.fields.map((f) => f.key)),
);

// ---------- helpers ----------

const str = (v, max = 5000) => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' ? String(v) : '');
const idOr = (v, prefix) => (typeof v === 'string' && v && v.length < 80 ? v : uid(prefix));

function dedupeIds(items, prefix) {
  const seen = new Set();
  for (const item of items) {
    while (seen.has(item.id)) item.id = uid(prefix);
    seen.add(item.id);
  }
  return items;
}

export function emptyProfile(name = 'Personal') {
  const p = { id: uid('p'), name, fields: {} };
  for (const s of LIST_SECTIONS) p[s.listKey] = [];
  p.custom = [];
  p.documents = [];
  return p;
}

export function emptyListItem(section) {
  const it = { id: uid(section.listKey.slice(0, 3)) };
  for (const f of section.itemFields) {
    if (f.type === 'checkbox') it[f.key] = false;
    else if (f.type === 'select') it[f.key] = f.options[0][0];
    else it[f.key] = '';
  }
  if (section.defaultable) it.isDefault = false;
  return it;
}

function sanitizeItem(section, raw, keepId) {
  const out = { id: keepId || uid(section.listKey.slice(0, 3)) };
  for (const f of section.itemFields) {
    const v = raw?.[f.key];
    if (f.type === 'checkbox') out[f.key] = v === true;
    else if (f.type === 'select') {
      const s = str(v, 40);
      out[f.key] = f.options.some(([val]) => val === s) ? s : f.options[f.options.length - 1][0];
    } else out[f.key] = str(v, f.type === 'textarea' ? 4000 : 500);
  }
  return out;
}

function hasContent(section, item) {
  return section.itemFields.some((f) => f.type !== 'checkbox' && f.type !== 'select' && item[f.key].trim() !== '');
}

export function normalizeProfile(raw) {
  const name = typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 60) : 'Personal';
  const p = emptyProfile(name);
  p.id = idOr(raw?.id, 'p');

  for (const s of SCALAR_SECTIONS) {
    for (const f of s.fields) {
      const v = raw?.fields?.[f.key];
      if (typeof v === 'string' && v !== '') p.fields[f.key] = v.slice(0, f.type === 'textarea' ? 8000 : 500);
    }
  }

  for (const s of LIST_SECTIONS) {
    const arr = Array.isArray(raw?.[s.listKey]) ? raw[s.listKey].slice(0, 50) : [];
    const items = arr.map((it) => {
      const keepId = typeof it?.id === 'string' && it.id && it.id.length < 80 ? it.id : undefined;
      const clean = sanitizeItem(s, it, keepId);
      if (s.defaultable) clean.isDefault = it?.isDefault === true;
      return clean;
    });
    if (s.defaultable && items.length) {
      const first = items.findIndex((i) => i.isDefault);
      items.forEach((i, idx) => (i.isDefault = idx === (first === -1 ? 0 : first)));
    }
    p[s.listKey] = dedupeIds(items, s.listKey.slice(0, 3));
  }

  p.custom = dedupeIds(
    (Array.isArray(raw?.custom) ? raw.custom : [])
      .slice(0, 100)
      .map((c) => ({
        id: idOr(c?.id, 'cu'),
        name: str(c?.name, 100).trim(),
        aliases: str(c?.aliases, 300)
          .split(',')
          .map((a) => a.trim())
          .filter(Boolean)
          .join(', '),
        value: str(c?.value, 4000),
        sensitive: c?.sensitive === true,
      }))
      .filter((c) => c.name),
    'cu',
  );

  p.documents = dedupeIds(
    (Array.isArray(raw?.documents) ? raw.documents : [])
      .slice(0, 20)
      .map((d) => {
        const size = Number(d?.size);
        return {
          id: idOr(d?.id, 'doc'),
          kind: DOC_KINDS.some(([k]) => k === d?.kind) ? d.kind : 'other',
          name: str(d?.name, 200),
          mime: str(d?.mime, 100) || 'application/octet-stream',
          size: Number.isFinite(size) && size > 0 ? size : 0,
          data: typeof d?.data === 'string' ? d.data : '',
        };
      })
      .filter((d) => d.data),
    'doc',
  );

  return p;
}

export function cleanTags(raw) {
  const out = [];
  const seen = new Set();
  for (const t of Array.isArray(raw) ? raw : []) {
    const clean = str(t, 40).trim();
    const k = clean.toLowerCase();
    if (!clean || seen.has(k)) continue;
    seen.add(k);
    out.push(clean);
    if (out.length >= 10) break;
  }
  return out;
}

const posTime = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export function normalizeAnswer(raw) {
  const question = str(raw?.question, 1000).trim();
  if (!question) return null;
  const now = Date.now();
  return {
    id: idOr(raw?.id, 'ans'),
    question,
    answer: str(raw?.answer, 10000),
    shortAnswer: str(raw?.shortAnswer, 2000),
    tags: cleanTags(raw?.tags),
    source: raw?.source === 'ai' ? 'ai' : 'manual',
    status: raw?.status === 'approved' ? 'approved' : 'draft',
    host: str(raw?.host, 200),
    createdAt: posTime(raw?.createdAt, now),
    updatedAt: posTime(raw?.updatedAt, now),
    history: (Array.isArray(raw?.history) ? raw.history : [])
      .slice(-10)
      .map((h) => ({ answer: str(h?.answer, 10000), at: posTime(h?.at, now) })),
  };
}

export function defaultSettings() {
  const models = {};
  const endpoints = {};
  const keys = {};
  const enabled = {};
  for (const id of PROVIDER_ORDER) {
    models[id] = PROVIDERS[id].defaultModel;
    endpoints[id] = PROVIDERS[id].defaultEndpoint || '';
    keys[id] = '';
    enabled[id] = false;
  }
  return {
    autoLockMinutes: 60,
    showPill: true,
    defaultSiteRule: 'ask',
    siteRules: {},
    ai: {
      order: [...PROVIDER_ORDER],
      enabled,
      keys,
      models,
      endpoints,
      shareProfileFacts: true,
      sharePageContext: true,
    },
  };
}

export function normalizeSettings(raw) {
  const s = defaultSettings();
  if (!raw || typeof raw !== 'object') return s;
  s.autoLockMinutes = clampInt(raw.autoLockMinutes, 0, 1440, s.autoLockMinutes);
  s.showPill = raw.showPill !== false;
  s.defaultSiteRule = SITE_RULES.includes(raw.defaultSiteRule) ? raw.defaultSiteRule : 'ask';
  for (const [h, r] of Object.entries(raw.siteRules && typeof raw.siteRules === 'object' ? raw.siteRules : {})) {
    const host = normHost(h);
    if (host && host.length < 256 && SITE_RULES.includes(r)) s.siteRules[host] = r;
  }
  const ai = raw.ai && typeof raw.ai === 'object' ? raw.ai : {};
  if (Array.isArray(ai.order)) {
    const seen = ai.order.filter((p, i) => PROVIDER_ORDER.includes(p) && ai.order.indexOf(p) === i);
    s.ai.order = [...seen, ...PROVIDER_ORDER.filter((p) => !seen.includes(p))];
  }
  for (const id of PROVIDER_ORDER) {
    s.ai.enabled[id] = ai.enabled?.[id] === true;
    s.ai.keys[id] = str(ai.keys?.[id], 400).trim();
    s.ai.models[id] = str(ai.models?.[id], 120).trim() || PROVIDERS[id].defaultModel;
    s.ai.endpoints[id] = str(ai.endpoints?.[id], 300).trim() || PROVIDERS[id].defaultEndpoint || '';
  }
  s.ai.shareProfileFacts = ai.shareProfileFacts !== false;
  s.ai.sharePageContext = ai.sharePageContext !== false;
  return s;
}

export function emptyVaultData() {
  const p = emptyProfile('Personal');
  return {
    schema: SCHEMA_VERSION,
    activeProfileId: p.id,
    profiles: [p],
    answers: [],
    settings: defaultSettings(),
    fillLog: [],
  };
}

export function normalizeVaultData(raw) {
  const profiles = dedupeIds((Array.isArray(raw?.profiles) ? raw.profiles : []).slice(0, 20).map(normalizeProfile), 'p');
  if (!profiles.length) profiles.push(emptyProfile('Personal'));
  const answers = dedupeIds(
    (Array.isArray(raw?.answers) ? raw.answers : [])
      .slice(0, 2000)
      .map(normalizeAnswer)
      .filter(Boolean),
    'ans',
  );
  const fillLog = (Array.isArray(raw?.fillLog) ? raw.fillLog : []).slice(-200).map((l) => ({
    at: Number(l?.at) || 0,
    host: str(l?.host, 200),
    filled: Number(l?.filled) || 0,
    total: Number(l?.total) || 0,
    auto: l?.auto === true,
  }));
  return {
    schema: SCHEMA_VERSION,
    activeProfileId: profiles.some((p) => p.id === raw?.activeProfileId) ? raw.activeProfileId : profiles[0].id,
    profiles,
    answers,
    settings: normalizeSettings(raw?.settings),
    fillLog,
  };
}

export function getActiveProfile(data) {
  return data.profiles.find((p) => p.id === data.activeProfileId) || data.profiles[0];
}

// ---------- imports (from the free-text reader or an AI model) ----------

// Accepts untrusted JSON and returns only well-formed, whitelisted profile data.
export function sanitizeImport(raw) {
  const out = { fields: {} };
  for (const s of SCALAR_SECTIONS) {
    for (const f of s.fields) {
      const v = raw?.fields?.[f.key] ?? raw?.[f.key];
      if (typeof v === 'string' && v.trim()) out.fields[f.key] = v.trim().slice(0, f.type === 'textarea' ? 8000 : 500);
      else if (Array.isArray(v) && f.key === 'skills') out.fields.skills = v.map(String).join(', ').slice(0, 8000);
    }
  }
  for (const s of LIST_SECTIONS) {
    const arr = Array.isArray(raw?.[s.listKey]) ? raw[s.listKey].slice(0, 30) : [];
    out[s.listKey] = arr
      .filter((it) => it && typeof it === 'object')
      .map((it) => {
        const c = sanitizeItem(s, it);
        for (const f of s.itemFields) if (typeof c[f.key] === 'string') c[f.key] = c[f.key].trim();
        if (s.defaultable) c.isDefault = false;
        return c;
      })
      .filter((c) => hasContent(s, c));
  }
  // single values given as plain strings for convenience
  if (!out.emails.length && typeof raw?.email === 'string' && raw.email.includes('@')) {
    out.emails.push({ id: uid('ema'), value: raw.email.trim(), label: '', isDefault: false });
  }
  if (!out.phones.length && typeof raw?.phone === 'string' && raw.phone.trim()) {
    out.phones.push({ id: uid('pho'), value: raw.phone.trim(), label: '', isDefault: false });
  }
  return out;
}

function sameText(a, b) {
  return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
}
const digits = (s) => String(s || '').replace(/\D/g, '');
// Same phone number even if one copy has a country code: compare the last 10 digits.
const phoneKey = (s) => {
  const d = digits(s);
  return d.length >= 10 ? d.slice(-10) : d;
};

const either = (a, b) => !String(a || '').trim() || !String(b || '').trim() || sameText(a, b);

const DUP_TESTS = {
  emails: (a, b) => sameText(a.value, b.value),
  phones: (a, b) => phoneKey(a.value) !== '' && phoneKey(a.value) === phoneKey(b.value),
  addresses: (a, b) => sameText(a.line1, b.line1) && either(a.postalCode, b.postalCode),
  links: (a, b) => sameText(a.url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, ''), b.url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')),
  education: (a, b) => sameText(a.school, b.school) && either(a.degree, b.degree),
  experience: (a, b) => sameText(a.company, b.company) && either(a.title, b.title) && either(a.startDate, b.startDate),
};

// Adds imported data to a profile (mutates it). Existing values are kept unless overwrite is true.
export function mergeImport(profile, imported, { overwrite = false } = {}) {
  const summary = { fields: 0, items: 0 };
  for (const [k, v] of Object.entries(imported.fields || {})) {
    if (!profile.fields[k] || overwrite) {
      if (profile.fields[k] !== v) summary.fields++;
      profile.fields[k] = v;
    }
  }
  for (const s of LIST_SECTIONS) {
    const dup = DUP_TESTS[s.listKey] || (() => false);
    for (const it of imported[s.listKey] || []) {
      const existing = profile[s.listKey].find((x) => dup(x, it));
      if (existing) {
        // same entry seen again: keep what is there, and only fill in what it was missing
        for (const f of s.itemFields) {
          if (f.type === 'checkbox' || f.type === 'select') continue;
          if (String(it[f.key] || '').trim() && (!String(existing[f.key] || '').trim() || overwrite) && existing[f.key] !== it[f.key]) {
            existing[f.key] = it[f.key];
            summary.fields++;
          }
        }
        continue;
      }
      const add = { ...it, id: uid(s.listKey.slice(0, 3)) };
      if (s.defaultable) add.isDefault = profile[s.listKey].length === 0;
      profile[s.listKey].push(add);
      summary.items++;
    }
  }
  return summary;
}

// Labels shown in the fill panel for each canonical field key.
export const KEY_LABELS = {
  namePrefix: 'Title',
  firstName: 'First name',
  middleName: 'Middle name',
  lastName: 'Last name',
  fullName: 'Full name',
  preferredName: 'Preferred name',
  dateOfBirth: 'Date of birth',
  'dob.day': 'Birth day',
  'dob.month': 'Birth month',
  'dob.year': 'Birth year',
  gender: 'Gender',
  pronouns: 'Pronouns',
  nationality: 'Nationality',
  email: 'Email',
  phone: 'Phone',
  'address.line1': 'Street address',
  'address.line2': 'Address line 2',
  'address.city': 'City',
  'address.state': 'State / province',
  'address.postalCode': 'Postal code',
  'address.country': 'Country',
  'address.full': 'Full address',
  'link.linkedin': 'LinkedIn',
  'link.github': 'GitHub',
  'link.twitter': 'X / Twitter',
  'link.portfolio': 'Portfolio',
  'link.website': 'Website',
  'edu.school': 'School',
  'edu.degree': 'Degree',
  'edu.field': 'Field of study',
  'edu.gpa': 'GPA / grade',
  'edu.startDate': 'School start',
  'edu.endDate': 'School end',
  'exp.company': 'Employer',
  'exp.title': 'Job title',
  'exp.location': 'Job location',
  'exp.startDate': 'Job start',
  'exp.endDate': 'Job end',
  'exp.description': 'Job description',
  summary: 'Summary',
  skills: 'Skills',
  languages: 'Languages',
  workAuthorization: 'Work authorization',
  requiresSponsorship: 'Visa sponsorship',
  salaryExpectation: 'Salary expectation',
  noticePeriod: 'Availability',
  'emergency.name': 'Emergency contact',
  'emergency.relationship': 'Emergency relationship',
  'emergency.phone': 'Emergency phone',
  'id.passport': 'Passport number',
  'id.nationalId': 'National ID',
  'id.taxId': 'Tax ID',
  'id.driversLicense': 'Driver’s license',
  'doc.resume': 'Résumé',
  'doc.coverLetter': 'Cover letter',
};
