// Finds saved answers for questions worded differently ("Tell us about yourself"
// vs "Briefly introduce yourself"). Works offline: tokens, light stemming, a small
// synonym table and cosine similarity.

import { norm } from './util.js';

const STOP = new Set(
  ('a an the of to in for and or is are was were be been being do does did you your yours we us our please ' +
    'describe tell explain what how that this these those with at on as it its by from have has had can will would ' +
    'should could any if me my i about greatest biggest most please briefly short answer provide share give ' +
    'there their they them than then so such very also just').split(' '),
);

export function stem(w) {
  let s = w;
  if (s.length > 4) {
    if (s.endsWith('ing')) s = s.slice(0, -3);
    else if (s.endsWith('ed')) s = s.slice(0, -2);
    else if (s.endsWith('es')) s = s.slice(0, -2);
    else if (s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  } else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) {
    s = s.slice(0, -1);
  }
  if (s.length > 3 && s.endsWith('e')) s = s.slice(0, -1);
  return s;
}

const GROUPS = {
  interest: ['want', 'wish', 'interested', 'interest', 'motivation', 'motivated', 'motivate', 'attracted', 'attract', 'apply', 'applying', 'reason', 'excited'],
  role: ['role', 'position', 'job', 'company', 'organization', 'organisation', 'team', 'work', 'join', 'joining', 'opportunity', 'employer', 'here'],
  strength: ['strength', 'strengths', 'skill', 'skills', 'strong', 'strongest', 'talent', 'good', 'expertise'],
  weakness: ['weakness', 'weaknesses', 'weakest', 'improve', 'improvement', 'struggle'],
  intro: ['yourself', 'introduce', 'introduction', 'intro', 'bio', 'background', 'summary'],
  challenge: ['challenge', 'challenging', 'difficult', 'obstacle', 'problem', 'conflict', 'hardest', 'adversity'],
  achievement: ['achievement', 'accomplishment', 'proud', 'proudest', 'success', 'achieved', 'accomplished'],
  goal: ['goal', 'goals', 'future', 'aspiration', 'ambition', 'career', 'vision'],
  salary: ['salary', 'compensation', 'pay', 'expectation', 'expectations'],
  leave: ['leaving', 'leave', 'left', 'resign'],
  hear: ['hear', 'heard', 'learn', 'discover', 'source'],
  relocate: ['relocate', 'relocation', 'move', 'moving'],
  remote: ['remote', 'hybrid', 'onsite', 'telecommute'],
  leadership: ['lead', 'led', 'leadership', 'manage', 'management', 'mentor'],
  project: ['project', 'projects', 'built', 'build', 'created', 'designed'],
  diversity: ['diversity', 'diverse', 'inclusion', 'inclusive', 'equity', 'belonging'],
  availability: ['available', 'availability', 'start', 'notice', 'earliest'],
};

const SYN = {};
for (const [canon, words] of Object.entries(GROUPS)) {
  for (const w of words) SYN[stem(w)] = canon;
}

export function tokens(text) {
  return norm(text)
    .split(' ')
    .filter((w) => w && !STOP.has(w))
    .map(stem)
    .map((w) => SYN[w] || w);
}

export function cosine(a, b) {
  if (!a.length || !b.length) return 0;
  const fa = new Map();
  const fb = new Map();
  for (const t of a) fa.set(t, (fa.get(t) || 0) + 1);
  for (const t of b) fb.set(t, (fb.get(t) || 0) + 1);
  let dot = 0;
  for (const [t, n] of fa) if (fb.has(t)) dot += n * fb.get(t);
  const mag = (m) => Math.sqrt([...m.values()].reduce((s, n) => s + n * n, 0));
  return dot / (mag(fa) * mag(fb));
}

export function similarity(a, b) {
  if (norm(a) && norm(a) === norm(b)) return 1;
  return cosine(tokens(a), tokens(b));
}
