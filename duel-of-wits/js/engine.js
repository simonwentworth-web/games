/*
 * Duel of Wits — the game engine.
 *
 * A pure state machine with no timers, audio or network of its own. The UI sends it events
 * (start, buzz, speech finished, answer heard, verdict, timer fired, pause…) and it replies with a
 * list of effects for the UI to carry out (speak this, listen to that team, ask the judge, start a
 * timer…). Every effect that reports back carries an id; replies with an out-of-date id are
 * ignored, so a pause or an interruption can never be overtaken by a late callback.
 *
 * Questions are only ever spoken. The buzzers stay shut for the first part of each one: the
 * 'speak' effect for a question carries `openAt`, the fraction of the spoken line after which
 * they open (halfway through the question itself), and the UI reports back with 'buzzersOpen'
 * when the voice gets there. Buzz too soon and that team's buzzer locks for a moment.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./data.js'), require('./judge.js'));
  else root.DWEngine = factory(root.DWData, root.DWJudge);
})(typeof self !== 'undefined' ? self : this, function (D, J) {
  'use strict';

  const DEFAULT_TIMING = {
    buzzWindowMs: 12000, // after the question is read, how long either team has to buzz
    stealWindowMs: 7000, // after a wrong answer, how long the other team has to buzz
    graceMs: 4000, // extra time before we stop waiting for the speech recogniser
    earlyLockMs: 1200 // buzz before the buzzers open and yours stays locked this long
  };

  /** Letters and digits: a rough measure of how long a stretch of text takes to say. */
  const sayLength = (text) => (String(text || '').match(/[\p{L}\p{N}]/gu) || []).length;

  function createEngine(opts) {
    const settings = opts.settings;
    const questions = opts.questions;
    const timing = Object.assign({}, DEFAULT_TIMING, opts.timing);
    const rng = opts.rng || Math.random;
    const persona = D.getPersonality(settings.personality);
    const teams = settings.teams;
    const answerMs = settings.answerSec * 1000;

    const state = {
      phase: 'ready', // ready intro reading open answering judging verdict reveal outro finished
      paused: false,
      index: -1,
      attempts: [], // teams that have answered the current question
      buzzed: -1,
      steal: false, // is the current 'open' window a steal?
      afterVerdict: 'next',
      open: false, // can anyone buzz yet? (shut for the first part of each question)
      openedAt: 0,
      early: [0, 0], // per team: locked until this time for buzzing too soon
      deadline: 0,
      line: '',
      lineKind: '',
      lastRuling: null,
      pending: null // a verdict that arrived while paused
    };
    const history = []; // { qIndex, team, transcript, verdict, points, line, source }
    const skipped = new Set();
    const expect = { speech: 0, timer: 0, listen: 0, judge: 0 };
    let seq = 0;
    let lastSpeech = null;
    let now = 0;
    let fx = [];

    // ---------- helpers ----------
    const nextId = () => ++seq;
    const other = (t) => 1 - t;
    const current = () => questions[state.index];

    function vars(extra) {
      const s = scores();
      const [win, lose] = s[0] >= s[1] ? [0, 1] : [1, 0];
      return Object.assign(
        {
          team1: teams[0],
          team2: teams[1],
          winner: teams[win],
          loser: teams[lose],
          ws: D.sayScore(s[win]),
          ls: D.sayScore(s[lose]),
          score: D.sayScore(s[0]),
          answer: current() ? current().answer : ''
        },
        extra
      );
    }

    function line(kind, extra) {
      return D.fillLine(D.pick(persona.lines[kind], rng), vars(extra));
    }

    function say(text, kind, extra) {
      const id = nextId();
      expect.speech = id;
      lastSpeech = { text, kind, extra };
      state.line = text;
      state.lineKind = kind;
      fx.push(Object.assign({ type: 'speak', id, text, kind }, extra));
    }

    function timer(name, ms) {
      const id = nextId();
      expect.timer = id;
      state.deadline = now + ms;
      fx.push({ type: 'timer', id, name, ms });
    }

    function stopAll() {
      expect.speech = expect.timer = expect.listen = 0;
      state.deadline = 0;
      fx.push({ type: 'stopSpeech' }, { type: 'stopListening' }, { type: 'clearTimers' });
    }

    function spokenQuestion(i) {
      const last = i === questions.length - 1 && questions.length > 1;
      const lead = questions[i].lead ? questions[i].lead.trim() + ' ' : ''; // the quizmaster's in-character lead-in
      return lead + (last ? 'Final question. ' : `Question ${i + 1}. `) + questions[i].q;
    }

    /**
     * Where in the spoken line the buzzers open, as a fraction of it: after the lead-in, the
     * question number and the first half of the question. Null when they open at the end.
     */
    function openPoint(i) {
      if (settings.buzzFrom === 'end') return null;
      const text = spokenQuestion(i);
      const total = sayLength(text);
      const q = sayLength(questions[i].q);
      if (!total || !q) return null;
      return Math.min(0.95, (total - q + q / 2) / total);
    }

    function askQuestion() {
      state.open = false;
      state.openedAt = 0;
      state.early = [0, 0];
      state.questionAt = now;
      const openAt = openPoint(state.index);
      say(spokenQuestion(state.index), 'question', openAt == null ? null : { openAt });
    }

    function openBuzzers() {
      if (state.open) return;
      state.open = true;
      state.openedAt = now;
      fx.push({ type: 'sfx', name: 'open' });
    }

    function earlyLeft(team) {
      return Math.max(0, state.early[team] - now);
    }

    function canSteal(team) {
      return settings.steals && !state.attempts.includes(other(team));
    }

    /** The head start counts from the moment the buzzers open. */
    function handicapLeft(team) {
      if (settings.handicapTeam !== team || state.attempts.length || !state.open || !['reading', 'open'].includes(state.phase)) return 0;
      return Math.max(0, state.openedAt + settings.handicapSec * 1000 - now);
    }

    function buzzable() {
      return !state.paused && ['reading', 'open'].includes(state.phase) && state.open;
    }

    // ---------- phases ----------
    function enterIntro() {
      state.phase = 'intro';
      say(opts.intro || line('intro'), 'intro');
    }

    function enterQuestion(i) {
      state.index = i;
      state.attempts = [];
      state.buzzed = -1;
      state.steal = false;
      state.lastRuling = null;
      state.phase = 'reading';
      askQuestion();
      if (i + 1 < questions.length) fx.push({ type: 'prefetch', text: spokenQuestion(i + 1) });
    }

    function enterOpen(steal) {
      state.phase = 'open';
      state.steal = steal;
      openBuzzers();
      timer('window', steal ? timing.stealWindowMs : timing.buzzWindowMs);
    }

    function startListening() {
      const id = nextId();
      expect.listen = id;
      fx.push({ type: 'listen', id, team: state.buzzed, ms: answerMs });
      timer('answer', answerMs + timing.graceMs);
      state.deadline = now + answerMs;
    }

    function enterAnswering(team) {
      stopAll();
      state.buzzed = team;
      state.heard = '';
      state.phase = 'answering';
      fx.push({ type: 'sfx', name: 'buzz' });
      startListening();
    }

    function enterJudging(text, alternatives) {
      expect.listen = 0;
      expect.timer = 0;
      state.deadline = 0;
      fx.push({ type: 'stopListening' }, { type: 'clearTimers' });
      const team = state.buzzed;
      const transcript = String(text || '').trim();
      state.heard = transcript;
      if (!transcript) {
        // Nothing heard: no need to ask anyone.
        const steal = canSteal(team);
        return applyVerdict({ verdict: 'incorrect', line: "Time's up! " + line(steal ? 'wrongSteal' : 'wrongReveal', { team: teams[team], other: teams[other(team)] }), source: 'silent', transcript: '' });
      }
      state.phase = 'judging';
      const id = nextId();
      expect.judge = id;
      fx.push({
        type: 'judge',
        id,
        request: {
          qIndex: state.index,
          question: current(),
          team,
          teamName: teams[team],
          otherName: teams[other(team)],
          transcript,
          alternatives: (alternatives || []).filter((a) => a && a !== transcript).slice(0, 3),
          canSteal: canSteal(team)
        }
      });
    }

    function applyVerdict(v) {
      const team = state.buzzed;
      const verdict = ['correct', 'partial', 'incorrect'].includes(v.verdict) ? v.verdict : 'incorrect';
      const steal = verdict === 'incorrect' && canSteal(team);
      const names = { team: teams[team], other: teams[other(team)] };
      const text =
        (v.line && String(v.line).trim()) ||
        line(verdict === 'correct' ? 'correct' : verdict === 'partial' ? 'partial' : steal ? 'wrongSteal' : 'wrongReveal', names);
      const points = J.pointsFor(verdict, settings);
      history.push({
        qIndex: state.index,
        team,
        transcript: v.transcript != null ? v.transcript : state.heard || '',
        verdict,
        points,
        line: text,
        source: v.source || 'local'
      });
      state.attempts.push(team);
      state.lastRuling = history.length - 1;
      state.afterVerdict = steal ? 'steal' : 'next';
      state.phase = 'verdict';
      fx.push({ type: 'sfx', name: verdict === 'correct' ? 'correct' : verdict === 'partial' ? 'partial' : 'wrong' });
      say(text, 'verdict');
    }

    function enterReveal() {
      state.phase = 'reveal';
      say(line('noBuzz'), 'reveal');
    }

    function nextQuestion() {
      if (state.index + 1 < questions.length) enterQuestion(state.index + 1);
      else enterOutro();
    }

    function enterOutro() {
      state.index = Math.max(0, Math.min(state.index, questions.length - 1));
      const s = scores();
      state.phase = 'outro';
      fx.push({ type: 'sfx', name: 'win' });
      say(s[0] === s[1] ? line('outroDraw') : line('outroWin'), 'outro');
    }

    // ---------- events ----------
    const handlers = {
      start() {
        if (state.phase !== 'ready') return;
        if (!questions.length) return enterOutro();
        enterIntro();
      },

      pause() {
        if (state.paused || ['ready', 'finished'].includes(state.phase)) return;
        state.paused = true;
        stopAll();
      },

      resume() {
        if (!state.paused) return;
        state.paused = false;
        switch (state.phase) {
          case 'reading':
            askQuestion(); // from the top, buzzers shut again
            break;
          case 'open':
            timer('window', state.steal ? timing.stealWindowMs : timing.buzzWindowMs);
            break;
          case 'answering':
            startListening();
            break;
          case 'judging':
            if (state.pending) {
              const v = state.pending;
              state.pending = null;
              applyVerdict(v);
            }
            break;
          default:
            if (lastSpeech) say(lastSpeech.text, lastSpeech.kind, lastSpeech.extra);
        }
      },

      buzz(e) {
        const team = e.team;
        if (state.paused || !['reading', 'open'].includes(state.phase) || (team !== 0 && team !== 1)) return;
        if (state.attempts.includes(team)) return;
        if (!state.open) {
          // Too soon: the buzzers aren't open yet. Lock this team for a moment, so hammering the
          // buzzer through the question doesn't pay.
          state.early[team] = now + timing.earlyLockMs;
          fx.push({ type: 'early', team, ms: timing.earlyLockMs });
          return;
        }
        const wait = Math.max(handicapLeft(team), earlyLeft(team));
        if (wait > 0) {
          fx.push({ type: 'locked', team, ms: wait });
          return;
        }
        enterAnswering(team);
      },

      buzzersOpen(e) {
        if (!e.id || e.id !== expect.speech || state.paused || state.phase !== 'reading' || settings.buzzFrom === 'end') return;
        openBuzzers();
      },

      speechDone(e) {
        if (!e.id || e.id !== expect.speech || state.paused) return;
        expect.speech = 0;
        switch (state.phase) {
          case 'intro':
            return enterQuestion(0);
          case 'reading':
            return enterOpen(false);
          case 'verdict':
            return state.afterVerdict === 'steal' ? enterOpen(true) : nextQuestion();
          case 'reveal':
            return nextQuestion();
          case 'outro':
            state.phase = 'finished';
            fx.push({ type: 'finished' });
        }
      },

      heard(e) {
        if (state.phase !== 'answering' || state.paused || e.id !== expect.listen) return;
        enterJudging(e.text, e.alternatives);
      },

      judged(e) {
        if (!e.id || e.id !== expect.judge) return;
        expect.judge = 0;
        const v = { verdict: e.verdict, line: e.line, source: e.source };
        if (state.paused) state.pending = v;
        else applyVerdict(v);
      },

      timer(e) {
        if (!e.id || e.id !== expect.timer || state.paused) return;
        expect.timer = 0;
        if (state.phase === 'open') enterReveal();
        else if (state.phase === 'answering') {
          // The recogniser never reported back: rule on silence.
          enterJudging('', []);
        }
      },

      skip() {
        if (['ready', 'finished', 'outro'].includes(state.phase) || state.index < 0) return;
        stopAll();
        expect.judge = 0;
        state.pending = null;
        state.paused = false;
        if (!history.some((h) => h.qIndex === state.index && h.verdict !== 'incorrect')) skipped.add(state.index);
        nextQuestion();
      },

      overrule(e) {
        const h = history[e.index];
        if (!h || !['correct', 'partial', 'incorrect'].includes(e.verdict)) return;
        h.verdict = e.verdict;
        h.points = J.pointsFor(e.verdict, settings);
        h.overruled = true;
        if (e.verdict !== 'incorrect') skipped.delete(h.qIndex);
      }
    };

    function dispatch(event, at) {
      now = at != null ? at : Date.now();
      fx = [];
      const handler = handlers[event && event.type];
      if (handler) handler(event);
      const out = fx;
      fx = [];
      return out;
    }

    // ---------- queries ----------
    function scores() {
      const s = [0, 0];
      for (const h of history) s[h.team] += h.points;
      return s;
    }

    function canBuzz(team, at) {
      now = at != null ? at : Date.now();
      return buzzable() && !state.attempts.includes(team) && handicapLeft(team) === 0 && earlyLeft(team) === 0;
    }

    /** How long this team's buzzer stays locked once the buzzers are open (head start or a too-soon buzz). */
    function lockedFor(team, at) {
      now = at != null ? at : Date.now();
      return Math.max(handicapLeft(team), earlyLeft(team));
    }

    /** How long this team is locked out for buzzing too soon. */
    function earlyFor(team, at) {
      now = at != null ? at : Date.now();
      return earlyLeft(team);
    }

    function view() {
      return {
        phase: state.phase,
        paused: state.paused,
        index: state.index,
        total: questions.length,
        question: current() || null,
        buzzed: state.buzzed,
        attempts: state.attempts.slice(),
        steal: state.steal,
        deadline: state.deadline,
        open: ['reading', 'open'].includes(state.phase) && state.open,
        line: state.line,
        lineKind: state.lineKind,
        heard: state.heard || '',
        scores: scores(),
        lastRuling: state.lastRuling == null ? null : Object.assign({ index: state.lastRuling }, history[state.lastRuling])
      };
    }

    /** One entry per question for the results screen. */
    function recap() {
      return questions.map((q, i) => ({
        index: i,
        question: q,
        asked: i <= state.index || state.phase === 'finished',
        skipped: skipped.has(i),
        rulings: history.map((h, hi) => Object.assign({ index: hi }, h)).filter((h) => h.qIndex === i)
      }));
    }

    /** Change timings mid-game, e.g. more grace when answers switch to typing. */
    function setTiming(t) {
      Object.assign(timing, t);
    }

    return { dispatch, view, scores, canBuzz, lockedFor, earlyFor, recap, setTiming, history: () => history.slice(), settings, teams, persona, questions };
  }

  return { createEngine, DEFAULT_TIMING };
});
