/*
 * Duel of Wits — the app: setup screen, game board, results, and the glue between the engine
 * (rules), the voice (speaking and listening), the server (questions and judging) and the screen.
 */
(function () {
  'use strict';

  const D = window.DWData;
  const J = window.DWJudge;
  const V = window.DWVoice;
  const S = window.DWSfx;
  const API = window.DWApi;

  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));
  const SETTINGS_KEY = 'duel.settings';
  const RECENT_KEY = 'duel.recent';

  const app = {
    settings: null, // what the setup screen shows (may include premium picks)
    premium: false,
    cfg: null, // server capabilities, null when there is no server
    engine: null,
    game: null, // { settings, questions, intro, source }
    answerMode: 'device', // device | ai | typing
    timers: new Map(),
    listener: null,
    live: ['', ''], // live transcripts per team
    loadToken: 0,
    wakeLock: null,
    tick: 0,
    deadline: 0,
    deadlineTotal: 1,
    lockFlash: [0, 0]
  };

  // ---------- storage ----------
  function load(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(key));
      return v == null ? fallback : v;
    } catch (_) {
      return fallback;
    }
  }
  function save(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {
      /* private mode */
    }
  }
  const saveSettings = () => save(SETTINGS_KEY, app.settings);

  // ---------- small UI helpers ----------
  function show(id) {
    for (const s of $$('.screen')) s.hidden = s.id !== id;
    document.body.dataset.screen = id;
    window.scrollTo(0, 0);
  }

  let toastTimer = 0;
  function toast(message, ms) {
    const el = $('#toast');
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), ms || 4000);
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (v === true) node.setAttribute(k, '');
      else if (v !== false && v != null) node.setAttribute(k, v);
    }
    for (const c of [].concat(children || [])) if (c) node.append(c);
    return node;
  }

  /** A row of radio-style buttons. Locked options open the premium sheet. */
  function segmented(container, options, current, onPick) {
    container.replaceChildren(
      ...options.map((o) =>
        el(
          'button',
          {
            type: 'button',
            role: 'radio',
            class: 'seg' + (o.locked ? ' locked' : '') + (o.disabled ? ' disabled' : ''),
            'aria-checked': String(o.value === current),
            'aria-disabled': o.disabled ? 'true' : null,
            title: o.title || null,
            onclick: () => {
              if (o.disabled) return toast(o.title || 'Not available here.');
              if (o.locked) return openPremium();
              onPick(o.value);
            }
          },
          [o.label, o.locked ? el('span', { class: 'lock', text: ' 🔒' }) : null]
        )
      )
    );
  }

  // ---------- setup screen ----------
  function renderSetup() {
    const s = app.settings;
    const prem = app.premium;
    const cfg = app.cfg;

    $('#premium-btn').textContent = prem ? '⭐ Premium' : '⭐ Go Premium';
    $('#premium-btn').classList.toggle('owned', prem);
    $('#team0').value = s.teams[0];
    $('#team1').value = s.teams[1];

    segmented($('#audience'), D.AUDIENCES.map((a) => ({ value: a.id, label: a.name })), s.audience, (v) => update({ audience: v }));
    $('#audience-blurb').textContent = D.getAudience(s.audience).blurb;

    $('#hosts').replaceChildren(
      ...D.PERSONALITIES.map((p) => {
        const locked = p.premium && !prem;
        return el(
          'button',
          {
            type: 'button',
            role: 'radio',
            class: 'host-card' + (locked ? ' locked' : ''),
            'aria-checked': String(p.id === s.personality),
            onclick: () => (locked ? openPremium() : update({ personality: p.id }))
          },
          [
            el('span', { class: 'host-icon', text: p.icon }),
            el('span', { class: 'host-name', text: p.name + (locked ? ' 🔒' : '') }),
            el('span', { class: 'host-tag', text: p.tagline })
          ]
        );
      })
    );

    $('#topics').replaceChildren(
      ...D.TOPICS.map((t) => {
        const locked = t.premium && !prem;
        const on = s.topics.includes(t.id);
        return el(
          'button',
          {
            type: 'button',
            class: 'chip' + (locked ? ' locked' : ''),
            'aria-pressed': String(on && !locked),
            onclick: () => {
              if (locked) return openPremium();
              const topics = on ? s.topics.filter((x) => x !== t.id) : s.topics.concat(t.id);
              if (!topics.length && !s.custom.length) return toast('Pick at least one topic.');
              update({ topics });
            }
          },
          [t.icon + ' ' + t.name, locked ? el('span', { class: 'lock', text: ' 🔒' }) : null]
        );
      })
    );
    $('#custom-input').placeholder = prem ? 'Add your own topic, e.g. dinosaurs' : '🔒 Add your own topic (Premium)';
    $('#custom-list').replaceChildren(
      ...s.custom.map((c) =>
        el('button', { type: 'button', class: 'chip custom', 'aria-pressed': 'true', title: 'Remove', onclick: () => update({ custom: s.custom.filter((x) => x !== c) }) }, [
          '✏️ ' + c,
          el('span', { class: 'x', text: ' ✕' })
        ])
      )
    );

    segmented(
      $('#difficulty'),
      D.DIFFICULTIES.map((d) => ({ value: d.id, label: d.name, locked: d.premium && !prem })),
      s.difficulty,
      (v) => update({ difficulty: v })
    );
    segmented(
      $('#count'),
      D.COUNTS.map((n) => ({ value: n, label: String(n), locked: n > D.TIERS.free.maxQuestions && !prem })),
      s.count,
      (v) => update({ count: v })
    );
    segmented($('#answer-time'), D.ANSWER_SECONDS.map((n) => ({ value: n, label: n + 's' })), s.answerSec, (v) => update({ answerSec: v }));

    $('#opt-penalty').checked = s.penalty;
    $('#opt-steals').checked = s.steals;
    $('#opt-text').checked = s.showText;

    const hcLocked = !prem;
    $$('[data-premium]').forEach((n) => (n.hidden = prem));
    segmented(
      $('#handicap'),
      [{ value: -1, label: 'Off' }].concat([0, 1].map((t) => ({ value: t, label: s.teams[t], locked: hcLocked }))),
      s.handicapTeam,
      (v) => update({ handicapTeam: v })
    );
    $('#handicap-sec-row').hidden = s.handicapTeam === -1;
    segmented($('#handicap-sec'), D.HANDICAP_SECONDS.map((n) => ({ value: n, label: n + 's' })), s.handicapSec, (v) => update({ handicapSec: v }));

    const studioOk = !!(cfg && cfg.studioVoice);
    segmented(
      $('#voice'),
      [
        { value: 'device', label: 'Phone' },
        { value: 'studio', label: 'Studio', locked: studioOk && !prem, disabled: !studioOk, title: 'Studio voices need the game server with AI turned on.' }
      ],
      s.voice,
      (v) => update({ voice: v })
    );
    const aiHearOk = !!(cfg && cfg.aiHearing) && V.canRecord();
    segmented(
      $('#hearing'),
      [
        { value: 'device', label: 'Phone', disabled: !V.canRecognise(), title: 'Speech recognition isn’t available here. Answers will be typed instead.' },
        { value: 'ai', label: 'AI', locked: aiHearOk && !prem, disabled: !aiHearOk, title: 'AI hearing needs the game server with AI turned on.' }
      ],
      s.hearing,
      (v) => update({ hearing: v })
    );

    const notes = [];
    if (!V.hasVoice()) notes.push('This device has no built-in voice, so the questions will be shown on screen.');
    if (!V.canRecognise() && !aiHearOk) {
      notes.push(
        V.native
          ? 'This phone has no speech recognition service, so teams will type their answers. The Google app adds one.'
          : 'This browser can’t recognise speech, so teams will type their answers. Chrome on Android can.'
      );
    }
    $('#capability-hint').textContent = notes.join(' ') || 'The phone’s own voice and speech recognition are free. Studio voices and AI hearing sound and listen better.';

    $('#ai-status').textContent = !cfg
      ? '📴 Offline mode: built-in questions, judged on the phone.'
      : cfg.ai
        ? '✨ AI quizmaster is on: fresh questions every game.'
        : '📚 AI is off on this server: built-in questions, judged on the phone.';
  }

  function update(patch) {
    Object.assign(app.settings, patch);
    saveSettings();
    renderSetup();
  }

  function addCustomTopic() {
    if (!app.premium) return openPremium();
    const input = $('#custom-input');
    const text = D.cleanText(input.value, D.MAX_CUSTOM_TOPIC_LENGTH);
    if (!text) return;
    if (app.settings.custom.length >= D.TIERS.premium.maxCustomTopics) return toast(`Up to ${D.TIERS.premium.maxCustomTopics} custom topics.`);
    if (!app.settings.custom.some((c) => c.toLowerCase() === text.toLowerCase())) update({ custom: app.settings.custom.concat(text) });
    input.value = '';
  }

  function previewVoice() {
    const s = D.sanitizeSettings(app.settings, app.premium).settings;
    const persona = D.getPersonality(s.personality);
    S.unlock();
    const text = D.fillLine(persona.lines.intro[0], { team1: s.teams[0], team2: s.teams[1] });
    const studio = s.voice === 'studio' && app.cfg && app.cfg.studioVoice && app.premium;
    V.speak(text, { persona, studioUrl: studio ? API.ttsUrl(text, persona.id) : null });
  }

  // ---------- premium ----------
  function openPremium() {
    $('#premium-features').replaceChildren(
      ...D.PREMIUM_FEATURES.map((f) => el('li', {}, [el('span', { class: 'f-icon', text: f.icon }), el('div', {}, [el('strong', { text: f.title }), el('p', { text: f.text })])]))
    );
    $('#premium-buy').hidden = app.premium;
    $('#premium-owned').hidden = !app.premium;
    $('#unlock-form').hidden = !(app.cfg && app.cfg.unlock);
    $('#premium-note').textContent =
      app.cfg && app.cfg.unlock
        ? 'Buying Premium through Google Play is coming soon. Testers with an unlock code can enter it here.'
        : V.native && !app.cfg
          ? 'Premium needs the game server, and buying it through Google Play is coming soon.'
          : 'Buying Premium through Google Play is coming soon.';
    $('#unlock-msg').textContent = '';
    $('#dlg-premium').showModal();
  }

  async function unlock(e) {
    e.preventDefault();
    const code = $('#unlock-code').value.trim();
    if (!code) return;
    $('#unlock-msg').textContent = 'Checking…';
    try {
      await API.unlock(code);
      app.premium = true;
      $('#unlock-msg').textContent = '';
      $('#dlg-premium').close();
      renderSetup();
      toast('⭐ Premium unlocked. Enjoy!');
    } catch (err) {
      $('#unlock-msg').textContent = err.message || 'That didn’t work.';
    }
  }

  // ---------- starting a game ----------
  const TIPS = [
    'Buzz the moment you know: you can interrupt the question.',
    'Say just the answer: “Paris”, not “I think it might be Paris”.',
    'Tap ⏸ in the middle to pause. You can challenge a ruling from there.',
    'Lay the phone flat between the teams, with the screen facing up.',
    'A wrong answer hands the other team a chance to steal.'
  ];

  async function startGame() {
    const { settings, downgraded } = D.sanitizeSettings(app.settings, app.premium);
    const persona = D.getPersonality(settings.personality);
    const token = ++app.loadToken;
    $('#loading-host').textContent = persona.icon;
    $('#loading-title').textContent = app.cfg && app.cfg.ai ? `${persona.name} is writing ${settings.count} questions…` : 'Shuffling the question cards…';
    $('#loading-tip').textContent = 'Tip: ' + D.pick(TIPS);
    show('loading');

    let payload;
    try {
      payload = await API.questions(settings, load(RECENT_KEY, []).slice(-80), !!app.cfg);
    } catch (err) {
      if (token !== app.loadToken) return;
      show('setup');
      return toast(err.message || 'Couldn’t get questions. Try again.');
    }
    if (token !== app.loadToken) return;
    if (!payload.questions.length) {
      show('setup');
      return toast('No questions came back. Try different topics.');
    }

    const final = payload.settings || settings;
    const dropped = Array.from(new Set(downgraded.concat(payload.downgraded || [])));
    if (dropped.length) toast('Premium only, switched off: ' + dropped.join(', ') + '.');
    else if (payload.notice) toast(payload.notice);

    app.game = { settings: final, questions: payload.questions, intro: payload.intro, source: payload.source };
    app.answerMode = final.hearing === 'ai' && app.cfg && app.cfg.aiHearing && V.canRecord() ? 'ai' : V.canRecognise() ? 'device' : 'typing';
    if (app.answerMode === 'device' && V.native && !(await V.requestMic())) {
      if (token !== app.loadToken) return;
      app.answerMode = 'typing';
      toast('No microphone, so answers will be typed. You can allow it in Android Settings › Apps › Duel of Wits.', 7000);
    }
    app.engine = window.DWEngine.createEngine({
      settings: final,
      questions: payload.questions,
      intro: payload.intro,
      timing: { graceMs: app.answerMode === 'typing' ? 15000 : app.answerMode === 'ai' ? 10000 : 4000 } // AI hearing transcribes after the window closes
    });
    app.live = ['', ''];
    setupBoard();
    show('game');
    if (!history.state || !history.state.duel) history.pushState({ duel: 'game' }, '');
    startTicker();
    render();
  }

  function setupBoard() {
    const { settings } = app.game;
    for (const t of [0, 1]) {
      const half = $(`.half[data-team="${t}"]`);
      $('.team-name', half).textContent = settings.teams[t];
      half.setAttribute('aria-label', `${settings.teams[t]} buzzer`);
    }
    $('#host-mini').textContent = app.engine.persona.icon;
    $('#host-line').textContent = 'Tap ▶ when everyone is ready.';
  }

  // ---------- running the engine ----------
  function dispatch(event) {
    if (!app.engine) return;
    const fx = app.engine.dispatch(event, Date.now());
    runEffects(fx);
    render();
  }

  function useStudio() {
    const s = app.game.settings;
    return s.voice === 'studio' && app.premium && app.cfg && app.cfg.studioVoice;
  }

  function runEffects(fx) {
    const persona = app.engine.persona;
    for (const f of fx) {
      switch (f.type) {
        case 'speak': {
          const id = f.id;
          V.speak(f.text, { persona, studioUrl: useStudio() ? API.ttsUrl(f.text, persona.id) : null }).then(() => dispatch({ type: 'speechDone', id }));
          break;
        }
        case 'stopSpeech':
          V.stop();
          break;
        case 'prefetch':
          if (useStudio()) V.prefetch(API.ttsUrl(f.text, persona.id));
          break;
        case 'listen':
          startListening(f);
          break;
        case 'stopListening':
          if (app.listener) app.listener.cancel();
          app.listener = null;
          break;
        case 'timer':
          app.timers.set(
            f.id,
            setTimeout(() => {
              app.timers.delete(f.id);
              dispatch({ type: 'timer', id: f.id });
            }, f.ms)
          );
          break;
        case 'clearTimers':
          for (const t of app.timers.values()) clearTimeout(t);
          app.timers.clear();
          break;
        case 'judge':
          judge(f);
          break;
        case 'sfx':
          S.play(f.name);
          if (f.name === 'buzz') S.vibrate(80);
          break;
        case 'locked':
          app.lockFlash[f.team] = Date.now();
          S.play('locked');
          break;
        case 'finished':
          setTimeout(showResults, 700);
          break;
      }
    }
  }

  function startListening(f) {
    app.live = ['', ''];
    const q = app.engine.view().question;
    const onInterim = (text) => {
      app.live[f.team] = text;
      render();
    };
    let listener;
    if (app.answerMode === 'ai') listener = V.listenRecord({ ms: f.ms, onInterim, transcribe: (blob) => API.transcribe(blob, q.q) });
    else if (app.answerMode === 'device') listener = V.listenDevice({ ms: f.ms, onInterim });
    else listener = listenTyping(f.team, f.ms + 8000);
    app.listener = listener;
    listener.done.then((r) => {
      if (app.listener === listener) app.listener = null;
      if ((r.error === 'mic-blocked' || r.error === 'network' || r.error === 'start-failed') && app.answerMode !== 'typing') {
        // Don't punish the team for a blocked microphone: switch to typing and pause.
        app.answerMode = 'typing';
        app.engine.setTiming({ graceMs: 15000 });
        dispatch({ type: 'pause' });
        openPause();
        const where = V.native ? 'Android Settings › Apps › Duel of Wits' : 'your browser settings';
        toast(r.error === 'network' ? 'Speech recognition needs an internet connection. Answers will be typed for now.' : `The microphone is blocked, so answers will be typed. Allow the microphone in ${where} to speak them.`, 7000);
        return;
      }
      dispatch({ type: 'heard', id: f.id, text: r.text, alternatives: r.alternatives });
    });
  }

  function listenTyping(team, ms) {
    const form = $(`.half[data-team="${team}"] .type-answer`);
    const input = $('input', form);
    let resolveDone;
    const done = new Promise((r) => (resolveDone = r));
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      form.hidden = true;
      form.onsubmit = null;
      input.blur();
      resolveDone({ text: input.value.trim(), alternatives: [], error: '' });
    };
    const timer = setTimeout(finish, ms);
    form.hidden = false;
    input.value = '';
    form.onsubmit = (e) => {
      e.preventDefault();
      finish();
    };
    setTimeout(() => input.focus(), 50);
    return { done, stop: finish, cancel: finish };
  }

  async function judge(f) {
    const r = f.request;
    const q = r.question;
    const s = app.game.settings;
    const local = J.localJudge(q, [r.transcript].concat(r.alternatives || []));
    let result = { verdict: local.verdict, line: '', source: 'local' };
    const sure = local.verdict === 'correct' && local.confidence === 'exact';
    if (app.cfg && app.cfg.ai && q.sig && !sure) {
      try {
        const out = await API.judge({
          question: { q: q.q, answer: q.answer, accept: q.accept, partial: q.partial, sig: q.sig },
          transcript: r.transcript,
          alternatives: r.alternatives,
          canSteal: r.canSteal,
          teamName: r.teamName,
          otherName: r.otherName,
          personality: s.personality,
          audience: s.audience
        });
        result = { verdict: out.verdict, line: out.line, source: 'ai' };
      } catch (_) {
        /* keep the local ruling */
      }
    }
    dispatch(Object.assign({ type: 'judged', id: f.id }, result));
  }

  // ---------- pause, back button, quitting ----------
  function onMainButton() {
    const v = app.engine.view();
    if (v.phase === 'ready') {
      S.unlock();
      V.unlock();
      keepAwake(true);
      if (app.answerMode === 'ai') V.ensureMic().catch(() => {});
      return dispatch({ type: 'start' });
    }
    if (v.phase === 'finished') return showResults();
    if (v.paused) return dispatch({ type: 'resume' });
    dispatch({ type: 'pause' });
    openPause();
  }

  function openPause() {
    const dlg = $('#dlg-pause');
    const v = app.engine.view();
    const box = $('#challenge');
    const all = app.engine.history();
    const r = all.length ? Object.assign({ index: all.length - 1 }, all[all.length - 1]) : null;
    if (r) {
      const names = app.game.settings.teams;
      const word = { correct: 'right', partial: 'half right', incorrect: 'wrong' }[r.verdict];
      $('.challenge-text', box).textContent = `Last ruling: ${names[r.team]} said “${r.transcript || '(nothing)'}”, ruled ${word}. Change it?`;
      $$('[data-verdict]', box).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.verdict === r.verdict)));
      box.hidden = false;
    } else box.hidden = true;
    $('#quit').textContent = 'End game';
    $('#quit').dataset.armed = '';
    if (!dlg.open) dlg.showModal();
  }

  function resumeFromPause() {
    const dlg = $('#dlg-pause');
    if (dlg.open) dlg.close();
    if (app.engine && app.engine.view().paused) dispatch({ type: 'resume' });
  }

  function stopEverything() {
    V.stop();
    if (app.listener) app.listener.cancel();
    app.listener = null;
    for (const t of app.timers.values()) clearTimeout(t);
    app.timers.clear();
    stopTicker();
    keepAwake(false);
  }

  async function keepAwake(on) {
    if (window.DWNative) return window.DWNative.keepAwake(on);
    try {
      if (on && 'wakeLock' in navigator && !app.wakeLock) {
        app.wakeLock = await navigator.wakeLock.request('screen');
        app.wakeLock.addEventListener('release', () => (app.wakeLock = null));
      } else if (!on && app.wakeLock) {
        await app.wakeLock.release();
        app.wakeLock = null;
      }
    } catch (_) {
      /* not supported or refused */
    }
  }

  function gameRunning() {
    if (document.body.dataset.screen !== 'game' || !app.engine) return false;
    const v = app.engine.view();
    return !['ready', 'finished'].includes(v.phase);
  }

  // ---------- drawing the board ----------
  function startTicker() {
    stopTicker();
    app.tick = setInterval(render, 120);
  }
  function stopTicker() {
    clearInterval(app.tick);
    app.tick = 0;
  }

  const ICON = { correct: '✓', partial: '½', incorrect: '✗' };

  function render() {
    if (!app.engine || document.body.dataset.screen !== 'game') return;
    const v = app.engine.view();
    const s = app.game.settings;
    const now = Date.now();
    const q = v.question;
    const asking = ['reading', 'open', 'answering', 'judging', 'verdict', 'reveal'].includes(v.phase);

    if (v.deadline !== app.deadline) {
      app.deadline = v.deadline;
      app.deadlineTotal = Math.max(1, v.deadline - now);
    }
    const left = v.deadline ? Math.max(0, v.deadline - now) : 0;

    for (const t of [0, 1]) {
      const half = $(`.half[data-team="${t}"]`);
      const mine = v.buzzed === t && ['answering', 'judging'].includes(v.phase);
      const theirs = v.buzzed === 1 - t && ['answering', 'judging'].includes(v.phase);
      const live = app.engine.canBuzz(t, now);
      const locked = app.engine.lockedFor(t, now);
      const hadGo = v.attempts.includes(t) && ['reading', 'open'].includes(v.phase);
      const ruling = v.phase === 'verdict' && v.lastRuling && v.lastRuling.team === t ? v.lastRuling : null;

      half.classList.toggle('live', live);
      half.classList.toggle('answering', mine);
      half.classList.toggle('waiting', theirs || (v.paused && v.phase !== 'ready'));
      half.classList.toggle('had-go', hadGo);
      half.classList.toggle('locked', locked > 0);
      half.classList.toggle('shake', now - app.lockFlash[t] < 400);
      half.dataset.ruling = ruling ? ruling.verdict : '';

      $('.team-score', half).textContent = D.formatScore(v.scores[t]);
      $('.q-text', half).textContent = s.showText && asking && q ? q.q : '';

      let label = '';
      let status = '';
      if (v.paused) label = 'Paused';
      else if (v.phase === 'ready') label = 'Ready?';
      else if (v.phase === 'intro') label = 'Get ready…';
      else if (['reading', 'open'].includes(v.phase)) {
        label = live ? 'BUZZ!' : hadGo ? 'Had a go' : locked ? `Wait ${Math.ceil(locked / 1000)}` : '';
        if (v.phase === 'open' && v.steal && live) status = 'Steal it!';
      } else if (mine) {
        label = v.phase === 'judging' ? 'Hmm…' : String(Math.ceil(left / 1000) || '');
        status = v.phase === 'judging' ? 'The quizmaster is thinking…' : app.answerMode === 'typing' ? 'Type your answer!' : app.answerMode === 'ai' ? 'Answer now! (listening)' : 'Answer now!';
      } else if (theirs) {
        status = `${s.teams[1 - t]} ${v.phase === 'judging' ? 'answered' : 'is answering…'}`;
      } else if (ruling) {
        label = ICON[ruling.verdict];
        status = (ruling.points > 0 ? '+' : '') + D.formatScore(ruling.points);
      } else if (v.phase === 'reveal' && q) {
        status = `Answer: ${q.answer}`;
      } else if (v.phase === 'verdict' && q && v.lastRuling && v.lastRuling.verdict !== 'incorrect') {
        status = `Answer: ${q.answer}`;
      } else if (['outro', 'finished'].includes(v.phase)) {
        const sc = v.scores;
        label = sc[t] > sc[1 - t] ? '🏆' : sc[t] === sc[1 - t] ? '🤝' : '';
      }
      $('.buzz-label', half).textContent = label;
      $('.status', half).textContent = status;
      const heard = mine || theirs ? (v.phase === 'judging' ? v.heard : app.live[v.buzzed]) || '' : '';
      $('.heard', half).textContent = heard ? `“${heard}”` : '';
    }

    // centre strip
    const progress = v.phase === 'ready' ? `${v.total} questions` : v.index >= 0 ? `Q ${Math.min(v.index + 1, v.total)} / ${v.total}` : 'Intro';
    $('#progress').textContent = progress;
    const btn = $('#main-btn');
    const showPlay = v.phase === 'ready' || v.paused || v.phase === 'finished';
    btn.classList.toggle('is-play', showPlay);
    btn.setAttribute('aria-label', v.phase === 'ready' ? 'Start' : v.paused ? 'Resume' : v.phase === 'finished' ? 'Results' : 'Pause');
    btn.classList.toggle('pulse', v.phase === 'ready');
    if (v.phase !== 'ready') $('#host-line').textContent = v.phase === 'reading' ? '' : v.line;
    const bar = $('.timebar span');
    bar.style.transform = `scaleX(${left ? left / app.deadlineTotal : 0})`;
    document.body.classList.toggle('steal', v.phase === 'open' && v.steal);
  }

  // ---------- results ----------
  function showResults() {
    if (!app.engine) return;
    stopEverything();
    const dlg = $('#dlg-pause');
    if (dlg.open) dlg.close();
    rememberQuestions();
    renderResults();
    show('results');
  }

  function rememberQuestions() {
    const asked = app.engine
      .recap()
      .filter((r) => r.asked)
      .map((r) => r.question.answer);
    const recent = load(RECENT_KEY, []).concat(asked).slice(-200);
    save(RECENT_KEY, recent);
  }

  function renderResults() {
    const s = app.game.settings;
    const sc = app.engine.scores();
    const winner = sc[0] === sc[1] ? -1 : sc[0] > sc[1] ? 0 : 1;
    $('#results-title').textContent = winner === -1 ? 'It’s a draw!' : `${s.teams[winner]} win!`;
    $('.trophy').textContent = winner === -1 ? '🤝' : '🏆';
    $('#final-scores').replaceChildren(
      ...[0, 1].map((t) =>
        el('div', { class: `final t${t}` + (t === winner ? ' winner' : '') }, [el('span', { class: 'final-name', text: s.teams[t] }), el('span', { class: 'final-score', text: D.formatScore(sc[t]) })])
      )
    );
    const items = app.engine.recap().filter((r) => r.asked);
    $('#recap').replaceChildren(
      ...items.map((r) => {
        const q = r.question;
        return el('li', { class: 'recap-item' }, [
          el('p', { class: 'recap-q', text: q.q }),
          el('p', { class: 'recap-a' }, [el('span', { text: 'Answer: ' }), el('strong', { text: q.answer }), r.skipped ? el('span', { class: 'tag', text: ' skipped' }) : null]),
          q.fact ? el('p', { class: 'recap-fact', text: q.fact }) : null,
          el(
            'div',
            { class: 'rulings' },
            r.rulings.map((h) =>
              el(
                'button',
                {
                  type: 'button',
                  class: `ruling-chip t${h.team} ${h.verdict}`,
                  title: 'Tap to change this ruling',
                  onclick: () => {
                    const next = { correct: 'partial', partial: 'incorrect', incorrect: 'correct' }[h.verdict];
                    app.engine.dispatch({ type: 'overrule', index: h.index, verdict: next });
                    renderResults();
                  }
                },
                [`${s.teams[h.team]}: “${h.transcript || '…'}” `, el('b', { text: `${ICON[h.verdict]} ${(h.points > 0 ? '+' : '') + D.formatScore(h.points)}` })]
              )
            )
          ),
          el('button', { type: 'button', class: 'link-btn small', text: 'Report', onclick: () => openReport({ question: q.q, answer: q.answer, source: q.source || '', line: (r.rulings[r.rulings.length - 1] || {}).line || '' }) })
        ]);
      })
    );
  }

  // ---------- reports ----------
  let reportContext = null;
  function openReport(ctx) {
    reportContext = ctx;
    $('#report-about').textContent = ctx.question ? `“${ctx.question}” (answer: ${ctx.answer})` : '';
    $('#report-note').value = '';
    $('#report-msg').textContent = '';
    $('#dlg-report').showModal();
  }

  async function sendReport(e) {
    e.preventDefault();
    const reason = ($('input[name="reason"]:checked', $('#report-form')) || {}).value || 'other';
    const entry = Object.assign({}, reportContext, { reason, note: $('#report-note').value });
    if (!app.cfg) {
      $('#report-msg').textContent = 'Reports need the game server. Thanks anyway!';
      return;
    }
    $('#report-msg').textContent = 'Sending…';
    try {
      await API.report(entry);
      $('#report-msg').textContent = 'Thanks! We’ll look into it.';
      setTimeout(() => $('#dlg-report').open && $('#dlg-report').close(), 1200);
    } catch (err) {
      $('#report-msg').textContent = err.message || 'Couldn’t send that. Try again.';
    }
  }

  // ---------- wiring ----------
  function wire() {
    $('#setup-form').addEventListener('submit', (e) => {
      e.preventDefault();
      startGame();
    });
    for (const t of [0, 1]) {
      $(`#team${t}`).addEventListener('input', (e) => {
        app.settings.teams[t] = D.cleanText(e.target.value, D.MAX_TEAM_NAME_LENGTH) || D.DEFAULT_SETTINGS.teams[t];
        saveSettings();
      });
      $(`#team${t}`).addEventListener('change', renderSetup);
    }
    $('#opt-penalty').addEventListener('change', (e) => update({ penalty: e.target.checked }));
    $('#opt-steals').addEventListener('change', (e) => update({ steals: e.target.checked }));
    $('#opt-text').addEventListener('change', (e) => update({ showText: e.target.checked }));
    $('#custom-add').addEventListener('click', addCustomTopic);
    $('#custom-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addCustomTopic();
      }
    });
    $('#custom-input').addEventListener('focus', () => {
      if (!app.premium) {
        $('#custom-input').blur();
        openPremium();
      }
    });
    $('#preview-voice').addEventListener('click', previewVoice);
    $('#premium-btn').addEventListener('click', openPremium);
    $('#unlock-form').addEventListener('submit', unlock);
    $('#premium-forget').addEventListener('click', () => {
      API.forgetPass();
      app.premium = false;
      app.settings = D.sanitizeSettings(app.settings, false).settings;
      saveSettings();
      $('#dlg-premium').close();
      renderSetup();
    });
    $$('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

    $('#loading-cancel').addEventListener('click', () => {
      app.loadToken++;
      show('setup');
    });

    // Buzzers: pointerdown fires on first contact, before click, and once per finger.
    for (const half of $$('.half')) {
      half.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.type-answer')) return;
        e.preventDefault();
        if (!app.engine) return;
        const v = app.engine.view();
        if (v.phase === 'ready') return toast('Tap ▶ in the middle to start.');
        dispatch({ type: 'buzz', team: Number(half.dataset.team) });
      });
      half.addEventListener('contextmenu', (e) => e.preventDefault());
    }
    $('#main-btn').addEventListener('click', onMainButton);

    // Desktop testing: A buzzes the bottom team, L the top team, space starts/pauses.
    document.addEventListener('keydown', (e) => {
      if (document.body.dataset.screen !== 'game' || e.target.closest('input, textarea') || $('dialog[open]')) return;
      if (e.key === 'a' || e.key === 'A') dispatch({ type: 'buzz', team: 0 });
      else if (e.key === 'l' || e.key === 'L') dispatch({ type: 'buzz', team: 1 });
      else if (e.key === ' ') {
        e.preventDefault();
        onMainButton();
      }
    });

    // Pause sheet
    $('#resume').addEventListener('click', resumeFromPause);
    $('#dlg-pause').addEventListener('cancel', (e) => {
      e.preventDefault();
      resumeFromPause();
    });
    $('#skip').addEventListener('click', () => {
      $('#dlg-pause').close();
      dispatch({ type: 'skip' });
    });
    $$('#challenge [data-verdict]').forEach((b) =>
      b.addEventListener('click', () => {
        const all = app.engine.history();
        if (!all.length) return;
        app.engine.dispatch({ type: 'overrule', index: all.length - 1, verdict: b.dataset.verdict });
        openPause();
        render();
        toast('Ruling changed. Scores updated.');
      })
    );
    $('#report-open').addEventListener('click', () => {
      const v = app.engine.view();
      const q = v.question || {};
      openReport({ question: q.q || '', answer: q.answer || '', source: q.source || '', line: v.line });
    });
    $('#quit').addEventListener('click', (e) => {
      const b = e.currentTarget;
      if (!b.dataset.armed) {
        b.dataset.armed = '1';
        b.textContent = 'Tap again to end the game';
        return;
      }
      showResults();
    });
    $('#report-form').addEventListener('submit', sendReport);

    // Results
    $('#rematch').addEventListener('click', startGame);
    $('#to-setup').addEventListener('click', () => {
      renderSetup();
      show('setup');
    });

    // Leaving the app pauses the game; the Android back button opens the pause sheet.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && gameRunning() && !app.engine.view().paused) {
        dispatch({ type: 'pause' });
        openPause();
      } else if (!document.hidden && gameRunning()) keepAwake(true);
    });
    window.addEventListener('popstate', () => {
      if (document.body.dataset.screen === 'game' && gameRunning()) {
        history.pushState({ duel: 'game' }, '');
        if (!app.engine.view().paused) dispatch({ type: 'pause' });
        openPause();
      } else if (document.body.dataset.screen === 'game' || document.body.dataset.screen === 'results') {
        stopEverything();
        renderSetup();
        show('setup');
      }
    });
  }

  async function init() {
    app.settings = D.sanitizeSettings(load(SETTINGS_KEY, D.DEFAULT_SETTINGS), true).settings;
    wire();
    show('setup');
    renderSetup();
    app.cfg = await API.config();
    app.premium = app.cfg ? await API.checkPass() : false;
    if (!app.premium) app.settings = D.sanitizeSettings(app.settings, false).settings;
    renderSetup();
  }

  init();
})();
