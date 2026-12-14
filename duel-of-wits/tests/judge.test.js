'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const J = require('../js/judge.js');

const q = (answer, accept = [], partial = []) => ({ answer, accept, partial });

test('normalises speech: fillers, lead-ins, articles, accents, number words', () => {
  assert.equal(J.normalize("Um, I think it's the River Nile"), 'river nile');
  assert.equal(J.normalize('Erm... is it Pelé?'), 'pele');
  assert.equal(J.normalize('nineteen sixty nine'), '1969');
  assert.equal(J.normalize('ten sixty six'), '1066');
  assert.equal(J.normalize('eighteen oh five'), '1805');
  assert.equal(J.normalize('nineteen hundred'), '1900');
  assert.equal(J.normalize('two hundred and six'), '206');
  assert.equal(J.normalize('three hundred thousand'), '300000');
  assert.equal(J.normalize('1,440'), '1440');
  assert.equal(J.normalize('Rock & Roll'), 'rock and roll');
  assert.equal(J.normalize('The'), 'the'); // never normalises to nothing
  assert.equal(J.normalize(''), '');
});

test('exact, contained and fuzzy matches are correct', () => {
  assert.deepEqual(J.localJudge(q('Paris'), 'paris'), { verdict: 'correct', confidence: 'exact' });
  assert.deepEqual(J.localJudge(q('Eight'), '8'), { verdict: 'correct', confidence: 'exact' });
  assert.deepEqual(J.localJudge(q('Carbon dioxide', ['CO2']), 'C O 2'), { verdict: 'correct', confidence: 'exact' });
  assert.deepEqual(J.localJudge(q('Nile', ['River Nile']), 'the river nile in egypt'), { verdict: 'correct', confidence: 'contains' });
  assert.deepEqual(J.localJudge(q('Tutankhamun'), 'tutankamun'), { verdict: 'correct', confidence: 'fuzzy' });
  assert.deepEqual(J.localJudge(q('Nile', ['River Nile']), 'the river nial'), { verdict: 'correct', confidence: 'fuzzy' });
  assert.equal(J.localJudge(q('Nile'), 'nial').verdict, 'incorrect'); // too short to guess at
  // Any of the recogniser's alternatives counts.
  assert.equal(J.localJudge(q('Canberra'), ['can bear a', 'canberra']).verdict, 'correct');
});

test('partial credit and wrong answers', () => {
  assert.deepEqual(J.localJudge(q('Blue whale', [], ['whale']), 'a whale'), { verdict: 'partial', confidence: 'exact' });
  assert.equal(J.localJudge(q('Canberra'), 'sydney').verdict, 'incorrect');
  assert.equal(J.localJudge(q('Eight'), 'eighteen').verdict, 'incorrect');
  assert.equal(J.localJudge(q('1912'), '1921').verdict, 'incorrect');
  assert.equal(J.localJudge(q('12'), 'is it 12 or 13').verdict, 'incorrect'); // two numbers: no free pass
  assert.deepEqual(J.localJudge(q('Paris'), '   '), { verdict: 'incorrect', confidence: 'silent' });
  // Short answers must match exactly: "cat" is not "bat".
  assert.equal(J.localJudge(q('Bat'), 'cat').verdict, 'incorrect');
});

test('points: +1, +½, −1 (or 0 without the penalty)', () => {
  assert.equal(J.pointsFor('correct', { penalty: true }), 1);
  assert.equal(J.pointsFor('partial', { penalty: true }), 0.5);
  assert.equal(J.pointsFor('incorrect', { penalty: true }), -1);
  assert.equal(J.pointsFor('incorrect', { penalty: false }), 0);
});

test('filler-only speech keeps the microphone open', () => {
  assert.equal(J.isOnlyFiller('um... uh'), true);
  assert.equal(J.isOnlyFiller('um paris'), false);
});
