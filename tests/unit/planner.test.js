import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, pickOption, formatDateValue, cleanQuestion } from '../../src/lib/planner.js';
import { normalizeProfile } from '../../src/lib/schema.js';
import { findSimilar, pickVariant, upsertAnswer } from '../../src/lib/answers.js';
import { similarity } from '../../src/lib/similarity.js';

const profile = normalizeProfile({
  name: 'Personal',
  fields: {
    namePrefix: 'Ms',
    firstName: 'Ada',
    middleName: 'Augusta',
    lastName: 'Lovelace',
    dateOfBirth: '1990-05-17',
    gender: 'Female',
    nationality: 'British',
    summary: 'Mathematician and writer.',
    workAuthorization: 'Yes',
    passportNumber: 'X1234567',
  },
  emails: [
    { value: 'ada.personal@example.com', label: 'Personal' },
    { value: 'ada@work.example.com', label: 'Work', isDefault: true },
  ],
  phones: [{ value: '+1 (555) 123-4567', label: 'Mobile' }],
  addresses: [
    { label: 'Home', line1: '12 Analytical St', line2: 'Apt 4', city: 'London', state: 'CA', postalCode: '90210', country: 'United States', isDefault: true },
  ],
  links: [
    { kind: 'linkedin', url: 'https://linkedin.com/in/ada' },
    { kind: 'github', url: 'https://github.com/ada' },
    { kind: 'website', url: 'https://ada.dev' },
  ],
  education: [
    { school: 'University of London', degree: "Bachelor's", field: 'Mathematics', startDate: '2008-09', endDate: '2012-06', gpa: '3.9' },
    { school: 'Cambridge', degree: 'Diploma', field: 'Logic', startDate: '2006-09', endDate: '2008-06' },
  ],
  experience: [
    { company: 'Babbage & Co', title: 'Engineer', startDate: '2013-01', endDate: '', current: true, description: 'Built engines.' },
    { company: 'Old Corp', title: 'Analyst', startDate: '2010-01', endDate: '2012-12' },
  ],
  custom: [{ id: 'cu1', name: 'Frequent flyer number', aliases: '', value: 'FF-99' }],
  documents: [{ id: 'doc1', kind: 'resume', name: 'ada-cv.pdf', mime: 'application/pdf', size: 3, data: 'AAAA' }],
});

let n = 0;
const d = (o) => ({ id: `f${++n}`, kind: 'text', type: 'text', ...o });
const rowFor = (plan, id) => plan.rows.find((r) => r.fieldId === id);

test('plan: basic text fields get the right values, default email wins', () => {
  const fields = [d({ label: 'First name' }), d({ label: 'Last name' }), d({ label: 'Email' }), d({ label: 'Phone' }), d({ label: 'Full name' })];
  const plan = buildPlan({ profile, descriptors: fields });
  assert.deepEqual(plan.rows.map((r) => r.value), ['Ada', 'Lovelace', 'ada@work.example.com', '+1 (555) 123-4567', 'Ada Lovelace']);
  assert.ok(plan.rows.every((r) => r.checked && r.level === 'high'));
  const email = plan.rows[2];
  assert.equal(email.alternatives.length, 2);
  assert.match(email.alternatives[1].display, /Personal/);
});

test('plan: rows keep the label the page uses, so look-alike rows can be told apart', () => {
  const plan = buildPlan({ profile, descriptors: [d({ label: 'Email address' }), d({ label: 'Confirm email *' })] });
  assert.deepEqual(plan.rows.map((r) => r.pageLabel), ['Email address', 'Confirm email']);
  assert.deepEqual(plan.rows.map((r) => r.label), ['Email', 'Email']);
});

test('plan: separate city/zip means "Address" is just the street; alone it is the full address', () => {
  const split = buildPlan({ profile, descriptors: [d({ label: 'Address' }), d({ label: 'City' }), d({ label: 'ZIP' })] });
  assert.equal(split.rows[0].value, '12 Analytical St');
  assert.equal(split.rows[1].value, 'London');
  const alone = buildPlan({ profile, descriptors: [d({ label: 'Address' })] });
  assert.equal(alone.rows[0].value, '12 Analytical St, Apt 4, London, CA 90210, United States');
});

test('plan: select and radio fields choose a matching option', () => {
  const country = d({
    kind: 'select',
    type: 'select',
    label: 'Country',
    options: [{ value: '', text: 'Select a country' }, { value: 'GB', text: 'United Kingdom' }, { value: 'US', text: 'United States of America' }],
  });
  const state = d({
    kind: 'select',
    type: 'select',
    label: 'State',
    options: [{ value: '', text: '--' }, { value: 'AZ', text: 'Arizona' }, { value: 'CA', text: 'California' }],
  });
  const gender = d({
    kind: 'radio',
    type: 'radio',
    label: 'Gender',
    options: [{ value: 'm', text: 'Male' }, { value: 'f', text: 'Female' }, { value: 'x', text: 'Prefer not to say' }],
  });
  const auth = d({
    kind: 'radio',
    type: 'radio',
    label: 'Are you legally authorized to work in the US?',
    options: [{ value: 'true', text: 'Yes' }, { value: 'false', text: 'No' }],
  });
  const title = d({
    kind: 'select',
    type: 'select',
    label: 'Title',
    options: [{ value: '', text: 'Select' }, { value: 'mr', text: 'Mr.' }, { value: 'ms', text: 'Ms.' }],
  });
  const plan = buildPlan({ profile, descriptors: [country, state, gender, auth, title] });
  assert.equal(rowFor(plan, country.id).value, 'US');
  assert.equal(rowFor(plan, state.id).value, 'CA');
  assert.equal(rowFor(plan, gender.id).optionIndex, 1);
  assert.equal(rowFor(plan, auth.id).optionIndex, 0);
  assert.equal(rowFor(plan, title.id).value, 'ms');
});

test('plan: a select with no matching option is reported as missing, not guessed', () => {
  const sel = d({ kind: 'select', type: 'select', label: 'Country', options: [{ value: 'FR', text: 'France' }, { value: 'DE', text: 'Germany' }] });
  const plan = buildPlan({ profile, descriptors: [sel] });
  assert.equal(plan.rows.length, 0);
  assert.equal(plan.missing[0].fieldId, sel.id);
});

test('pickOption: aliases, numbers, months, states', () => {
  const months = ['January', 'February', 'March', 'April', 'May'].map((t, i) => ({ value: String(i + 1), text: t }));
  assert.equal(pickOption('03', months), 2);
  assert.equal(pickOption('May', months), 4);
  assert.equal(pickOption('USA', [{ value: '1', text: 'Canada' }, { value: '2', text: 'United States' }]), 1);
  assert.equal(pickOption('NY', [{ value: 'NJ', text: 'New Jersey' }, { value: 'NY', text: 'New York' }]), 1);
  assert.equal(pickOption('new york', [{ value: '1', text: 'New Jersey' }, { value: '2', text: 'New York' }]), 1);
  assert.equal(pickOption('India', [{ value: 'IN', text: 'Indiana' }]), -1); // no sloppy substring match
  assert.equal(pickOption('Yes', [{ value: '0', text: 'No, I am not authorized' }, { value: '1', text: 'Yes, I am legally authorized' }]), 1);
  assert.equal(pickOption("Bachelor's", [{ value: 'hs', text: 'High School' }, { value: 'bs', text: "Bachelor's Degree" }]), 1);
  assert.equal(pickOption('ON', [{ value: 'QC', text: 'Quebec' }, { value: 'ON', text: 'Ontario' }]), 1);
  assert.equal(pickOption('USA', [{ value: '1', text: 'United Kingdom (+44)' }, { value: '2', text: 'United States (+1)' }]), 1);
  assert.equal(pickOption('California', [{ value: 'header', text: 'California', disabled: true }, { value: 'CA', text: 'CA - California' }]), 1);
  assert.equal(pickOption('', months), -1);
  assert.equal(pickOption('Yes', [{ value: '', text: 'Select' }]), -1);
});

test('plan: repeated education and employer blocks use entries in order', () => {
  const fields = [
    d({ label: 'School' }), d({ label: 'Degree' }),
    d({ label: 'School' }), d({ label: 'Degree' }),
    d({ label: 'School' }), // a third block, but only two schools saved
  ];
  const plan = buildPlan({ profile, descriptors: fields });
  assert.deepEqual(plan.rows.map((r) => r.value), ['University of London', "Bachelor's", 'Cambridge', 'Diploma']);
  assert.equal(plan.missing.length, 1);
});

test('plan: current job has no end date', () => {
  const company = d({ label: 'Employer', section: 'Work experience' });
  const end = d({ label: 'End date', section: 'Work experience' });
  const plan = buildPlan({ profile, descriptors: [company, end] });
  assert.equal(plan.rows.length, 1);
  assert.equal(plan.rows[0].value, 'Babbage & Co');
  assert.equal(plan.missing[0].fieldId, end.id);
});

test('plan: protected fields are locked until sensitive access is granted', () => {
  const pass = d({ label: 'Passport number' });
  const locked = buildPlan({ profile, descriptors: [pass] });
  assert.equal(locked.rows[0].locked, true);
  assert.equal(locked.rows[0].value, null);
  assert.equal(locked.rows[0].checked, false);
  assert.ok(!JSON.stringify(locked).includes('X1234567'), 'the value must not leak while locked');
  const open = buildPlan({ profile, descriptors: [pass], includeSensitive: true });
  assert.equal(open.rows[0].value, 'X1234567');
  assert.equal(open.rows[0].locked, false);
});

test('plan: custom fields are matched and filled', () => {
  const plan = buildPlan({ profile, descriptors: [d({ label: 'Frequent flyer number' })] });
  assert.equal(plan.rows[0].value, 'FF-99');
  assert.equal(plan.rows[0].label, 'Frequent flyer number');
});

test('plan: file inputs use the matching document', () => {
  const plan = buildPlan({ profile, descriptors: [d({ kind: 'file', type: 'file', label: 'Resume' }), d({ kind: 'file', type: 'file', label: 'Cover letter' })] });
  assert.equal(plan.rows.length, 1);
  assert.equal(plan.rows[0].docId, 'doc1');
  assert.equal(plan.missing.length, 1); // no cover letter saved
});

test('plan: dates follow the field type and the visible format hint', () => {
  assert.equal(formatDateValue('1990-05-17', { type: 'date' }).value, '1990-05-17');
  assert.equal(formatDateValue('2012-06', { type: 'month' }).value, '2012-06');
  assert.equal(formatDateValue('2012-06', { type: 'date' }).guessed, true);
  assert.equal(formatDateValue('1990-05-17', { type: 'text', placeholder: 'MM/DD/YYYY' }).value, '05/17/1990');
  assert.equal(formatDateValue('1990-05-17', { type: 'text', placeholder: 'DD/MM/YYYY' }).value, '17/05/1990');
  assert.equal(formatDateValue('1990-05-17', { type: 'text', placeholder: 'dd-mm-yyyy' }).value, '17-05-1990');
  assert.equal(formatDateValue('1990-05-17', { type: 'text', label: 'Date (YYYY-MM-DD)' }).value, '1990-05-17');
  assert.equal(formatDateValue('2012-06', { type: 'text', placeholder: 'MM/YYYY' }).value, '06/2012');
  assert.equal(formatDateValue('2012-06', { type: 'text', placeholder: 'MM/YY' }).value, '06/12');
  assert.equal(formatDateValue('2012-06', { type: 'text', placeholder: 'YYYY/MM' }).value, '2012/06');
  assert.equal(formatDateValue('2012-06', { type: 'number', label: 'Graduation' }).value, '2012');
  assert.equal(formatDateValue('2012-06', { type: 'text', label: 'Graduation year (YYYY)' }).value, '2012');
  const guessed = formatDateValue('1990-05-17', { type: 'text', label: 'Date of birth' });
  assert.equal(guessed.guessed, true);

  const plan = buildPlan({ profile, descriptors: [d({ label: 'Date of birth' })] });
  assert.equal(plan.rows[0].checked, false, 'a guessed date format must not be pre-ticked');
  assert.match(plan.rows[0].warn, /format/i);
});

test('plan: date-of-birth split into day / month / year selects', () => {
  const day = d({ kind: 'select', type: 'select', label: 'Day', section: 'Date of birth', options: Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), text: String(i + 1) })) });
  const month = d({ kind: 'select', type: 'select', label: 'Month', section: 'Date of birth', options: ['January', 'February', 'March', 'April', 'May', 'June'].map((t, i) => ({ value: String(i + 1), text: t })) });
  const year = d({ kind: 'select', type: 'select', label: 'Year', section: 'Date of birth', options: [{ value: '1989', text: '1989' }, { value: '1990', text: '1990' }] });
  const plan = buildPlan({ profile, descriptors: [day, month, year] });
  assert.equal(rowFor(plan, day.id).display, '17');
  assert.equal(rowFor(plan, month.id).display, 'May');
  assert.equal(rowFor(plan, year.id).display, '1990');

  const partial = normalizeProfile({ fields: { dateOfBirth: '1990-05' } });
  const p2 = buildPlan({ profile: partial, descriptors: [day, month, year] });
  assert.equal(rowFor(p2, month.id).display, 'May');
  assert.equal(rowFor(p2, year.id).display, '1990');
  assert.equal(p2.missing[0].fieldId, day.id);
});

test('plan: maxlength - phones fall back to digits, other values are blocked', () => {
  const phone = d({ label: 'Phone', maxLength: 12 });
  const first = d({ label: 'First name', maxLength: 2 });
  const plan = buildPlan({ profile, descriptors: [phone, first] });
  assert.equal(rowFor(plan, phone.id).value, '+15551234567');
  assert.ok(rowFor(plan, first.id).blocked);
  assert.equal(rowFor(plan, first.id).checked, false);
});

test('plan: never-fill fields are skipped; unknown ones are only listed', () => {
  const plan = buildPlan({ profile, descriptors: [d({ type: 'password', label: 'Password' }), d({ label: 'Card number' }), d({ label: 'Referral code' })] });
  assert.equal(plan.rows.length, 0);
  assert.equal(plan.skipped.length, 2);
  assert.equal(plan.unknown.length, 1);
});

test('plan: open questions become question rows, with saved-answer suggestions', () => {
  const answers = [
    { id: 'a1', question: 'Why do you want to work here?', answer: 'Because I like engines.', shortAnswer: 'I like engines.', status: 'approved', source: 'ai', updatedAt: 1 },
  ];
  const q1 = d({ kind: 'textarea', type: 'textarea', label: 'Why are you interested in this role? *' });
  const q2 = d({ kind: 'textarea', type: 'textarea', label: 'Describe a time you led a team', maxLength: 500 });
  const q3 = d({ kind: 'textarea', type: 'textarea', label: 'Tell us about yourself' }); // has a saved summary, so it is not a question
  const plan = buildPlan({ profile, descriptors: [q1, q2, q3], answers });
  assert.equal(plan.questions.length, 2);
  assert.equal(plan.questions[0].question, 'Why are you interested in this role?');
  assert.equal(plan.questions[0].suggestion.answerId, 'a1');
  assert.equal(plan.questions[0].suggestion.status, 'approved');
  assert.equal(plan.questions[1].suggestion, null);
  assert.equal(rowFor(plan, q3.id).value, 'Mathematician and writer.');
});

test('plan: a summary-like textarea with no saved summary falls back to a question', () => {
  const bare = normalizeProfile({ fields: { firstName: 'X' } });
  const plan = buildPlan({ profile: bare, descriptors: [d({ kind: 'textarea', type: 'textarea', label: 'Tell us about yourself' })] });
  assert.equal(plan.questions.length, 1);
});

test('plan: long text input labels count as questions; search-like short labels do not', () => {
  const plan = buildPlan({ profile, descriptors: [d({ label: 'What is the biggest challenge you have solved?' }), d({ label: 'Nickname for badge' })] });
  assert.equal(plan.questions.length, 1);
  assert.equal(plan.rows.length, 0);
  assert.equal(plan.missing[0].key, 'preferredName'); // recognised, but nothing saved for it
});

test('cleanQuestion strips decorations', () => {
  assert.equal(cleanQuestion('  Why us? (optional) * '), 'Why us?');
});

test('answers: similar wording is found, different topics are not', () => {
  const pairs = [
    ['Tell us about yourself', 'Briefly introduce yourself', true],
    ['Why do you want to work here?', 'Why are you interested in this role?', true],
    ['What is your greatest strength?', 'What are your strengths?', true],
    ['What is your greatest strength?', 'What is your greatest weakness?', false],
    ['Why do you want to work here?', 'What is your expected salary?', false],
    ['Describe a challenge you overcame', 'Tell us about a difficult problem you solved', true],
    ['How did you hear about us?', 'Why do you want to work here?', false],
    ['Tell us about a project you built', 'Describe a project you designed', true],
    ['Describe your leadership experience', 'Tell us how you managed or mentored a team', true],
    ['How do you support diversity and inclusion?', 'How do you foster an inclusive and diverse team?', true],
    ['When is your earliest availability to start?', 'What is your notice period to start?', true],
  ];
  for (const [a, b, same] of pairs) {
    const s = similarity(a, b);
    assert.equal(s >= 0.55, same, `${a} / ${b} -> ${s.toFixed(2)}`);
  }
});

test('answers: findSimilar ranks approved above draft on equal score; blank answers are ignored', () => {
  const bank = [
    { id: '1', question: 'Why do you want this job?', answer: 'draft text', status: 'draft', updatedAt: 5 },
    { id: '2', question: 'Why do you want this job?', answer: 'approved text', status: 'approved', updatedAt: 1 },
    { id: '3', question: 'Why do you want this job?', answer: '   ', status: 'approved', updatedAt: 9 },
    null,
    { id: '4', question: 'Why do you want this job?' },
  ];
  const r = findSimilar(bank, 'Why do you want this job?');
  assert.deepEqual(r.map((x) => x.answer.id), ['2', '1']);
  assert.deepEqual(findSimilar(bank, '   '), []);
  assert.deepEqual(findSimilar(null, 'Why?'), []);
});

test('answers: pickVariant uses the short version for small boxes', () => {
  const e = { answer: 'a'.repeat(300), shortAnswer: 'b'.repeat(80) };
  assert.equal(pickVariant(e, 0).variant, 'full');
  assert.equal(pickVariant(e, 500).variant, 'full');
  assert.deepEqual([pickVariant(e, 100).variant, pickVariant(e, 100).fits], ['short', true]);
  assert.equal(pickVariant(e, 50).fits, false);
  assert.equal(pickVariant({ answer: 'x'.repeat(300) }, 100).fits, false);
});

test('answers: upsert merges same question and keeps history', () => {
  const draft = { answers: [] };
  const a = upsertAnswer(draft, { question: 'Why us?', answer: 'v1', source: 'ai', tags: ['Work', ' work ', ''] });
  assert.equal(a.status, 'draft');
  assert.deepEqual(a.tags, ['Work']);
  const b = upsertAnswer(draft, { question: '  why us? ', answer: 'v2', status: 'approved' });
  assert.equal(draft.answers.length, 1);
  assert.equal(b.status, 'approved');
  assert.equal(b.history.length, 1);
  assert.equal(b.history[0].answer, 'v1');
  upsertAnswer(draft, { question: 'why us?', answer: 'v2' });
  assert.equal(b.history.length, 1);
  assert.throws(() => upsertAnswer(draft, { question: ' ', answer: 'x' }));
});
