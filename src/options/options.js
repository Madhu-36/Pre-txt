import { h, clear } from '../ui/dom.js';
import { call } from '../ui/api.js';
import { state, refreshStatus, reload, flush } from './state.js';
import { renderProfile } from './views/profile.js';
import { renderAnswers } from './views/answers.js';
import { renderAsk } from './views/ask.js';
import { renderImport } from './views/import.js';
import { renderAI } from './views/ai.js';
import { renderSites } from './views/sites.js';
import { renderSecurity } from './views/security.js';
import { renderAbout } from './views/about.js';

const root = document.getElementById('root');

const TABS = [
  ['profile', 'Profile', renderProfile],
  ['answers', 'Answer Bank', renderAnswers],
  ['ask', 'Ask AI', renderAsk],
  ['import', 'Import', renderImport],
  ['ai', 'AI setup', renderAI],
  ['sites', 'Sites', renderSites],
  ['security', 'Security', renderSecurity],
  ['about', 'About', renderAbout],
];

let tab = 'profile';
let viewEl = null;
let saveEl = null;

// ---------- gates: create the vault, or unlock it ----------

function gate(kind, { keepData = false } = {}) {
  const create = kind === 'create';
  const pw = h('input', { type: 'password', autocomplete: create ? 'new-password' : 'current-password', 'aria-label': 'Master password', placeholder: 'Master password' });
  const pw2 = h('input', { type: 'password', autocomplete: 'new-password', 'aria-label': 'Repeat master password', placeholder: 'Repeat master password' });
  const ack = h('input', { type: 'checkbox', id: 'ack' });
  const status = h('p', { class: 'status bad', role: 'alert' });
  const submit = h('button', { class: 'btn pri big', type: 'submit' }, create ? 'Create my vault' : 'Unlock');

  const run = async (e) => {
    e.preventDefault();
    status.className = 'status bad';
    status.textContent = '';
    if (create) {
      if (pw.value.length < 8) return void (status.textContent = 'Use at least 8 characters.');
      if (!/\S/.test(pw.value)) return void (status.textContent = 'Password cannot be only spaces.');
      if (pw.value !== pw2.value) return void (status.textContent = 'The two passwords do not match.');
      if (!ack.checked) return void (status.textContent = 'Please confirm you understand the password cannot be recovered.');
    } else if (!pw.value) {
      status.textContent = 'Enter your master password.';
      pw.focus();
      return;
    }
    submit.disabled = true;
    try {
      await call(create ? 'create' : 'unlock', { password: pw.value });
      if (keepData && state.data) {
        await refreshStatus();
        await flush(); // push the edits made while locked
      } else await boot();
      if (keepData) shell();
    } catch (err) {
      status.textContent = err.message;
      submit.disabled = false;
      pw.select();
    }
  };

  const form = h(
    'form',
    { onsubmit: run },
    h('h2', { class: 'page-title' }, create ? 'Create your vault' : 'Pre-Txt is locked'),
    h('p', { class: 'muted' }, create ? 'Choose a master password. Everything you save is encrypted with it, on this computer.' : keepData ? 'Pre-Txt locked itself after a period of inactivity. Unlock to save your changes.' : 'Enter your master password to open your details.'),
    h('label', { class: 'field' }, h('span', null, 'Master password'), pw),
    create ? h('label', { class: 'field' }, h('span', null, 'Repeat it'), pw2) : null,
    create ? h('label', { class: 'check', for: 'ack' }, ack, h('span', { style: 'font-weight:500' }, 'I understand Pre-Txt cannot recover a forgotten master password.')) : null,
    status,
    submit,
  );

  clear(root).append(
    h(
      'div',
      { class: 'gate' },
      h(
        'div',
        null,
        h('h1', null, 'Type it once'),
        h('p', { class: 'lede' }, 'Save your details here, then let Pre-Txt fill them into forms for you. Nothing is entered until you have looked it over.'),
        h('div', { class: 'sample', 'aria-hidden': 'true' }, [['First name', 'Ada'], ['Email', 'ada@example.com'], ['Phone', '+1 555 010 0199'], ['City', 'London']].map(([k, v]) => h('div', null, h('span', null, k), h('span', null, v)))),
      ),
      form,
    ),
  );
  pw.focus();
}

// ---------- the dashboard ----------

function updateSaveStatus() {
  if (!saveEl) return;
  if (state.saveError) {
    saveEl.className = 'save bad';
    saveEl.textContent = `Not saved: ${state.saveError}`;
  } else if (state.saving || state.dirty.size) {
    saveEl.className = 'save';
    saveEl.textContent = 'Saving…';
  } else {
    saveEl.className = 'save';
    saveEl.textContent = 'All changes saved';
  }
}

function showTab(id) {
  tab = TABS.some((t) => t[0] === id) ? id : 'profile';
  history.replaceState(null, '', `#${tab}`);
  for (const b of document.querySelectorAll('.nav .tab')) {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  const render = TABS.find((t) => t[0] === tab)[2];
  clear(viewEl);
  render(viewEl);
  window.scrollTo(0, 0);
}

function shell() {
  viewEl = h('main', { class: 'view', id: 'view', tabindex: '-1' });
  saveEl = h('div', { class: 'save', role: 'status' });
  const nav = h(
    'nav',
    { class: 'nav', 'aria-label': 'Dashboard sections' },
    h('div', { class: 'wordmark' }, 'Pre-Txt'),
    TABS.map(([id, label]) => h('button', { class: 'tab', 'data-tab': id, onclick: () => showTab(id) }, label)),
    h('div', { class: 'spacer' }),
    saveEl,
    h('button', {
      class: 'btn',
      onclick: async (e) => {
        e.currentTarget.disabled = true;
        try {
          await flush();
          await call('lock');
          await boot();
        } finally {
          e.currentTarget.disabled = false;
        }
      },
    }, 'Lock now'),
  );
  clear(root).append(h('div', { class: 'shell' }, nav, viewEl));
  state.listeners.saveStatus = updateSaveStatus;
  state.listeners.locked = () => gate('unlock', { keepData: true });
  updateSaveStatus();
  showTab(location.hash.replace('#', '') || tab);
}

async function boot() {
  const st = await refreshStatus();
  if (!st.exists) return gate('create');
  if (!st.unlocked) return gate('unlock');
  await reload();
  shell();
}

// Pick up changes made elsewhere (answers saved from a web page, site rules, fill log)
// as long as the user has no unsaved edits.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local' || !changes['pretxt.vault'] || !state.data || state.dirty.size || state.saving) return;
  try {
    const before = JSON.stringify([state.data.answers, state.data.settings.siteRules, state.data.fillLog]);
    const fresh = await call('getData');
    if (state.dirty.size || state.saving) return;
    state.data.answers = fresh.data.answers;
    state.data.fillLog = fresh.data.fillLog;
    state.data.settings.siteRules = fresh.data.settings.siteRules;
    const after = JSON.stringify([state.data.answers, state.data.settings.siteRules, state.data.fillLog]);
    if (before !== after && ['answers', 'sites', 'security'].includes(tab)) showTab(tab);
  } catch {
    /* locked or restarting: the next action will surface it */
  }
});

window.addEventListener('beforeunload', (e) => {
  if (state.dirty.size || state.saving) {
    flush();
    e.preventDefault();
  }
});
window.addEventListener('hashchange', () => state.data && viewEl && showTab(location.hash.replace('#', '')));

boot().catch((e) => {
  clear(root).append(h('main', { class: 'view' }, h('h1', { class: 'page-title' }, 'Pre-Txt could not start'), h('p', { class: 'status bad', role: 'alert' }, e.message)));
});
