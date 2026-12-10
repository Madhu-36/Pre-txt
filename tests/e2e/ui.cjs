'use strict';
// Popup and dashboard, driven like a user would. Run with: node tests/e2e/ui.cjs
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createEnv } = require('./harness.cjs');

const SHOTS = process.env.PRETXT_SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (page, name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });

const results = [];
async function step(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ok   ${name}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`  FAIL ${name}\n       ${String((e && e.message) || e).split('\n').slice(0, 8).join('\n       ')}`);
  }
}
const section = (t) => console.log(`\n${t}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const saved = (page) => page.locator('.nav .save').getByText('All changes saved').waitFor({ timeout: 6000 });
const STRAY = /\b(null|undefined|NaN)\b|\[object /;
const clean = async (page, sel, what) => {
  const text = await page.locator(sel).first().innerText();
  const hit = text.match(new RegExp(`.{0,30}(${STRAY.source}).{0,30}`));
  assert.ok(!hit, `stray text in ${what}: "${hit && hit[0]}"`);
};
const tab = (page, name) => page.locator('.nav .tab', { hasText: name }).click();

(async () => {
  const env = await createEnv();
  try {
    const opt = await env.extPage('src/options/options.html');
    opt.on('dialog', (d) => d.accept());

    // ------------------------------------------------------------------
    section('Creating the vault');
    await step('the welcome screen validates the password before creating anything', async () => {
      await opt.locator('.gate').waitFor();
      await shot(opt, 'ui-welcome');
      const create = opt.getByRole('button', { name: 'Create my vault' });
      await opt.getByLabel('Master password', { exact: true }).fill('short');
      await create.click();
      await opt.getByText('Use at least 8 characters.').waitFor();
      await opt.getByLabel('Master password', { exact: true }).fill('master-password');
      await opt.getByLabel('Repeat master password').fill('master-passwordX');
      await create.click();
      await opt.getByText('The two passwords do not match.').waitFor();
      await opt.getByLabel('Repeat master password').fill('master-password');
      await create.click();
      await opt.getByText('Please confirm you understand').waitFor();
      assert.equal((await env.send({ type: 'status' })).exists, false, 'nothing created yet');
      await opt.getByLabel(/I understand Pre-Txt cannot recover/).check();
      await create.click();
      await opt.locator('.nav').waitFor();
      assert.equal((await env.send({ type: 'status' })).unlocked, true);
    });

    // ------------------------------------------------------------------
    section('Profile');
    await step('typing saves automatically, and the vault holds the values', async () => {
      await opt.getByLabel('First name').fill('Grace');
      await opt.getByLabel('Last name').fill('Hopper');
      await opt.getByLabel('Date of birth').fill('1906-12-09');
      await saved(opt);
      const p = (await env.getData()).profiles[0];
      assert.equal(p.fields.firstName, 'Grace');
      assert.equal(p.fields.lastName, 'Hopper');
      assert.equal(p.fields.dateOfBirth, '1906-12-09');
    });

    await step('lists: the first email becomes the default; changing default and removing work', async () => {
      const emails = opt.locator('section.card', { has: opt.locator('h2', { hasText: 'Email addresses' }) });
      await emails.getByRole('button', { name: '+ Add email' }).click();
      await emails.getByLabel('Email', { exact: true }).first().fill('grace@navy.example');
      await emails.getByRole('button', { name: '+ Add email' }).click();
      await emails.getByLabel('Email', { exact: true }).nth(1).fill('grace@home.example');
      await emails.getByLabel('Label').nth(1).fill('Home');
      await emails.getByLabel('Use by default').nth(1).check();
      await saved(opt);
      let p = (await env.getData()).profiles[0];
      assert.deepEqual(p.emails.map((e) => [e.value, e.isDefault]), [['grace@navy.example', false], ['grace@home.example', true]]);
      await emails.getByRole('button', { name: 'Remove' }).nth(1).click();
      await saved(opt);
      p = (await env.getData()).profiles[0];
      assert.equal(p.emails.length, 1);
      assert.equal(p.emails[0].isDefault, true, 'a remaining item takes over as default');
    });

    await step('education entries can be reordered (order decides which block they fill)', async () => {
      const edu = opt.locator('section.card', { has: opt.locator('h2', { hasText: 'Education' }) });
      await edu.getByRole('button', { name: '+ Add school' }).click();
      await edu.getByLabel('School').first().fill('Vassar College');
      await edu.getByRole('button', { name: '+ Add school' }).click();
      await edu.getByLabel('School').nth(1).fill('Yale University');
      await edu.getByRole('button', { name: 'Move up' }).nth(1).click();
      await saved(opt);
      const p = (await env.getData()).profiles[0];
      assert.deepEqual(p.education.map((e) => e.school), ['Yale University', 'Vassar College']);
    });

    await step('custom fields and protected IDs are stored', async () => {
      const custom = opt.locator('section.card', { has: opt.locator('h2', { hasText: 'Your own fields' }) });
      await custom.getByRole('button', { name: '+ Add a field' }).click();
      await custom.getByLabel('Name', { exact: true }).fill('Frequent flyer number');
      await custom.getByLabel('Value').fill('FF-1906');
      await opt.getByLabel('Passport number').fill('P-7654321');
      await saved(opt);
      const p = (await env.getData()).profiles[0];
      assert.equal(p.custom[0].name, 'Frequent flyer number');
      assert.equal(p.fields.passportNumber, 'P-7654321');
    });

    await step('documents: a small file is stored encrypted; an oversized one is refused', async () => {
      const docs = opt.locator('section.card', { has: opt.locator('h2', { hasText: 'Documents' }) });
      await opt.locator('#doc-picker').setInputFiles({ name: 'grace-resume.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 tiny') });
      await docs.getByText('grace-resume.pdf').waitFor();
      await saved(opt);
      const d = (await env.getData()).profiles[0].documents[0];
      assert.equal(d.kind, 'resume', 'a file named resume is recognised');
      assert.equal(Buffer.from(d.data, 'base64').toString(), '%PDF-1.4 tiny');
      await opt.locator('#doc-picker').setInputFiles({ name: 'huge.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(4 * 1024 * 1024) });
      await docs.getByText(/larger than 3 MB/).waitFor();
      assert.equal((await env.getData()).profiles[0].documents.length, 1);
    });

    await step('profiles: new, duplicate, switch, use for filling, delete', async () => {
      await opt.getByRole('button', { name: 'Duplicate' }).click();
      await saved(opt);
      let d = await env.getData();
      assert.equal(d.profiles.length, 2);
      assert.equal(d.profiles[1].name, 'Personal (copy)');
      assert.equal(d.profiles[1].fields.firstName, 'Grace');
      assert.notEqual(d.profiles[1].id, d.profiles[0].id);
      await opt.getByLabel('Profile name').fill('Navy job');
      await opt.getByRole('button', { name: 'Use for filling' }).click();
      await opt.getByText('Used for filling').waitFor();
      await saved(opt);
      d = await env.getData();
      assert.equal(d.activeProfileId, d.profiles[1].id);
      assert.equal(d.profiles[1].name, 'Navy job');
      await shot(opt, 'ui-profile');
      await opt.getByRole('button', { name: 'Delete' }).click();
      await saved(opt);
      d = await env.getData();
      assert.equal(d.profiles.length, 1);
      assert.equal(d.activeProfileId, d.profiles[0].id, 'deleting the active profile falls back');
    });

    // ------------------------------------------------------------------
    section('Import');
    await step('the offline reader sorts pasted notes and merges without duplicating', async () => {
      await tab(opt, 'Import');
      await opt.getByLabel('Text to read').fill('Grace Hopper\nEmail: grace@navy.example, also grace@yale.example\nMobile: +1 (202) 555-0147\nLinkedIn: linkedin.com/in/grace-hopper\nSkills: COBOL, compilers');
      await opt.getByRole('button', { name: 'Read it here (offline)' }).click();
      await opt.getByText(/Found .*email/).waitFor();
      await shot(opt, 'ui-import');
      await opt.getByRole('button', { name: 'Add to my profile' }).click();
      await opt.getByText(/Added \d+ details? and \d+ items?/).waitFor();
      await saved(opt);
      const p = (await env.getData()).profiles[0];
      assert.deepEqual(p.emails.map((e) => e.value).sort(), ['grace@navy.example', 'grace@yale.example']);
      assert.equal(p.emails.find((e) => e.value === 'grace@navy.example').isDefault, true, 'the existing default is kept');
      assert.equal(p.phones.length, 1);
      assert.equal(p.fields.skills, 'COBOL, compilers');
      assert.equal(p.fields.firstName, 'Grace');
      assert.equal(p.links[0].kind, 'linkedin');
    });

    await step('the AI reader asks for setup when no provider exists', async () => {
      await opt.getByRole('button', { name: 'Read with AI' }).click();
      await opt.getByText(/Set up an AI provider first/).waitFor();
    });

    // ------------------------------------------------------------------
    section('AI setup');
    await step('a provider can be enabled, tested, and reordered', async () => {
      await tab(opt, 'AI setup');
      const card = opt.locator('section.provider', { hasText: 'Custom (OpenAI-compatible endpoint)' });
      await card.locator('input[type=checkbox]').first().check();
      await card.getByLabel(/address$/).fill(`${env.base}/mockai`);
      await card.getByLabel(/model$/).fill('mock-model');
      env.mockAI.reply = () => 'OK';
      await card.getByRole('button', { name: 'Test' }).click();
      await card.getByText(/Works\. mock-model replied/).waitFor({ timeout: 8000 });
      await card.getByText('Used 1st').waitFor();
      await shot(opt, 'ui-ai');
      const gem = opt.locator('section.provider', { hasText: 'Google Gemini' });
      await gem.locator('input[type=checkbox]').first().check();
      await gem.getByText('Needs details').waitFor();
      await gem.getByRole('button', { name: /Try Google Gemini.*earlier/ }).click();
      await saved(opt);
      const order = (await env.getData()).settings.ai.order;
      assert.ok(order.indexOf('gemini') < order.indexOf('ollama'), `order: ${order}`);
      env.mockAI.fail = true;
      await card.getByRole('button', { name: 'Test' }).click();
      await card.getByText(/mock failure/).waitFor({ timeout: 8000 });
      env.mockAI.fail = false;
    });

    await step('the AI reader turns a resume into structured data for review', async () => {
      env.mockAI.reply = () => '```json\n{"fields":{"firstName":"Grace","lastName":"Hopper","summary":"Computer scientist and Navy rear admiral."},"experience":[{"company":"US Navy","title":"Rear Admiral","startDate":"1943-12","current":false,"endDate":"1986-08"}],"education":[{"school":"Yale University","degree":"PhD","field":"Mathematics"}],"emails":[{"value":"grace@navy.example"}]}\n```';
      await tab(opt, 'Import');
      await opt.getByLabel('Text to read').fill('Grace Hopper. US Navy Rear Admiral 1943-1986. PhD Mathematics Yale.');
      await opt.getByRole('button', { name: 'Read with AI' }).click();
      await opt.getByText(/Found .*job/).waitFor({ timeout: 8000 });
      await opt.getByRole('button', { name: 'Add to my profile' }).click();
      await opt.getByText(/Added/).waitFor();
      await saved(opt);
      const p = (await env.getData()).profiles[0];
      assert.equal(p.experience[0].company, 'US Navy');
      assert.equal(p.fields.summary, 'Computer scientist and Navy rear admiral.');
      assert.equal(p.education.filter((e) => e.school === 'Yale University').length, 1, 'Yale is not duplicated');
    });

    // ------------------------------------------------------------------
    section('Ask AI and the Answer Bank');
    await step('Ask AI answers and saves the answer as an unreviewed draft', async () => {
      env.mockAI.requests.length = 0;
      env.mockAI.reply = () => 'You are a computer scientist at the US Navy.';
      await tab(opt, 'Ask AI');
      await opt.getByLabel('Your question').fill('What is my job title?');
      await opt.getByRole('button', { name: 'Ask', exact: true }).click();
      await opt.getByLabel('Answer', { exact: true }).waitFor({ timeout: 8000 });
      await shot(opt, 'ui-ask');
      await opt.getByRole('button', { name: 'Save to Answer Bank' }).click();
      await opt.getByText(/Saved to the Answer Bank as an unreviewed draft/).waitFor();
      await saved(opt);
      const bank = (await env.getData()).answers;
      assert.equal(bank[0].question, 'What is my job title?');
      assert.equal(bank[0].status, 'draft');
      assert.equal(bank[0].source, 'ai');
      const sent = JSON.stringify(env.mockAI.requests[0]);
      assert.ok(sent.includes('Rear Admiral'));
      assert.ok(!sent.includes('P-7654321') && !sent.includes('grace@navy.example'), 'IDs and email stay private');
    });

    await step('Answer Bank: edit, approve, version history, search, delete', async () => {
      await tab(opt, 'Answer Bank');
      await opt.getByRole('button', { name: 'Add an answer' }).click();
      const card = opt.locator('section.card', { has: opt.locator('input[aria-label="Question"]') }).first(); // newest first
      await card.getByLabel('Question').fill('Why do you want to work here?');
      const answer = card.getByLabel('Answer', { exact: true });
      await answer.fill('Because the mission matters to me.');
      await answer.blur();
      await answer.fill('Because the mission and the people matter to me.');
      await answer.blur();
      await card.getByLabel('Short version').fill('The mission matters to me.');
      await saved(opt);
      await card.getByText('Earlier versions (1)').click();
      await card.getByText('Because the mission matters to me.').waitFor();
      await card.getByRole('button', { name: 'Mark as draft' }).click();
      await opt.locator('section.card', { hasText: 'Unreviewed draft' }).first().waitFor();
      await saved(opt);
      let a = (await env.getData()).answers.find((x) => x.question.startsWith('Why do you want'));
      assert.equal(a.status, 'draft');
      assert.equal(a.shortAnswer, 'The mission matters to me.');
      assert.equal(a.history.length, 1);
      await shot(opt, 'ui-answers');

      // search understands different wording, and hides unrelated answers
      const questions = () => opt.locator('input[aria-label="Question"]').evaluateAll((els) => els.map((e) => e.value));
      await opt.getByLabel('Search answers').fill('why are you interested in this role');
      await opt.waitForFunction(() => document.querySelectorAll('input[aria-label="Question"]').length === 1);
      assert.deepEqual(await questions(), ['Why do you want to work here?']);
      await opt.getByRole('button', { name: 'Delete' }).click(); // the only visible card
      await saved(opt);
      assert.ok(!(await env.getData()).answers.some((x) => x.question.startsWith('Why do you want')));
    });

    // ------------------------------------------------------------------
    section('Sites and Security');
    await step('site rules: default, per-site rule, edit, remove', async () => {
      await tab(opt, 'Sites');
      await opt.getByLabel('Site address').fill('https://www.Example.com/careers');
      await opt.getByLabel('Behaviour for the new site').selectOption('never');
      await opt.getByRole('button', { name: 'Add' }).click();
      await opt.getByLabel('Rule for example.com').selectOption('auto');
      await opt.getByLabel('Default rule').selectOption('ask');
      await saved(opt);
      assert.equal((await env.getData()).settings.siteRules['example.com'], 'auto');
      await opt.getByLabel('Site address').fill('not a site');
      await opt.getByRole('button', { name: 'Add' }).click();
      await opt.getByText('Enter a site address such as example.com.').waitFor();
      await shot(opt, 'ui-sites');
      await opt.locator('tr', { hasText: 'example.com' }).getByRole('button', { name: 'Remove' }).click();
      await saved(opt);
      assert.equal((await env.getData()).settings.siteRules['example.com'], undefined);
    });

    await step('security: auto-lock setting and password change', async () => {
      await tab(opt, 'Security');
      await shot(opt, 'ui-security');
      await opt.getByLabel('Lock after').selectOption('5');
      await saved(opt);
      assert.equal((await env.getData()).settings.autoLockMinutes, 5);
      await opt.getByLabel('Current master password').fill('wrong-old-one');
      await opt.getByLabel('New master password', { exact: true }).fill('new-master-password');
      await opt.getByLabel('Repeat new master password').fill('new-master-password');
      await opt.getByRole('button', { name: 'Change password' }).click();
      await opt.getByText('The current master password is wrong.').waitFor();
      await opt.getByLabel('Current master password').fill('master-password');
      await opt.getByRole('button', { name: 'Change password' }).click();
      await opt.getByText('Master password changed.').waitFor();
      await env.send({ type: 'lock' });
      assert.equal((await env.send({ type: 'unlock', password: 'master-password' })).ok, false);
      assert.equal((await env.send({ type: 'unlock', password: 'new-master-password' })).ok, true);
    });

    let backupText = '';
    await step('backup downloads an encrypted file with no readable data', async () => {
      const [dl] = await Promise.all([opt.waitForEvent('download'), opt.getByRole('button', { name: 'Download encrypted backup' }).click()]);
      backupText = fs.readFileSync(await dl.path(), 'utf8');
      const env2 = JSON.parse(backupText);
      assert.equal(env2.v, 1);
      assert.ok(!backupText.includes('Hopper') && !backupText.includes('grace@navy.example'));
      assert.match(dl.suggestedFilename(), /^pre-txt-backup-\d{4}-\d{2}-\d{2}\.json$/);
    });

    await step('erase needs the word DELETE, then a backup restores everything', async () => {
      const erase = opt.getByRole('button', { name: 'Erase everything' });
      await erase.click(); // nothing typed: does nothing
      assert.equal((await env.send({ type: 'status' })).exists, true);
      await opt.getByLabel('Type DELETE to confirm').fill('DELETE');
      await erase.click();
      await opt.locator('.gate').waitFor({ timeout: 8000 });
      assert.equal((await env.send({ type: 'status' })).exists, false);

      // restore through the same page layout: create is required before the dashboard, so use the router, then the UI
      const restorePath = path.join(require('os').tmpdir(), 'pretxt-backup.json');
      fs.writeFileSync(restorePath, backupText);
      await env.send({ type: 'create', password: 'temporary-password' });
      await opt.reload();
      await opt.locator('.nav').waitFor();
      await tab(opt, 'Security');
      await opt.getByLabel('Password of the backup').fill('wrong-backup-password');
      await opt.locator('#restore-file').setInputFiles(restorePath);
      await opt.getByText('Wrong password for this backup.').waitFor();
      await opt.getByLabel('Password of the backup').fill('new-master-password');
      await opt.locator('#restore-file').setInputFiles(restorePath);
      await opt.locator('.nav').waitFor({ timeout: 8000 });
      await opt.waitForFunction(() => document.querySelector('.nav'));
      const p = (await env.getData()).profiles[0];
      assert.equal(p.fields.lastName, 'Hopper');
      assert.equal(p.experience[0].company, 'US Navy');
    });

    await step('if the vault locks mid-edit, nothing typed is lost', async () => {
      await tab(opt, 'Profile');
      await env.send({ type: 'lock' });
      await opt.getByLabel('Middle name').fill('Brewster Murray');
      await opt.locator('.gate').waitFor({ timeout: 8000 });
      await opt.getByText('locked itself after a period of inactivity').waitFor();
      await shot(opt, 'ui-relock');
      await opt.getByLabel('Master password').fill('new-master-password');
      await opt.getByRole('button', { name: 'Unlock' }).click();
      await opt.getByLabel('Middle name').waitFor();
      await saved(opt);
      assert.equal((await env.getData()).profiles[0].fields.middleName, 'Brewster Murray');
    });

    await step('no stray "null" / "undefined" text on any dashboard tab', async () => {
      for (const name of ['Profile', 'Answer Bank', 'Ask AI', 'Import', 'AI setup', 'Sites', 'Security', 'About']) {
        await tab(opt, name);
        await opt.locator('main.view h1').waitFor();
        await clean(opt, 'main.view', `the ${name} tab`);
      }
      await tab(opt, 'Profile');
    });

    await step('the dashboard raised no script errors', async () => {
      assert.deepEqual(opt.errors, [], opt.errors.join(' | '));
    });

    // ------------------------------------------------------------------
    section('Toolbar popup');
    const job = await env.tab('/job.html');
    await step('popup: fill the page, profile switch, site rule, lock', async () => {
      const pop = await env.extPage('src/popup/popup.html');
      await pop.getByRole('button', { name: 'Fill this page' }).waitFor();
      await clean(pop, '#app', 'the popup');
      await shot(pop, 'ui-popup');
      assert.equal(await pop.getByText('On 127.0.0.1').count(), 1, 'it knows which site the active tab is');

      await pop.locator('.seg label', { hasText: 'Auto' }).click();
      await pop.getByText('Fills clearly recognised fields').waitFor();
      assert.equal((await env.getData()).settings.siteRules['127.0.0.1'], 'auto');
      await pop.locator('.seg label', { hasText: 'Never' }).click();
      await pop.locator('.seg label', { hasText: 'Ask' }).click();
      await pop.getByText('Shows a small button').waitFor();
      assert.equal((await env.getData()).settings.siteRules['127.0.0.1'], 'ask');

      await pop.getByRole('button', { name: 'Fill this page' }).click();
      await job.locator('.panel .row').first().waitFor({ timeout: 6000 });

      await pop.getByRole('button', { name: 'Lock now' }).click();
      await pop.getByText('Pre-Txt is locked').waitFor();
      await pop.getByLabel('Master password').fill('nope-nope-nope');
      await pop.getByRole('button', { name: 'Unlock' }).click();
      await pop.getByText('Wrong master password.').waitFor();
      await pop.getByLabel('Master password').fill('new-master-password');
      await pop.getByLabel('Master password').press('Enter');
      await pop.getByRole('button', { name: 'Fill this page' }).waitFor();
      assert.deepEqual(pop.errors, []);
      await pop.close();
    });

    await step('popup: with two profiles it offers a switcher', async () => {
      const d = await env.getData();
      const second = structuredClone(d.profiles[0]);
      second.id = 'second';
      second.name = 'Consulting';
      await env.send({ type: 'save', sections: { profiles: [...d.profiles, second] } });
      const pop = await env.extPage('src/popup/popup.html');
      await pop.getByLabel('Profile').selectOption('second');
      await sleep(150);
      assert.equal((await env.getData()).activeProfileId, 'second');
      await pop.close();
    });

    await step('popup: with no vault it points to setup', async () => {
      await env.send({ type: 'erase' });
      const pop = await env.extPage('src/popup/popup.html');
      await pop.getByRole('button', { name: 'Create my vault' }).waitFor();
      await clean(pop, '#app', 'the popup setup state');
      await shot(pop, 'ui-popup-setup');
      await pop.close();
    });

    // ------------------------------------------------------------------
    const fails = results.filter((r) => !r.ok);
    console.log(`\n${results.length - fails.length}/${results.length} UI checks passed`);
    await env.close();
    process.exit(fails.length ? 1 : 0);
  } catch (e) {
    console.error('UI suite crashed:', e);
    await env.close().catch(() => {});
    process.exit(2);
  }
})();
