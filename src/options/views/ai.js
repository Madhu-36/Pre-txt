import { h, clear } from '../../ui/dom.js';
import { call } from '../../ui/api.js';
import { state, markDirty, flush } from '../state.js';
import { PROVIDERS, buildChatUrl } from '../../lib/providers.js';
import { isConfigured } from '../../lib/ai.js';

// Custom (non-local) endpoints need the browser's permission to be contacted. Must run inside a click handler.
async function ensureHostPermission(endpoint) {
  let u;
  try {
    u = new URL(buildChatUrl(endpoint));
  } catch {
    throw new Error('That endpoint is not a valid URL.');
  }
  if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return;
  const origins = [`${u.protocol}//${u.hostname}/*`];
  if (await chrome.permissions.contains({ origins })) return;
  if (!(await chrome.permissions.request({ origins }))) throw new Error(`Permission to contact ${u.hostname} was not granted.`);
}

export function renderAI(root) {
  const ai = state.data.settings.ai;
  const list = h('div', { class: 'stack', style: 'margin-top:0' });
  const slots = new Map(); // provider id -> element holding its status badge

  const ordinal = (n) => `${n}${['st', 'nd', 'rd'][n - 1] || 'th'}`;
  function refreshBadges() {
    const active = ai.order.filter((x) => isConfigured(state.data.settings, x));
    for (const [id, slot] of slots) {
      clear(slot);
      if (active.includes(id)) slot.append(h('span', { class: 'badge ok' }, `Used ${ordinal(active.indexOf(id) + 1)}`));
      else if (ai.enabled[id]) slot.append(h('span', { class: 'badge warn' }, 'Needs details'));
    }
  }

  const move = (id, d) => {
    const i = ai.order.indexOf(id);
    const j = i + d;
    if (j < 0 || j >= ai.order.length) return;
    [ai.order[i], ai.order[j]] = [ai.order[j], ai.order[i]];
    markDirty('settings');
    draw();
  };

  function card(id, i) {
    const p = PROVIDERS[id];
    const status = h('p', { class: 'status', role: 'status' });
    const slot = h('span');
    slots.set(id, slot);
    const need = (txt) => h('span', { class: 'meta' }, txt);
    const key = h('input', { type: 'password', autocomplete: 'off', 'aria-label': `${p.label} API key`, placeholder: 'Paste your key', oninput: (e) => { ai.keys[id] = e.target.value.trim(); markDirty('settings'); refreshBadges(); } });
    key.value = ai.keys[id] || '';
    const model = h('input', { type: 'text', 'aria-label': `${p.label} model`, oninput: (e) => { ai.models[id] = e.target.value.trim(); markDirty('settings'); refreshBadges(); } });
    model.value = ai.models[id] || '';
    const endpoint = h('input', { type: 'text', 'aria-label': `${p.label} address`, placeholder: 'https://…', oninput: (e) => { ai.endpoints[id] = e.target.value.trim(); markDirty('settings'); refreshBadges(); } });
    endpoint.value = ai.endpoints[id] || '';

    const test = h('button', {
      class: 'btn',
      onclick: async (e) => {
        e.target.disabled = true;
        status.className = 'status';
        status.textContent = 'Testing…';
        try {
          if (!ai.enabled[id]) throw new Error('Turn this provider on first.');
          if (p.needsKey && !ai.keys[id]) throw new Error('Paste your API key first.');
          if (!ai.models[id]) throw new Error('Enter a model name first.');
          if ((p.local || p.custom) && !buildChatUrl(ai.endpoints[id])) throw new Error('Enter a valid http:// or https:// address.');
          if (p.custom) await ensureHostPermission(ai.endpoints[id]);
          await flush();
          const { result } = await call('aiTest', { provider: id });
          status.className = `status ${result.ok ? 'ok' : 'bad'}`;
          status.textContent = result.ok ? `Works. ${result.model} replied: "${result.sample}"` : result.error;
        } catch (err) {
          status.className = 'status bad';
          status.textContent = err.message;
        } finally {
          e.target.disabled = false;
        }
      },
    }, 'Test');

    return h(
      'section',
      { class: 'card provider' },
      h(
        'div',
        { class: 'head' },
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: ai.enabled[id], onchange: (e) => { ai.enabled[id] = e.target.checked; markDirty('settings'); draw(); } }), h('span', { class: 'title' }, p.label)),
        slot,
        h('div', { class: 'tools' }, h('button', { class: 'btn quiet', 'aria-label': `Try ${p.label} earlier`, disabled: i === 0, onclick: () => move(id, -1) }, '↑'), h('button', { class: 'btn quiet', 'aria-label': `Try ${p.label} later`, disabled: i === ai.order.length - 1, onclick: () => move(id, 1) }, '↓')),
      ),
      h('p', { class: 'meta' }, p.help, p.keyUrl ? [' ', h('a', { href: p.keyUrl, target: '_blank', rel: 'noopener noreferrer' }, p.needsKey ? 'Get a key' : 'Download')] : null),
      ai.enabled[id]
        ? h(
            'div',
            { class: 'grid' },
            p.needsKey ? h('label', { class: 'field' }, h('span', null, 'API key'), key) : null,
            h('label', { class: 'field' }, h('span', null, 'Model'), model),
            p.local || p.custom ? h('label', { class: 'field wide' }, h('span', null, p.custom ? 'Endpoint address' : 'Address'), endpoint) : null,
          )
        : null,
      ai.enabled[id] ? h('div', { class: 'actions' }, test, need('Saves automatically. The key stays in your encrypted vault.')) : null,
      status,
    );
  }

  function draw() {
    slots.clear();
    clear(list).append(...ai.order.map(card));
    refreshBadges();
  }

  clear(root).append(
    h('h1', { class: 'page-title' }, 'AI setup'),
    h('p', { class: 'page-lead' }, 'Pre-Txt can use a free AI to draft answers to open questions and to read pasted text. Turn on one or more. They are tried in the order shown, so a local model can go first and a free cloud model can step in when it is busy.'),
    h(
      'div',
      { class: 'stack' },
      h(
        'section',
        { class: 'card' },
        h('h2', null, 'What gets sent'),
        h('p', { class: 'hint' }, 'Only when you ask for a draft. Never your contact details, addresses or ID numbers. Free cloud tiers may keep or learn from what you send, so use a local model if that matters to you.'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: ai.shareProfileFacts, onchange: (e) => { ai.shareProfileFacts = e.target.checked; markDirty('settings'); } }), 'Share my work and education summary, so answers are about me'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: ai.sharePageContext, onchange: (e) => { ai.sharePageContext = e.target.checked; markDirty('settings'); } }), 'Share the form page’s title and visible text, so answers fit the job'),
      ),
      list,
    ),
  );
  draw();
}
