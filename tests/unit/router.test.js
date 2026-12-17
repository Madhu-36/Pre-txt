import test from 'node:test';
import assert from 'node:assert/strict';
import { createRouter } from '../../src/background/router.js';
import { createVault } from '../../src/lib/vault.js';
import { memoryArea } from '../../src/lib/storage.js';

const EXT = 'chrome-extension://abc/';
const extPage = { id: 'abc', url: `${EXT}src/options/options.html` };
const popup = { id: 'abc', url: `${EXT}src/popup/popup.html` };
const webPage = (tabId = 1) => ({ id: 'abc', url: 'https://evil.example/form', tab: { id: tabId } });
const foreign = { id: 'other-extension', url: `${EXT}x.html` };

function setup() {
  let t = 1_000_000;
  const calls = { sendMessage: [], executeScript: [], create: [] };
  const chromeApi = {
    runtime: { id: 'abc', getURL: (p) => EXT + p },
    tabs: {
      sendMessage: async (...a) => {
        calls.sendMessage.push(a);
        if (chromeApi.failFirstSend && calls.sendMessage.length === 1) throw new Error('Receiving end does not exist');
      },
      query: async () => [{ id: 7 }],
      create: async (o) => calls.create.push(o),
    },
    scripting: { executeScript: async (o) => calls.executeScript.push(o) },
  };
  const vault = createVault({ local: memoryArea(), session: memoryArea(), iterations: 1000, now: () => t });
  const router = createRouter({ vault, chromeApi, now: () => t });
  const send = (msg, sender = extPage) => router.handle(msg, sender);
  return { router, send, vault, chromeApi, calls, advance: (ms) => (t += ms) };
}

async function ready(s) {
  await s.send({ type: 'create', password: 'master-password' });
  await s.send({
    type: 'save',
    sections: {
      profiles: [
        {
          id: 'p1',
          name: 'Personal',
          fields: { firstName: 'Ada', lastName: 'Lovelace', passportNumber: 'X1234567' },
          emails: [{ value: 'ada@example.com', isDefault: true }],
          documents: [{ id: 'doc1', kind: 'resume', name: 'cv.pdf', mime: 'application/pdf', size: 3, data: 'AAAA' }],
        },
      ],
      activeProfileId: 'p1',
    },
  });
}

const field = (o) => ({ id: 'f1', kind: 'text', type: 'text', ...o });

test('router: unknown messages are ignored, not answered', async () => {
  const s = setup();
  assert.equal(await s.send({ type: 'pretxt:open' }), null);
  assert.equal(s.router.has({ type: 'status' }), true);
  assert.equal(s.router.has({ type: 'nope' }), false);
  assert.equal(s.router.has(null), false);
});

test('router: web pages cannot reach vault-management handlers, extension pages can', async () => {
  const s = setup();
  await ready(s);
  for (const type of ['create', 'lock', 'getData', 'save', 'setActiveProfile', 'changePassword', 'exportBackup', 'importBackup', 'erase', 'aiAsk', 'aiParse', 'aiTest', 'parseLocal', 'fillActiveTab']) {
    const r = await s.send({ type }, webPage());
    assert.equal(r.code, 'forbidden', `${type} must be refused for web pages`);
  }
  const foreignRes = await s.send({ type: 'getData' }, foreign);
  assert.equal(foreignRes.code, 'forbidden', 'another extension is refused');
  assert.equal((await s.send({ type: 'getData' }, popup)).ok, true);
  // the vault is intact after all the refused calls
  assert.equal((await s.send({ type: 'status' }, webPage())).unlocked, true);
});

test('router: status reveals nothing while locked; unlock works and wrong password is a clean error', async () => {
  const s = setup();
  assert.deepEqual(await s.send({ type: 'status' }, webPage()), { ok: true, exists: false, unlocked: false });
  await ready(s);
  await s.send({ type: 'lock' });
  const locked = await s.send({ type: 'status' }, webPage());
  assert.deepEqual(locked, { ok: true, exists: true, unlocked: false });
  const bad = await s.send({ type: 'unlock', password: 'wrong-password' }, webPage());
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'wrong-password');
  const good = await s.send({ type: 'unlock', password: 'master-password' }, webPage());
  assert.equal(good.ok, true);
  assert.equal(good.profiles[0].name, 'Personal');
});

test('router: locked vault refuses plan/doc/answer requests with a locked code', async () => {
  const s = setup();
  await ready(s);
  await s.send({ type: 'lock' });
  for (const msg of [{ type: 'plan', descriptors: [] }, { type: 'doc', id: 'doc1' }, { type: 'answerSave', question: 'q', answer: 'a' }, { type: 'aiAnswer', question: 'q' }]) {
    assert.equal((await s.send(msg, webPage())).code, 'locked', msg.type);
  }
});

test('router: plan sanitises hostile descriptors and returns values for matched fields', async () => {
  const s = setup();
  await ready(s);
  const huge = 'x'.repeat(50_000);
  const r = await s.send(
    {
      type: 'plan',
      descriptors: [
        field({ label: 'First name' }),
        null,
        'junk',
        { id: 'f9', kind: 'bogus-kind', label: huge, options: Array.from({ length: 5000 }, () => ({ value: huge, text: huge })), maxLength: -5 },
      ],
    },
    webPage(),
  );
  assert.equal(r.ok, true);
  assert.equal(r.plan.rows[0].value, 'Ada');
  assert.equal(r.plan.stats.fields, 2);
  assert.ok(JSON.stringify(r).length < 200_000, 'oversized input is cut down');
});

test('router: more than 300 fields are capped', async () => {
  const s = setup();
  await ready(s);
  const r = await s.send({ type: 'plan', descriptors: Array.from({ length: 1000 }, (_, i) => field({ id: `f${i}`, label: 'First name' })) }, webPage());
  assert.equal(r.plan.stats.fields, 300);
});

test('router: protected fields need a password grant, per tab, that expires', async () => {
  const s = setup();
  await ready(s);
  const ask = (tab) => s.send({ type: 'plan', includeSensitive: true, descriptors: [field({ label: 'Passport number' })] }, webPage(tab));

  // claiming includeSensitive is not enough
  let r = await ask(5);
  assert.equal(r.plan.rows[0].locked, true);
  assert.ok(!JSON.stringify(r).includes('X1234567'));

  // a wrong password earns nothing
  assert.equal((await s.send({ type: 'verify', password: 'nope-nope' }, webPage(5))).verified, false);
  assert.equal((await ask(5)).plan.rows[0].locked, true);

  // the right password unlocks that tab only
  assert.equal((await s.send({ type: 'verify', password: 'master-password' }, webPage(5))).verified, true);
  r = await ask(5);
  assert.equal(r.plan.rows[0].value, 'X1234567');
  assert.equal(r.sensitiveGranted, true);
  assert.equal((await ask(6)).plan.rows[0].locked, true, 'another tab has no grant');

  // and the grant runs out
  s.advance(3 * 60_000);
  await s.send({ type: 'unlock', password: 'master-password' }, webPage(5)); // vault auto-locked meanwhile? keep it open
  assert.equal((await ask(5)).plan.rows[0].locked, true);
});

test('router: verifying from an extension page does not create a tab grant', async () => {
  const s = setup();
  await ready(s);
  assert.equal((await s.send({ type: 'verify', password: 'master-password' }, extPage)).verified, true);
  const r = await s.send({ type: 'plan', includeSensitive: true, descriptors: [field({ label: 'Passport number' })] }, webPage(1));
  assert.equal(r.plan.rows[0].locked, true);
});

test('router: locking or changing password revokes active tab grants', async () => {
  const s = setup();
  await ready(s);
  const ask = () => s.send({ type: 'plan', includeSensitive: true, descriptors: [field({ label: 'Passport number' })] }, webPage(9));
  assert.equal((await s.send({ type: 'verify', password: 'master-password' }, webPage(9))).verified, true);
  assert.equal((await ask()).plan.rows[0].locked, false);
  await s.send({ type: 'lock' });
  await s.send({ type: 'unlock', password: 'master-password' }, webPage(9));
  assert.equal((await ask()).plan.rows[0].locked, true);

  assert.equal((await s.send({ type: 'verify', password: 'master-password' }, webPage(9))).verified, true);
  assert.equal((await ask()).plan.rows[0].locked, false);
  await s.send({ type: 'changePassword', oldPassword: 'master-password', newPassword: 'new-master-password' });
  assert.equal((await ask()).plan.rows[0].locked, true);

  assert.equal((await s.send({ type: 'verify', password: 'new-master-password' }, webPage(9))).verified, true);
  assert.equal((await ask()).plan.rows[0].locked, false);
  s.router.revokeGrant(9);
  assert.equal((await ask()).plan.rows[0].locked, true);
});

test('router: doc handler serves only saved documents', async () => {
  const s = setup();
  await ready(s);
  const ok = await s.send({ type: 'doc', id: 'doc1' }, webPage());
  assert.equal(ok.name, 'cv.pdf');
  assert.equal(ok.data, 'AAAA');
  assert.equal((await s.send({ type: 'doc', id: 'missing' }, webPage())).ok, false);
});

test('router: answers can be saved from pages (and upsert on the same question)', async () => {
  const s = setup();
  await ready(s);
  const a = await s.send({ type: 'answerSave', question: 'Why us?', answer: 'v1', source: 'ai', status: 'draft', host: 'acme.com' }, webPage());
  const b = await s.send({ type: 'answerSave', question: 'why us?', answer: 'v2', source: 'manual', status: 'approved' }, webPage());
  assert.equal(a.id, b.id);
  const data = (await s.send({ type: 'getData' })).data;
  assert.equal(data.answers.length, 1);
  assert.equal(data.answers[0].answer, 'v2');
  assert.equal(data.answers[0].history.length, 1);
  assert.equal((await s.send({ type: 'answerSave', question: 5, answer: 'x' }, webPage())).ok, false);
});

test('router: site rules - locked vault answers "locked", invalid rules are refused', async () => {
  const s = setup();
  await ready(s);
  assert.equal((await s.send({ type: 'siteRule', host: 'www.Example.com' }, webPage())).rule, 'ask');
  assert.equal((await s.send({ type: 'setSiteRule', host: 'example.com', rule: 'auto' }, webPage())).ok, true);
  assert.equal((await s.send({ type: 'siteRule', host: 'WWW.example.com' }, webPage())).rule, 'auto');
  assert.equal((await s.send({ type: 'setSiteRule', host: 'example.com', rule: 'always' }, webPage())).ok, false);
  await s.send({ type: 'lock' });
  assert.equal((await s.send({ type: 'siteRule', host: 'example.com' }, webPage())).locked, true);
});

test('router: fill log is capped at 200 entries', async () => {
  const s = setup();
  await ready(s);
  for (let i = 0; i < 205; i++) await s.send({ type: 'log', host: 'a.com', filled: i, total: 10 }, webPage());
  const data = (await s.send({ type: 'getData' })).data;
  assert.equal(data.fillLog.length, 200);
  assert.equal(data.fillLog.at(-1).filled, 204);
});

test('router: AI failures come back as results, not exceptions; privacy settings are honoured', async () => {
  const s = setup();
  await ready(s);
  const data = (await s.send({ type: 'getData' })).data;
  data.settings.ai.enabled.groq = true;
  data.settings.ai.keys.groq = 'sk-test';
  await s.send({ type: 'save', sections: { settings: data.settings } });

  const realFetch = globalThis.fetch;
  try {
    let body = '';
    globalThis.fetch = async (url, init) => {
      body = init.body;
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'I enjoy building things.' } }] }) };
    };
    const ok = await s.send({ type: 'aiAnswer', question: 'Why us?', maxLength: 0, page: { title: 'Jobs', host: 'acme.com', context: 'We build engines' } }, webPage());
    assert.equal(ok.result.ok, true);
    assert.equal(ok.result.answer, 'I enjoy building things.');
    assert.ok(body.includes('Ada Lovelace'));
    assert.ok(!body.includes('ada@example.com'), 'contact details never leave');
    assert.ok(!body.includes('X1234567'), 'IDs never leave');

    globalThis.fetch = async () => ({ ok: false, status: 429, statusText: 'Too Many', json: async () => ({ error: { message: 'rate limited' } }) });
    const bad = await s.send({ type: 'aiAnswer', question: 'Why us?' }, webPage());
    assert.equal(bad.ok, true);
    assert.equal(bad.result.ok, false);
    assert.match(bad.result.error, /rate limited/);

    assert.equal((await s.send({ type: 'aiAnswer', question: '   ' }, webPage())).ok, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('router: opening the panel falls back to injecting the content script', async () => {
  const s = setup();
  s.chromeApi.failFirstSend = true;
  const r = await s.router.openPanelInTab(3);
  assert.equal(r.ok, true);
  assert.equal(s.calls.executeScript.length, 1);
  assert.deepEqual(s.calls.executeScript[0].target, { tabId: 3, allFrames: true });
  assert.equal(s.calls.sendMessage.length, 2);

  const s2 = setup();
  s2.chromeApi.tabs.sendMessage = async () => {
    throw new Error('no receiver');
  };
  s2.chromeApi.scripting.executeScript = async () => {
    throw new Error('Cannot access chrome:// URL');
  };
  const failed = await s2.router.openPanelInTab(1);
  assert.equal(failed.ok, false);
  assert.match(failed.error, /cannot run on this page/);
});

test('router: fillActiveTab targets the active tab; reopen targets the sender tab', async () => {
  const s = setup();
  await s.send({ type: 'fillActiveTab' }, popup);
  assert.equal(s.calls.sendMessage[0][0], 7);
  await s.send({ type: 'reopen' }, webPage(42));
  assert.equal(s.calls.sendMessage.at(-1)[0], 42);
  assert.equal((await s.send({ type: 'reopen' }, extPage)).ok, false); // no tab
});

test('router: save validates and normalises; deleting the active profile falls back', async () => {
  const s = setup();
  await ready(s);
  assert.equal((await s.send({ type: 'save', sections: null })).ok, false);
  await s.send({ type: 'save', sections: { profiles: [{ id: 'only', name: '  ', fields: { firstName: 'Z' } }] } });
  const data = (await s.send({ type: 'getData' })).data;
  assert.equal(data.activeProfileId, 'only');
  assert.equal(data.profiles[0].name, 'Personal');
});

test('router: backup round trip through the router', async () => {
  const a = setup();
  await ready(a);
  const { envelope } = await a.send({ type: 'exportBackup' });
  const b = setup();
  assert.equal((await b.send({ type: 'importBackup', envelope, password: 'wrong-password' })).ok, false);
  const r = await b.send({ type: 'importBackup', envelope, password: 'master-password' });
  assert.equal(r.ok, true);
  assert.equal((await b.send({ type: 'getData' })).data.profiles[0].fields.firstName, 'Ada');
  await b.send({ type: 'erase' });
  assert.equal((await b.send({ type: 'status' })).exists, false);
});

test('router: setActiveProfile rejects unknown IDs and openOptions whitelists hashes', async () => {
  const s = setup();
  await ready(s);
  const bad = await s.send({ type: 'setActiveProfile', id: 'missing-id' });
  assert.equal(bad.ok, false);
  await s.send({ type: 'openOptions', hash: 'ai' }, webPage());
  await s.send({ type: 'openOptions', hash: '../evil' }, webPage());
  assert.equal(s.calls.create[0].url, `${EXT}src/options/options.html#ai`);
  assert.equal(s.calls.create[1].url, `${EXT}src/options/options.html`);
});
