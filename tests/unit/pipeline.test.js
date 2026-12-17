import test from 'node:test';
import assert from 'node:assert/strict';
import { createVault } from '../../src/lib/vault.js';
import { memoryArea } from '../../src/lib/storage.js';
import { createRouter } from '../../src/background/router.js';
import { mergeImport, getActiveProfile } from '../../src/lib/schema.js';

const EXT = 'chrome-extension://abc/';
const extPage = { id: 'abc', url: `${EXT}src/options/options.html` };
const webPage = (tabId = 1) => ({ id: 'abc', url: 'https://jobs.example/apply', tab: { id: tabId } });

function createEnv() {
  const chromeApi = {
    runtime: { id: 'abc', getURL: (p) => EXT + p },
    tabs: { sendMessage: async () => {}, query: async () => [{ id: 1 }], create: async () => {} },
    scripting: { executeScript: async () => {} },
  };
  const vault = createVault({ local: memoryArea(), session: memoryArea(), iterations: 1000 });
  const router = createRouter({ vault, chromeApi });
  const send = (msg, sender = extPage) => router.handle(msg, sender);
  return { send, router };
}

test('pipeline: parseLocal -> mergeImport -> plan -> unlock protected -> answer reuse', async () => {
  const { send } = createEnv();
  await send({ type: 'create', password: 'master-password' });

  const notes = `Ada Lovelace
Email: ada@example.com
Phone: +1 555 234 5678
Address line 1: 12 Analytical St
City: Springfield
State: CA
Postal code: 90210
Country: USA
School: University of London
Degree: Bachelor's
Graduation year: 2012
Work authorization: Yes
LinkedIn: linkedin.com/in/ada`;

  const parsed = await send({ type: 'parseLocal', text: notes });
  assert.equal(parsed.ok, true);

  const { data } = await send({ type: 'getData' });
  const profile = getActiveProfile(data);
  profile.fields.passportNumber = 'P9876543';
  const merged = mergeImport(profile, parsed.imported);
  assert.ok(merged.fields > 0 && merged.items > 0);
  await send({ type: 'save', sections: { profiles: data.profiles } });

  const descriptors = [
    { id: 'f1', kind: 'text', type: 'text', label: 'First name' },
    { id: 'f2', kind: 'text', type: 'text', label: 'Street address' },
    { id: 'f3', kind: 'select', type: 'select', label: 'Country', options: [{ value: '', text: 'Select' }, { value: 'US', text: 'United States' }] },
    { id: 'f4', kind: 'select', type: 'select', label: 'Degree', options: [{ value: 'hs', text: 'High School' }, { value: 'bs', text: "Bachelor's Degree" }] },
    { id: 'f5', kind: 'text', type: 'number', label: 'Graduation year' },
    { id: 'f6', kind: 'radio', type: 'radio', label: 'Are you legally authorized to work?', options: [{ value: 'y', text: 'Yes, authorized' }, { value: 'n', text: 'No' }] },
    { id: 'f7', kind: 'text', type: 'text', label: 'Passport number' },
    { id: 'f8', kind: 'textarea', type: 'textarea', label: 'Why do you want to work here?' },
  ];

  const lockedPlan = await send({ type: 'plan', descriptors, includeSensitive: true }, webPage(1));
  assert.equal(lockedPlan.ok, true);
  assert.equal(lockedPlan.plan.rows.find((r) => r.fieldId === 'f1').value, 'Ada');
  assert.equal(lockedPlan.plan.rows.find((r) => r.fieldId === 'f2').value, '12 Analytical St');
  assert.equal(lockedPlan.plan.rows.find((r) => r.fieldId === 'f3').value, 'US');
  assert.equal(lockedPlan.plan.rows.find((r) => r.fieldId === 'f4').value, 'bs');
  assert.equal(lockedPlan.plan.rows.find((r) => r.fieldId === 'f5').value, '2012');
  assert.equal(lockedPlan.plan.rows.find((r) => r.fieldId === 'f6').optionIndex, 0);
  assert.equal(lockedPlan.plan.rows.find((r) => r.fieldId === 'f7').locked, true);
  assert.equal(lockedPlan.plan.questions.length, 1);

  await send({ type: 'verify', password: 'master-password' }, webPage(1));
  const openPlan = await send({ type: 'plan', descriptors, includeSensitive: true }, webPage(1));
  assert.equal(openPlan.plan.rows.find((r) => r.fieldId === 'f7').value, 'P9876543');

  await send({ type: 'answerSave', question: 'Why do you want to work here?', answer: 'I build reliable engines.', status: 'approved', host: 'jobs.example' }, webPage(1));
  const nextPlan = await send(
    { type: 'plan', descriptors: [{ id: 'q1', kind: 'textarea', type: 'textarea', label: 'Why are you interested in this role?' }] },
    webPage(1),
  );
  assert.equal(nextPlan.plan.questions[0].suggestion.text, 'I build reliable engines.');
  assert.equal(nextPlan.plan.questions[0].suggestion.status, 'approved');
});

test('pipeline: router preserves disabled options, social handles import, and profile switching', async () => {
  const { send } = createEnv();
  await send({ type: 'create', password: 'master-password' });
  const parsed = await send({
    type: 'parseLocal',
    text: 'Grace Hopper\nDOB: 1906-12\nGitHub: @grace\nLinkedIn: in/grace-hopper\nAddress line 1: 10 Navy Way\nState: California',
  });
  const { data } = await send({ type: 'getData' });
  const profile = getActiveProfile(data);
  mergeImport(profile, parsed.imported);
  profile.fields.dateOfBirth = '1906-12';
  const second = { ...structuredClone(profile), id: 'p_work', name: 'Work', fields: { ...profile.fields, firstName: 'Admiral' } };
  await send({ type: 'save', sections: { profiles: [profile, second] } });
  await send({ type: 'setActiveProfile', id: 'p_work' });

  const descriptors = [
    { id: 'f1', kind: 'text', type: 'text', label: 'First name' },
    { id: 'f2', kind: 'text', type: 'text', label: 'GitHub' },
    {
      id: 'f3',
      kind: 'select',
      type: 'select',
      label: 'State',
      options: [
        { value: 'header', text: 'California', disabled: true },
        { value: 'CA', text: 'CA - California', disabled: false },
      ],
    },
    { id: 'f4', kind: 'select', type: 'select', label: 'Year', section: 'Date of birth', options: [{ value: '1906', text: '1906' }] },
  ];
  const res = await send({ type: 'plan', descriptors }, webPage(2));
  assert.equal(res.profile.name, 'Work');
  assert.equal(res.plan.rows.find((r) => r.fieldId === 'f1').value, 'Admiral');
  assert.equal(res.plan.rows.find((r) => r.fieldId === 'f2').value, 'https://github.com/grace');
  assert.equal(res.plan.rows.find((r) => r.fieldId === 'f3').optionIndex, 1);
  assert.equal(res.plan.rows.find((r) => r.fieldId === 'f4').value, '1906');
});
