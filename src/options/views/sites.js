import { h, clear } from '../../ui/dom.js';
import { state, markDirty } from '../state.js';
import { SITE_RULES } from '../../lib/schema.js';
import { normHost } from '../../lib/util.js';

const LABELS = { ask: 'Ask: show a button, I choose', auto: 'Auto: fill clear matches on load', never: 'Never: stay out of the way' };

export function renderSites(root) {
  const settings = state.data.settings;
  const tableBody = h('tbody');
  const status = h('p', { class: 'status', role: 'status' });

  const ruleSelect = (value, onchange, label) =>
    h('select', { 'aria-label': label, onchange: (e) => onchange(e.target.value) }, SITE_RULES.map((r) => h('option', { value: r, selected: r === value }, LABELS[r])));

  function drawTable() {
    clear(tableBody);
    const hosts = Object.keys(settings.siteRules).sort();
    if (!hosts.length) tableBody.append(h('tr', null, h('td', { colspan: '3', class: 'empty' }, 'No site-specific rules yet. You can also set one from the toolbar popup while you are on a site.')));
    for (const host of hosts) {
      tableBody.append(
        h('tr', null,
          h('td', null, host),
          h('td', null, ruleSelect(settings.siteRules[host], (v) => { settings.siteRules[host] = v; markDirty('settings'); }, `Rule for ${host}`)),
          h('td', null, h('button', { class: 'btn quiet', onclick: () => { delete settings.siteRules[host]; markDirty('settings'); drawTable(); } }, 'Remove')),
        ),
      );
    }
  }

  const hostInput = h('input', { type: 'text', 'aria-label': 'Site address', placeholder: 'example.com' });
  let newRule = 'ask';
  const addBtn = h('button', { class: 'btn', onclick: () => {
    const raw = hostInput.value.trim();
    let host = '';
    try {
      host = normHost(new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname);
    } catch {
      /* invalid */
    }
    if (!host || (!host.includes('.') && host !== 'localhost')) {
      status.className = 'status bad';
      status.textContent = 'Enter a site address such as example.com.';
      return;
    }
    settings.siteRules[host] = newRule;
    markDirty('settings');
    hostInput.value = '';
    status.textContent = '';
    drawTable();
  } }, 'Add');
  hostInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addBtn.click();
  });

  clear(root).append(
    h('h1', { class: 'page-title' }, 'Sites'),
    h('p', { class: 'page-lead' }, 'Choose how Pre-Txt behaves on each site. By default it shows a small button on pages with forms and waits for you.'),
    h(
      'div',
      { class: 'stack' },
      h(
        'section',
        { class: 'card' },
        h('h2', null, 'Everywhere else'),
        h('label', { class: 'field' }, h('span', null, 'Default'), ruleSelect(settings.defaultSiteRule, (v) => { settings.defaultSiteRule = v; markDirty('settings'); }, 'Default rule')),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: settings.showPill, onchange: (e) => { settings.showPill = e.target.checked; markDirty('settings'); } }), 'Show the small Pre-Txt button on pages with forms'),
        h('p', { class: 'hint' }, 'The keyboard shortcut (Alt+Shift+F), the toolbar button and the right-click menu always work, even with the button hidden.'),
      ),
      h(
        'section',
        { class: 'card' },
        h('h2', null, 'Specific sites'),
        h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Site'), h('th', null, 'Behaviour'), h('th', null, ''))), tableBody),
        h('div', { class: 'bar' }, h('label', { class: 'field grow' }, h('span', null, 'Add a site'), hostInput), h('label', { class: 'field' }, h('span', null, 'Behaviour'), ruleSelect('ask', (v) => (newRule = v), 'Behaviour for the new site')), addBtn),
        status,
      ),
    ),
  );
  drawTable();
}
