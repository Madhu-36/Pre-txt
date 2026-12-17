import { h, clear } from '../../ui/dom.js';
import { call } from '../../ui/api.js';
import { state, markDirty, viewProfile } from '../state.js';
import { mergeImport, LIST_SECTIONS, PROFILE_SECTIONS } from '../../lib/schema.js';
import { describeImport } from '../../lib/parser.js';
import { configuredProvidersCount } from './shared.js';

const fieldLabel = Object.fromEntries(PROFILE_SECTIONS.filter((s) => s.kind === 'scalar').flatMap((s) => s.fields.map((f) => [f.key, f.label])));

function preview(imp) {
  const rows = [];
  for (const [k, v] of Object.entries(imp.fields || {})) rows.push([fieldLabel[k] || k, v.length > 120 ? `${v.slice(0, 120)}…` : v]);
  for (const s of LIST_SECTIONS) {
    for (const it of imp[s.listKey] || []) {
      const parts = s.itemFields.filter((f) => f.type !== 'checkbox' && it[f.key]).map((f) => it[f.key]);
      rows.push([s.singular, parts.join(' · ')]);
    }
  }
  return h('table', { class: 'table' }, h('tbody', null, rows.map(([k, v]) => h('tr', null, h('th', { scope: 'row' }, k), h('td', { class: 'mono' }, v)))));
}

export function renderImport(root) {
  const profile = viewProfile();
  let imported = null;
  const text = h('textarea', { rows: '10', 'aria-label': 'Text to read', placeholder: 'Paste anything: a resume, a bio, notes, a list of details.\n\nName: Ada Lovelace\nEmail: ada@example.com\nPhone: +1 555 010 0199\nLinkedIn: linkedin.com/in/ada' });
  const status = h('p', { class: 'status', role: 'status' });
  const result = h('div', { class: 'stack', style: 'margin-top:0' });
  const local = h('button', { class: 'btn' }, 'Read it here (offline)');
  const ai = h('button', { class: 'btn pri' }, 'Read with AI');
  const clearBtn = h('button', {
    class: 'btn quiet',
    onclick: () => {
      text.value = '';
      imported = null;
      clear(result);
      status.className = 'status';
      status.textContent = '';
      text.focus();
    },
  }, 'Clear');
  const hasAI = configuredProvidersCount() > 0;

  const show = (imp, via) => {
    imported = imp;
    clear(result);
    const summary = describeImport(imp);
    if (summary === 'nothing recognised') {
      status.className = 'status warn';
      status.textContent = via === 'local' ? 'Nothing recognised. The offline reader understands labelled lines like "Email: …" and contact details. Try the AI reader for resumes and prose.' : 'Nothing recognised in that text.';
      return;
    }
    status.className = 'status ok';
    status.textContent = `Found ${summary}.`;
    const replace = h('input', { type: 'checkbox', id: 'replace' });
    const done = h('p', { class: 'status', role: 'status' });
    result.append(
      h(
        'section',
        { class: 'card' },
        h('h2', null, `Ready to add to "${profile.name}"`),
        preview(imp),
        h('label', { class: 'check', for: 'replace' }, replace, h('span', { style: 'font-weight:500' }, 'Replace details I already have')),
        h('div', { class: 'actions' }, h('button', {
          class: 'btn pri',
          onclick: () => {
            const s = mergeImport(profile, imp, { overwrite: replace.checked });
            markDirty('profiles');
            done.className = 'status ok';
            done.textContent = `Added ${s.fields} detail${s.fields === 1 ? '' : 's'} and ${s.items} item${s.items === 1 ? '' : 's'}. Review them in the Profile tab.`;
          },
        }, 'Add to my profile')),
        done,
      ),
    );
  };

  local.addEventListener('click', async () => {
    if (!text.value.trim()) return;
    status.className = 'status';
    try {
      const { imported: imp } = await call('parseLocal', { text: text.value });
      show(imp, 'local');
    } catch (e) {
      status.className = 'status bad';
      status.textContent = e.message;
    }
  });

  ai.addEventListener('click', async () => {
    if (!text.value.trim()) return;
    if (!hasAI) {
      status.className = 'status warn';
      status.textContent = 'Set up an AI provider first (AI setup tab). The offline reader works without one.';
      return;
    }
    ai.disabled = local.disabled = true;
    status.className = 'status';
    status.textContent = 'Reading with AI…';
    try {
      const { result: r } = await call('aiParse', { text: text.value });
      if (!r.ok) {
        status.className = 'status bad';
        status.textContent = r.error;
      } else show(r.imported, 'ai');
    } catch (e) {
      status.className = 'status bad';
      status.textContent = e.message;
    } finally {
      ai.disabled = local.disabled = false;
    }
  });

  clear(root).append(
    h('h1', { class: 'page-title' }, 'Import'),
    h('p', { class: 'page-lead' }, 'Paste your details in any shape. Pre-Txt sorts them into the right places and shows you what it found before anything is saved.'),
    h(
      'div',
      { class: 'stack' },
      h(
        'div',
        { class: 'card' },
        h('p', { class: 'meta' }, `Target profile: ${profile.name}`),
        text,
        h('div', { class: 'actions' }, local, ai, clearBtn),
        h('p', { class: 'meta' }, 'The offline reader stays on this computer and handles contact details, links and labelled lines. The AI reader also understands resumes and prose, and sends the text you pasted to your chosen AI provider.'),
        status,
      ),
      result,
    ),
  );
}
