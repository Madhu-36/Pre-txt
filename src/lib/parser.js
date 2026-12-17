// Reads pasted notes without any AI. It is deliberately conservative: it only
// fills what it can recognise with confidence. Resumes and prose are better
// handled by the AI reader (see ai.js); this one is instant, free and private.

import { sanitizeImport } from './schema.js';
import { norm } from './util.js';

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// Returns "YYYY-MM-DD", or "" when the text is missing or ambiguous (e.g. 03/04/1990).
export function parseDateLoose(s) {
  const t = String(s || '').trim();
  let m = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/.exec(t);
  if (m) return ymd(m[1], m[2], m[3]);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a > 12 && b <= 12) return ymd(m[3], b, a);
    if (b > 12 && a <= 12) return ymd(m[3], a, b);
    return '';
  }
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(t);
  if (m) {
    const mi = MONTH_NAMES.indexOf(m[1].slice(0, 3).toLowerCase());
    if (mi >= 0) return ymd(m[3], mi + 1, m[2]);
  }
  m = /^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})$/.exec(t);
  if (m) {
    const mi = MONTH_NAMES.indexOf(m[2].slice(0, 3).toLowerCase());
    if (mi >= 0) return ymd(m[3], mi + 1, m[1]);
  }
  return '';
}

function ymd(y, m, d) {
  const Y = Number(y);
  const M = Number(m);
  const D = Number(d);
  if (Y < 1900 || Y > 2100 || M < 1 || M > 12 || D < 1 || D > 31) return '';
  const dt = new Date(Date.UTC(Y, M - 1, D));
  if (dt.getUTCFullYear() !== Y || dt.getUTCMonth() !== M - 1 || dt.getUTCDate() !== D) return '';
  return `${String(Y).padStart(4, '0')}-${String(M).padStart(2, '0')}-${String(D).padStart(2, '0')}`;
}

// label (normalised) -> [target, key]
const LABELS = {
  'first name': ['field', 'firstName'], firstname: ['field', 'firstName'], 'given name': ['field', 'firstName'],
  'middle name': ['field', 'middleName'], 'middle initial': ['field', 'middleName'],
  'last name': ['field', 'lastName'], lastname: ['field', 'lastName'], surname: ['field', 'lastName'], 'family name': ['field', 'lastName'],
  name: ['name', ''], 'full name': ['name', ''],
  'preferred name': ['field', 'preferredName'], nickname: ['field', 'preferredName'],
  title: ['field', 'namePrefix'], salutation: ['field', 'namePrefix'],
  dob: ['dob', ''], 'date of birth': ['dob', ''], birthday: ['dob', ''], 'birth date': ['dob', ''], born: ['dob', ''],
  gender: ['field', 'gender'], sex: ['field', 'gender'], pronouns: ['field', 'pronouns'],
  nationality: ['field', 'nationality'], citizenship: ['field', 'nationality'],
  email: ['email', ''], 'e mail': ['email', ''], mail: ['email', ''],
  phone: ['phone', ''], mobile: ['phone', ''], 'mobile number': ['phone', ''], cell: ['phone', ''], tel: ['phone', ''], telephone: ['phone', ''], 'phone number': ['phone', ''], 'phone no': ['phone', ''],
  address: ['addr', 'line1'], street: ['addr', 'line1'], 'street address': ['addr', 'line1'], 'mailing address': ['addr', 'line1'], 'home address': ['addr', 'line1'], 'address line 1': ['addr', 'line1'],
  'address line 2': ['addr', 'line2'], apt: ['addr', 'line2'], apartment: ['addr', 'line2'], suite: ['addr', 'line2'],
  city: ['addr', 'city'], town: ['addr', 'city'],
  state: ['addr', 'state'], province: ['addr', 'state'], region: ['addr', 'state'],
  zip: ['addr', 'postalCode'], 'zip code': ['addr', 'postalCode'], zipcode: ['addr', 'postalCode'], 'postal code': ['addr', 'postalCode'], postal: ['addr', 'postalCode'], postcode: ['addr', 'postalCode'], 'pin code': ['addr', 'postalCode'],
  country: ['addr', 'country'],
  linkedin: ['link', 'linkedin'], 'linked in': ['link', 'linkedin'], 'linkedin url': ['link', 'linkedin'], 'linked in url': ['link', 'linkedin'],
  github: ['link', 'github'], 'git hub': ['link', 'github'], 'github url': ['link', 'github'], 'git hub url': ['link', 'github'],
  twitter: ['link', 'twitter'], x: ['link', 'twitter'],
  website: ['link', 'website'], 'website url': ['link', 'website'], site: ['link', 'website'],
  portfolio: ['link', 'portfolio'], 'portfolio url': ['link', 'portfolio'], blog: ['link', 'website'], url: ['link', 'website'],
  skills: ['field', 'skills'], languages: ['field', 'languages'],
  summary: ['field', 'summary'], about: ['field', 'summary'], bio: ['field', 'summary'], profile: ['field', 'summary'],
  'work authorization': ['field', 'workAuthorization'], 'visa sponsorship': ['field', 'requiresSponsorship'], sponsorship: ['field', 'requiresSponsorship'],
  salary: ['field', 'salaryExpectation'], 'salary expectation': ['field', 'salaryExpectation'], 'expected salary': ['field', 'salaryExpectation'], ctc: ['field', 'salaryExpectation'],
  'notice period': ['field', 'noticePeriod'], availability: ['field', 'noticePeriod'],
  'emergency contact': ['field', 'emergencyName'], 'emergency phone': ['field', 'emergencyPhone'], 'emergency relationship': ['field', 'emergencyRelationship'],
  company: ['exp', 'company'], employer: ['exp', 'company'], 'current company': ['exp', 'company'],
  'job title': ['exp', 'title'], position: ['exp', 'title'], role: ['exp', 'title'], 'current title': ['exp', 'title'],
  school: ['edu', 'school'], university: ['edu', 'school'], college: ['edu', 'school'],
  degree: ['edu', 'degree'], major: ['edu', 'field'], 'field of study': ['edu', 'field'], gpa: ['edu', 'gpa'], cgpa: ['edu', 'gpa'], 'graduation year': ['edu', 'endDate'],
};

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE = /\+?\d[\d\s().-]{5,}\d/g;

const NAME_SKIP = /^(resume|résumé|curriculum vitae|cv|contact|contact details|personal details|profile)$/i;

function linkKind(url) {
  const host = (() => {
    try {
      return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      return '';
    }
  })();
  if (host.endsWith('linkedin.com')) return 'linkedin';
  if (host.endsWith('github.com')) return 'github';
  if (host === 'twitter.com' || host === 'x.com' || host.endsWith('.twitter.com')) return 'twitter';
  if (host.endsWith('behance.net') || host.endsWith('dribbble.com')) return 'portfolio';
  return 'website';
}

function cleanUrl(u) {
  let url = u.replace(/[.,;:)\]>]+$/, '');
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  return url;
}

function normalizeLinkToken(kind, token) {
  const t = String(token || '').replace(/[.,;:)\]>]+$/, '').trim();
  if (!t) return '';
  if (/^https?:\/\//i.test(t) || /^www\./i.test(t) || /\.[a-z]{2,}(?:\/|$)/i.test(t)) return cleanUrl(t);
  const handle = t.replace(/^@+/, '').replace(/^\/+/, '');
  if (!handle) return '';
  if (kind === 'github') return `https://github.com/${handle}`;
  if (kind === 'twitter') return `https://x.com/${handle}`;
  if (kind === 'linkedin') return `https://linkedin.com/${/^in\//i.test(handle) ? handle : `in/${handle}`}`;
  return cleanUrl(t);
}

function setName(out, full) {
  const words = String(full).trim().split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 5) return;
  out.fields.firstName ||= words[0];
  if (words.length === 2) out.fields.lastName ||= words[1];
  if (words.length > 2) {
    out.fields.middleName ||= words.slice(1, -1).join(' ');
    out.fields.lastName ||= words[words.length - 1];
  }
}

export function parseFreeText(text) {
  const raw = String(text || '').replace(/\r/g, '');
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  const out = { fields: {}, emails: [], phones: [], addresses: [], links: [], education: [], experience: [] };
  const addr = {};
  const exp = {};
  const edu = {};
  const labelled = new Set();

  // 1. "Label: value" lines
  lines.forEach((line, i) => {
    const m = /^([A-Za-z][A-Za-z0-9 .\/_-]{0,30}?)\s*[:=]\s*(.+)$/.exec(line);
    if (!m || /^https?$/i.test(m[1])) return;
    const spec = LABELS[norm(m[1])];
    if (!spec) return;
    const value = m[2].trim();
    if (!value) return;
    labelled.add(i);
    const [target, key] = spec;
    if (target === 'field') out.fields[key] ||= value;
    else if (target === 'name') setName(out, value);
    else if (target === 'dob') {
      const iso = parseDateLoose(value);
      if (iso) out.fields.dateOfBirth ||= iso;
    } else if (target === 'email') {
      // the value may hold several addresses or extra words: keep only real addresses
      for (const e of value.match(EMAIL_RE) || []) out.emails.push({ value: e });
    } else if (target === 'phone') {
      for (const p of value.match(PHONE_RE) || []) {
        if (p.replace(/\D/g, '').length >= 6) out.phones.push({ value: p.trim() });
      }
    } else if (target === 'addr') addr[key] ||= value;
    else if (target === 'link') {
      const token = value.split(/\s+/)[0];
      const url = normalizeLinkToken(key, token);
      if (url) out.links.push({ kind: key, url });
    }
    else if (target === 'exp') exp[key] ||= value;
    else if (target === 'edu') edu[key] ||= value;
  });

  // 2. emails anywhere in the text
  for (const e of raw.match(EMAIL_RE) || []) out.emails.push({ value: e });

  // 3. links (extracted before phones so numeric URL slugs are not read as phone numbers)
  const urlRe = /\bhttps?:\/\/[^\s<>"']+|\bwww\.[^\s<>"']+|\b(?:linkedin\.com|github\.com|twitter\.com|x\.com|behance\.net|dribbble\.com)\/[^\s<>"']+/gi;
  const withoutUrls = raw.replace(urlRe, (u) => {
    const url = cleanUrl(u);
    out.links.push({ kind: linkKind(url), url });
    return ' ';
  });

  // 4. phone numbers anywhere (9 to 15 digits, not a year range or a date)
  for (const p of withoutUrls.match(/\+?\d[\d\s().-]{7,}\d/g) || []) {
    const t = p.trim();
    const d = t.replace(/\D/g, '');
    if (d.length < 9 || d.length > 15) continue;
    if (/^\d{4}\s*[-–—]\s*\d{4}$/.test(t) || /^\d{4}-\d{2}-\d{2}$/.test(t)) continue;
    out.phones.push({ value: t });
  }

  // 5. a name on the first usable line
  if (!out.fields.firstName) {
    for (let i = 0; i < Math.min(lines.length, 4); i++) {
      const l = lines[i];
      if (labelled.has(i) || NAME_SKIP.test(l)) continue;
      if (/[@\d:]/.test(l) || l.split(/\s+/).length > 4) break;
      if (/^[\p{L}][\p{L}'’.-]*(\s+[\p{L}][\p{L}'’.-]*){0,3}$/u.test(l)) setName(out, l);
      break;
    }
  }

  // 6. "City, ST 12345" (US-style) when no address was labelled
  if (!addr.city && !addr.postalCode) {
    lines.forEach((l, i) => {
      const m = /^([A-Za-z .'-]+),\s*([A-Z]{2})\s+(\d{5}(?:-\d{4})?)(?:,?\s*(USA|US|United States))?$/.exec(l);
      if (!m || addr.city) return;
      addr.city = m[1].trim();
      addr.state = m[2];
      addr.postalCode = m[3];
      if (m[4]) addr.country = 'United States';
      if (i > 0 && /^\d+\s+\S+/.test(lines[i - 1])) addr.line1 ||= lines[i - 1];
    });
  }

  if (Object.keys(addr).length) out.addresses.push({ label: '', line1: '', line2: '', city: '', state: '', postalCode: '', country: '', ...addr });
  if (exp.company || exp.title) out.experience.push({ company: '', title: '', location: '', startDate: '', endDate: '', description: '', ...exp });
  if (edu.school || edu.degree) out.education.push({ school: '', degree: '', field: '', startDate: '', endDate: '', gpa: '', ...edu });

  const uniq = (arr, key) => {
    const seen = new Set();
    return arr.filter((x) => {
      const k = key(x);
      return seen.has(k) ? false : seen.add(k);
    });
  };
  out.emails = uniq(out.emails, (x) => x.value.toLowerCase());
  out.phones = uniq(out.phones, (x) => x.value.replace(/\D/g, ''));
  out.links = uniq(out.links, (x) => x.url.toLowerCase().replace(/\/$/, ''));

  return sanitizeImport(out);
}

// Human summary for the import preview.
export function describeImport(imp) {
  const parts = [];
  const nf = Object.keys(imp.fields || {}).length;
  if (nf) parts.push(`${nf} detail${nf === 1 ? '' : 's'}`);
  for (const [k, label] of [['emails', 'email'], ['phones', 'phone'], ['addresses', 'address'], ['links', 'link'], ['education', 'school'], ['experience', 'job']]) {
    const n = (imp[k] || []).length;
    if (n) parts.push(`${n} ${label}${n === 1 ? '' : k === 'addresses' ? 'es' : 's'}`);
  }
  return parts.length ? parts.join(', ') : 'nothing recognised';
}
