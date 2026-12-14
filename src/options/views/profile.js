import { h, clear, put } from '../../ui/dom.js';
import { state, markDirty, viewProfile } from '../state.js';
import {
  PROFILE_SECTIONS, DOC_KINDS, MAX_DOC_BYTES, SENSITIVE_SCALARS,
  emptyProfile, emptyListItem, normalizeProfile,
} from '../../lib/schema.js';
import { call } from '../../ui/api.js';
import { uid } from '../../lib/util.js';
import { bytesToB64 } from '../../lib/crypto.js';

let rootEl = null;

function fieldEl(f, value, onInput, { masked = false } = {}) {
  if (f.type === 'checkbox') {
    return h('label', { class: 'check wide' }, h('input', { type: 'checkbox', checked: !!value, onchange: (e) => onInput(e.target.checked) }), f.label);
  }
  let input;
  if (f.type === 'textarea') input = h('textarea', { rows: '3', class: masked ? 'masked' : '', placeholder: f.placeholder || '', oninput: (e) => onInput(e.target.value) });
  else if (f.type === 'select') {
    input = h('select', { onchange: (e) => onInput(e.target.value) }, f.options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
  } else {
    input = h('input', { type: f.type || 'text', placeholder: f.placeholder || '', autocomplete: 'off', class: masked ? 'masked' : '', oninput: (e) => onInput(e.target.value) });
  }
  if (f.type !== 'select') input.value = value || '';
  return h('label', { class: `field${f.type === 'textarea' ? ' wide' : ''}` }, h('span', null, f.label), input);
}

function iconBtn(label, text, onclick, disabled = false) {
  return h('button', { class: 'btn quiet', 'aria-label': label, title: label, disabled, onclick }, text);
}

// ---------- sections ----------

function scalarSection(s, profile) {
  return h(
    'section',
    { class: `card${s.sensitive ? ' protected' : ''}` },
    h('h2', null, s.title),
    s.hint ? h('p', { class: 'hint' }, s.hint) : null,
    h(
      'div',
      { class: 'grid' },
      s.fields.map((f) =>
        fieldEl(f, profile.fields[f.key], (v) => {
          if (v) profile.fields[f.key] = v;
          else delete profile.fields[f.key];
          markDirty('profiles');
        }, { masked: SENSITIVE_SCALARS.has(f.key) }),
      ),
    ),
  );
}

function listSection(s, profile) {
  const list = profile[s.listKey];
  const el = h('section', { class: 'card' });
  const rebuild = () => el.replaceWith(listSection(s, profile));

  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    markDirty('profiles');
    rebuild();
  };

  put(el, h('h2', null, s.title), s.hint ? h('p', { class: 'hint' }, s.hint) : null);
  if (!list.length) el.append(h('p', { class: 'empty' }, 'Nothing here yet.'));

  list.forEach((it, i) => {
    el.append(
      h(
        'div',
        { class: 'item' },
        h(
          'div',
          { class: 'top' },
          s.defaultable
            ? h('label', { class: 'check' }, h('input', {
                type: 'radio',
                name: `default-${s.listKey}`,
                checked: !!it.isDefault,
                onchange: () => {
                  list.forEach((x) => (x.isDefault = x === it));
                  markDirty('profiles');
                },
              }), 'Use by default')
            : h('span', { class: 'muted' }, `${s.singular} ${i + 1}`),
          h(
            'div',
            { class: 'tools' },
            iconBtn('Move up', '↑', () => move(i, -1), i === 0),
            iconBtn('Move down', '↓', () => move(i, 1), i === list.length - 1),
            iconBtn('Remove', 'Remove', () => {
              const wasDefault = it.isDefault;
              list.splice(i, 1);
              if (wasDefault && list.length) list[0].isDefault = true;
              markDirty('profiles');
              rebuild();
            }),
          ),
        ),
        h('div', { class: 'grid' }, s.itemFields.map((f) => fieldEl(f, it[f.key], (v) => {
          it[f.key] = v;
          markDirty('profiles');
        }))),
      ),
    );
  });

  el.append(
    h('div', { class: 'actions' }, h('button', {
      class: 'btn',
      onclick: () => {
        const it = emptyListItem(s);
        if (s.defaultable && !list.length) it.isDefault = true;
        list.push(it);
        markDirty('profiles');
        rebuild();
      },
    }, `+ ${s.addLabel}`)),
  );
  return el;
}

function customSection(profile) {
  const el = h('section', { class: 'card' });
  const rebuild = () => el.replaceWith(customSection(profile));
  el.append(
    h('h2', null, 'Your own fields'),
    h('p', { class: 'hint' }, 'Anything else a form might ask for. Pre-Txt matches a form label to the name or to any of the alternative names.'),
  );
  if (!profile.custom.length) el.append(h('p', { class: 'empty' }, 'No custom fields yet.'));
  profile.custom.forEach((c, i) => {
    el.append(
      h(
        'div',
        { class: 'item' },
        h(
          'div',
          { class: 'top' },
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: c.sensitive, onchange: (e) => { c.sensitive = e.target.checked; markDirty('profiles'); rebuild(); } }), 'Protected (ask for my password before filling)'),
          iconBtn('Remove', 'Remove', () => { profile.custom.splice(i, 1); markDirty('profiles'); rebuild(); }),
        ),
        h(
          'div',
          { class: 'grid' },
          fieldEl({ label: 'Name', placeholder: 'Frequent flyer number' }, c.name, (v) => { c.name = v; markDirty('profiles'); }),
          fieldEl({ label: 'Other names it may go by', placeholder: 'FF number, miles ID' }, c.aliases, (v) => { c.aliases = v; markDirty('profiles'); }),
          fieldEl({ label: 'Value', type: 'textarea' }, c.value, (v) => { c.value = v; markDirty('profiles'); }, { masked: c.sensitive }),
        ),
      ),
    );
  });
  el.append(h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => { profile.custom.push({ id: uid('cu'), name: '', aliases: '', value: '', sensitive: false }); markDirty('profiles'); rebuild(); } }, '+ Add a field')));
  return el;
}

const fmtSize = (n) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function documentsSection(profile) {
  const el = h('section', { class: 'card' });
  const rebuild = () => el.replaceWith(documentsSection(profile));
  const status = h('p', { class: 'status', role: 'status' });
  el.append(
    h('h2', null, 'Documents'),
    h('p', { class: 'hint' }, `Résumé, cover letter and similar files. Pre-Txt attaches them to upload fields it recognises. Up to ${MAX_DOC_BYTES / 1024 / 1024} MB each, stored encrypted.`),
  );
  if (!profile.documents.length) el.append(h('p', { class: 'empty' }, 'No documents yet.'));
  profile.documents.forEach((d, i) => {
    el.append(
      h(
        'div',
        { class: 'item' },
        h(
          'div',
          { class: 'top' },
          h('span', null, h('b', null, d.name), h('span', { class: 'muted' }, `  ${fmtSize(d.size)}`)),
          iconBtn('Remove', 'Remove', () => { profile.documents.splice(i, 1); markDirty('profiles'); rebuild(); }),
        ),
        h('label', { class: 'field' }, h('span', null, 'Use it as'), h('select', { onchange: (e) => { d.kind = e.target.value; markDirty('profiles'); } }, DOC_KINDS.map(([v, l]) => h('option', { value: v, selected: v === d.kind }, l)))),
      ),
    );
  });
  const picker = h('input', {
    type: 'file',
    accept: '.pdf,.doc,.docx,.txt,.rtf,.odt',
    class: 'sr-only',
    id: 'doc-picker',
    onchange: async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      if (file.size > MAX_DOC_BYTES) {
        status.className = 'status bad';
        status.textContent = `${file.name} is larger than ${MAX_DOC_BYTES / 1024 / 1024} MB.`;
        return;
      }
      const data = bytesToB64(new Uint8Array(await file.arrayBuffer()));
      const lower = file.name.toLowerCase();
      const kind = /cover/.test(lower) ? 'coverLetter' : /resume|cv/.test(lower) ? 'resume' : profile.documents.some((x) => x.kind === 'resume') ? 'other' : 'resume';
      profile.documents.push({ id: uid('doc'), kind, name: file.name, mime: file.type || 'application/octet-stream', size: file.size, data });
      markDirty('profiles');
      rebuild();
    },
  });
  el.append(h('div', { class: 'actions' }, h('label', { class: 'btn', for: 'doc-picker', tabindex: '0', onkeydown: (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), picker.click()) }, '+ Add a document'), picker), status);
  return el;
}

// ---------- page ----------

export function renderProfile(root) {
  rootEl = root;
  draw();
}

function draw() {
  const root = rootEl;
  clear(root);
  const profile = viewProfile();
  const isActive = state.data.activeProfileId === profile.id;

  const select = h('select', {
    'aria-label': 'Profile',
    onchange: (e) => {
      state.viewProfileId = e.target.value;
      draw();
    },
  }, state.data.profiles.map((p) => h('option', { value: p.id, selected: p.id === profile.id }, p.name || 'Untitled')));

  const nameInput = h('input', { type: 'text', maxlength: '60', 'aria-label': 'Profile name', oninput: (e) => {
    profile.name = e.target.value;
    select.selectedOptions[0].textContent = profile.name || 'Untitled';
    markDirty('profiles');
  } });
  nameInput.value = profile.name;

  root.append(
    h('h1', { class: 'page-title' }, 'Your details'),
    h('p', { class: 'page-lead' }, 'Everything here is encrypted on this computer. The more you add, the more forms Pre-Txt can fill. Changes save automatically.'),
    h(
      'div',
      { class: 'stack' },
      h(
        'div',
        { class: 'card' },
        h(
          'div',
          { class: 'bar' },
          h('label', { class: 'field' }, h('span', null, 'Profile'), select),
          h('label', { class: 'field grow' }, h('span', null, 'Profile name'), nameInput),
          isActive
            ? h('span', { class: 'badge ok', title: 'Pre-Txt fills forms with this profile' }, 'Used for filling')
            : h('button', { class: 'btn', onclick: async () => { state.data.activeProfileId = profile.id; await call('setActiveProfile', { id: profile.id }); draw(); } }, 'Use for filling'),
        ),
        h(
          'div',
          { class: 'actions' },
          h('button', { class: 'btn', onclick: () => { const p = emptyProfile('New profile'); state.data.profiles.push(p); state.viewProfileId = p.id; markDirty('profiles'); draw(); } }, 'New profile'),
          h('button', { class: 'btn', onclick: () => {
            const copy = normalizeProfile(structuredClone(profile));
            copy.id = uid('p');
            copy.name = `${profile.name} (copy)`.slice(0, 60);
            state.data.profiles.push(copy);
            state.viewProfileId = copy.id;
            markDirty('profiles');
            draw();
          } }, 'Duplicate'),
          h('button', { class: 'btn danger', disabled: state.data.profiles.length < 2, onclick: () => {
            if (!confirm(`Delete the profile "${profile.name}" and everything in it?`)) return;
            state.data.profiles = state.data.profiles.filter((p) => p.id !== profile.id);
            if (state.data.activeProfileId === profile.id) {
              state.data.activeProfileId = state.data.profiles[0].id;
              markDirty('activeProfileId');
            }
            state.viewProfileId = state.data.activeProfileId;
            markDirty('profiles');
            draw();
          } }, 'Delete'),
        ),
      ),
      ...PROFILE_SECTIONS.map((s) => (s.kind === 'list' ? listSection(s, profile) : scalarSection(s, profile))),
      customSection(profile),
      documentsSection(profile),
    ),
  );
}
