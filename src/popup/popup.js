import { call } from '../ui/api.js';
import { h, clear, put } from '../ui/dom.js';
import { hostFromUrl } from '../lib/util.js';

const app = document.getElementById('app');
let host = '';

async function currentHost() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && /^https?:/i.test(tab.url || '')) return hostFromUrl(tab.url);
  } catch {
    /* no tab access */
  }
  return '';
}

const header = () =>
  h('div', { class: 'head' }, h('span', { class: 'wordmark' }, 'Pre-Txt'), h('span', { class: 'tag' }, 'Type it once.'));

function renderSetup() {
  clear(app).append(
    header(),
    h(
      'div',
      { class: 'card' },
      h('p', null, 'Create your vault to get started. Your details stay encrypted on this computer, protected by a master password.'),
      h('button', { class: 'btn pri big', onclick: () => call('openOptions').then(() => window.close()) }, 'Create my vault'),
    ),
  );
}

function renderLocked(error = '') {
  const pw = h('input', { type: 'password', 'aria-label': 'Master password', placeholder: 'Master password', autocomplete: 'current-password' });
  const status = h('p', { class: 'status bad', role: 'alert' }, error);
  const go = async () => {
    if (!pw.value) {
      status.textContent = 'Enter your master password.';
      pw.focus();
      return;
    }
    try {
      await call('unlock', { password: pw.value });
      await render();
    } catch (e) {
      status.textContent = e.message;
      pw.select();
    }
  };
  pw.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  clear(app).append(
    header(),
    h('div', { class: 'card' }, h('h2', null, 'Pre-Txt is locked'), pw, status, h('button', { class: 'btn pri', onclick: go }, 'Unlock')),
  );
  pw.focus();
}

async function renderReady(st) {
  const fillStatus = h('p', { class: 'status', role: 'status' });
  const fill = h(
    'button',
    {
      class: 'btn pri big',
      onclick: async () => {
        fill.disabled = true;
        fillStatus.className = 'status';
        fillStatus.textContent = '';
        try {
          const r = await call('fillActiveTab');
          if (r.ok === false || r.error) throw new Error(r.error);
          window.close();
        } catch (e) {
          fill.disabled = false;
          fillStatus.className = 'status bad';
          fillStatus.textContent = e.message;
        }
      },
    },
    'Fill this page',
  );

  const activeProfile = st.profiles.find((p) => p.id === st.activeProfileId) || st.profiles[0];
  const profileCard =
    st.profiles.length > 1
      ? h(
          'div',
          { class: 'card' },
          h('label', { class: 'field' }, h('span', null, 'Profile'), h(
            'select',
            {
              onchange: async (e) => {
                try {
                  await call('setActiveProfile', { id: e.target.value });
                  fillStatus.className = 'status';
                  fillStatus.textContent = '';
                } catch (err) {
                  fillStatus.className = 'status bad';
                  fillStatus.textContent = err.message;
                }
              },
            },
            st.profiles.map((p) => h('option', { value: p.id, selected: p.id === st.activeProfileId }, p.name)),
          )),
        )
      : null;

  let siteCard = null;
  if (host) {
    const { rule } = await call('siteRule', { host });
    const currentRule = rule || 'ask';
    const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': `Pre-Txt on ${host}` });
    for (const [value, label] of [['ask', 'Ask'], ['auto', 'Auto'], ['never', 'Never']]) {
      seg.append(
        h(
          'label',
          null,
          h('input', {
            type: 'radio',
            name: 'rule',
            value,
            checked: currentRule === value,
            onchange: async () => {
              try {
                await call('setSiteRule', { host, rule: value });
                hint.textContent = hints[value];
                fillStatus.className = 'status';
                fillStatus.textContent = '';
              } catch (err) {
                fillStatus.className = 'status bad';
                fillStatus.textContent = err.message;
              }
            },
          }),
          label,
        ),
      );
    }
    const hints = {
      ask: 'Shows a small button on forms. You choose when to fill.',
      auto: 'Fills clearly recognised fields as the page loads, with Undo.',
      never: 'Pre-Txt stays out of the way on this site.',
    };
    const hint = h('p', { class: 'hint' }, hints[currentRule]);
    siteCard = h('div', { class: 'card' }, h('h2', null, `On ${host}`), seg, hint);
  }

  put(
    clear(app),
    header(),
    fill,
    fillStatus,
    profileCard,
    siteCard,
    h(
      'div',
      { class: 'links' },
      h('button', { class: 'btn quiet', onclick: () => chrome.runtime.openOptionsPage() }, 'Open dashboard'),
      h('button', { class: 'btn quiet', onclick: async () => { await call('lock'); await render(); } }, 'Lock now'),
    ),
    h('p', { class: 'hint' }, st.profiles.length === 1 && activeProfile?.name ? `Profile: ${activeProfile.name} · Shortcut: Alt+Shift+F` : 'Shortcut: Alt+Shift+F'),
  );
}

async function render() {
  try {
    const st = await call('status');
    if (!st.exists) return renderSetup();
    if (!st.unlocked) return renderLocked();
    return await renderReady(st);
  } catch (e) {
    clear(app).append(header(), h('p', { class: 'status bad', role: 'alert' }, e.message));
  }
}

host = await currentHost();
await render();
