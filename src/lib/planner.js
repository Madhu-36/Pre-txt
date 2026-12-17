// Builds a fill plan: for every field on a page, which saved value goes there,
// how it must be formatted, and how sure we are. The plan is only a proposal;
// the user reviews it in the panel before anything is typed.

import { classify, levelOf, isSensitiveKey, SKIP } from './classifier.js';
import { KEY_LABELS } from './schema.js';
import { norm, truncate } from './util.js';
import { findSimilar, pickVariant } from './answers.js';

// ---------- option matching (select + radio) ----------

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

const US_STATES = [
  ['alabama', 'al'], ['alaska', 'ak'], ['arizona', 'az'], ['arkansas', 'ar'], ['california', 'ca'],
  ['colorado', 'co'], ['connecticut', 'ct'], ['delaware', 'de'], ['district of columbia', 'dc'],
  ['florida', 'fl'], ['georgia', 'ga'], ['hawaii', 'hi'], ['idaho', 'id'], ['illinois', 'il'],
  ['indiana', 'in'], ['iowa', 'ia'], ['kansas', 'ks'], ['kentucky', 'ky'], ['louisiana', 'la'],
  ['maine', 'me'], ['maryland', 'md'], ['massachusetts', 'ma'], ['michigan', 'mi'], ['minnesota', 'mn'],
  ['mississippi', 'ms'], ['missouri', 'mo'], ['montana', 'mt'], ['nebraska', 'ne'], ['nevada', 'nv'],
  ['new hampshire', 'nh'], ['new jersey', 'nj'], ['new mexico', 'nm'], ['new york', 'ny'],
  ['north carolina', 'nc'], ['north dakota', 'nd'], ['ohio', 'oh'], ['oklahoma', 'ok'], ['oregon', 'or'],
  ['pennsylvania', 'pa'], ['rhode island', 'ri'], ['south carolina', 'sc'], ['south dakota', 'sd'],
  ['tennessee', 'tn'], ['texas', 'tx'], ['utah', 'ut'], ['vermont', 'vt'], ['virginia', 'va'],
  ['washington', 'wa'], ['west virginia', 'wv'], ['wisconsin', 'wi'], ['wyoming', 'wy'],
];

const ALIAS_GROUPS = [
  ['united states', 'united states of america', 'usa', 'us', 'u s', 'u s a', 'america'],
  ['united kingdom', 'uk', 'u k', 'great britain', 'britain', 'gb'],
  ['south korea', 'republic of korea', 'korea republic of', 'korea'],
  ['russia', 'russian federation'],
  ['united arab emirates', 'uae'],
  ['netherlands', 'holland', 'the netherlands'],
  ['czech republic', 'czechia'],
  ['canada', 'can'],
  ['australia', 'aus'],
  ['germany', 'deutschland'],
  ['new zealand', 'nz'],
  ['switzerland', 'schweiz', 'suisse'],
  ['republic of ireland', 'ireland'],
  ['ontario', 'on'],
  ['quebec', 'qc'],
  ['british columbia', 'bc'],
  ['alberta', 'ab'],
  ['manitoba', 'mb'],
  ['saskatchewan', 'sk'],
  ['nova scotia', 'ns'],
  ['new brunswick', 'nb'],
  ['bachelors', 'bachelor', 'bachelor degree', 'bachelors degree', 'undergraduate'],
  ['masters', 'master', 'master degree', 'masters degree', 'graduate'],
  ['phd', 'ph d', 'doctorate', 'doctoral'],
  ['associates', 'associate', 'associate degree', 'associates degree'],
  ['male', 'm', 'man'],
  ['female', 'f', 'woman'],
  ['non binary', 'nonbinary', 'enby'],
  ['prefer not to say', 'prefer not to answer', 'prefer not to disclose', 'decline to state', 'decline to self identify', 'decline to identify', 'rather not say', 'undisclosed'],
  ['yes', 'y', 'true'],
  ['no', 'n', 'false'],
  ['mr', 'mister'],
  ['mrs', 'missus'],
  ['dr', 'doctor'],
  ['prof', 'professor'],
  ...MONTHS.map((m, i) => [m, m.slice(0, 3), String(i + 1), String(i + 1).padStart(2, '0')]),
  ...US_STATES,
];

function aliasesOf(v) {
  const set = new Set([v]);
  for (const g of ALIAS_GROUPS) if (g.includes(v)) g.forEach((x) => set.add(x));
  return set;
}

function isPlaceholder(o) {
  const t = norm(o.text);
  return o.disabled === true || o.value === '' || t === '' || /^(select|choose|pick|please select|please choose)\b/.test(t);
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Returns the index of the option that best matches the saved value, or -1.
export function pickOption(value, options) {
  const v = norm(value);
  if (!v || !Array.isArray(options)) return -1;
  const real = options
    .map((o, i) => ({ i, o, t: norm(o.text), val: norm(o.value) }))
    .filter((x) => !isPlaceholder(x.o));
  for (const x of real) if (x.t === v || x.val === v) return x.i;
  const want = aliasesOf(v);
  for (const x of real) if (want.has(x.t) || want.has(x.val)) return x.i;
  if (/^\d+$/.test(v)) {
    const n = Number(v);
    for (const x of real) {
      if ((/^\d+$/.test(x.t) && Number(x.t) === n) || (/^\d+$/.test(x.val) && Number(x.val) === n)) return x.i;
    }
  }
  if (v.length >= 4) {
    const re = new RegExp(`\\b${escapeRe(v)}\\b`);
    for (const x of real) if (re.test(x.t)) return x.i;
  }
  for (const w of want) {
    if (w === v || w.length < 5) continue;
    const re = new RegExp(`\\b${escapeRe(w)}\\b`);
    for (const x of real) if (re.test(x.t)) return x.i;
  }
  for (const x of real) if (x.t.length >= 4 && v.startsWith(`${x.t} `)) return x.i;
  if (v === 'yes' || v === 'no') {
    const re = new RegExp(`^${v}\\b`);
    for (const x of real) if (re.test(x.t)) return x.i;
  }
  return -1;
}

// ---------- dates ----------

// iso is "YYYY-MM-DD", "YYYY-MM" or "YYYY". Returns { value, guessed }.
export function formatDateValue(iso, d) {
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(String(iso || '').trim());
  if (!m) return { value: String(iso || ''), guessed: true };
  const [, Y, M, D] = m;
  const complete = !!(M && D);

  if (d.type === 'date') return { value: `${Y}-${M || '01'}-${D || '01'}`, guessed: !complete };
  if (d.type === 'month') return { value: `${Y}-${M || '01'}`, guessed: !M };

  const hint = `${d.placeholder || ''} ${d.label || ''} ${d.ariaLabel || ''}`.toLowerCase();
  let r;
  if ((r = /y{4}\s*([-/.])\s*m{2}\s*\1\s*d{2}/.exec(hint))) return { value: `${Y}${r[1]}${M || '01'}${r[1]}${D || '01'}`, guessed: !complete };
  if ((r = /d{2}\s*([-/.])\s*m{2}\s*\1\s*(y{4}|y{2})/.exec(hint))) {
    const yr = r[2].length === 2 ? Y.slice(2) : Y;
    return { value: `${D || '01'}${r[1]}${M || '01'}${r[1]}${yr}`, guessed: !complete };
  }
  if ((r = /m{2}\s*([-/.])\s*d{2}\s*\1\s*(y{4}|y{2})/.exec(hint))) {
    const yr = r[2].length === 2 ? Y.slice(2) : Y;
    return { value: `${M || '01'}${r[1]}${D || '01'}${r[1]}${yr}`, guessed: !complete };
  }
  if ((r = /y{4}\s*([-/.])\s*m{2}/.exec(hint))) return { value: `${Y}${r[1]}${M || '01'}`, guessed: !M };
  if ((r = /m{2}\s*([-/.])\s*(y{4}|y{2})/.exec(hint))) {
    const yr = r[2].length === 2 ? Y.slice(2) : Y;
    return { value: `${M || '01'}${r[1]}${yr}`, guessed: !M };
  }
  if (d.type === 'number' || (/\byyyy\b|\bgraduation year\b|\byear of\b/.test(hint) && !/mm|dd/.test(hint))) return { value: Y, guessed: false };

  // No hint about the format: ISO is the least ambiguous, but it is only a guess.
  return { value: complete ? `${Y}-${M}-${D}` : M ? `${Y}-${M}` : Y, guessed: true };
}

function dobPart(iso, part) {
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(String(iso || '').trim());
  if (!m) return '';
  return part === 'year' ? m[1] : part === 'month' ? m[2] || '' : m[3] || '';
}

// ---------- resolving saved values ----------

const ID_MAP = {
  'id.passport': 'passportNumber',
  'id.nationalId': 'nationalId',
  'id.taxId': 'taxId',
  'id.driversLicense': 'driversLicense',
};
const EMERGENCY_MAP = {
  'emergency.name': 'emergencyName',
  'emergency.relationship': 'emergencyRelationship',
  'emergency.phone': 'emergencyPhone',
};
const SCALARS = new Set([
  'namePrefix', 'firstName', 'middleName', 'lastName', 'preferredName', 'gender', 'pronouns', 'nationality',
  'summary', 'skills', 'languages', 'workAuthorization', 'requiresSponsorship', 'salaryExpectation', 'noticePeriod',
]);
const LINK_KINDS_FOR = {
  'link.linkedin': ['linkedin'],
  'link.github': ['github'],
  'link.twitter': ['twitter'],
  'link.portfolio': ['portfolio', 'website'],
  'link.website': ['website', 'portfolio', 'other'],
};
const DATE_KEYS = new Set(['dateOfBirth', 'edu.startDate', 'edu.endDate', 'exp.startDate', 'exp.endDate']);
const ADDRESS_PART = {
  'address.line1': 'line1',
  'address.line2': 'line2',
  'address.city': 'city',
  'address.state': 'state',
  'address.postalCode': 'postalCode',
  'address.country': 'country',
};

const defaultFirst = (list) => [...list.filter((x) => x.isDefault), ...list.filter((x) => !x.isDefault)];
const nonEmpty = (c) => c && typeof c.value === 'string' && c.value.trim() !== '';

// Returns [{ value, label, sensitive?, doc? }], best candidate first.
export function resolveCandidates(profile, key, index = 0) {
  const f = profile.fields || {};
  let out = [];

  if (SCALARS.has(key)) out = [{ value: f[key] || '' }];
  else if (ID_MAP[key]) out = [{ value: f[ID_MAP[key]] || '' }];
  else if (EMERGENCY_MAP[key]) out = [{ value: f[EMERGENCY_MAP[key]] || '' }];
  else if (key === 'fullName') {
    const a = [f.firstName, f.lastName].filter(Boolean).join(' ');
    const b = [f.firstName, f.middleName, f.lastName].filter(Boolean).join(' ');
    out = [{ value: a }, ...(b && b !== a ? [{ value: b }] : [])];
  } else if (key === 'email' || key === 'phone') {
    out = defaultFirst(profile[key === 'email' ? 'emails' : 'phones']).map((x) => ({
      value: x.value,
      label: x.label ? `${x.value} (${x.label})` : x.value,
    }));
  } else if (key === 'dateOfBirth') out = [{ value: f.dateOfBirth || '' }];
  else if (key.startsWith('dob.')) out = [{ value: dobPart(f.dateOfBirth, key.slice(4)) }];
  else if (ADDRESS_PART[key]) {
    out = defaultFirst(profile.addresses).map((a) => ({ value: a[ADDRESS_PART[key]], label: `${a.label || a.line1 || 'Address'}: ${a[ADDRESS_PART[key]]}` }));
  } else if (key === 'address.full') {
    out = defaultFirst(profile.addresses).map((a) => {
      const cityLine = [a.city, [a.state, a.postalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
      const value = [a.line1, a.line2, cityLine, a.country].filter(Boolean).join(', ');
      return { value, label: a.label ? `${a.label}: ${value}` : value };
    });
  } else if (LINK_KINDS_FOR[key]) {
    const kinds = LINK_KINDS_FOR[key];
    out = kinds.flatMap((k) => profile.links.filter((l) => l.kind === k)).map((l) => ({ value: l.url }));
  } else if (key.startsWith('edu.') || key.startsWith('exp.')) {
    const isEdu = key.startsWith('edu.');
    const entry = (isEdu ? profile.education : profile.experience)[index];
    const part = key.slice(4);
    if (entry && !(part === 'endDate' && entry.current)) out = [{ value: entry[part] || '' }];
  } else if (key.startsWith('doc.')) {
    const kind = key === 'doc.resume' ? 'resume' : 'coverLetter';
    out = profile.documents.filter((d) => d.kind === kind).map((d) => ({ value: d.id, label: d.name, doc: d }));
  } else if (key.startsWith('custom:')) {
    const c = profile.custom.find((x) => x.id === key.slice(7));
    if (c) out = [{ value: c.value, sensitive: c.sensitive }];
  }

  const seen = new Set();
  return out.filter(nonEmpty).filter((c) => (seen.has(c.value) ? false : seen.add(c.value)));
}

// ---------- questions ----------

function fieldText(d) {
  return d.label || d.ariaLabel || d.placeholder || d.nearby || '';
}

export function cleanQuestion(text) {
  return String(text || '')
    .replace(/\(\s*(optional|required)\s*\)/gi, '')
    .replace(/\s*[*✱]+\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

export function isQuestionField(d) {
  if (d.kind === 'textarea') return true;
  if (d.kind !== 'text' || (d.type && d.type !== 'text')) return false;
  const t = (d.label || d.ariaLabel || '').trim();
  return t.length >= 30 || /\?\s*$/.test(t);
}

// ---------- the plan ----------

const REPEATING = /^(edu|exp)\./;

export function labelForKey(key, profile) {
  if (key.startsWith('custom:')) return profile.custom.find((c) => c.id === key.slice(7))?.name || 'Custom field';
  return KEY_LABELS[key] || key;
}

export function buildPlan({ profile, descriptors, answers = [], includeSensitive = false }) {
  const classified = descriptors.map((d) => ({ d, c: classify(d, { custom: profile.custom }) }));
  const splitAddress = classified.some((x) =>
    ['address.city', 'address.state', 'address.postalCode'].includes(x.c.key),
  );

  const rows = [];
  const questions = [];
  const missing = [];
  const unknown = [];
  const skipped = [];
  const counts = {};

  const addQuestion = (d) => {
    const q = cleanQuestion(fieldText(d));
    if (!q) return false;
    const best = findSimilar(answers, q)[0];
    let suggestion = null;
    if (best) {
      const v = pickVariant(best.answer, d.maxLength);
      suggestion = {
        answerId: best.answer.id,
        matchedQuestion: best.answer.question,
        score: Math.round(best.score * 100) / 100,
        status: best.answer.status,
        source: best.answer.source,
        text: v.text,
        variant: v.variant,
        fits: v.fits,
      };
    }
    questions.push({ fieldId: d.id, question: q, maxLength: d.maxLength || 0, suggestion });
    return true;
  };

  for (const { d, c } of classified) {
    if (c.key === SKIP) {
      skipped.push({ fieldId: d.id });
      continue;
    }
    if (!c.key) {
      if (!(isQuestionField(d) && addQuestion(d))) unknown.push({ fieldId: d.id, label: truncate(fieldText(d), 60) });
      continue;
    }

    let key = c.key;
    if (key === 'address.any') key = splitAddress ? 'address.line1' : 'address.full';

    let index = 0;
    if (REPEATING.test(key)) {
      index = counts[key] || 0;
      counts[key] = index + 1;
    }

    const label = labelForKey(key, profile);
    const cands = resolveCandidates(profile, key, index);
    const sensitive = isSensitiveKey(key) || cands.some((x) => x.sensitive);

    if (!cands.length) {
      // e.g. "Tell us about yourself": no saved summary, so treat it as an open question
      if (!((d.kind === 'textarea' || isQuestionField(d)) && addQuestion(d))) {
        missing.push({ fieldId: d.id, key, label });
      }
      continue;
    }

    const base = {
      fieldId: d.id,
      key,
      label,
      pageLabel: truncate(cleanQuestion(fieldText(d)), 50),
      kind: d.kind,
      type: d.type || 'text',
      confidence: c.confidence,
      via: c.via,
      sensitive,
      locked: false,
      warn: '',
      alternatives: [],
    };

    if (sensitive && !includeSensitive) {
      rows.push({ ...base, locked: true, value: null, display: 'Protected', level: levelOf(c.confidence), checked: false });
      continue;
    }

    let row = null;
    if (d.kind === 'file') {
      const alts = cands.map((x) => ({ value: x.value, display: x.label, docId: x.value }));
      row = { ...base, value: alts[0].value, display: alts[0].display, docId: alts[0].docId, alternatives: alts };
    } else if (d.kind === 'select' || d.kind === 'radio') {
      const alts = [];
      for (const x of cands) {
        const i = pickOption(x.value, d.options);
        if (i >= 0 && !alts.some((a) => a.optionIndex === i)) {
          alts.push({ value: d.options[i].value, display: d.options[i].text, optionIndex: i });
        }
      }
      if (!alts.length) {
        missing.push({ fieldId: d.id, key, label, reason: 'No matching choice in this list' });
        continue;
      }
      row = { ...base, value: alts[0].value, display: alts[0].display, optionIndex: alts[0].optionIndex, alternatives: alts };
    } else {
      let confidence = c.confidence;
      let warn = '';
      const alts = [];
      for (const x of cands) {
        let value = x.value;
        let guessed = false;
        if (DATE_KEYS.has(key)) ({ value, guessed } = formatDateValue(value, d));
        if (d.maxLength && value.length > d.maxLength && (key === 'phone' || key === 'emergency.phone')) {
          const stripped = value.replace(/[^\d+]/g, '');
          if (stripped.length <= d.maxLength) value = stripped;
        }
        alts.push({ value, display: x.label || value, guessed });
      }
      const first = alts[0];
      if (first.guessed) {
        confidence = Math.min(confidence, 0.6);
        warn = 'Date format was guessed. Check it before filling.';
      }
      const tooLong = d.maxLength > 0 && first.value.length > d.maxLength;
      row = {
        ...base,
        confidence,
        value: first.value,
        display: first.value,
        warn,
        blocked: tooLong ? `Too long for this field (max ${d.maxLength})` : '',
        alternatives: alts.map(({ value, display }) => ({ value, display })),
      };
    }

    row.level = levelOf(row.confidence);
    row.checked = !row.blocked && (row.level === 'high' || (row.level === 'medium' && !row.warn));
    rows.push(row);
  }

  return {
    rows,
    questions,
    missing,
    unknown,
    skipped,
    stats: { fields: descriptors.length, matched: rows.length, questions: questions.length },
  };
}
