// Decides what a form field is asking for. Pure text analysis, no AI needed:
// fast, private and predictable. Ambiguous fields get a low confidence so the
// panel leaves them unticked instead of guessing silently.

import { norm } from './util.js';

export const SKIP = 'skip';

const AUTOCOMPLETE = {
  'given-name': 'firstName',
  'additional-name': 'middleName',
  'family-name': 'lastName',
  name: 'fullName',
  nickname: 'preferredName',
  'honorific-prefix': 'namePrefix',
  email: 'email',
  tel: 'phone',
  'tel-national': 'phone',
  'street-address': 'address.any',
  'address-line1': 'address.line1',
  'address-line2': 'address.line2',
  'address-level2': 'address.city',
  'address-level1': 'address.state',
  'postal-code': 'address.postalCode',
  country: 'address.country',
  'country-name': 'address.country',
  bday: 'dateOfBirth',
  'bday-day': 'dob.day',
  'bday-month': 'dob.month',
  'bday-year': 'dob.year',
  sex: 'gender',
  organization: 'exp.company',
  'organization-title': 'exp.title',
  url: 'link.website',
};

const AC_IGNORED = new Set(['on', 'off', 'section', 'shipping', 'billing', 'home', 'work', 'mobile', 'fax', 'pager']);

function autocompleteKey(value) {
  if (!value) return null;
  const toks = String(value).toLowerCase().split(/\s+/).filter(Boolean);
  for (let i = toks.length - 1; i >= 0; i--) {
    const t = toks[i];
    if (AC_IGNORED.has(t) || t.startsWith('section-')) continue;
    return AUTOCOMPLETE[t] || null;
  }
  return null;
}

// Things Pre-Txt must never fill, whatever the label says.
const NEVER = [
  /\b(password|passcode|passphrase|otp|one time|verification code|security code|auth code|cvv|cvc|card number|credit card|debit card|expiry|expiration date|captcha|coupon|promo|discount code|username|user name|login|log in|sign in)\b/,
  /\bpin\b(?! ?code)/,
  /\bsearch\b/,
  /\bcard (holder|number|name)\b/,
  /\biban\b|\bswift\b|\brouting number\b|\baccount number\b|\bsort code\b/,
  /\b(2 ?fa|two factor|mfa|totp|authenticator|security question)\b/,
];
const NEVER_AC = /^(cc-|one-time-code|new-password|current-password|username|transaction-|tel-country-code|tel-area-code|tel-extension|honorific-suffix)/;

const SOCIAL = /linked ?in|git ?hub|twitter|facebook|instagram/;
const BUSINESS = /company|business|organi[sz]ation|employer|school|college|university|institution/;
const NOT_NAME =
  /company|business|organi[sz]ation|employer|user|display|file|project|team|school|college|university|institution|reference|referee|manager|supervisor|emergency|spouse|parent|guardian|beneficiary|bank|card|account|billing|shipping|recipient|holder|domain|street|city|first|last|middle|nick|preferred|surname|family|given|job|pet|product|referral|referred/;

const birthCtx = (d) => /birth|dob/.test(norm(`${d.section || ''} ${d.nearby || ''}`));
const prefixOptions = (d) =>
  d.kind === 'select' && (d.options || []).filter((o) => /^(mr|mrs|ms|miss|mx|dr|prof)\b/i.test(o.text || '')).length >= 2;

// Order matters: earlier rules win ties, so specific rules come before general ones.
const RULES = [
  // documents (file inputs only)
  { key: 'doc.coverLetter', files: true, re: [/cover ?letter/, /motivation letter/] },
  { key: 'doc.resume', files: true, re: [/\bres(u|e)me\b/, /\bcv\b/, /curriculum vitae/] },

  // emergency contact (before ordinary name/phone)
  { key: 'emergency.relationship', re: [/emergency.*relation/, /relation(ship)?.*emergency/, /relationship to (you|applicant)/] },
  { key: 'emergency.phone', re: [/emergency.*(phone|number|mobile|tel)/] },
  { key: 'emergency.name', re: [/emergency.*(name|contact)/], not: [/phone|number|mobile|tel|relation/] },

  // date of birth parts
  { key: 'dob.day', re: [/\b(birth|dob)\b.*\b(day|dd)\b/, /\b(day|dd) of birth/] },
  { key: 'dob.month', re: [/\b(birth|dob)\b.*\b(month|mm)\b/, /\b(month|mm) of birth/] },
  { key: 'dob.year', re: [/\b(birth|dob)\b.*\b(year|yyyy)\b/, /\b(year|yyyy) of birth/] },
  { key: 'dob.day', when: birthCtx, re: [/^(day|dd)$/] },
  { key: 'dob.month', when: birthCtx, re: [/^(month|mm)$/] },
  { key: 'dob.year', when: birthCtx, re: [/^(year|yyyy)$/] },
  { key: 'dateOfBirth', re: [/date of birth/, /\bd ?o ?b\b/, /birth ?(date|day)/, /\bbirthday\b/, /\bbday\b/, /\bborn\b/] },

  // names
  { key: 'namePrefix', re: [/\b(salutation|honorific)\b/, /\bname prefix\b/] },
  { key: 'preferredName', re: [/preferred (first )?name/, /nick ?name/, /\bknown as\b/, /\bgoes by\b/, /what (should|do) we call you/] },
  { key: 'firstName', re: [/\b(first|given|fore) ?names?\b/, /\bf ?name\b/, /^first$/], not: [/company|business|school/] },
  { key: 'middleName', re: [/\bmiddle ?(name|initial|names)?\b/, /\bm ?name\b/, /\badditional names?\b/] },
  { key: 'lastName', re: [/\b(last|family|sur) ?names?\b/, /\bl ?name\b/, /^last$/], not: [/company|business|school/] },
  {
    key: 'fullName',
    re: [/\b(full|legal|complete|your|applicant|candidate|contact) ?name\b/, /^name$/, /^name\b/],
    not: [NOT_NAME],
  },

  // contact
  { key: 'email', re: [/\be ?mail\b/] },
  {
    key: 'phone',
    re: [/\b(phone|telephone|mobile|cell|cellphone|tel|contact number|whats ?app)\b/, /\bphone ?(no|number)\b/],
    not: [/emergency|fax/, /country code|dial code|calling code|area code|extension|\bext\b/],
  },

  // address
  { key: 'address.line2', re: [/address ?(line)? ?(2|two)\b/, /\bapt\b|\bapartment\b|\bsuite\b|\bunit\b|\bflat\b/, /\bstreet ?2\b/], not: [/e ?mail/] },
  {
    key: 'address.line1',
    re: [/address ?(line)? ?(1|one)\b/, /\bstreet( address| name)?\b/, /\bstreet ?1\b/, /\baddr ?1\b/],
    not: [/e ?mail/, /city|state|zip|postal/],
  },
  { key: 'address.city', re: [/\b(city|town|municipality|suburb|locality)\b/], not: [/birth|\bof birth/, /\b(job|work|office|employment) city\b/] },
  { key: 'address.state', re: [/\b(state|province|prefecture|region|county)\b/], not: [/country|birth/] },
  { key: 'address.postalCode', re: [/\b(zip|zipcode|postal|postcode|post code|eircode)\b/, /\bpin ?code\b/] },
  { key: 'address.country', re: [/\bcountry\b/], not: [/code|citizen|birth|origin|nationality/] },
  {
    key: 'address.any',
    re: [/\baddress\b/],
    not: [/e ?mail/, /ip address|web address|url|link/, /city|state|zip|postal|line|street/],
  },

  // links
  { key: 'link.linkedin', re: [/linked ?in/] },
  { key: 'link.github', re: [/git ?hub/] },
  { key: 'link.twitter', re: [/\btwitter\b/, /\bx (handle|profile|account|com)\b/] },
  { key: 'link.portfolio', re: [/portfolio/, /\bbehance\b/, /\bdribbble\b/, /\bkaggle\b/, /\bcodepen\b/] },
  {
    key: 'link.website',
    re: [/\b(website|web site|personal (site|page|url)|homepage|blog|web ?page|url)\b/],
    not: [SOCIAL, /company|employer|organi[sz]ation|business/],
  },

  // education
  { key: 'edu.degree', re: [/\bdegree\b/, /qualification/, /level of education/, /education level/, /highest (level of )?(education|qualification)/] },
  { key: 'edu.field', re: [/\b(major|field of study|discipline|specialization|specialisation|area of study|course of study|concentration)\b/] },
  { key: 'edu.gpa', re: [/\b(gpa|cgpa|grade point|percentage|marks)\b/] },
  { key: 'edu.endDate', re: [/graduation (date|year)/, /year of (graduation|passing|completion)/, /\bgraduation\b/] },
  { key: 'edu.school', re: [/\b(school|university|college|institution|institute|alma mater|academy)\b/], not: [/e ?mail/, /district/] },

  // work experience
  { key: 'exp.title', re: [/\b(job title|current title|position title|designation|current role|current position|role title|professional title|occupation|job role)\b/] },
  { key: 'exp.title', re: [/^(title|position|role)$/], cap: 0.6 },
  {
    key: 'exp.company',
    re: [/\b(company|employer|organi[sz]ation|current employer|most recent employer|business name|workplace)\b/],
    not: [/website|url|address|phone|e ?mail|size|type|industry|school/],
  },
  { key: 'exp.location', re: [/\b(job|work|office|employment) (location|city)\b/] },
  { key: 'exp.description', re: [/\b(job )?(responsibilit|duties|job description|what did you do|roles? and responsibilit)/] },
  { key: 'date.start', re: [/^(start|from|begin|beginning)( date| month| year)?$/, /\b(start|begin) (date|month|year)\b/, /\bstart ?date\b/, /\b(date started|commencement date)\b/] },
  { key: 'date.end', re: [/^(end|to|until)( date| month| year)?$/, /\b(end|finish) (date|month|year)\b/, /\bend ?date\b/, /\b(date ended|completion date)\b/] },

  // about you
  {
    key: 'summary',
    re: [/\b(professional |career |personal )?summary\b/, /\babout (me|you|yourself)\b/, /\bbio\b/, /\bbiography\b/, /\bprofile (summary|description)\b/],
  },
  { key: 'skills', re: [/\bskills?\b/, /\btechnologies\b/, /\btech stack\b/, /\bcompetenc/] },
  { key: 'languages', re: [/\blanguages?\b/], not: [/programming|coding|preferred language|correspondence/] },
  {
    key: 'workAuthorization',
    re: [/(authori[sz]ed|eligible|legally|legal right|permitted) to work/, /work (authori[sz]ation|permit|eligibility)/, /\bright to work\b/],
  },
  { key: 'requiresSponsorship', re: [/sponsorship/, /require.*visa/, /need.*visa/] },
  { key: 'salaryExpectation', re: [/\bsalary\b/, /\bcompensation\b/, /\bctc\b/, /expected (pay|rate)/, /desired (pay|rate)/, /pay expectation/] },
  { key: 'noticePeriod', re: [/notice period/, /\bavailability\b/, /available (to start|from)/, /when can you start/, /earliest start/] },
  { key: 'gender', re: [/\b(gender|sex)\b/], not: [/orientation/] },
  { key: 'pronouns', re: [/pronoun/] },
  { key: 'nationality', re: [/nationality/, /citizenship/, /citizen of/] },

  // protected IDs
  { key: 'id.passport', re: [/passport/] },
  { key: 'id.driversLicense', re: [/drivers? licen[cs]e/, /driving licen[cs]e/] },
  { key: 'id.nationalId', re: [/\bssn\b/, /social security/, /national id/, /national identification/, /identity card/, /id card number/, /\baadhaa?r\b/, /\bnric\b/, /citizen id/] },
  { key: 'id.taxId', re: [/\btax id\b/, /\btaxpayer\b/, /\btin\b/, /\bpan\b/, /\bein\b/, /\bgstin\b/, /tax identification/, /tax number/] },
];

function sourcesOf(d) {
  return [
    ['label', norm(d.label), 0.92],
    ['aria', norm(d.ariaLabel), 0.92],
    ['placeholder', norm(d.placeholder), 0.82],
    ['name', norm(d.name), 0.78],
    ['id', norm(d.idAttr), 0.7],
    ['nearby', norm(d.nearby), 0.5],
  ];
}

function resolveDateKey(base, d) {
  const ctx = norm(`${d.section || ''} ${d.nearby || ''}`);
  const part = base === 'date.start' ? 'startDate' : 'endDate';
  if (/educat|school|universit|college|academic|degree/.test(ctx)) return { key: `edu.${part}`, cap: 1 };
  if (/experience|employ|work|job|career|position|role/.test(ctx)) return { key: `exp.${part}`, cap: 1 };
  return { key: `exp.${part}`, cap: 0.5 }; // unclear which section: leave it unticked
}

function matchCustom(d, custom) {
  const hay = sourcesOf(d).filter(([n]) => n !== 'nearby' && n !== 'id');
  let best = null;
  for (const c of custom || []) {
    const names = [c.name, ...String(c.aliases || '').split(',')].map(norm).filter((n) => n.length >= 2);
    for (const n of names) {
      for (const [src, text, w] of hay) {
        if (!text) continue;
        const exact = text === n;
        const contained = new RegExp(`(^| )${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`).test(text);
        if (exact || contained) {
          const conf = Math.min(0.97, w + (exact ? 0.05 : 0));
          if (!best || conf > best.confidence) best = { key: `custom:${c.id}`, confidence: conf, via: `custom-${src}`, order: -1 };
        }
      }
    }
  }
  return best;
}

export function levelOf(confidence) {
  return confidence >= 0.85 ? 'high' : confidence >= 0.65 ? 'medium' : 'low';
}

// Returns { key, confidence, via } or { key: null }. key === 'skip' means "never fill".
export function classify(d, { custom = [] } = {}) {
  const kind = d.kind || 'text';
  const type = (d.type || 'text').toLowerCase();
  const sources = sourcesOf(d);

  const acTokens = String(d.autocomplete || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (acTokens.some((t) => NEVER_AC.test(t))) return { key: SKIP, confidence: 1, via: 'autocomplete' };
  for (const [name, text] of sources) {
    if (name !== 'nearby' && text && NEVER.some((re) => re.test(text))) return { key: SKIP, confidence: 1, via: name };
  }

  const cands = [];
  const ac = autocompleteKey(d.autocomplete);
  if (ac) cands.push({ key: ac, confidence: 0.98, via: 'autocomplete', order: -2 });

  RULES.forEach((r, order) => {
    if (r.files && kind !== 'file') return;
    if (!r.files && kind === 'file') return;
    if (r.when && !r.when(d)) return;
    let best = 0;
    let hits = 0;
    let via = '';
    for (const [name, text, w] of sources) {
      if (!text) continue;
      if (r.when && name === 'nearby') continue;
      if (r.not && r.not.some((re) => re.test(text))) continue;
      if (r.re.some((re) => re.test(text))) {
        hits++;
        if (w > best) {
          best = w;
          via = name;
        }
      }
    }
    if (!best) return;
    let confidence = Math.min(0.99, best + (hits - 1) * 0.03);
    if (r.cap) confidence = Math.min(confidence, r.cap);
    cands.push({ key: r.key, confidence, via, order });
  });

  if (prefixOptions(d)) {
    const lbl = norm(d.label || d.ariaLabel || '');
    if (!lbl || /^(title|salutation|prefix|honorific|name title)$/.test(lbl)) {
      cands.push({ key: 'namePrefix', confidence: 0.88, via: 'options', order: -1 });
    }
  }

  if (kind === 'text') {
    if (type === 'email') cands.push({ key: 'email', confidence: 0.88, via: 'type', order: 900 });
    else if (type === 'tel') cands.push({ key: 'phone', confidence: 0.88, via: 'type', order: 901 });
    else if (type === 'url') cands.push({ key: 'link.website', confidence: 0.6, via: 'type', order: 902 });
  }

  const custom1 = matchCustom(d, custom);
  if (custom1) cands.push(custom1);

  if (!cands.length) return { key: null, confidence: 0, via: '' };
  cands.sort((a, b) => b.confidence - a.confidence || a.order - b.order);
  let top = cands[0];

  if (top.key === 'date.start' || top.key === 'date.end') {
    const r = resolveDateKey(top.key, d);
    top = { ...top, key: r.key, confidence: Math.min(top.confidence, r.cap) };
  }
  return { key: top.key, confidence: top.confidence, via: top.via };
}

export function isSensitiveKey(key) {
  return typeof key === 'string' && key.startsWith('id.');
}
