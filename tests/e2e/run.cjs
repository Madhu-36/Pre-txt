'use strict';
// Run with:  npm run test:e2e        (set PRETXT_SHOTS=dir to keep screenshots)
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createEnv, seedProfile } = require('./harness.cjs');

const SHOTS = process.env.PRETXT_SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = async (page, name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`) });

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

const val = (page, sel) => page.locator(sel).inputValue();
const waitPanel = (page, text) => page.locator('.panel').getByText(text).first().waitFor({ timeout: 6000 });
const fillBtn = (page) => page.locator('.ft .btn.pri');
async function fillAll(page) {
  await fillBtn(page).click();
  await waitPanel(page, 'Pre-Txt never submits');
}
const rowLabels = (page) => page.locator('.row .name').allInnerTexts();
const STRAY = /\b(null|undefined|NaN)\b|\[object /;
const cleanPanel = async (page, what) => {
  const text = await page.locator('.panel').innerText();
  assert.ok(!STRAY.test(text), `stray text in the ${what} panel: ${text.slice(0, 200)}`);
};
const noErrors = (page) => assert.deepEqual(page.errors, [], `page errors: ${page.errors.join(' | ')}`);

(async () => {
  const env = await createEnv();
  try {
    await env.seed();
    await env.setSettings((s) => (s.showPill = true));

    // ------------------------------------------------------------------
    section('Job application form');
    let job = await env.tab('/job.html');

    await step('panel lists the fields it can fill and skips the dangerous ones', async () => {
      await env.openPanel(job);
      await job.locator('.panel .row').first().waitFor({ timeout: 6000 });
      const labels = await rowLabels(job);
      for (const want of ['First name', 'Last name', 'Email', 'Phone', 'Date of birth', 'Street address', 'City', 'State / province', 'Postal code', 'Country', 'LinkedIn', 'Employer', 'Job title', 'Gender', 'Work authorization', 'Passport number', 'Résumé']) {
        assert.ok(labels.includes(want), `missing row "${want}" in ${JSON.stringify(labels)}`);
      }
      assert.equal(labels.filter((l) => l === 'Email').length, 2, 'confirm-email also gets the email');
      await cleanPanel(job, 'fill');
      const panel = await job.locator('.panel').innerText();
      assert.ok(!/password/i.test(panel.replace(/master password/gi, '')), 'password field must not be offered');
      await shot(job, 'panel-job');
    });

    await step('open questions are listed separately', async () => {
      const qs = await job.locator('.q .qt span').allInnerTexts();
      assert.deepEqual(qs, ['Why do you want to work here?', 'Describe a challenge you overcame']);
    });

    await step('protected passport field is locked and its value is not in the page', async () => {
      const row = job.locator('.row', { hasText: 'Passport number' });
      await row.getByText('Protected').waitFor();
      assert.equal(await row.locator('input[type=checkbox]').isChecked(), false);
      const html = await job.evaluate(() => document.documentElement.outerHTML + [...document.querySelectorAll('[data-pretxt]')].map((h) => h.shadowRoot.innerHTML).join(''));
      assert.ok(!html.includes('X1234567'));
    });

    await step('filling enters the right values everywhere and never submits', async () => {
      await fillAll(job);
      assert.equal(await val(job, '#fn'), 'Ada');
      assert.equal(await val(job, '#ln'), 'Lovelace');
      assert.equal(await val(job, '#em'), 'ada@example.com');
      assert.equal(await val(job, '#em2'), 'ada@example.com');
      assert.equal(await val(job, '#ph'), '+1 (555) 123-4567');
      assert.equal(await val(job, '#dob'), '1990-05-17');
      assert.equal(await val(job, '#street'), '12 Analytical Street');
      assert.equal(await val(job, '#city'), 'Springfield');
      assert.equal(await val(job, '#state'), 'CA');
      assert.equal(await val(job, '#zip'), '90210');
      assert.equal(await val(job, '#country'), 'US');
      assert.equal(await val(job, '#li'), 'https://linkedin.com/in/ada-lovelace');
      assert.equal(await val(job, '#co'), 'Babbage & Co');
      assert.equal(await val(job, '#jt'), 'Analytical Engineer');
      assert.equal(await job.locator('input[name=gender][value=f]').isChecked(), true);
      assert.equal(await job.locator('input[name=auth][value=yes]').isChecked(), true);
      assert.equal(await job.evaluate(() => document.querySelector('#resume').files[0]?.name), 'ada-lovelace-cv.pdf');
      assert.equal(await job.evaluate(() => document.querySelector('#resume').files[0]?.type), 'application/pdf');
      await shot(job, 'panel-job-done');
    });

    await step('traps stay untouched: password, honeypot, hidden, terms, protected, unknown, unsaved questions', async () => {
      assert.equal(await val(job, '#pw'), '');
      assert.equal(await val(job, '#hp'), '');
      assert.equal(await val(job, '#tok'), 'abc');
      assert.equal(await job.locator('#terms').isChecked(), false);
      assert.equal(await val(job, '#passport'), '');
      assert.equal(await val(job, '#ref'), '');
      assert.equal(await val(job, '#why'), '');
      assert.equal(await job.evaluate(() => window.__submitted), undefined, 'the form must never be submitted');
    });

    await step('the fill is logged', async () => {
      const d = await env.getData();
      assert.equal(d.fillLog.at(-1).host, '127.0.0.1');
      assert.ok(d.fillLog.at(-1).filled >= 15);
    });

    await step('undo puts the previous values back', async () => {
      await job.getByRole('button', { name: 'Undo' }).click();
      assert.equal(await val(job, '#fn'), '');
      assert.equal(await val(job, '#state'), '');
      assert.equal(await job.locator('input[name=gender][value=f]').isChecked(), false);
      assert.equal(await job.evaluate(() => document.querySelector('#resume').files.length), 0, 'file input is left as it was');
    });
    noErrors(job);
    await job.close();

    // ------------------------------------------------------------------
    section('Unlocking protected fields');
    job = await env.tab('/job.html');
    await step('wrong password is rejected, right password reveals and fills the passport', async () => {
      await env.openPanel(job);
      await job.getByRole('button', { name: 'Unlock protected fields' }).click();
      await job.getByLabel('Master password').fill('not-the-password');
      await job.getByRole('button', { name: 'Unlock', exact: true }).click();
      await job.getByText('That is not your master password.').waitFor();
      await job.getByLabel('Master password').fill('master-password');
      await job.getByRole('button', { name: 'Unlock', exact: true }).click();
      const row = job.locator('.row', { hasText: 'Passport number' });
      await row.locator('input.val').waitFor();
      assert.equal(await row.locator('input.val').inputValue(), 'X1234567');
      await job.locator('.row', { hasText: 'Passport number' }).locator('input[type=checkbox]').check();
      await fillAll(job);
      assert.equal(await val(job, '#passport'), 'X1234567');
    });
    await job.close();

    // ------------------------------------------------------------------
    section('Pre-filled fields');
    const pre = await env.tab('/prefilled.html');
    await step('values already on the page are kept unless the user says otherwise', async () => {
      await env.openPanel(pre);
      await pre.locator('.panel .row').first().waitFor();
      const first = pre.locator('.row', { hasText: 'First name' });
      await first.getByText('Already filled in').waitFor();
      assert.equal(await first.locator('input[type=checkbox]').isChecked(), false);
      assert.equal((await rowLabels(pre)).includes('Email'), false, 'identical value needs no row');
      await fillAll(pre);
      assert.equal(await val(pre, '#a'), 'Alexander');
      assert.equal(await val(pre, '#b'), 'Lovelace');
    });
    await step('"Replace values already on the page" overrides', async () => {
      await env.openPanel(pre);
      await pre.locator('.panel .row').first().waitFor();
      await pre.getByLabel('Replace values already on the page').check();
      await fillAll(pre);
      assert.equal(await val(pre, '#a'), 'Ada');
    });
    await pre.close();

    // ------------------------------------------------------------------
    section('Frameworks, repeating blocks, iframes, shadow DOM');
    await step('controlled (React-style) inputs register the change', async () => {
      const p = await env.tab('/react-like.html');
      await env.openPanel(p);
      await p.locator('.panel .row').first().waitFor();
      await fillAll(p);
      const state = JSON.parse(await p.locator('#state').innerText());
      assert.deepEqual(state, { first: 'Ada', last: 'Lovelace', email: 'ada@example.com', phone: '+1 (555) 123-4567' });
      await p.close();
    });

    await step('repeating school blocks take saved entries in order; the unmatched third is reported', async () => {
      const p = await env.tab('/education.html');
      await env.openPanel(p);
      await p.locator('.panel .row').first().waitFor();
      await fillAll(p);
      assert.equal(await val(p, '[name=school1]'), 'University of London');
      assert.equal(await val(p, '[name=degree1]'), "Bachelor's");
      assert.equal(await val(p, '[name=field1]'), 'Mathematics');
      assert.equal(await val(p, '[name=school2]'), 'Cambridge College');
      assert.equal(await val(p, '[name=degree2]'), 'Diploma');
      assert.equal(await val(p, '[name=school3]'), '');
      await p.close();
    });

    await step('a form inside an iframe is filled, and only that frame shows a panel', async () => {
      const p = await env.tab('/iframe-host.html');
      await env.openPanel(p);
      const inner = p.frames().find((f) => f.url().endsWith('/job.html'));
      await inner.locator('.panel .row').first().waitFor({ timeout: 6000 });
      assert.equal(await p.mainFrame().locator('.panel').count(), 0, 'the host page stays quiet');
      await inner.locator('.ft .btn.pri').click();
      await inner.locator('.panel').getByText('Pre-Txt never submits').waitFor();
      assert.equal(await inner.locator('#fn').inputValue(), 'Ada');
      assert.equal(await inner.locator('#city').inputValue(), 'Springfield');
      await p.close();
    });

    await step('fields inside an open shadow root are found and filled', async () => {
      const p = await env.tab('/shadow.html');
      await env.openPanel(p);
      await p.locator('.panel .row').first().waitFor();
      await fillAll(p);
      const v = await p.evaluate(() => {
        const r = document.querySelector('contact-form').shadowRoot;
        return [r.querySelector('[name=fn]').value, r.querySelector('[name=em]').value, r.querySelector('[name=city]').value];
      });
      assert.deepEqual(v, ['Ada', 'ada@example.com', 'Springfield']);
      await p.close();
    });

    // ------------------------------------------------------------------
    section('The floating button, site rules and auto mode');
    await step('a form that appears late gets the button; clicking it opens the panel', async () => {
      const p = await env.tab('/spa.html');
      assert.equal(await p.locator('.pill').count(), 0, 'no form yet, no button');
      await p.locator('.pill').waitFor({ timeout: 9000 });
      await shot(p, 'pill');
      await p.locator('.pill .go').click();
      await p.locator('.panel .row').first().waitFor();
      await fillAll(p);
      assert.equal(await val(p, '#a'), 'Ada');
      noErrors(p);
      await p.close();
    });

    await step('"hide on this site" turns it off and remembers', async () => {
      const p = await env.tab('/spa.html');
      await p.locator('.pill').waitFor({ timeout: 9000 });
      await p.locator('.pill .x').click();
      await p.getByText('Hidden on this site').waitFor();
      assert.equal((await env.getData()).settings.siteRules['127.0.0.1'], 'never');
      await p.close();
      const again = await env.tab('/spa.html');
      await again.waitForTimeout(3500);
      assert.equal(await again.locator('.pill').count(), 0);
      await again.close();
    });

    await step('auto mode fills clear matches on load, leaves the rest, and offers Undo', async () => {
      await env.send({ type: 'setSiteRule', host: '127.0.0.1', rule: 'auto' });
      const p = await env.tab('/job.html');
      await p.locator('.toast').waitFor({ timeout: 9000 });
      assert.match(await p.locator('.toast').innerText(), /filled \d+ fields/);
      assert.equal(await val(p, '#fn'), 'Ada');
      assert.equal(await val(p, '#em'), 'ada@example.com');
      assert.equal(await val(p, '#passport'), '', 'protected fields are never auto-filled');
      assert.equal(await val(p, '#why'), '', 'questions are never auto-filled');
      assert.equal(await p.evaluate(() => document.querySelector('#resume').files.length), 0, 'uploads are never auto-attached');
      await p.locator('.toast').getByRole('button', { name: 'Undo' }).click();
      assert.equal(await val(p, '#fn'), '');
      await p.close();
      await env.send({ type: 'setSiteRule', host: '127.0.0.1', rule: 'ask' });
    });

    // ------------------------------------------------------------------
    section('Locked vault');
    await step('no button while locked; the panel offers to unlock, then fills', async () => {
      await env.send({ type: 'lock' });
      const p = await env.tab('/job.html');
      await p.waitForTimeout(3000);
      assert.equal(await p.locator('.pill').count(), 0, 'a locked vault shows nothing on web pages');
      await env.openPanel(p);
      await p.getByText('Pre-Txt is locked.').waitFor();
      await cleanPanel(p, 'locked');
      await p.getByLabel('Master password').fill('wrong-password');
      await p.getByRole('button', { name: 'Unlock', exact: true }).click();
      await p.getByText('Wrong master password.').waitFor();
      await shot(p, 'panel-locked');
      await p.getByLabel('Master password').fill('master-password');
      await p.getByRole('button', { name: 'Unlock', exact: true }).click();
      await p.locator('.panel .row').first().waitFor({ timeout: 6000 });
      await fillAll(p);
      assert.equal(await val(p, '#fn'), 'Ada');
      await p.close();
    });

    await step('right-click "Fill this field" fills just that field', async () => {
      const p = await env.tab('/job.html');
      await p.locator('#city').click({ button: 'right' });
      await p.evaluate(() => window.__deliver({ type: 'pretxt:fill-field' }));
      await p.getByText('Filled City.').waitFor();
      assert.equal(await val(p, '#city'), 'Springfield');
      assert.equal(await val(p, '#fn'), '', 'other fields are untouched');
      await p.close();
    });

    // ------------------------------------------------------------------
    section('Open questions, the Answer Bank and the AI');
    await step('without an AI provider the question offers setup, not a fake answer', async () => {
      const p = await env.tab('/job.html');
      await env.openPanel(p);
      await p.locator('.q').first().waitFor();
      await p.getByRole('button', { name: 'Set up free AI' }).first().click();
      await p.waitForTimeout(150);
      assert.ok(env.opened.includes('options') || env.opened.some((u) => u.includes('options.html#ai')), `opened: ${env.opened}`);
      await p.close();
    });

    await env.setSettings((s) => {
      s.ai.enabled.custom = true;
      s.ai.models.custom = 'test-model';
      s.ai.endpoints.custom = `${env.base}/mockai`;
    });

    await step('"Draft with AI" writes a grounded draft that the user can fill and keep', async () => {
      env.mockAI.requests.length = 0;
      env.mockAI.reply = () => 'I love turning hard mathematics into clear, working machines.';
      const p = await env.tab('/job.html');
      await env.openPanel(p);
      await p.locator('.q').first().waitFor();
      await p.getByRole('button', { name: 'Draft with AI' }).first().click();
      await p.locator('.q textarea').first().evaluate((el) => new Promise((r) => (el.value ? r() : setTimeout(r, 4000))));
      await p.waitForFunction(() => [...document.querySelectorAll('[data-pretxt]')][0].shadowRoot.querySelector('.q textarea').value.length > 0, null, { timeout: 8000 });
      assert.equal(await p.locator('.q textarea').first().inputValue(), 'I love turning hard mathematics into clear, working machines.');
      assert.equal(await p.locator('.q input[type=checkbox]').first().isChecked(), true, 'drafting ticks the box');
      await p.locator('.q').first().getByText(/Drafted by your custom AI/).waitFor();
      await shot(p, 'panel-ai-draft');

      // what was sent to the AI
      assert.equal(env.mockAI.requests.length, 1);
      const sent = JSON.stringify(env.mockAI.requests[0]);
      assert.match(sent, /Why do you want to work here\?/);
      assert.match(sent, /Ada Lovelace/);
      assert.match(sent, /Analytical Engineer/);
      for (const secret of ['ada@example.com', '555', 'X1234567', '12 Analytical Street', '90210', '1990-05-17']) assert.ok(!sent.includes(secret), `leaked ${secret}`);

      await fillAll(p);
      assert.equal(await val(p, '#why'), 'I love turning hard mathematics into clear, working machines.');
      const bank = (await env.getData()).answers;
      assert.equal(bank.length, 1);
      assert.equal(bank[0].source, 'ai');
      assert.equal(bank[0].status, 'draft', 'an unedited AI draft is saved as unreviewed');
      assert.equal(bank[0].host, '127.0.0.1');
      await p.close();
    });

    await step('the saved draft is suggested next time but not pre-ticked until approved', async () => {
      const p = await env.tab('/job.html');
      await env.openPanel(p);
      await p.locator('.q').first().waitFor();
      assert.equal(await p.locator('.q textarea').first().inputValue(), 'I love turning hard mathematics into clear, working machines.');
      await p.locator('.q').first().getByText(/unreviewed draft/).waitFor();
      assert.equal(await p.locator('.q input[type=checkbox]').first().isChecked(), false);
      await p.close();

      const d = await env.getData();
      d.answers[0].status = 'approved';
      await env.send({ type: 'save', sections: { answers: d.answers } });
      const p2 = await env.tab('/job.html');
      await env.openPanel(p2);
      await p2.locator('.q').first().getByText(/approved/).waitFor();
      assert.equal(await p2.locator('.q input[type=checkbox]').first().isChecked(), true, 'approved + high match is pre-ticked');
      await p2.close();
    });

    await step('a differently worded question finds the saved answer', async () => {
      const p = await env.tab('/job.html');
      await p.evaluate(() => {
        document.querySelector('label[for=why]').textContent = 'Why are you interested in this role?';
      });
      await env.openPanel(p);
      await p.locator('.q').first().waitFor();
      assert.equal(await p.locator('.q textarea').first().inputValue(), 'I love turning hard mathematics into clear, working machines.');
      await p.close();
    });

    await step('NEEDS_INFO and provider failures are shown plainly, with nothing invented', async () => {
      const p = await env.tab('/job.html');
      await env.openPanel(p);
      await p.locator('.q').nth(1).waitFor();
      env.mockAI.reply = () => 'NEEDS_INFO: no leadership examples are saved';
      await p.getByRole('button', { name: 'Draft with AI' }).nth(1).click();
      await p.getByText(/Not enough saved info to answer honestly: no leadership examples are saved/).waitFor();
      assert.equal(await p.locator('.q textarea').nth(1).inputValue(), '');

      env.mockAI.fail = true;
      await p.getByRole('button', { name: 'Draft with AI' }).nth(1).click();
      await p.getByText(/mock failure/).waitFor();
      env.mockAI.fail = false;
      await p.close();
    });

    await step('typing an own answer ticks the box and saves it as approved', async () => {
      const p = await env.tab('/job.html');
      await env.openPanel(p);
      const ta = p.locator('.q textarea').nth(1);
      await ta.fill('I rebuilt the failing gear train and the machine ran again.');
      assert.equal(await p.locator('.q input[type=checkbox]').nth(1).isChecked(), true);
      assert.match(await fillBtn(p).innerText(), /Fill \d+ selected/);
      await fillAll(p);
      assert.equal(await val(p, '#story'), 'I rebuilt the failing gear train and the machine ran again.');
      const mine = (await env.getData()).answers.find((a) => a.question.startsWith('Describe a challenge'));
      assert.equal(mine.status, 'approved');
      assert.equal(mine.source, 'manual');
      await p.close();
    });

    // ------------------------------------------------------------------
    const fails = results.filter((r) => !r.ok);
    console.log(`\n${results.length - fails.length}/${results.length} browser checks passed`);
    await env.close();
    process.exit(fails.length ? 1 : 0);
  } catch (e) {
    console.error('E2E crashed:', e);
    await env.close().catch(() => {});
    process.exit(2);
  }
})();
