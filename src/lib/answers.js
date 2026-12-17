// Answer Bank helpers. All pure functions over plain data.

import { uid, norm } from './util.js';
import { cleanTags } from './schema.js';
import { similarity } from './similarity.js';

export const MIN_SUGGEST_SCORE = 0.55;

export function findSimilar(answers, question, { min = MIN_SUGGEST_SCORE, limit = 3 } = {}) {
  if (!Array.isArray(answers) || !String(question || '').trim()) return [];
  return answers
    .filter((a) => a && typeof a.answer === 'string' && a.answer.trim() !== '')
    .map((a) => ({ answer: a, score: similarity(question, a.question || '') }))
    .filter((x) => x.score >= min)
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(b.answer.status === 'approved') - Number(a.answer.status === 'approved') ||
        (b.answer.updatedAt || 0) - (a.answer.updatedAt || 0),
    )
    .slice(0, limit);
}

// Chooses the long or the short version of an answer for a box with a character limit.
export function pickVariant(entry, maxLength) {
  const full = entry?.answer || '';
  const short = entry?.shortAnswer || '';
  if (!maxLength || maxLength <= 0 || full.length <= maxLength) return { text: full, variant: 'full', fits: true };
  if (short && short.length <= maxLength) return { text: short, variant: 'short', fits: true };
  if (short && short.length < full.length) return { text: short, variant: 'short', fits: false };
  return { text: full, variant: 'full', fits: false };
}

// Adds or updates an entry on a vault draft. An existing entry with the same
// question is updated (and its old answer kept in history) instead of duplicated.
export function upsertAnswer(draft, input) {
  const now = Date.now();
  const q = String(input.question || '').trim();
  const a = String(input.answer ?? '');
  if (!q) throw new Error('A question is required.');

  let entry =
    (input.id && draft.answers.find((x) => x.id === input.id)) ||
    draft.answers.find((x) => norm(x.question) === norm(q));

  if (entry) {
    if (entry.answer && entry.answer !== a && entry.history?.at(-1)?.answer !== entry.answer) {
      entry.history = [...(entry.history || []), { answer: entry.answer, at: entry.updatedAt }].slice(-10);
    }
    entry.question = q;
    entry.answer = a;
    if (input.shortAnswer !== undefined) entry.shortAnswer = String(input.shortAnswer);
    if (input.status) entry.status = input.status;
    if (input.source) entry.source = input.source;
    if (input.tags) entry.tags = cleanTags(input.tags);
    if (input.host) entry.host = String(input.host).trim();
    entry.updatedAt = now;
    return entry;
  }

  entry = {
    id: uid('ans'),
    question: q,
    answer: a,
    shortAnswer: String(input.shortAnswer || ''),
    tags: cleanTags(input.tags),
    source: input.source === 'ai' ? 'ai' : 'manual',
    status: input.status === 'approved' ? 'approved' : 'draft',
    host: String(input.host || '').trim(),
    createdAt: now,
    updatedAt: now,
    history: [],
  };
  draft.answers.push(entry);
  return entry;
}
