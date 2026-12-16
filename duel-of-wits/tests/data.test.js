'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../js/data.js');
const J = require('../js/judge.js');
const { BANK, pickFromBank } = require('../js/bank.js');

const seq = (...values) => {
  let i = 0;
  return () => values[i++ % values.length];
};

test('every quizmaster has every kind of line, with valid placeholders', () => {
  const kinds = ['intro', 'correct', 'partial', 'wrongSteal', 'wrongReveal', 'noBuzz', 'outroWin', 'outroDraw'];
  const allowed = new Set(['team', 'other', 'answer', 'team1', 'team2', 'winner', 'loser', 'ws', 'ls', 'score']);
  assert.equal(D.PERSONALITIES.length, 7);
  assert.equal(D.PERSONALITIES.filter((p) => !p.premium).length, 2);
  for (const p of D.PERSONALITIES) {
    assert.ok(p.style && p.studio.voice && p.studio.instructions && p.device.pitch && p.device.rate, p.id);
    for (const k of kinds) {
      assert.ok(Array.isArray(p.lines[k]) && p.lines[k].length, `${p.id}.${k}`);
      for (const line of p.lines[k]) {
        for (const [, key] of line.matchAll(/\{(\w+)\}/g)) assert.ok(allowed.has(key), `${p.id}.${k}: {${key}}`);
      }
    }
    // Steal lines name the other team; reveal lines give the answer.
    assert.ok(p.lines.wrongSteal.every((l) => l.includes('{other}')), p.id);
    assert.ok(p.lines.wrongReveal.concat(p.lines.noBuzz).every((l) => l.includes('{answer}')), p.id);
  }
});

test('settings are validated and premium choices are downgraded for free players', () => {
  const raw = {
    teams: ['  The {Owls}  ', ''],
    audience: 'martians',
    personality: 'blaze',
    topics: ['science', 'music', 'nope', 'science'],
    custom: ['Dinosaurs', 'dinosaurs', 'Space race', '90s pop', 'too many'],
    difficulty: 'expert',
    count: 30,
    answerSec: 6,
    steals: 'yes',
    voice: 'studio',
    hearing: 'ai',
    buzzFrom: 'never',
    handicapTeam: 1,
    handicapSec: 9
  };
  const free = D.sanitizeSettings(raw, false);
  assert.deepEqual(free.settings.teams, ['The Owls', 'Teal Team']);
  assert.equal(free.settings.audience, 'family');
  assert.equal(free.settings.personality, 'max');
  assert.deepEqual(free.settings.topics, ['science']);
  assert.deepEqual(free.settings.custom, []);
  assert.equal(free.settings.difficulty, 'hard');
  assert.equal(free.settings.count, 10);
  assert.equal(free.settings.answerSec, 7);
  assert.equal(free.settings.steals, true);
  assert.equal(free.settings.voice, 'device', 'the AI voice is premium');
  assert.equal(free.settings.hearing, 'device');
  assert.equal(free.settings.buzzFrom, 'half', 'an unknown choice falls back to halfway');
  assert.equal(free.settings.handicapTeam, -1);
  assert.equal('showText' in free.settings, false, 'questions are never shown on screen');
  assert.deepEqual(free.downgraded.sort(), ['AI hearing', 'custom topics', 'difficulty', 'head start', 'number of questions', 'quizmaster', 'studio voice', 'topics'].sort());

  // A free player's one trial game keeps the AI voice, and nothing else premium.
  const trial = D.sanitizeSettings(raw, false, { trial: true });
  assert.equal(trial.settings.voice, 'studio');
  assert.equal(trial.settings.personality, 'max');
  assert.equal(trial.downgraded.includes('studio voice'), false);
  assert.equal(D.sanitizeSettings({ buzzFrom: 'end' }, false).settings.buzzFrom, 'end');

  const premium = D.sanitizeSettings(raw, true);
  assert.equal(premium.settings.personality, 'blaze');
  assert.deepEqual(premium.settings.topics, ['science', 'music']);
  assert.deepEqual(premium.settings.custom, ['Dinosaurs', 'Space race', '90s pop']);
  assert.equal(premium.settings.count, 30);
  assert.equal(premium.settings.handicapTeam, 1);
  assert.equal(premium.settings.handicapSec, 2);
  assert.deepEqual(premium.downgraded, ['custom topics']);
});

test('planning rotates topics and ramps difficulty', () => {
  const s = D.sanitizeSettings({ topics: ['science', 'history', 'sport'], count: 12, difficulty: 'ramp' }, true).settings;
  const slots = D.planSlots(s, seq(0.1, 0.7, 0.4, 0.9));
  assert.equal(slots.length, 12);
  assert.deepEqual(slots.map((x) => x.level), [1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4]);
  for (let i = 1; i < slots.length; i++) assert.notEqual(slots[i].topic.name, slots[i - 1].topic.name, `slot ${i}`);
  const counts = {};
  for (const x of slots) counts[x.topic.id] = (counts[x.topic.id] || 0) + 1;
  assert.deepEqual(Object.values(counts), [4, 4, 4]);
});

test('scores are shown and spoken nicely', () => {
  assert.equal(D.formatScore(2.5), '2½');
  assert.equal(D.formatScore(0.5), '½');
  assert.equal(D.formatScore(-1), '−1');
  assert.equal(D.formatScore(-1.5), '−1½');
  assert.equal(D.sayScore(2.5), '2 and a half');
  assert.equal(D.sayScore(0.5), 'a half');
  assert.equal(D.sayScore(-2), 'minus 2');
});

test('the question bank is complete and its answers match themselves', () => {
  assert.ok(BANK.length >= 140);
  const seen = new Set();
  for (const b of BANK) {
    assert.ok(D.getTopic(b.topicId), b.id);
    assert.ok(b.level >= 1 && b.level <= 4, b.id);
    assert.ok(b.q.endsWith('?'), `${b.id} should be a question: ${b.q}`);
    assert.ok(!seen.has(b.q), `duplicate: ${b.q}`);
    seen.add(b.q);
    assert.ok(!b.q.toLowerCase().includes(b.answer.toLowerCase()), `${b.id} gives its answer away`);
    // Saying the answer, or any accepted form, must be ruled correct.
    for (const said of [b.answer].concat(b.accept)) assert.equal(J.localJudge(b, said).verdict, 'correct', `${b.id}: "${said}"`);
    for (const said of b.partial) assert.equal(J.localJudge(b, said).verdict, 'partial', `${b.id}: "${said}"`);
  }
  // Every free topic has at least eight questions spread over the levels.
  for (const t of D.TOPICS.filter((x) => !x.premium)) {
    const qs = BANK.filter((b) => b.topicId === t.id);
    assert.ok(qs.length >= 8, t.id);
    assert.ok(new Set(qs.map((b) => b.level)).size >= 3, t.id);
  }
});

test('picking from the bank follows topics, avoids repeats and suits kids', () => {
  const s = D.sanitizeSettings({ topics: ['animals', 'space'], count: 10, audience: 'kids', difficulty: 'hard' }, true).settings;
  const slots = D.planSlots(s, seq(0.3, 0.8));
  const picked = pickFromBank(s, slots, ['Cheetah'], seq(0.5));
  assert.equal(picked.length, 10);
  assert.equal(new Set(picked.map((q) => q.id)).size, 10);
  assert.ok(picked.every((q) => ['animals', 'space'].includes(q.topicId)));
  assert.ok(!picked.some((q) => q.answer === 'Cheetah'));
  assert.ok(picked.every((q) => q.level <= 3));
  // Custom topics with no bank match fall back to other chosen or free topics.
  const c = D.sanitizeSettings({ topics: [], custom: ['Dinosaurs'], count: 5 }, true).settings;
  assert.equal(pickFromBank(c, D.planSlots(c), []).length, 5);
});
