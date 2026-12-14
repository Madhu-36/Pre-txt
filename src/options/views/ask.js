import { h, clear } from '../../ui/dom.js';
import { call } from '../../ui/api.js';
import { state, markDirty } from '../state.js';
import { upsertAnswer } from '../../lib/answers.js';
import { configuredProvidersCount } from './shared.js';

export function renderAsk(root) {
  const question = h('textarea', { rows: '3', 'aria-label': 'Your question', placeholder: 'Ask about your saved details, or ask for help writing an answer.\nFor example: "Write two sentences on why I would be a good fit for a data analyst role."' });
  const grounded = h('input', { type: 'checkbox', checked: true, id: 'grounded' });
  const status = h('p', { class: 'status', role: 'status' });
  const out = h('div', { class: 'stack', style: 'margin-top:0' });
  const ask = h('button', { class: 'btn pri' }, 'Ask');
  question.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !ask.disabled) ask.click();
  });

  const configured = configuredProvidersCount();

  ask.addEventListener('click', async () => {
    const q = question.value.trim();
    if (!q) return;
    ask.disabled = true;
    status.className = 'status';
    status.textContent = 'Thinking…';
    clear(out);
    try {
      const { result } = await call('aiAsk', { question: q, grounded: grounded.checked });
      if (!result.ok) {
        status.className = 'status bad';
        status.textContent = result.error;
        return;
      }
      status.textContent = '';
      const answer = h('textarea', { rows: '6', 'aria-label': 'Answer' });
      answer.value = result.answer;
      const saved = h('p', { class: 'status', role: 'status' });
      out.append(
        h(
          'section',
          { class: 'card' },
          h('h2', null, 'Answer'),
          answer,
          h('p', { class: 'meta' }, `From ${result.provider} (${result.model}). Check it before you rely on it. You can edit it here.`),
          h('div', { class: 'actions' },
            h('button', { class: 'btn', onclick: async () => {
              try {
                await navigator.clipboard.writeText(answer.value);
                saved.className = 'status ok';
                saved.textContent = 'Copied.';
              } catch {
                saved.className = 'status bad';
                saved.textContent = 'Could not copy to clipboard.';
              }
            } }, 'Copy'),
            h('button', { class: 'btn pri', onclick: () => {
              upsertAnswer(state.data, { question: q.slice(0, 1000), answer: answer.value, source: 'ai', status: 'draft' });
              markDirty('answers');
              saved.className = 'status ok';
              saved.textContent = 'Saved to the Answer Bank as an unreviewed draft.';
            } }, 'Save to Answer Bank'),
          ),
          saved,
        ),
      );
    } catch (e) {
      status.className = 'status bad';
      status.textContent = e.message;
    } finally {
      ask.disabled = false;
    }
  });

  clear(root).append(
    h('h1', { class: 'page-title' }, 'Ask AI'),
    h('p', { class: 'page-lead' }, 'Ask a question, get an answer, and keep the good ones in your Answer Bank. When "use my saved details" is on, the AI only sees your work and education summary, never your contact details or ID numbers.'),
    h(
      'div',
      { class: 'stack' },
      configured
        ? null
        : h('div', { class: 'card' }, h('p', null, 'No AI provider is set up yet. Free options exist, and one takes about a minute.'), h('div', { class: 'actions' }, h('a', { class: 'btn pri', href: '#ai' }, 'Set up a free AI'))),
      h('div', { class: 'card' }, question, h('label', { class: 'check', for: 'grounded' }, grounded, h('span', { style: 'font-weight:500' }, 'Use my saved details')), h('div', { class: 'actions' }, ask), status),
      out,
    ),
  );
}
