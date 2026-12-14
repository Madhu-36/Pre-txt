import { h, clear } from '../../ui/dom.js';
import { state, markDirty } from '../state.js';
import { uid } from '../../lib/util.js';
import { similarity } from '../../lib/similarity.js';

const fmt = (t) => new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

export function renderAnswers(root) {
  let query = '';
  let filter = 'all';
  const list = h('div', { class: 'stack', style: 'margin-top:0' });

  const visible = () => {
    let items = [...state.data.answers].sort((a, b) => b.updatedAt - a.updatedAt);
    if (filter === 'approved') items = items.filter((a) => a.status === 'approved');
    if (filter === 'draft') items = items.filter((a) => a.status !== 'approved');
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      items = items
        .map((a) => ({ a, s: a.question.toLowerCase().includes(q) || a.answer.toLowerCase().includes(q) || a.tags.some((t) => t.toLowerCase().includes(q)) ? 1 : similarity(query, a.question) }))
        .filter((x) => x.s >= 0.5)
        .sort((x, y) => y.s - x.s)
        .map((x) => x.a);
    }
    return items;
  };

  function card(a) {
    let committed = a.answer;
    const statusBadge = h('span', { class: `badge ${a.status === 'approved' ? 'ok' : 'warn'}` }, a.status === 'approved' ? 'Approved' : 'Unreviewed draft');
    const approveBtn = h('button', {
      class: 'btn',
      onclick: () => {
        a.status = a.status === 'approved' ? 'draft' : 'approved';
        a.updatedAt = Date.now();
        markDirty('answers');
        draw();
      },
    }, a.status === 'approved' ? 'Mark as draft' : 'Approve');

    const historySlot = h('div');
    function drawHistory() {
      clear(historySlot);
      if (!a.history || !a.history.length) return;
      historySlot.append(
        h(
          'details',
          null,
          h('summary', null, `Earlier versions (${a.history.length})`),
          a.history.slice().reverse().map((v) => h('div', { class: 'item', style: 'margin-top:8px' }, h('div', { class: 'meta' }, fmt(v.at)), h('div', { class: 'pre' }, v.answer), h('div', { class: 'actions' }, h('button', {
            class: 'btn',
            onclick: () => {
              a.history = [...a.history, { answer: a.answer, at: Date.now() }].slice(-10);
              a.answer = v.answer;
              a.updatedAt = Date.now();
              answerBox.value = a.answer;
              committed = a.answer;
              markDirty('answers');
              drawHistory();
            },
          }, 'Restore this version')))),
        ),
      );
    }

    const answerBox = h('textarea', {
      rows: '5',
      'aria-label': 'Answer',
      oninput: (e) => {
        a.answer = e.target.value;
        a.updatedAt = Date.now();
        markDirty('answers');
      },
      onchange: (e) => {
        const v = e.target.value;
        if (committed && committed !== v) {
          a.history = [...(a.history || []), { answer: committed, at: Date.now() }].slice(-10);
          markDirty('answers');
          drawHistory();
        }
        committed = v;
      },
    });
    answerBox.value = a.answer;

    const shortBox = h('textarea', {
      rows: '2',
      'aria-label': 'Short version',
      placeholder: 'Optional: a shorter version, used when a box has a small character limit',
      oninput: (e) => {
        a.shortAnswer = e.target.value;
        markDirty('answers');
      },
    });
    shortBox.value = a.shortAnswer || '';

    const qInput = h('input', { type: 'text', 'aria-label': 'Question', oninput: (e) => { a.question = e.target.value; markDirty('answers'); } });
    qInput.value = a.question;

    const tagsInput = h('input', { type: 'text', 'aria-label': 'Tags', placeholder: 'motivation, leadership', oninput: (e) => {
      a.tags = e.target.value.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 10);
      markDirty('answers');
    } });
    tagsInput.value = (a.tags || []).join(', ');

    drawHistory();
    return h(
      'section',
      { class: 'card' },
      h('div', { class: 'top', style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap' }, statusBadge, h('span', { class: 'badge muted' }, a.source === 'ai' ? 'Drafted by AI' : 'Written by you'), h('span', { class: 'meta' }, `${a.host ? `${a.host} · ` : ''}updated ${fmt(a.updatedAt)}`)),
      h('label', { class: 'field' }, h('span', null, 'Question'), qInput),
      h('label', { class: 'field' }, h('span', null, 'Answer'), answerBox),
      h('label', { class: 'field' }, h('span', null, 'Short version'), shortBox),
      h('label', { class: 'field' }, h('span', null, 'Tags'), tagsInput),
      historySlot,
      h('div', { class: 'actions' }, approveBtn, h('button', { class: 'btn danger', onclick: () => {
        if (!confirm('Delete this answer?')) return;
        state.data.answers = state.data.answers.filter((x) => x !== a);
        markDirty('answers');
        draw();
      } }, 'Delete')),
    );
  }

  function draw() {
    clear(list);
    const items = visible();
    if (!items.length) {
      list.append(h('p', { class: 'empty' }, state.data.answers.length ? 'No answers match.' : 'No saved answers yet. When you draft or write an answer on a form, Pre-Txt can keep it here so you never answer the same question twice.'));
    } else list.append(...items.map(card));
  }

  const search = h('input', { type: 'search', 'aria-label': 'Search answers', placeholder: 'Search by question, answer or tag', oninput: (e) => { query = e.target.value; draw(); } });
  const sel = h('select', { 'aria-label': 'Filter', onchange: (e) => { filter = e.target.value; draw(); } }, [['all', 'All'], ['approved', 'Approved'], ['draft', 'Unreviewed drafts']].map(([v, l]) => h('option', { value: v }, l)));

  clear(root).append(
    h('h1', { class: 'page-title' }, 'Answer Bank'),
    h('p', { class: 'page-lead' }, 'Answers to the questions forms keep asking. Pre-Txt suggests a saved answer when a new form asks something similar, even if it is worded differently. Only approved answers are pre-selected for filling.'),
    h(
      'div',
      { class: 'stack' },
      h(
        'div',
        { class: 'card' },
        h('div', { class: 'search' }, search, sel),
        h('div', { class: 'actions' },
          h('button', { class: 'btn pri', onclick: () => {
            const now = Date.now();
            state.data.answers.push({ id: uid('ans'), question: 'New question', answer: '', shortAnswer: '', tags: [], source: 'manual', status: 'approved', host: '', createdAt: now, updatedAt: now, history: [] });
            markDirty('answers');
            query = '';
            filter = 'all';
            search.value = '';
            sel.value = 'all';
            draw();
          } }, 'Add an answer'),
          h('button', { class: 'btn', onclick: () => {
            const url = URL.createObjectURL(new Blob([JSON.stringify(state.data.answers, null, 2)], { type: 'application/json' }));
            const a = h('a', { href: url, download: 'pre-txt-answers.json' });
            document.body.append(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          } }, 'Export as JSON'),
        ),
      ),
      list,
    ),
  );
  draw();
}
