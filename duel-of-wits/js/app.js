/*
 * Duel of Wits — the app: setup screen, game board, results, and the glue between the engine
 * (rules), the voice (speaking and listening), the server (questions, judging, AI voices) and
 * the screen.
 *
 * Online first: when the game server ("the studio") answers, the quizmasters write the questions,
 * judge the answers and speak with their AI voices. When it doesn't, the game plays offline with
 * the built-in questions, judged and read aloud on the phone.
 */
(function () {
  'use strict';

  const D = window.DWData;
  const A = window.DWArt;
  const J = window.DWJudge;
  const V = window.DWVoice;
  const S = window.DWSfx;
  const API = window.DWApi;

  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));
  const SETTINGS_KEY = 'duel.settings';
  const SETTINGS_VERSION_KEY = 'duel.settingsVersion';
  const RECENT_KEY = 'duel.recent';
  const TRIAL_KEY = 'duel.voiceTrialUsed'; // a free player's one game with the AI voice
  const RETRY_AFTER_MS = 2 * 60 * 1000; // a failed call to the studio isn't retried at game start sooner than this
  const TILTS = [-4, 3, -2, 4, -3, 2, 0, -5];

  const app = {
    settings: null, // what the setup screen shows (may include premium picks)
    premium: false,
    cfg: null, // server capabilities, null when the studio isn't reachable
    engine: null,
    game: null, // { settings, questions, intro, source, ticket }
    loading: null, // { persona, settings, stage, tip }
    stopWaiting: null,
    sampling: null, // the quizmaster whose sample is playing
    answerMode: 'device', // device | ai | typing
    timers: new Map(),
    listener: null,
    live: ['', ''], // live transcripts per team
    loadToken: 0,
    wakeLock: null,
    tick: 0,
    deadline: 0,
    deadlineTotal: 1,
    lockFlash: [0, 0],
    trialUsed: false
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

  /** Saved settings, brought up to date: games saved before the AI voices get them, and the new team colours' names. */
  function loadSettings() {
    const saved = load(SETTINGS_KEY, null);
    let raw = saved || D.DEFAULT_SETTINGS;
    if (saved && load(SETTINGS_VERSION_KEY, 1) < 2) {
      const old = ['Red Team', 'Blue Team'];
      raw = Object.assign({}, saved, {
        voice: 'studio',
        teams: [0, 1].map((i) => (saved.teams && saved.teams[i] && saved.teams[i] !== old[i] ? saved.teams[i] : D.DEFAULT_SETTINGS.teams[i]))
      });
    }
    const settings = D.sanitizeSettings(raw, true).settings;
    if (saved && load(SETTINGS_VERSION_KEY, 1) < 2) save(SETTINGS_KEY, settings);
    save(SETTINGS_VERSION_KEY, 2);
    return settings;
  }

  // ---------- small UI helpers ----------
  function show(id) {
    for (const s of $$('.screen')) s.hidden = s.id !== id;
    document.body.dataset.screen = id;
    window.scrollTo(0, 0);
    // Browser bar and Android status bar colours follow the screen.
    const look = id === 'loading' && app.loading ? A.persona(app.loading.persona.id) : null;
    const color = id === 'game' ? '#0B7A6E' : look ? look.bg : A.PAPER;
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.content = color;
    if (window.DWNative && window.DWNative.barStyle) window.DWNative.barStyle(id === 'game' || !!(look && look.fg === A.PAPER));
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
      else if (k === 'html') node.innerHTML = v; // only our own artwork (DWArt), never text from players or the server
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (v === true) node.setAttribute(k, '');
      else if (v !== false && v != null) node.setAttribute(k, v);
    }
    for (const c of [].concat(children || [])) if (c != null && c !== false) node.append(c);
    return node;
  }

  const ico = (name, cls) => el('span', { class: cls || '', 'data-icon': name, 'aria-hidden': 'true', html: A.icon(name) });
  const badge = (name, extra) => el('span', { class: 'badge' + (extra ? ' ' + extra : ''), 'aria-hidden': 'true', html: A.icon(name) });
  function paintIcons(root) {
    for (const n of $$('[data-icon]', root)) if (!n.firstElementChild) n.innerHTML = A.icon(n.dataset.icon);
  }

  /** A row of radio-style pills. Locked options open the premium sheet. */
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
            'aria-label': o.locked ? `${o.label} (Premium)` : null,
            title: o.title || null,
            onclick: () => {
              if (o.disabled) return toast(o.title || 'Not available here.');
              if (o.locked) return openPremium();
              onPick(o.value);
            }
          },
          [o.label, o.tag ? el('span', { class: 'seg-tag', text: o.tag }) : null, o.locked ? ico('lock', 'lock-ico') : null]
        )
      )
    );
  }

  // ---------- the AI voice trial ----------
  /** A free player who hasn't had their one game with the AI voice yet. */
  function trialOpen() {
    return !app.premium && !app.trialUsed;
  }

  function markTrialUsed() {
    app.trialUsed = true;
    save(TRIAL_KEY, true);
    if (!app.premium && app.settings.voice === 'studio') {
      app.settings.voice = 'device';
      saveSettings();
    }
  }

  // ---------- the studio (game server) ----------
  const link = window.DWLink.createLink({
    probe: (ms) => API.probe(ms),
    isOnline: () => navigator.onLine !== false,
    onChange: onLinkChange
  });

  function onLinkChange(st) {
    const wasOnline = !!app.cfg;
    app.cfg = st.status === 'online' ? st.cfg : null;
    renderLink();
    if (st.status === 'online' && !wasOnline) checkPremium();
    const screen = document.body.dataset.screen;
    if (screen === 'setup') renderSetup();
    if (screen === 'loading') renderLoading();
  }

  async function checkPremium() {
    if (!API.hasPass()) return;
    const out = await API.checkPass();
    if (out.premium === app.premium) return;
    if (!out.premium) {
      const why = {
        removed: 'The Premium account on this phone was closed, so Premium is off.',
        ended: 'The Premium account on this phone has ended, so Premium is off.',
        'signed-out': 'You’ve been signed out as the admin. Sign in again for Premium.'
      };
      if (why[out.reason]) toast(why[out.reason], 6000);
    }
    setPremium(out.premium);
  }

  /** Premium switched on or off on this phone: free players lose the Premium choices. */
  function setPremium(on) {
    app.premium = on;
    if (!on) {
      app.settings = D.sanitizeSettings(app.settings, false, { trial: trialOpen() }).settings;
      saveSettings();
    }
    if (document.body.dataset.screen === 'setup') renderSetup();
  }

  function linkWords(st) {
    const cfg = st.cfg || {};
    switch (st.status) {
      case 'online':
        return cfg.ai ? 'Online · AI quizmaster' : 'Online · AI switched off';
      case 'waking':
        return 'Waking the quizmaster…';
      case 'offline':
        return st.error === 'no-internet' ? 'Offline · no internet' : 'Offline · built-in questions';
      case 'wrong':
        return API.isApp ? 'Offline · server not found' : 'Offline · built-in questions';
      case 'none':
        return 'Offline · no server set';
      default:
        return 'Calling the studio…';
    }
  }

  function linkExplain(st) {
    const cfg = st.cfg || {};
    switch (st.status) {
      case 'online':
        return cfg.ai
          ? `Connected. The quizmasters write fresh questions for every game, judge your answers and speak with their own AI voices.${cfg.studioVoice ? '' : ' (Their voices are off on this server, so the phone reads the questions.)'}`
          : 'Connected, but AI is switched off on this server, so the game uses the built-in questions, judged and read aloud on the phone.';
      case 'waking':
        return 'The game server was asleep and is waking up. That takes up to a minute; carry on setting up the game meanwhile.';
      case 'wrong':
        return API.isApp
          ? 'Something answered at that address, but it isn’t a Duel of Wits game server. Check the address. Until then, the game plays offline.'
          : 'This copy of the game runs without its game server, so it plays offline: built-in questions, judged and read aloud on the phone.';
      case 'none':
        return 'This app has no game server yet. Type your server’s address below to bring in the AI quizmasters. Until then, the game plays offline.';
      case 'offline':
        if (st.error === 'no-internet') return 'No internet connection. You can still play: built-in questions, judged and read aloud on the phone. The game reconnects when you’re back online.';
        if (st.error === 'gave-up') return 'Playing offline for now: built-in questions, judged and read aloud on the phone. Tap Try again to call the studio.';
        return 'The game server isn’t answering. You can still play offline: built-in questions, judged and read aloud on the phone.';
      default:
        return 'Calling the game server…';
    }
  }

  function renderLink() {
    const st = link.state;
    $('#link-btn').dataset.status = st.status;
    $('#link-text').textContent = linkWords(st);
    $('#link-state').dataset.status = st.status;
    $('#link-state-text').textContent = linkWords(st);
    $('#link-explain').textContent = linkExplain(st);
    $('#link-retry').hidden = ['connecting', 'waking', 'none'].includes(st.status);
    $('#link-retry').textContent = st.status === 'online' ? 'Check again' : 'Try again';
  }

  const shortServer = (u) => String(u || '').replace(/^https:\/\//, '').replace(/\/$/, '');

  function openLink() {
    renderLink();
    const form = $('#server-form');
    form.hidden = !API.isApp;
    $('#link-retry').className = API.isApp ? 'pill ghost' : 'pill solid';
    if (API.isApp) {
      $('#server-input').value = shortServer(API.server());
      $('#server-reset').hidden = !API.builtInServer || API.server() === API.builtInServer;
      $('#server-msg').textContent = '';
    }
    $('#dlg-link').showModal();
  }

  function saveServer(e) {
    e.preventDefault();
    try {
      API.setServer($('#server-input').value);
    } catch (err) {
      $('#server-msg').textContent = err.message;
      return;
    }
    $('#server-msg').textContent = '';
    $('#server-input').value = shortServer(API.server());
    $('#server-reset').hidden = !API.builtInServer || API.server() === API.builtInServer;
    link.connect(true);
  }

  // ---------- setup screen ----------
  function renderSetup() {
    const s = app.settings;
    const prem = app.premium;
    const cfg = app.cfg;

    const pb = $('#premium-btn');
    pb.classList.toggle('owned', prem);
    pb.setAttribute('aria-label', prem ? 'Premium (unlocked)' : 'Go Premium');
    if (document.activeElement !== $('#team0')) $('#team0').value = s.teams[0];
    if (document.activeElement !== $('#team1')) $('#team1').value = s.teams[1];

    renderHosts();

    segmented($('#audience'), D.AUDIENCES.map((a) => ({ value: a.id, label: a.name })), s.audience, (v) => update({ audience: v }));
    $('#audience-blurb').textContent = D.getAudience(s.audience).blurb;

    $('#topics').replaceChildren(
      ...D.TOPICS.map((t, i) => {
        const locked = t.premium && !prem;
        const on = s.topics.includes(t.id) && !locked;
        return el(
          'button',
          {
            type: 'button',
            class: 'sticker' + (locked ? ' locked' : ''),
            'aria-pressed': String(on),
            'aria-label': locked ? `${t.name} (Premium)` : t.name,
            style: `--tc:${A.topicColor(t.id)};--tilt:${TILTS[i % TILTS.length]}deg`,
            onclick: () => {
              if (locked) return openPremium();
              const topics = on ? s.topics.filter((x) => x !== t.id) : s.topics.concat(t.id);
              if (!topics.length && !s.custom.length) return toast('Pick at least one topic.');
              update({ topics });
            }
          },
          [el('span', { class: 'blob', html: A.topicIcon(t.id) }), el('span', { class: 'sticker-name', text: t.name }), on ? badge('check') : locked ? badge('lock') : null]
        );
      })
    );
    $('#custom-input').placeholder = prem ? 'Add your own topic, e.g. dinosaurs' : 'Your own topics (Premium)';
    $('#custom-list').replaceChildren(
      ...s.custom.map((c) =>
        el('button', { type: 'button', class: 'tag', 'aria-label': `Remove the topic ${c}`, onclick: () => update({ custom: s.custom.filter((x) => x !== c) }) }, [c, ico('cross')])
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
    segmented($('#buzz-from'), D.BUZZ_FROM.map((b) => ({ value: b.id, label: b.name })), s.buzzFrom, (v) => update({ buzzFrom: v }));
    $('#buzz-hint').textContent =
      s.buzzFrom === 'end'
        ? 'Questions are only ever spoken. Nobody can buzz until the quizmaster has finished reading. Buzz too soon and your buzzer locks for a moment.'
        : 'Questions are only ever spoken. Nobody can buzz until the quizmaster is halfway through. Buzz too soon and your buzzer locks for a moment.';

    $$('[data-premium]').forEach((n) => (n.hidden = prem));
    segmented(
      $('#handicap'),
      [{ value: -1, label: 'Off' }].concat([0, 1].map((t) => ({ value: t, label: s.teams[t], locked: !prem }))),
      s.handicapTeam,
      (v) => update({ handicapTeam: v })
    );
    $('#handicap-sec-row').hidden = s.handicapTeam === -1;
    segmented($('#handicap-sec'), D.HANDICAP_SECONDS.map((n) => ({ value: n, label: n + 's' })), s.handicapSec, (v) => update({ handicapSec: v }));

    segmented(
      $('#voice'),
      [
        { value: 'studio', label: 'AI voice', locked: !prem && app.trialUsed, tag: trialOpen() ? '1 free game' : null },
        { value: 'device', label: 'Phone voice' }
      ],
      s.voice,
      (v) => update({ voice: v })
    );
    const aiHearOk = !!(cfg && cfg.aiHearing) && V.canRecord();
    segmented(
      $('#hearing'),
      [
        { value: 'device', label: 'Phone', disabled: !V.canRecognise(), title: 'Speech recognition isn’t available here. Answers will be typed instead.' },
        { value: 'ai', label: 'AI', locked: aiHearOk && !prem, disabled: !aiHearOk, title: 'AI hearing needs the game server.' }
      ],
      s.hearing,
      (v) => update({ hearing: v })
    );

    const notes = [];
    const studioUp = !!(cfg && cfg.studioVoice);
    if (s.voice === 'studio' && prem) {
      notes.push(
        studioUp
          ? 'Each quizmaster speaks with their own AI voice. Without a connection, the phone’s own voice takes over.'
          : 'The AI voices need the game server. Until it answers, the phone’s own voice reads the questions.'
      );
    } else if (s.voice === 'studio') {
      notes.push(
        studioUp
          ? 'Your next game has the AI voice free, so you can hear what Premium sounds like. After that the phone’s own voice reads the questions, and the AI quizmaster still writes and judges every game.'
          : 'Your free game with the AI voice is kept for when the game server answers. Until then, the phone’s own voice reads the questions.'
      );
    } else {
      notes.push(
        prem
          ? 'The phone’s own voice reads the questions. The AI quizmaster still writes and judges them.'
          : `The phone’s own voice reads the questions, and the AI quizmaster still writes and judges them for free. AI voices are Premium${trialOpen() ? ': you have one free game to try them' : ''}.`
      );
    }
    if (!V.hasVoice()) notes.push('This device has no voice of its own, so without the AI voice the questions have to be shown on screen.');
    if (!V.canRecognise() && !aiHearOk) {
      notes.push(
        V.native
          ? 'This phone has no speech recognition service, so teams will type their answers. The Google app adds one.'
          : 'This browser can’t recognise speech, so teams will type their answers. Chrome on Android can.'
      );
    }
    $('#capability-hint').textContent = notes.join(' ') || 'The phone listens to the answers for free. AI hearing copes better with names and noisy rooms.';

    const persona = D.getPersonality(D.sanitizeSettings(s, prem, { trial: trialOpen() }).settings.personality);
    const st = link.state.status;
    $('#ai-status').textContent =
      st === 'online'
        ? cfg.ai
          ? `${persona.name} will write ${s.count} fresh questions.`
          : 'Built-in questions, judged on the phone.'
        : st === 'waking' || st === 'connecting'
          ? 'The studio is waking up. Start whenever you like: we’ll wait.'
          : 'Offline: built-in questions and the phone’s own voice.';
  }

  function renderHosts() {
    const box = $('#hosts');
    const left = box.scrollLeft;
    const s = app.settings;
    box.replaceChildren(
      ...D.PERSONALITIES.map((p) => {
        const look = A.persona(p.id);
        const locked = p.premium && !app.premium;
        const on = p.id === s.personality;
        const playing = app.sampling === p.id;
        return el('div', { class: 'host-card' + (locked ? ' locked' : ''), 'data-on': String(on), 'data-id': p.id, style: `--bg:${look.bg};--fg:${look.fg}` }, [
          el(
            'button',
            {
              type: 'button',
              role: 'radio',
              class: 'host-pick',
              'aria-checked': String(on),
              'aria-label': `${p.name}: ${p.tagline}${locked ? ' (Premium)' : ''}`,
              onclick: () => {
                if (locked) return openPremium();
                update({ personality: p.id });
                centerHost(true);
              }
            },
            [el('span', { class: 'host-art', html: A.portrait(p.id) }), el('span', { class: 'host-name', text: p.name }), el('span', { class: 'host-tag', text: p.tagline })]
          ),
          el('button', { type: 'button', class: 'pill host-sample', onclick: () => previewVoice(p.id) }, [ico(playing ? 'pause' : 'speaker'), el('span', { class: 'sample-text', text: playing ? 'Stop' : 'Hear a sample' })]),
          on ? badge('check') : locked ? badge('lock', 'lock') : null
        ]);
      })
    );
    box.scrollLeft = left;
  }

  function centerHost(smooth) {
    const box = $('#hosts');
    const card = $('.host-card[data-on="true"]', box);
    if (!card) return;
    const left = card.offsetLeft - (box.clientWidth - card.offsetWidth) / 2;
    if (smooth && box.scrollTo) box.scrollTo({ left, behavior: 'smooth' });
    else box.scrollLeft = left;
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

  /** Play a quizmaster's sample line (tap again to stop). */
  function previewVoice(id) {
    if (app.sampling === id) {
      V.stop();
      return;
    }
    const persona = D.getPersonality(id);
    S.unlock();
    V.unlock();
    const s = app.settings;
    const studio = s.voice === 'studio' && app.cfg && app.cfg.studioVoice;
    const text = studio ? D.sampleLine(persona) : D.fillLine(persona.lines.intro[0], { team1: s.teams[0], team2: s.teams[1] });
    app.sampling = id;
    renderHosts();
    V.speak(text, { persona, studioUrl: studio ? API.sampleUrl(persona.id) : null }).then(() => {
      if (app.sampling !== id) return;
      app.sampling = null;
      if (document.body.dataset.screen === 'setup') renderHosts();
    });
  }

  // ---------- premium ----------
  const DATE = { day: 'numeric', month: 'short', year: 'numeric' };
  const dateText = (ms) => new Date(ms).toLocaleDateString(undefined, DATE);

  function openPremium() {
    $('#premium-features').replaceChildren(...D.PREMIUM_FEATURES.map((f) => el('li', {}, [el('div', {}, [el('strong', { text: f.title }), el('p', { text: f.text })])])));
    const info = API.passInfo();
    const takesCode = !!(app.cfg && app.cfg.unlock);
    $('#premium-buy').hidden = app.premium;
    $('#premium-owned').hidden = !app.premium;
    $('#premium-who').textContent =
      info.kind === 'admin'
        ? 'You’re signed in as the admin, so Premium is on.'
        : info.kind === 'account'
          ? info.name
            ? `Premium is on. This phone is signed in as ${info.name}.`
            : 'Premium is on. This phone is signed in with an account code.'
          : 'Premium is unlocked on this device. Enjoy!';
    $('#premium-ends').hidden = !(info.kind === 'account' && info.expires);
    if (info.expires) $('#premium-ends').textContent = `Premium ends on ${dateText(info.expires)}.`;
    $('#unlock-form').hidden = !takesCode;
    $('#premium-note').textContent = !app.cfg
      ? 'Premium needs the game server, and buying it through Google Play is coming soon.'
      : takesCode
        ? 'Buying Premium through Google Play is coming soon. If someone gave you an account code, type it here.'
        : 'Buying Premium through Google Play is coming soon.';
    $('#admin-open').hidden = !API.isAdmin();
    $('#admin-signin-open').hidden = API.isAdmin() || !(app.cfg && app.cfg.admin);
    $('#unlock-msg').textContent = '';
    $('#dlg-premium').showModal();
  }

  async function unlock(e) {
    e.preventDefault();
    const code = $('#unlock-code').value.trim();
    if (!code) return;
    $('#unlock-msg').textContent = 'Checking…';
    try {
      const out = await API.unlock(code);
      $('#unlock-code').value = '';
      $('#unlock-msg').textContent = '';
      $('#dlg-premium').close();
      setPremium(true);
      toast(out.kind === 'account' && out.name ? `Welcome, ${out.name}! Premium is on.` : 'Premium unlocked. Enjoy!');
    } catch (err) {
      $('#unlock-msg').textContent = err.message || 'That didn’t work.';
    }
  }

  // ---------- the admin: Premium accounts for the people you choose ----------
  const ENDS = [
    { value: 'never', label: 'No end date' },
    { value: '1w', label: '1 week' },
    { value: '1m', label: '1 month' },
    { value: '3m', label: '3 months' },
    { value: '1y', label: '1 year' }
  ];
  const admin = { accounts: [], dataLasts: true, loaded: false, error: '', ends: 'never', made: null, editing: null, editEnds: 'keep' };

  function openAdminSignIn() {
    for (const d of $$('dialog[open]')) d.close();
    $('#admin-password').value = '';
    $('#admin-msg').textContent = '';
    $('#dlg-admin').showModal();
  }

  async function adminSignIn(e) {
    e.preventDefault();
    const password = $('#admin-password').value;
    if (!password) return;
    $('#admin-msg').textContent = 'Checking…';
    try {
      const out = await API.adminLogin(password);
      $('#admin-password').value = '';
      $('#dlg-admin').close();
      admin.dataLasts = out.dataLasts !== false;
      setPremium(true);
      toast('Signed in as the admin. Premium is on.');
      openAdmin();
    } catch (err) {
      $('#admin-msg').textContent = err.message || 'That didn’t work.';
    }
  }

  function openAdmin() {
    if (!API.isAdmin()) return openAdminSignIn();
    for (const d of $$('dialog[open]')) d.close();
    if (!history.state || history.state.duel !== 'admin') history.pushState({ duel: 'admin' }, '');
    admin.made = null;
    show('admin');
    renderAdmin();
    loadAccounts();
  }

  /** Back to the setup screen (through the history, so the Android back button agrees). */
  function leaveAdmin() {
    for (const d of $$('dialog[open]')) d.close();
    if (history.state && history.state.duel === 'admin') history.back();
    else {
      show('setup');
      renderSetup();
    }
  }

  function adminFailed(err, msgSel) {
    if (err.status === 401) {
      toast('Sign in as the admin again.');
      return openAdminSignIn();
    }
    const text = err.status ? err.message : 'Can’t reach the game server. Check the connection and try again.';
    if (msgSel) $(msgSel).textContent = text;
    else toast(text);
  }

  async function loadAccounts() {
    admin.error = '';
    try {
      const out = await API.admin('accounts');
      Object.assign(admin, { accounts: out.accounts, dataLasts: out.dataLasts !== false, loaded: true });
    } catch (err) {
      if (err.status === 401) return adminFailed(err);
      admin.error = err.status ? err.message : 'Can’t reach the game server to load the accounts. Check the connection and try again.';
    }
    if (document.body.dataset.screen === 'admin') renderAdmin();
  }

  const endsText = (a) => (!a.expires ? 'No end date' : a.status === 'ended' ? `Ended ${dateText(a.expires)}` : `Ends ${dateText(a.expires)}`);

  function whenText(ms) {
    const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 86400000);
    return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days < 7 ? `${days} days ago` : dateText(ms);
  }

  function usageText(a) {
    if (!a.signIns && !a.lastSeen) return 'Not used yet';
    const parts = [];
    if (a.signIns) parts.push(`signed in ${a.signIns === 1 ? 'once' : a.signIns + ' times'}`);
    if (a.lastSeen) parts.push(`last played ${whenText(a.lastSeen)}`);
    const text = parts.join(', ');
    return text[0].toUpperCase() + text.slice(1);
  }

  const shareText = (a) => `Here’s your Premium code for Duel of Wits: ${a.code}\nIn the game, tap the crown at the top, type the code and tap Sign in.`;

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      const ta = el('textarea', { readonly: true, class: 'offscreen' });
      ta.value = text;
      document.body.append(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (_) {
        /* no clipboard */
      }
      ta.remove();
      return ok;
    }
  }

  async function copyCode(a) {
    if (await copyText(shareText(a))) toast(`Copied the code${a.name ? ` for ${a.name}` : ''}, with how to use it. Paste it into a message.`);
    else toast('Couldn’t copy. Press and hold the code to copy it yourself.');
  }

  function shareCode(a) {
    navigator.share({ title: 'Duel of Wits Premium', text: shareText(a) }).catch(() => {});
  }

  function renderAdmin() {
    $('#admin-warn').hidden = admin.dataLasts;
    segmented($('#acct-ends'), ENDS, admin.ends, (v) => {
      admin.ends = v;
      renderAdmin();
    });

    const made = admin.made;
    $('#acct-made').hidden = !made;
    if (made) {
      $('#acct-made-name').textContent = made.name;
      $('#acct-made-code').textContent = made.code;
      $('#acct-made-share').hidden = !navigator.share;
    }

    const list = admin.accounts;
    $('#acct-count').textContent = list.length ? `(${list.length})` : '';
    $('#acct-empty').hidden = admin.loaded && !admin.error && list.length > 0;
    $('#acct-empty').textContent = admin.error || (!admin.loaded ? 'Loading the accounts…' : 'No accounts yet. Make one above and give its code to someone.');
    $('#acct-list').replaceChildren(
      ...list.map((a) =>
        el('li', { class: 'acct' + (a.status === 'ended' ? ' ended' : '') }, [
          el('button', { type: 'button', class: 'acct-main', onclick: () => openAccount(a.id) }, [
            el('span', { class: 'acct-name' }, [a.name || 'Unnamed account', a.status === 'ended' ? el('span', { class: 'acct-tag', text: 'Ended' }) : null, a.found ? el('span', { class: 'acct-tag', text: 'Found again' }) : null]),
            el('span', { class: 'acct-code', text: a.code }),
            el('span', { class: 'acct-meta', text: `${endsText(a)} · ${usageText(a)}` })
          ]),
          el('button', { type: 'button', class: 'round-btn small', 'aria-label': `Copy the code${a.name ? ' for ' + a.name : ''}`, onclick: () => copyCode(a) }, [ico('copy')])
        ])
      )
    );
  }

  async function createAccount(e) {
    e.preventDefault();
    const name = $('#acct-name').value.trim();
    if (!name) {
      $('#acct-msg').textContent = 'Type who the account is for, so you know whose it is.';
      $('#acct-name').focus();
      return;
    }
    $('#acct-msg').textContent = 'Making the account…';
    try {
      const { account } = await API.admin('accounts', { name, ends: admin.ends });
      admin.accounts = [account].concat(admin.accounts.filter((a) => a.id !== account.id));
      admin.made = account;
      $('#acct-name').value = '';
      $('#acct-msg').textContent = '';
      renderAdmin();
      $('#acct-made').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (err) {
      $('#acct-msg').textContent = '';
      adminFailed(err, '#acct-msg');
    }
  }

  const editing = () => admin.accounts.find((a) => a.id === admin.editing);

  function disarm() {
    for (const b of [$('#acct-newcode'), $('#acct-remove')]) {
      delete b.dataset.armed;
      b.textContent = b.dataset.label || b.textContent;
    }
  }

  function arm(button, text) {
    if (button.dataset.armed) return true;
    button.dataset.label = button.dataset.label || button.textContent;
    button.dataset.armed = '1';
    button.textContent = text;
    return false;
  }

  function renderAccount() {
    const a = editing();
    if (!a) return;
    $('#acct-title').textContent = a.name || 'Account';
    $('#acct-code').textContent = a.code;
    $('#acct-share').hidden = !navigator.share;
    const made = `Made ${dateText(a.created)}. ${usageText(a)}.`;
    $('#acct-info').textContent = a.found ? `${made} The server lost its list and found this account again when it was used: give it its name back.` : made;
    segmented($('#acct-edit-ends'), [{ value: 'keep', label: 'Keep' }].concat(ENDS), admin.editEnds, (v) => {
      admin.editEnds = v;
      renderAccount();
    });
    const now = !a.expires ? 'no end date' : `${a.status === 'ended' ? 'ended' : 'ends'} ${dateText(a.expires)}`;
    $('#acct-edit-now').textContent = `Now: ${now}. A new end date counts from today.`;
  }

  function openAccount(id) {
    admin.editing = id;
    admin.editEnds = 'keep';
    const a = editing();
    if (!a) return;
    $('#acct-edit-name').value = a.name;
    $('#acct-edit-msg').textContent = '';
    disarm();
    renderAccount();
    $('#dlg-acct').showModal();
  }

  function replaceAccount(oldId, account) {
    admin.accounts = admin.accounts.map((a) => (a.id === oldId ? account : a));
    if (admin.made && admin.made.id === oldId) admin.made = account;
    admin.editing = account.id;
  }

  async function saveAccount(e) {
    e.preventDefault();
    const a = editing();
    if (!a) return;
    $('#acct-edit-msg').textContent = 'Saving…';
    try {
      const { account } = await API.admin('accounts/update', { id: a.id, name: $('#acct-edit-name').value, ends: admin.editEnds });
      replaceAccount(a.id, account);
      $('#dlg-acct').close();
      renderAdmin();
      toast('Saved.');
    } catch (err) {
      $('#acct-edit-msg').textContent = '';
      adminFailed(err, '#acct-edit-msg');
    }
  }

  async function newCode(e) {
    const a = editing();
    if (!a || !arm(e.currentTarget, 'Tap again: the old code stops working')) return;
    disarm();
    $('#acct-edit-msg').textContent = 'Making a new code…';
    try {
      const { account } = await API.admin('accounts/new-code', { id: a.id });
      replaceAccount(a.id, account);
      $('#acct-edit-msg').textContent = '';
      renderAccount();
      renderAdmin();
      toast('New code made. The old one no longer works, and phones signed in with it lose Premium.', 6000);
    } catch (err) {
      $('#acct-edit-msg').textContent = '';
      adminFailed(err, '#acct-edit-msg');
    }
  }

  async function removeAccount(e) {
    const a = editing();
    if (!a || !arm(e.currentTarget, `Tap again to remove ${a.name || 'this account'}`)) return;
    disarm();
    try {
      await API.admin('accounts/remove', { id: a.id });
      admin.accounts = admin.accounts.filter((x) => x.id !== a.id);
      if (admin.made && admin.made.id === a.id) admin.made = null;
      $('#dlg-acct').close();
      renderAdmin();
      toast(`Removed${a.name ? ' ' + a.name : ''}. That code no longer works.`);
    } catch (err) {
      adminFailed(err, '#acct-edit-msg');
    }
  }

  function adminSignOut() {
    API.adminSignOut();
    admin.accounts = [];
    admin.loaded = false;
    leaveAdmin();
    setPremium(API.hasPass());
    toast('Signed out of admin on this phone.');
  }

  // ---------- starting a game ----------
  const TIPS = [
    'Buzz the moment you know: you can interrupt the question.',
    'Say just the answer: “Paris”, not “I think it might be Paris”.',
    'Tap pause in the middle to stop the clock. You can challenge a ruling from there.',
    'Lay the phone flat between the teams, with the screen facing up.',
    'A wrong answer hands the other team a chance to steal.'
  ];

  function renderLoading() {
    const L = app.loading;
    if (!L) return;
    const look = A.persona(L.persona.id);
    const box = $('#loading');
    box.style.setProperty('--bg', look.bg);
    box.style.setProperty('--fg', look.fg);
    $('#loading-name').textContent = L.persona.name;
    if ($('#loading-art').dataset.id !== L.persona.id) {
      $('#loading-art').innerHTML = A.portrait(L.persona.id);
      $('#loading-art').dataset.id = L.persona.id;
    }
    const st = link.state.status;
    let eyebrow = 'Your quizmaster';
    let title = `is writing ${L.settings.count} questions…`;
    let about = 'Tip';
    let tip = L.tip;
    if (L.stage === 'studio') {
      eyebrow = 'Calling the studio';
      title = st === 'waking' ? 'is waking up…' : 'is on the way…';
      about = 'Why the wait';
      tip =
        st === 'waking'
          ? 'The game server was asleep. Waking it takes up to a minute; after that it’s quick. Or play offline now, with the built-in questions.'
          : 'Checking that the game server is there.';
    } else if (L.stage === 'shuffling') {
      title = 'is shuffling the question cards…';
    }
    $('#loading-eyebrow').textContent = eyebrow;
    $('#loading-title').textContent = title;
    $('#loading-about').textContent = about;
    $('#loading-tip').textContent = tip;
    $('#loading-offline').hidden = L.stage === 'shuffling';
  }

  /** Whether to wait for the studio before a game: it's on its way, or it failed a while ago. */
  function shouldWaitForStudio() {
    const st = link.state.status;
    if (st === 'connecting' || st === 'waking' || st === 'idle') return true;
    return st === 'offline' && link.state.error !== 'no-internet' && !link.failedWithin(RETRY_AFTER_MS);
  }

  async function startGame(opts) {
    const offline = !!(opts && opts.offline);
    V.stop();
    app.sampling = null;
    const trial = trialOpen() && app.settings.voice === 'studio';
    const { settings, downgraded } = D.sanitizeSettings(app.settings, app.premium, { trial });
    const persona = D.getPersonality(settings.personality);
    const token = ++app.loadToken;
    app.loading = { persona, settings, stage: 'studio', tip: D.pick(TIPS) };

    if (!offline && shouldWaitForStudio()) {
      renderLoading();
      show('loading');
      await Promise.race([link.connect(), new Promise((r) => (app.stopWaiting = r))]);
      app.stopWaiting = null;
      if (token !== app.loadToken) return;
    }
    const online = !offline && !!app.cfg;
    app.loading.stage = online && app.cfg.ai ? 'writing' : 'shuffling';
    renderLoading();
    show('loading');

    let payload;
    try {
      payload = await API.questions(settings, load(RECENT_KEY, []).slice(-80), online, { trial: trial && !!(app.cfg && app.cfg.studioVoice) });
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
    if (payload.voice === 'trial' || payload.trialRefused === 'used') markTrialUsed();
    const dropped = Array.from(new Set(downgraded.concat(payload.downgraded || []))).filter((d) => !(trial && d === 'studio voice'));
    if (payload.trialRefused === 'used') toast('This phone has already had its free game with the AI voice, so the phone’s own voice will read the questions.', 6000);
    else if (payload.trialRefused) toast('The free game with the AI voice isn’t available just now, so the phone’s own voice will read the questions.', 6000);
    else if (dropped.length) toast('Premium only, switched off: ' + dropped.join(', ') + '.');
    else if (payload.notice) toast(payload.notice);
    else if (online && payload.source === 'bank') toast('The studio couldn’t write questions just now, so these are from the built-in set.');

    app.game = { settings: final, questions: payload.questions, intro: payload.intro, source: payload.source, ticket: (online && payload.ticket) || '', trial: payload.voice === 'trial' };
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

  /** "Play offline instead": stop waiting for the studio (or for its questions). */
  function playOffline() {
    if (link.busy()) link.giveUp();
    if (app.stopWaiting) app.stopWaiting();
    startGame({ offline: true });
  }

  function setupBoard() {
    const { settings } = app.game;
    for (const t of [0, 1]) {
      const half = $(`.half[data-team="${t}"]`);
      $('.team-name', half).textContent = settings.teams[t];
      half.setAttribute('aria-label', `${settings.teams[t]} buzzer`);
      $('.buzz-label', half).dataset.v = '';
    }
    const mini = $('#host-mini');
    mini.innerHTML = A.portrait(app.engine.persona.id);
    mini.style.setProperty('--bg', A.persona(app.engine.persona.id).bg);
    $('#host-line').textContent = 'Tap play when everyone is ready.';
  }

  // ---------- running the engine ----------
  function dispatch(event) {
    if (!app.engine) return;
    const fx = app.engine.dispatch(event, Date.now());
    runEffects(fx);
    render();
  }

  /** The quizmaster's AI voice: when it's chosen, the server has it, and this game has a ticket. */
  function useStudio() {
    const s = app.game.settings;
    return s.voice === 'studio' && !!app.game.ticket && !!(app.cfg && app.cfg.studioVoice);
  }

  function runEffects(fx) {
    const persona = app.engine.persona;
    for (const f of fx) {
      switch (f.type) {
        case 'speak': {
          const id = f.id;
          const studioUrl = useStudio() ? API.ttsUrl(f.text, app.game.ticket, f.kind === 'question') : null;
          const opening = f.openAt != null ? { openAt: f.openAt, onOpen: () => dispatch({ type: 'buzzersOpen', id }) } : {};
          V.speak(f.text, Object.assign({ persona, studioUrl }, opening)).then(() => dispatch({ type: 'speechDone', id }));
          break;
        }
        case 'stopSpeech':
          V.stop();
          break;
        case 'prefetch':
          if (useStudio()) V.prefetch(API.ttsUrl(f.text, app.game.ticket, true));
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
        case 'early':
          app.lockFlash[f.team] = Date.now();
          S.play('locked');
          if (f.type === 'early') S.vibrate(30);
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
        /* no connection: keep the phone's own ruling */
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

  const VERDICT_ICON = { correct: 'check', partial: 'half', incorrect: 'cross' };

  function openPause() {
    const dlg = $('#dlg-pause');
    const box = $('#challenge');
    const all = app.engine.history();
    const r = all.length ? all[all.length - 1] : null;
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

  /** Set the buzzer's label: text, or 'icon:name' for a drawn symbol. Skips unchanged labels. */
  function setLabel(node, value) {
    if (node.dataset.v === value) return;
    node.dataset.v = value;
    if (value.startsWith('icon:')) node.innerHTML = A.icon(value.slice(5));
    else node.textContent = value;
  }

  function render() {
    if (!app.engine || document.body.dataset.screen !== 'game') return;
    const v = app.engine.view();
    const s = app.game.settings;
    const now = Date.now();
    const q = v.question;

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
      const early = app.engine.earlyFor(t, now) > 0;
      const listening = v.phase === 'reading' && !v.open && !v.paused; // the first part of the question: buzzers shut
      const hadGo = v.attempts.includes(t) && ['reading', 'open'].includes(v.phase);
      const ruling = v.phase === 'verdict' && v.lastRuling && v.lastRuling.team === t ? v.lastRuling : null;

      half.classList.toggle('live', live);
      half.classList.toggle('answering', mine);
      half.classList.toggle('waiting', theirs || (v.paused && v.phase !== 'ready'));
      half.classList.toggle('had-go', hadGo);
      half.classList.toggle('locked', locked > 0 && !early);
      half.classList.toggle('listening', listening && !early);
      half.classList.toggle('early', early && ['reading', 'open'].includes(v.phase) && !v.paused);
      half.classList.toggle('shake', now - app.lockFlash[t] < 400);
      half.dataset.ruling = ruling ? ruling.verdict : '';

      $('.team-score', half).textContent = D.formatScore(v.scores[t]);

      let label = '';
      let status = '';
      if (v.paused) label = 'Paused';
      else if (v.phase === 'ready') label = 'Ready?';
      else if (v.phase === 'intro') label = 'Get ready';
      else if (['reading', 'open'].includes(v.phase)) {
        if (early) {
          label = 'Too soon!';
          status = listening ? 'Wait for the buzzers…' : 'Locked for a moment…';
        } else if (listening) {
          label = 'icon:speaker';
          status = 'Listen…';
        } else label = live ? 'Buzz!' : hadGo ? 'Had a go' : locked ? `Wait ${Math.ceil(locked / 1000)}` : '';
        if (v.phase === 'open' && v.steal && live) status = 'Steal it!';
      } else if (mine) {
        label = v.phase === 'judging' ? 'Hmm…' : String(Math.ceil(left / 1000) || '');
        status = v.phase === 'judging' ? 'The quizmaster is thinking…' : app.answerMode === 'typing' ? 'Type your answer!' : app.answerMode === 'ai' ? 'Answer now! (listening)' : 'Answer now!';
      } else if (theirs) {
        status = `${s.teams[1 - t]} ${v.phase === 'judging' ? 'answered' : 'is answering…'}`;
      } else if (ruling) {
        label = 'icon:' + VERDICT_ICON[ruling.verdict];
        status = (ruling.points > 0 ? '+' : '') + D.formatScore(ruling.points);
      } else if (v.phase === 'reveal' && q) {
        status = `Answer: ${q.answer}`;
      } else if (v.phase === 'verdict' && q && v.lastRuling && v.lastRuling.verdict !== 'incorrect') {
        status = `Answer: ${q.answer}`;
      } else if (['outro', 'finished'].includes(v.phase)) {
        const sc = v.scores;
        label = sc[t] > sc[1 - t] ? 'icon:crown' : sc[t] === sc[1 - t] ? 'Draw' : '';
      }
      setLabel($('.buzz-label', half), label);
      $('.status', half).textContent = status;
      const heard = mine || theirs ? (v.phase === 'judging' ? v.heard : app.live[v.buzzed]) || '' : '';
      $('.heard', half).textContent = heard ? `“${heard}”` : '';
    }

    // centre strip
    const progress = v.phase === 'ready' ? `${v.total} questions` : v.index >= 0 ? `Q ${Math.min(v.index + 1, v.total)}/${v.total}` : 'Intro';
    $('#progress').textContent = progress;
    const btn = $('#main-btn');
    const showPlay = v.phase === 'ready' || v.paused || v.phase === 'finished';
    btn.classList.toggle('is-play', showPlay);
    btn.setAttribute('aria-label', v.phase === 'ready' ? 'Start' : v.paused ? 'Resume' : v.phase === 'finished' ? 'Results' : 'Pause');
    btn.classList.toggle('pulse', v.phase === 'ready');
    if (v.phase !== 'ready') {
      // Questions are spoken, never written: while one is being asked, show only its topic. The
      // one exception is a phone with no voice at all (and no AI voice), where text is all there is.
      const line = $('#host-line');
      let text = v.line;
      let full = false;
      if (v.lineKind === 'question') {
        full = !useStudio() && !V.hasVoice();
        text = full && q ? q.q : q && q.topic ? q.topic : '';
      }
      if (line.textContent !== text) line.textContent = text;
      line.classList.toggle('full', full);
    }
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
    $('#results-eyebrow').textContent = winner === -1 ? 'Final scores' : 'And the winner is';
    $('#results-title').textContent = winner === -1 ? 'It’s a draw!' : `${s.teams[winner]} win!`;
    $('#results-title').style.setProperty('--win', winner === 0 ? 'var(--berry)' : winner === 1 ? 'var(--teal)' : 'var(--ink)');
    const trialDone = !!app.game.trial && !app.premium;
    $('#trial-note').hidden = !trialDone;
    if (trialDone) $('#trial-text').textContent = `That was your free game with ${app.engine.persona.name}’s AI voice. From now on the phone reads the questions, and the AI quizmaster still writes and judges them. Premium keeps the voices for every game.`;
    $('#final-scores').replaceChildren(
      ...[0, 1].map((t) =>
        el('div', { class: `final t${t}` + (t === winner ? ' winner' : '') }, [
          el('span', { class: 'final-name', text: s.teams[t] }),
          el('span', { class: 'final-score', text: D.formatScore(sc[t]) }),
          t === winner ? badge('crown') : null
        ])
      )
    );
    const items = app.engine.recap().filter((r) => r.asked);
    $('#recap').replaceChildren(
      ...items.map((r) => {
        const q = r.question;
        return el('li', { class: 'recap-item' }, [
          el('p', { class: 'recap-q', text: q.q }),
          el('p', { class: 'recap-a' }, ['Answer: ', el('strong', { text: q.answer }), r.skipped ? el('span', { class: 'skipped', text: 'Skipped' }) : null]),
          q.fact ? el('p', { class: 'recap-fact', text: q.fact }) : null,
          r.rulings.length
            ? el(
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
                    [`${s.teams[h.team]}: “${h.transcript || '…'}”`, el('b', {}, [ico(VERDICT_ICON[h.verdict]), (h.points > 0 ? '+' : '') + D.formatScore(h.points)])]
                  )
                )
              )
            : null,
          el('button', { type: 'button', class: 'text-btn', text: 'Report this question', onclick: () => openReport({ question: q.q, answer: q.answer, source: q.source || '', line: (r.rulings[r.rulings.length - 1] || {}).line || '' }) })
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
    $('#premium-btn').addEventListener('click', openPremium);
    $('#unlock-form').addEventListener('submit', unlock);
    $('#premium-forget').addEventListener('click', () => {
      API.forgetPass();
      $('#dlg-premium').close();
      setPremium(false);
      toast('Signed out. Premium is off on this phone.');
    });

    // The admin
    $('#admin-signin-open').addEventListener('click', openAdminSignIn);
    $('#admin-open').addEventListener('click', openAdmin);
    $('#admin-form').addEventListener('submit', adminSignIn);
    $('#admin-back').addEventListener('click', leaveAdmin);
    $('#admin-signout').addEventListener('click', adminSignOut);
    $('#acct-form').addEventListener('submit', createAccount);
    $('#acct-made-copy').addEventListener('click', () => admin.made && copyCode(admin.made));
    $('#acct-made-share').addEventListener('click', () => admin.made && shareCode(admin.made));
    $('#acct-copy').addEventListener('click', () => editing() && copyCode(editing()));
    $('#acct-share').addEventListener('click', () => editing() && shareCode(editing()));
    $('#acct-edit').addEventListener('submit', saveAccount);
    $('#acct-newcode').addEventListener('click', newCode);
    $('#acct-remove').addEventListener('click', removeAccount);
    $$('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

    // The studio
    $('#link-btn').addEventListener('click', openLink);
    $('#link-retry').addEventListener('click', () => link.connect(true));
    $('#server-form').addEventListener('submit', saveServer);
    $('#server-reset').addEventListener('click', () => {
      API.setServer('');
      $('#server-input').value = shortServer(API.server());
      $('#server-reset').hidden = true;
      link.connect(true);
    });
    window.addEventListener('online', () => {
      if (link.state.status !== 'online') link.connect();
    });

    $('#loading-cancel').addEventListener('click', () => {
      app.loadToken++;
      if (app.stopWaiting) app.stopWaiting();
      show('setup');
      renderSetup();
    });
    $('#loading-offline').addEventListener('click', playOffline);

    // Buzzers: pointerdown fires on first contact, before click, and once per finger.
    for (const half of $$('.half')) {
      half.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.type-answer')) return;
        e.preventDefault();
        if (!app.engine) return;
        const v = app.engine.view();
        if (v.phase === 'ready') return toast('Tap play in the middle to start.');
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
    $('#rematch').addEventListener('click', () => startGame());
    $('#trial-premium').addEventListener('click', openPremium);
    $('#to-setup').addEventListener('click', () => {
      show('setup');
      renderSetup();
    });

    // Leaving the app pauses the game; the Android back button opens the pause sheet.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && gameRunning() && !app.engine.view().paused) {
        dispatch({ type: 'pause' });
        openPause();
      } else if (!document.hidden && gameRunning()) keepAwake(true);
      else if (!document.hidden && document.body.dataset.screen === 'setup' && link.state.status === 'offline' && !link.failedWithin(60000)) link.connect();
    });
    window.addEventListener('popstate', () => {
      if (document.body.dataset.screen === 'game' && gameRunning()) {
        history.pushState({ duel: 'game' }, '');
        if (!app.engine.view().paused) dispatch({ type: 'pause' });
        openPause();
      } else if (document.body.dataset.screen === 'game' || document.body.dataset.screen === 'results') {
        stopEverything();
        show('setup');
        renderSetup();
      } else if (document.body.dataset.screen === 'admin') {
        for (const d of $$('dialog[open]')) d.close();
        show('setup');
        renderSetup();
      }
    });
  }

  function init() {
    app.settings = loadSettings();
    app.premium = API.hasPass(); // checked with the server once it answers
    app.trialUsed = !!load(TRIAL_KEY, false);
    if (!app.premium) app.settings = D.sanitizeSettings(app.settings, false, { trial: trialOpen() }).settings;
    paintIcons(document);
    wire();
    show('setup');
    renderLink();
    renderSetup();
    centerHost();
    link.connect();
  }

  init();
})();
