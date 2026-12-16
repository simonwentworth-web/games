'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../js/data.js');
const { createEngine } = require('../js/engine.js');

const QUESTIONS = [
  { q: 'What is the capital of France?', answer: 'Paris', accept: [], partial: [] },
  { q: 'How many legs does a spider have?', answer: 'Eight', accept: [], partial: [] },
  { q: 'Who painted the Mona Lisa?', answer: 'Leonardo da Vinci', accept: ['da Vinci'], partial: [] }
];

function setup(overrides, timing) {
  const settings = D.sanitizeSettings(Object.assign({ teams: ['Owls', 'Foxes'] }, overrides), true).settings;
  const engine = createEngine({ settings, questions: QUESTIONS, rng: () => 0, timing });
  let t = 1000;
  const log = [];
  const send = (event, advance = 10) => {
    t += advance;
    const fx = engine.dispatch(event, t);
    log.push(...fx);
    return fx;
  };
  const last = (type) => [...log].reverse().find((f) => f.type === type);
  // Finish whatever the host is currently saying.
  const finishSpeech = () => send({ type: 'speechDone', id: last('speak').id });
  // The voice reaches the point where the buzzers open.
  const open = (advance) => send({ type: 'buzzersOpen', id: last('speak').id }, advance);
  return { engine, send, last, finishSpeech, open, now: () => t };
}

test('plays a question: read, buzz, judge, score, next', () => {
  const g = setup();
  assert.equal(g.engine.view().phase, 'ready');
  g.send({ type: 'start' });
  assert.equal(g.engine.view().phase, 'intro');
  assert.equal(g.last('speak').kind, 'intro');
  assert.match(g.last('speak').text, /Owls/);

  g.finishSpeech();
  let v = g.engine.view();
  assert.equal(v.phase, 'reading');
  assert.equal(g.last('speak').text, 'Question 1. What is the capital of France?');
  assert.equal(g.last('prefetch').text, 'Question 2. How many legs does a spider have?');

  // Halfway through, the buzzers open; buzzing then interrupts the host.
  assert.deepEqual(g.open().map((f) => f.type), ['sfx']);
  const fx = g.send({ type: 'buzz', team: 1 });
  assert.deepEqual(fx.map((f) => f.type), ['stopSpeech', 'stopListening', 'clearTimers', 'sfx', 'listen', 'timer']);
  assert.equal(g.engine.view().phase, 'answering');
  assert.equal(g.last('listen').team, 1);
  assert.equal(g.last('listen').ms, 7000);

  // The other team is locked out while Foxes answer.
  assert.deepEqual(g.send({ type: 'buzz', team: 0 }), []);

  g.send({ type: 'heard', id: g.last('listen').id, text: 'paris', alternatives: ['paris', 'harris'] });
  v = g.engine.view();
  assert.equal(v.phase, 'judging');
  const req = g.last('judge').request;
  assert.equal(req.transcript, 'paris');
  assert.deepEqual(req.alternatives, ['harris']);
  assert.equal(req.canSteal, true);
  assert.equal(req.teamName, 'Foxes');

  g.send({ type: 'judged', id: g.last('judge').id, verdict: 'correct', line: 'Lovely, Foxes!', source: 'ai' });
  v = g.engine.view();
  assert.equal(v.phase, 'verdict');
  assert.deepEqual(v.scores, [0, 1]);
  assert.equal(g.last('speak').text, 'Lovely, Foxes!');
  assert.equal(g.last('sfx').name, 'correct');

  g.finishSpeech();
  assert.equal(g.engine.view().phase, 'reading');
  assert.equal(g.engine.view().index, 1);
});

test('a wrong answer loses a point and lets the other team steal', () => {
  const g = setup();
  g.send({ type: 'start' });
  g.finishSpeech();
  g.finishSpeech(); // question read
  assert.equal(g.engine.view().phase, 'open');
  g.send({ type: 'buzz', team: 0 });
  g.send({ type: 'heard', id: g.last('listen').id, text: 'london' });
  g.send({ type: 'judged', id: g.last('judge').id, verdict: 'incorrect', line: '' });
  assert.deepEqual(g.engine.view().scores, [-1, 0]);
  assert.match(g.last('speak').text, /Foxes/); // canned steal line names the other team
  g.finishSpeech();
  const v = g.engine.view();
  assert.equal(v.phase, 'open');
  assert.equal(v.steal, true);
  assert.equal(g.last('timer').ms, 7000);

  // Owls already had their go.
  assert.deepEqual(g.send({ type: 'buzz', team: 0 }), []);
  g.send({ type: 'buzz', team: 1 });
  g.send({ type: 'heard', id: g.last('listen').id, text: 'rome' });
  assert.equal(g.last('judge').request.canSteal, false);
  g.send({ type: 'judged', id: g.last('judge').id, verdict: 'incorrect' });
  assert.deepEqual(g.engine.view().scores, [-1, -1]);
  assert.match(g.last('speak').text, /Paris/); // no steal left: the answer is revealed
  g.finishSpeech();
  assert.equal(g.engine.view().index, 1);
});

test('no penalty and no steals when switched off', () => {
  const g = setup({ penalty: false, steals: false });
  g.send({ type: 'start' });
  g.finishSpeech();
  g.open();
  g.send({ type: 'buzz', team: 0 });
  g.send({ type: 'heard', id: g.last('listen').id, text: 'london' });
  assert.equal(g.last('judge').request.canSteal, false);
  g.send({ type: 'judged', id: g.last('judge').id, verdict: 'incorrect' });
  assert.deepEqual(g.engine.view().scores, [0, 0]);
  g.finishSpeech();
  assert.equal(g.engine.view().index, 1);
});

test('partial credit is half a point and ends the question', () => {
  const g = setup();
  g.send({ type: 'start' });
  g.finishSpeech();
  g.open();
  g.send({ type: 'buzz', team: 1 });
  g.send({ type: 'heard', id: g.last('listen').id, text: 'paris france maybe' });
  g.send({ type: 'judged', id: g.last('judge').id, verdict: 'partial', line: 'Half a point.' });
  assert.deepEqual(g.engine.view().scores, [0, 0.5]);
  g.finishSpeech();
  assert.equal(g.engine.view().index, 1);
});

test('silence is ruled wrong without asking the judge', () => {
  const g = setup();
  g.send({ type: 'start' });
  g.finishSpeech();
  g.open();
  g.send({ type: 'buzz', team: 0 });
  const fx = g.send({ type: 'heard', id: g.last('listen').id, text: '   ' });
  assert.equal(fx.find((f) => f.type === 'judge'), undefined);
  assert.equal(g.engine.view().phase, 'verdict');
  assert.match(g.last('speak').text, /^Time's up!/);
  assert.deepEqual(g.engine.view().scores, [-1, 0]);
});

test('the answer guard timer rules on silence if the recogniser never answers', () => {
  const g = setup();
  g.send({ type: 'start' });
  g.finishSpeech();
  g.open();
  g.send({ type: 'buzz', team: 0 });
  const guard = g.last('timer');
  assert.equal(guard.name, 'answer');
  assert.equal(guard.ms, 11000);
  g.send({ type: 'timer', id: guard.id }, 11000);
  assert.equal(g.engine.view().phase, 'verdict');
  // A late transcript is ignored.
  g.send({ type: 'heard', id: g.last('listen').id, text: 'paris' });
  assert.deepEqual(g.engine.view().scores, [-1, 0]);
});

test('nobody buzzing reveals the answer and moves on', () => {
  const g = setup();
  g.send({ type: 'start' });
  g.finishSpeech();
  g.finishSpeech();
  g.send({ type: 'timer', id: g.last('timer').id }, 12000);
  assert.equal(g.engine.view().phase, 'reveal');
  assert.match(g.last('speak').text, /Paris/);
  g.finishSpeech();
  assert.equal(g.engine.view().index, 1);
});

test('pause stops everything; stale callbacks are ignored; resume picks up again', () => {
  const g = setup();
  g.send({ type: 'start' });
  g.finishSpeech();
  const reading = g.last('speak');
  g.send({ type: 'pause' });
  assert.equal(g.engine.view().paused, true);
  // Buzzing and the old speech callback do nothing while paused.
  assert.deepEqual(g.send({ type: 'buzz', team: 0 }), []);
  g.send({ type: 'speechDone', id: reading.id });
  assert.equal(g.engine.view().phase, 'reading');
  g.send({ type: 'resume' });
  assert.equal(g.engine.view().paused, false);
  assert.notEqual(g.last('speak').id, reading.id);
  assert.match(g.last('speak').text, /^Question 1/);
  // The old id is still stale after resuming.
  g.send({ type: 'speechDone', id: reading.id });
  assert.equal(g.engine.view().phase, 'reading');
  g.finishSpeech();
  assert.equal(g.engine.view().phase, 'open');
});

test('a verdict that arrives during a pause is held until resume', () => {
  const g = setup();
  g.send({ type: 'start' });
  g.finishSpeech();
  g.open();
  g.send({ type: 'buzz', team: 0 });
  g.send({ type: 'heard', id: g.last('listen').id, text: 'paris' });
  const judgeId = g.last('judge').id;
  g.send({ type: 'pause' });
  g.send({ type: 'judged', id: judgeId, verdict: 'correct', line: 'Yes!' });
  assert.equal(g.engine.view().phase, 'judging');
  assert.deepEqual(g.engine.view().scores, [0, 0]);
  g.send({ type: 'resume' });
  assert.equal(g.engine.view().phase, 'verdict');
  assert.deepEqual(g.engine.view().scores, [1, 0]);
});

test('the head start locks one team out for a moment after the buzzers open', () => {
  const g = setup({ handicapTeam: 0, handicapSec: 2 });
  g.send({ type: 'start' });
  g.finishSpeech();
  g.send({ type: 'tick' }, 5000); // long into the question: the head start hasn't begun yet
  g.open();
  const fx = g.send({ type: 'buzz', team: 0 }, 500);
  assert.equal(fx[0].type, 'locked');
  assert.ok(g.engine.lockedFor(0, g.now()) > 0);
  assert.equal(g.engine.canBuzz(1, g.now()), true);
  g.send({ type: 'buzz', team: 0 }, 2000);
  assert.equal(g.engine.view().phase, 'answering');
});

test('the buzzers stay shut for the first half of the question; buzzing too soon locks you out', () => {
  const g = setup();
  g.send({ type: 'start' });
  g.finishSpeech();
  const ask = g.last('speak');
  assert.equal(ask.kind, 'question');
  // "Question 1." plus half of the question: past the halfway mark of the whole line.
  assert.ok(ask.openAt > 0.5 && ask.openAt < 0.8, `openAt ${ask.openAt}`);
  assert.equal(g.engine.view().open, false);
  assert.equal(g.engine.canBuzz(0, g.now()), false);

  // Too soon: nothing happens but a lock on that team.
  assert.deepEqual(g.send({ type: 'buzz', team: 0 }).map((f) => f.type), ['early']);
  assert.equal(g.engine.view().phase, 'reading');
  assert.ok(g.engine.earlyFor(0, g.now()) > 0);

  // A stale report of the halfway point is ignored; the real one opens the buzzers.
  assert.deepEqual(g.send({ type: 'buzzersOpen', id: ask.id - 1 }), []);
  assert.deepEqual(g.open(300).map((f) => f.name), ['open']);
  assert.equal(g.engine.view().open, true);
  // Opening twice (the voice finishing, say) doesn't ping again.
  assert.deepEqual(g.open(), []);
  // The early bird is still locked for a moment; the other team can go.
  assert.equal(g.engine.canBuzz(0, g.now()), false);
  assert.equal(g.send({ type: 'buzz', team: 0 })[0].type, 'locked');
  assert.equal(g.engine.canBuzz(1, g.now()), true);
  g.send({ type: 'tick' }, 1300);
  assert.equal(g.engine.canBuzz(0, g.now()), true);
  g.send({ type: 'buzz', team: 0 });
  assert.equal(g.engine.view().phase, 'answering');
});

test('every press before the buzzers open restarts the lock, so hammering the buzzer never pays', () => {
  const g = setup();
  g.send({ type: 'start' });
  g.finishSpeech();
  for (let i = 0; i < 5; i++) g.send({ type: 'buzz', team: 1 }, 400);
  g.open(100);
  assert.equal(g.engine.canBuzz(1, g.now()), false);
  assert.equal(g.engine.canBuzz(0, g.now()), true);
});

test('lead-ins come before the halfway point; "at the end" opens only when the question is read', () => {
  const lead = { q: 'What is the capital of France?', answer: 'Paris', accept: [], partial: [], lead: 'A trip to Europe, my friends!' };
  const settings = D.sanitizeSettings({}, true).settings;
  let engine = createEngine({ settings, questions: [lead, QUESTIONS[1]], rng: () => 0 });
  engine.dispatch({ type: 'start' }, 0);
  let fx = engine.dispatch({ type: 'speechDone', id: 1 }, 10);
  const withLead = fx.find((f) => f.type === 'speak');
  assert.match(withLead.text, /^A trip to Europe, my friends! Question 1\./);
  assert.ok(withLead.openAt > 0.7, 'the lead-in and number are spoken before the buzzers open');

  engine = createEngine({ settings: D.sanitizeSettings({ buzzFrom: 'end' }, true).settings, questions: QUESTIONS, rng: () => 0 });
  engine.dispatch({ type: 'start' }, 0);
  fx = engine.dispatch({ type: 'speechDone', id: 1 }, 10);
  const ask = fx.find((f) => f.type === 'speak');
  assert.equal(ask.openAt, undefined);
  assert.equal(engine.dispatch({ type: 'buzz', team: 0 }, 20)[0].type, 'early');
  assert.deepEqual(engine.dispatch({ type: 'buzzersOpen', id: ask.id }, 30), []); // nothing opens early in this mode
  engine.dispatch({ type: 'speechDone', id: ask.id }, 3000);
  assert.equal(engine.view().phase, 'open');
  assert.equal(engine.view().open, true);
  assert.equal(engine.canBuzz(0, 3000), true);
});

test('resuming a question reads it again from the top, with the buzzers shut', () => {
  const g = setup();
  g.send({ type: 'start' });
  g.finishSpeech();
  g.open();
  g.send({ type: 'pause' });
  g.send({ type: 'resume' });
  assert.equal(g.engine.view().phase, 'reading');
  assert.equal(g.engine.view().open, false);
  assert.ok(g.last('speak').openAt > 0);
  assert.equal(g.send({ type: 'buzz', team: 0 })[0].type, 'early');
});

test('the question is the line on screen only by kind: the UI never has to show it', () => {
  const g = setup();
  g.send({ type: 'start' });
  assert.equal(g.engine.view().lineKind, 'intro');
  g.finishSpeech();
  assert.equal(g.engine.view().lineKind, 'question');
  g.finishSpeech();
  assert.equal(g.engine.view().phase, 'open');
  assert.equal(g.engine.view().lineKind, 'question');
});

test('skip, overrule and the final results', () => {
  const g = setup();
  g.send({ type: 'start' });
  g.finishSpeech();
  g.send({ type: 'pause' });
  g.send({ type: 'skip' });
  assert.equal(g.engine.view().index, 1);
  assert.equal(g.engine.view().paused, false);

  g.open();
  g.send({ type: 'buzz', team: 1 });
  g.send({ type: 'heard', id: g.last('listen').id, text: 'ate' });
  g.send({ type: 'judged', id: g.last('judge').id, verdict: 'incorrect' });
  assert.deepEqual(g.engine.view().scores, [0, -1]);
  // The players challenge: "ate" was "eight".
  g.send({ type: 'overrule', index: 0, verdict: 'correct' });
  assert.deepEqual(g.engine.view().scores, [0, 1]);

  g.finishSpeech(); // steal invitation was spoken; now the steal window
  g.send({ type: 'timer', id: g.last('timer').id });
  g.finishSpeech(); // reveal
  assert.equal(g.engine.view().index, 2);
  assert.equal(g.last('speak').text, 'Final question. Who painted the Mona Lisa?');
  g.finishSpeech();
  g.send({ type: 'timer', id: g.last('timer').id });
  g.finishSpeech();
  assert.equal(g.engine.view().phase, 'outro');
  assert.match(g.last('speak').text, /Foxes/);
  g.finishSpeech();
  assert.equal(g.engine.view().phase, 'finished');
  assert.equal(g.last('finished').type, 'finished');

  const recap = g.engine.recap();
  assert.equal(recap.length, 3);
  assert.equal(recap[0].skipped, true);
  assert.equal(recap[1].rulings[0].overruled, true);
  assert.equal(recap[2].rulings.length, 0);
});

test('a draw uses the draw line', () => {
  const g = setup();
  g.send({ type: 'start' });
  for (let i = 0; i < 3; i++) {
    g.finishSpeech(); // intro or previous reveal
    g.finishSpeech(); // question read
    g.send({ type: 'timer', id: g.last('timer').id });
  }
  g.finishSpeech();
  assert.equal(g.engine.view().phase, 'outro');
  assert.match(g.last('speak').text, /draw/i);
});
