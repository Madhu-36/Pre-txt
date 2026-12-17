import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../../src/lib/crypto.js';
import { createVault, VaultError } from '../../src/lib/vault.js';
import { memoryArea } from '../../src/lib/storage.js';
import {
  emptyVaultData,
  normalizeVaultData,
  normalizeProfile,
  sanitizeImport,
  mergeImport,
  emptyProfile,
} from '../../src/lib/schema.js';

const ITER = 1000; // fast for tests; real vaults use 600,000

function newVault(opts = {}) {
  const local = memoryArea();
  const session = memoryArea();
  const vault = createVault({ local, session, iterations: ITER, ...opts });
  return { vault, local, session };
}

test('crypto: round trip, wrong password, tampering', async () => {
  const { env } = await C.createEnvelope('correct horse', { a: 1, b: 'héllo ✓' }, ITER);
  const { data } = await C.openEnvelope('correct horse', env);
  assert.deepEqual(data, { a: 1, b: 'héllo ✓' });
  await assert.rejects(() => C.openEnvelope('wrong password', env), { code: 'wrong-password' });
  const tampered = { ...env, ct: env.ct.slice(0, -4) + 'AAAA' };
  await assert.rejects(() => C.openEnvelope('correct horse', tampered), { code: 'wrong-password' });
  assert.equal(C.isEnvelope(env), true);
  assert.equal(C.isEnvelope({ ...env, kdf: 'plain' }), false);
  assert.equal(C.isEnvelope({ ...env, salt: '' }), false);
  assert.equal(C.isEnvelope({ ...env, iv: '' }), false);
  assert.equal(C.isEnvelope({ ...env, ct: '' }), false);
  assert.equal(C.isEnvelope({ ...env, iter: 1e12 }), false);
  assert.equal(C.isEnvelope(null), false);
});

test('crypto: two encryptions of the same data differ (fresh IV and salt)', async () => {
  const a = await C.createEnvelope('password1', { x: 1 }, ITER);
  const b = await C.createEnvelope('password1', { x: 1 }, ITER);
  assert.notEqual(a.env.ct, b.env.ct);
  assert.notEqual(a.env.salt, b.env.salt);
});

test('crypto: large payloads survive base64 chunking', async () => {
  const big = 'x'.repeat(3_000_000);
  const { env } = await C.createEnvelope('password1', { big }, ITER);
  const { data } = await C.openEnvelope('password1', env);
  assert.equal(data.big.length, big.length);
});

test('crypto: b64ToBytes accepts URL-safe and whitespace-wrapped base64', () => {
  const bytes = new Uint8Array([251, 255, 191, 0, 1, 2]);
  const std = C.bytesToB64(bytes);
  const urlSafe = std.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.deepEqual(C.b64ToBytes(` ${urlSafe.slice(0, 4)}\n${urlSafe.slice(4)} `), bytes);
});

test('vault: create, lock, unlock; stored data is not plaintext', async () => {
  const { vault, local } = newVault();
  assert.equal(await vault.exists(), false);
  await vault.create('master-password');
  assert.equal(await vault.isUnlocked(), true);
  await vault.update((d) => {
    d.profiles[0].fields.firstName = 'Ada';
  });
  const stored = JSON.stringify(await local.get('pretxt.vault'));
  assert.ok(!stored.includes('Ada'));

  await vault.lock();
  assert.equal(await vault.isUnlocked(), false);
  await assert.rejects(() => vault.read(), { code: 'locked' });
  await assert.rejects(() => vault.unlock(null), { code: 'wrong-password' });
  await assert.rejects(() => vault.unlock(''), { code: 'wrong-password' });
  await assert.rejects(() => vault.unlock('nope-nope-nope'), { code: 'wrong-password' });
  await vault.unlock('master-password');
  assert.equal((await vault.read()).profiles[0].fields.firstName, 'Ada');
});

test('vault: weak password and duplicate creation are refused', async () => {
  const { vault } = newVault();
  await assert.rejects(() => vault.create('short'), { code: 'weak-password' });
  await assert.rejects(() => vault.create('        '), { code: 'weak-password' });
  await vault.create('long-enough-password');
  await assert.rejects(() => vault.create('another-long-one'), { code: 'exists' });
});

test('vault: survives a service-worker restart (new vault object, same storage)', async () => {
  const { vault, local, session } = newVault();
  await vault.create('master-password');
  await vault.update((d) => {
    d.profiles[0].fields.firstName = 'Grace';
  });
  const revived = createVault({ local, session, iterations: ITER });
  assert.equal(await revived.isUnlocked(), true);
  assert.equal((await revived.read()).profiles[0].fields.firstName, 'Grace');
});

test('vault: auto-lock after inactivity, and 0 means never', async () => {
  let t = 1_000_000;
  const { vault } = newVault({ now: () => t });
  await vault.create('master-password');
  await vault.update((d) => {
    d.settings.autoLockMinutes = 5;
  });
  t += 4 * 60_000;
  assert.equal(await vault.isUnlocked(), true);
  t += 6 * 60_000; // 10 minutes since last access
  assert.equal(await vault.isUnlocked(), false);

  await vault.unlock('master-password');
  await vault.update((d) => {
    d.settings.autoLockMinutes = 0;
  });
  t += 100 * 60_000;
  assert.equal(await vault.isUnlocked(), true);
});

test('vault: peek never counts as activity', async () => {
  let t = 1_000_000;
  const { vault } = newVault({ now: () => t });
  await vault.create('master-password');
  await vault.update((d) => {
    d.settings.autoLockMinutes = 5;
  });
  t += 4 * 60_000;
  assert.ok(await vault.peek());
  t += 2 * 60_000; // peek did not refresh the timer, so 6 minutes have passed
  assert.equal(await vault.peek(), null);
});

test('vault: concurrent updates are serialized and none are lost', async () => {
  const { vault } = newVault();
  await vault.create('master-password');
  await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      vault.update((d) => {
        d.answers.push({ question: `Q${i}`, answer: 'a' });
      }),
    ),
  );
  assert.equal((await vault.read()).answers.length, 12);
});

test('vault: change password re-keys; old password stops working', async () => {
  const { vault } = newVault();
  await vault.create('old-password-1');
  await vault.update((d) => {
    d.profiles[0].fields.firstName = 'Linus';
  });
  await assert.rejects(() => vault.changePassword('not-the-old-one', 'new-password-1'), { code: 'wrong-password' });
  await vault.changePassword('old-password-1', 'new-password-1');
  await vault.lock();
  await assert.rejects(() => vault.unlock('old-password-1'), { code: 'wrong-password' });
  await vault.unlock('new-password-1');
  assert.equal((await vault.read()).profiles[0].fields.firstName, 'Linus');
});

test('vault: verify does not change lock state; backup export/import round-trips', async () => {
  const a = newVault();
  await a.vault.create('master-password');
  await a.vault.update((d) => {
    d.profiles[0].fields.firstName = 'Margaret';
  });
  assert.equal(await a.vault.verify('master-password'), true);
  assert.equal(await a.vault.verify('wrong'), false);

  const env = await a.vault.exportEnvelope();
  const b = newVault();
  await assert.rejects(() => b.vault.importEnvelope({ junk: true }, 'x'), { code: 'bad-backup' });
  await assert.rejects(() => b.vault.importEnvelope(env, 'wrong-password'), { code: 'wrong-password' });
  await b.vault.importEnvelope(env, 'master-password');
  assert.equal((await b.vault.read()).profiles[0].fields.firstName, 'Margaret');
});

test('vault: erase removes everything', async () => {
  const { vault } = newVault();
  await vault.create('master-password');
  await vault.erase();
  assert.equal(await vault.exists(), false);
  assert.equal(await vault.isUnlocked(), false);
});

test('schema: normalizeVaultData repairs bad input', () => {
  const d = normalizeVaultData({
    profiles: [{ name: '  ', fields: { firstName: 5, lastName: 'Lovelace' }, emails: [{ value: 'a@b.co' }, 'junk', { value: 'c@d.co', isDefault: true }] }],
    activeProfileId: 'does-not-exist',
    settings: { autoLockMinutes: 'abc', siteRules: { 'WWW.Example.com': 'auto', 'bad.com': 'sometimes' } },
    answers: [{ question: '', answer: 'x' }, { question: 'Why?', answer: 'Because', status: 'approved' }],
  });
  assert.equal(d.profiles.length, 1);
  assert.equal(d.profiles[0].name, 'Personal');
  assert.equal(d.profiles[0].fields.lastName, 'Lovelace');
  assert.equal(d.profiles[0].fields.firstName, undefined); // number is not a string
  assert.equal(d.activeProfileId, d.profiles[0].id);
  assert.equal(d.settings.autoLockMinutes, 60);
  assert.deepEqual(d.settings.siteRules, { 'example.com': 'auto' });
  assert.equal(d.answers.length, 1);
  // exactly one default email, and it is the one marked default
  const emails = d.profiles[0].emails;
  assert.equal(emails.filter((e) => e.isDefault).length, 1);
  assert.equal(emails.find((e) => e.isDefault).value, 'c@d.co');
});

test('schema: sanitizeImport whitelists keys and drops junk', () => {
  const imp = sanitizeImport({
    fields: { firstName: ' Ada ', evil: 'x', skills: ['js', 'py'] },
    emails: [{ value: 'ada@x.org', label: 'Work', hack: 1 }, { value: '' }],
    links: [{ kind: 'nonsense', url: 'https://x.org' }],
    experience: [{ company: 'Acme', title: 'Eng', current: 'yes' }],
    __proto__: { polluted: true },
  });
  assert.equal(imp.fields.firstName, 'Ada');
  assert.equal(imp.fields.evil, undefined);
  assert.equal(imp.fields.skills, 'js, py');
  assert.equal(imp.emails.length, 1);
  assert.equal(imp.emails[0].hack, undefined);
  assert.equal(imp.links[0].kind, 'other');
  assert.equal(imp.experience[0].current, false); // only a real boolean true counts
  assert.equal({}.polluted, undefined);
});

test('schema: mergeImport adds without duplicating or overwriting', () => {
  const p = normalizeProfile({
    fields: { firstName: 'Ada' },
    emails: [{ value: 'ada@x.org', isDefault: true }],
    phones: [{ value: '+1 (555) 123-4567' }],
  });
  const imp = sanitizeImport({
    fields: { firstName: 'Augusta', lastName: 'Lovelace' },
    emails: [{ value: 'ADA@x.org' }, { value: 'other@x.org' }],
    phones: [{ value: '555-123-4567' }, { value: '+44 20 7946 0958' }],
  });
  const s = mergeImport(p, imp);
  assert.equal(p.fields.firstName, 'Ada'); // kept
  assert.equal(p.fields.lastName, 'Lovelace'); // added
  assert.equal(p.emails.length, 2);
  assert.equal(p.phones.length, 2);
  assert.equal(s.items, 2);
  mergeImport(p, imp, { overwrite: true });
  assert.equal(p.fields.firstName, 'Augusta');

  const empty = emptyProfile('X');
  mergeImport(empty, imp);
  assert.equal(empty.emails[0].isDefault, true); // first imported item becomes the default
});

test('schema: mergeImport completes a matching entry instead of adding a second one', () => {
  const p = normalizeProfile({
    education: [{ school: 'Yale University', degree: '', field: '' }],
    experience: [{ company: 'US Navy', title: 'Officer', startDate: '1943-12', description: 'Kept' }],
  });
  const imp = sanitizeImport({
    education: [{ school: 'yale university', degree: 'PhD', field: 'Mathematics' }],
    experience: [{ company: 'US Navy', title: 'Officer', startDate: '1943-12', endDate: '1986-08', description: 'New text' }, { company: 'Harvard', title: 'Researcher' }],
  });
  const s = mergeImport(p, imp);
  assert.equal(p.education.length, 1);
  assert.deepEqual([p.education[0].degree, p.education[0].field], ['PhD', 'Mathematics']);
  assert.equal(p.experience.length, 2);
  assert.equal(p.experience[0].endDate, '1986-08'); // gap filled
  assert.equal(p.experience[0].description, 'Kept'); // existing text is not replaced...
  assert.ok(s.fields >= 3);
  mergeImport(p, imp, { overwrite: true });
  assert.equal(p.experience[0].description, 'New text'); // ...unless asked
});

test('schema: every list section has a singular name for the UI', async () => {
  const { LIST_SECTIONS } = await import('../../src/lib/schema.js');
  assert.ok(LIST_SECTIONS.length >= 6);
  for (const s of LIST_SECTIONS) assert.ok(s.singular && !/s$/.test(s.singular.replace(/ss$/, '')), s.id);
});

test('emptyVaultData is already normalized', () => {
  const d = emptyVaultData();
  assert.deepEqual(normalizeVaultData(d).settings, d.settings);
  assert.ok(VaultError);
});

test('schema: duplicate IDs are regenerated and document sizes are clamped', () => {
  const p = normalizeProfile({
    custom: [{ id: 'dup', name: 'A', aliases: ' one , , TWO , ', value: '1' }, { id: 'dup', name: 'B', value: '2' }],
    documents: [
      { id: 'd1', name: 'cv.pdf', size: -50, data: 'AA==' },
      { id: 'd1', name: 'cl.pdf', size: Number.POSITIVE_INFINITY, data: 'BB==' },
    ],
  });
  assert.notEqual(p.custom[0].id, p.custom[1].id);
  assert.equal(p.custom[0].aliases, 'one, TWO');
  assert.notEqual(p.documents[0].id, p.documents[1].id);
  assert.equal(p.documents[0].size, 0);
  assert.equal(p.documents[1].size, 0);

  const d = normalizeVaultData({
    answers: [{ question: 'Q', answer: 'A', tags: ['Leadership', ' leadership ', '', 'Team'], createdAt: -10 }],
  });
  assert.deepEqual(d.answers[0].tags, ['Leadership', 'Team']);
  assert.ok(d.answers[0].createdAt > 0);
});
