#!/usr/bin/env node
/*
 * Duel of Wits — the game server (no dependencies).
 *
 *   npm start                          serve the game on http://localhost:8080 (built-in questions)
 *   OPENAI_API_KEY=sk-... npm start    AI questions, AI judging, AI quizmaster voices, AI hearing
 *   ADMIN_PASSWORD=... npm start       you sign in as the admin: Premium for you, and accounts to hand out
 *   PREMIUM_UNLOCK_CODE=... npm start  lets testers unlock premium with that code
 *
 * The API key never leaves this server. Questions it sends out are signed, so /api/judge only
 * rules on real quiz questions; the quizmaster's voice needs a game ticket; premium features check
 * a signed pass; everything is rate-limited per client because every AI call costs money.
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const D = require('./js/data.js');
const J = require('./js/judge.js');
const { pickFromBank } = require('./js/bank.js');
const { createAI } = require('./ai.js');
const { createStudio } = require('./studio.js');
const { createEntitlements, loadSecret, createTrials } = require('./entitlements.js');
const { createAccounts } = require('./accounts.js');

const ROOT = __dirname;
const PUBLIC_DIRS = new Set(['assets', 'css', 'js']);
const PUBLIC_FILES = new Set(['index.html', 'manifest.webmanifest']);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};
const APP_ORIGINS = ['https://localhost', 'capacitor://localhost', 'http://localhost'];
const BATCH_SIZE = 10;
const AVOID_LIMIT = 80;

function createServer(options) {
  const opts = Object.assign(
    {
      apiKey: process.env.OPENAI_API_KEY || '',
      baseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
      questionModel: process.env.OPENAI_QUESTION_MODEL || 'gpt-5.4-mini',
      judgeModel: process.env.OPENAI_JUDGE_MODEL || 'gpt-6-luna',
      voiceModel: process.env.OPENAI_VOICE_MODEL || 'gpt-realtime-2.1-mini',
      transcribeModel: process.env.OPENAI_TRANSCRIBE_MODEL || 'gpt-transcribe',
      reasoningEffort: process.env.OPENAI_REASONING_EFFORT === undefined ? 'low' : process.env.OPENAI_REASONING_EFFORT,
      studioVoice: process.env.STUDIO_VOICE !== 'off',
      factCheck: process.env.FACT_CHECK !== 'off',
      unlockCode: process.env.PREMIUM_UNLOCK_CODE || '',
      adminPassword: process.env.ADMIN_PASSWORD || '',
      secret: process.env.ENTITLEMENT_SECRET || '',
      dataDir: process.env.DATA_DIR || path.join(ROOT, 'data'),
      // Whether the data folder survives a restart. Render's free plan wipes it unless a disk is
      // mounted (and DATA_DIR pointed at it); the admin screen warns about that.
      dataLasts: !(process.env.RENDER && !process.env.DATA_DIR),
      // Pages on other origins allowed to call the API: the Android app's WebView by default.
      corsOrigins: process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean) : APP_ORIGINS,
      // Behind a hosting service's proxy every request comes from the proxy, so the player's
      // address has to come from X-Forwarded-For. Only turn this on behind a proxy you trust.
      trustProxy: /^(1|true|yes)$/i.test(process.env.TRUST_PROXY || ''),
      limits: { questions: 6, judge: 40, tts: 90, sample: 12, transcribe: 30, unlock: 5, report: 10, admin: 5, adminApi: 60 }, // per client per minute
      trialsPerIpPerDay: process.env.TRIALS_PER_IP_PER_DAY ? Math.max(0, Number(process.env.TRIALS_PER_IP_PER_DAY) || 0) : 3, // free AI-voice games handed to one connection a day
      fetch: globalThis.fetch,
      WebSocket: globalThis.WebSocket,
      log: console
    },
    options
  );
  const ai = opts.apiKey ? createAI(opts) : null;
  const studio = opts.apiKey && opts.studioVoice ? createStudio({ apiKey: opts.apiKey, baseUrl: opts.baseUrl, model: opts.voiceModel, WebSocket: opts.WebSocket, log: opts.log }) : null;
  let voiceStatus = studio ? 'unchecked' : 'off'; // 'ok' or 'failed' after the start-up check
  const ticketUse = new Map(); // game ticket id -> lines spoken
  const secret = loadSecret(opts.secret, opts.dataDir);
  const passes = createEntitlements(secret);
  const accounts = createAccounts({ secret, dataDir: opts.dataDir, log: opts.log });
  // The admin password, as a fingerprint that admin sessions and the admin's pass carry: change
  // the password and every admin session and admin pass stops working.
  const adminPassword = String(opts.adminPassword || '');
  if (adminPassword && adminPassword.length < 8) opts.log.warn('[admin] ADMIN_PASSWORD is shorter than 8 characters, so admin sign-in is off.');
  const adminKey = adminPassword.length >= 8 ? passes.fingerprint('admin', adminPassword) : '';
  const trials = createTrials(opts.dataDir, { perIpPerDay: opts.trialsPerIpPerDay, log: opts.log });
  const hits = new Map(); // `${bucket}:${ip}` -> recent timestamps

  // ---------- plumbing ----------
  function send(res, status, body, headers) {
    res.writeHead(status, Object.assign({ 'X-Content-Type-Options': 'nosniff' }, headers));
    res.end(body);
  }

  function sendJson(res, status, data) {
    send(res, status, JSON.stringify(data), { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
  }

  /** Let the Android app (and any other listed origin) call the API. True when the request was a preflight, now answered. */
  function cors(req, res) {
    const origin = req.headers.origin;
    if (!origin || !opts.corsOrigins.includes(origin)) return false;
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    if (req.method !== 'OPTIONS') return false;
    send(res, 204, '', {
      'Access-Control-Allow-Methods': 'GET, HEAD, POST',
      'Access-Control-Allow-Headers': 'Content-Type, X-Duel-Pass, X-Duel-Admin',
      'Access-Control-Max-Age': '600'
    });
    return true;
  }

  function clientIp(req) {
    if (opts.trustProxy) {
      const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      if (forwarded) return forwarded;
    }
    return req.socket.remoteAddress || 'unknown';
  }

  function allow(req, bucket) {
    const key = bucket + ':' + clientIp(req);
    const now = Date.now();
    const recent = (hits.get(key) || []).filter((t) => now - t < 60000);
    if (recent.length >= opts.limits[bucket]) return false;
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 5000) hits.delete(hits.keys().next().value);
    return true;
  }

  function readBody(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size <= limit) chunks.push(chunk);
        else if (size > limit * 16) req.destroy();
      });
      req.on('end', () => (size > limit ? reject(new Error('Body too large')) : resolve(Buffer.concat(chunks))));
      req.on('error', reject);
    });
  }

  async function readJson(req, limit) {
    const buf = await readBody(req, limit);
    return JSON.parse(buf.toString('utf8') || '{}');
  }

  /**
   * Who a request's Premium pass belongs to: { premium, kind: 'admin' | 'account' | 'code', name,
   * expires, data }, or { premium: false, reason } with why not ('removed', 'ended', 'signed-out',
   * 'invalid'; no reason when there is no pass at all).
   */
  function passInfo(req, url) {
    const token = String(req.headers['x-duel-pass'] || (url && url.searchParams.get('pass')) || '');
    if (!token) return { premium: false };
    const data = passes.checkPass(token);
    if (!data) return { premium: false, reason: 'invalid' };
    if (data.adm) return adminKey && data.k === adminKey ? { premium: true, kind: 'admin', data } : { premium: false, reason: 'signed-out' };
    if (data.a) {
      const c = accounts.check(data);
      return c.ok ? { premium: true, kind: 'account', name: c.account.name, expires: c.account.expires, data } : { premium: false, reason: c.reason };
    }
    return { premium: true, kind: 'code', data };
  }

  const isPremium = (req, url) => passInfo(req, url).premium;

  /** A pass for an account, carrying its name and end date so a server that lost its list can learn them again. */
  const accountPass = (account) => passes.issuePass(365, Date.now(), { a: account.id, nm: account.name, x: account.expires || 0 });
  const adminPass = () => passes.issuePass(365, Date.now(), { adm: 1, k: adminKey });

  function config() {
    return {
      ai: !!ai,
      studioVoice: !!studio && voiceStatus !== 'failed',
      aiHearing: !!ai,
      unlock: !!opts.unlockCode || !!adminKey || accounts.count() > 0, // the Premium sheet takes a code
      admin: !!adminKey,
      models: ai ? Object.assign({}, ai.models, { voice: studio ? studio.model : null }) : null
    };
  }

  // ---------- questions ----------
  function sign(q) {
    return Object.assign({}, q, { sig: passes.signQuestion(q) });
  }

  function publicQuestion(q, i) {
    return sign({
      id: q.id || 'q' + (i + 1),
      topic: q.topic,
      level: q.level,
      q: q.q,
      answer: q.answer,
      accept: q.accept || [],
      partial: q.partial || [],
      fact: q.fact || '',
      lead: q.lead || '',
      source: q.source
    });
  }

  async function aiQuestions(settings, slots, avoid) {
    const batches = [];
    for (let i = 0; i < slots.length; i += BATCH_SIZE) batches.push(slots.slice(i, i + BATCH_SIZE));
    const results = await Promise.all(
      batches.map(async (batch, b) => {
        const spares = Math.max(2, Math.ceil(batch.length / 4));
        const written = await ai.writeQuestions({ settings, slots: batch, spares, avoid, withIntro: b === 0 });
        if (!written.topicOk) return written;
        const checked = opts.factCheck ? await ai.checkQuestions(written.questions, settings) : written.questions;
        written.questions = checked.filter(Boolean).slice(0, batch.length);
        return written;
      })
    );
    const refused = results.find((r) => !r.topicOk);
    if (refused) return { refused: refused.refusal || 'One of the custom topics can’t be used for this quiz.' };
    const seen = new Set(avoid.map((a) => J.normalize(a)));
    const questions = [];
    for (const r of results) {
      for (const q of r.questions) {
        const key = J.normalize(q.answer);
        if (seen.has(key) || seen.has(J.normalize(q.q))) continue;
        seen.add(key);
        seen.add(J.normalize(q.q));
        questions.push(Object.assign(q, { source: 'ai' }));
      }
    }
    return { questions, intro: results[0] ? results[0].intro : '' };
  }

  async function handleQuestions(req, res) {
    let body;
    try {
      body = await readJson(req, 16 * 1024);
    } catch (_) {
      return sendJson(res, 400, { error: 'Expected a small JSON body.' });
    }
    if (!allow(req, 'questions')) return sendJson(res, 429, { error: 'Too many new games from here. Try again in a minute.' });
    const premium = isPremium(req);
    const voiceUp = !!studio && voiceStatus !== 'failed';
    // A free player can ask for their one free game with the AI voice.
    const wantsTrial = !premium && voiceUp && body.trial === true;
    const { settings, downgraded } = D.sanitizeSettings(body.settings, premium, { trial: wantsTrial });
    const avoid = (Array.isArray(body.avoid) ? body.avoid : []).map((a) => D.cleanText(a, 60)).filter(Boolean).slice(-AVOID_LIMIT);
    const slots = D.planSlots(settings);

    let questions = [];
    let intro = '';
    let notice = '';
    if (ai) {
      try {
        const out = await aiQuestions(settings, slots, avoid);
        if (out.refused) return sendJson(res, 422, { error: out.refused });
        questions = out.questions;
        intro = out.intro;
      } catch (err) {
        opts.log.error('[questions]', err.message);
        notice = 'The AI question writer is unavailable, so this game uses built-in questions.';
      }
    }
    if (questions.length < slots.length) {
      const used = avoid.concat(questions.map((q) => q.answer), questions.map((q) => q.q));
      questions = questions.concat(pickFromBank(settings, slots.slice(questions.length), used));
    }
    const source = questions.every((q) => q.source === 'ai') ? 'ai' : questions.some((q) => q.source === 'ai') ? 'mixed' : 'bank';

    // The AI voice: premium games, or a free player's one trial game. The trial is only used up
    // once the game is ready to go.
    let voice = 'none';
    let trialRefused;
    if (premium && studio) voice = 'premium';
    else if (wantsTrial && settings.voice === 'studio') {
      const result = trials.claim(String(body.install || ''), clientIp(req));
      if (result === 'ok') voice = 'trial';
      else {
        trialRefused = result;
        settings.voice = 'device';
      }
    }
    const ticket = voice !== 'none' ? passes.issueTicket({ p: settings.personality, n: settings.count, v: voice }) : '';
    sendJson(res, 200, { settings, downgraded, intro, notice, source, voice, trialRefused, ticket, questions: questions.slice(0, settings.count).map(publicQuestion) });
  }

  // ---------- judging ----------
  async function handleJudge(req, res) {
    if (!ai) return sendJson(res, 404, { error: 'No AI judge on this server.' });
    let body;
    try {
      body = await readJson(req, 8 * 1024);
    } catch (_) {
      return sendJson(res, 400, { error: 'Expected a small JSON body.' });
    }
    const raw = body.question || {};
    const question = {
      q: String(raw.q || ''),
      answer: String(raw.answer || ''),
      accept: Array.isArray(raw.accept) ? raw.accept.map(String) : [],
      partial: Array.isArray(raw.partial) ? raw.partial.map(String) : [],
      sig: raw.sig
    };
    if (!passes.checkQuestion(question)) return sendJson(res, 403, { error: 'Unknown question.' });
    if (!allow(req, 'judge')) return sendJson(res, 429, { error: 'Too many answers from here. Try again in a minute.' });
    const premium = isPremium(req);
    const { settings } = D.sanitizeSettings({ personality: body.personality, audience: body.audience }, premium);
    const transcript = D.cleanText(body.transcript, 200);
    if (!transcript) return sendJson(res, 400, { error: 'No answer to judge.' });
    try {
      const ruling = await ai.judge({
        question,
        transcript,
        alternatives: (Array.isArray(body.alternatives) ? body.alternatives : []).map((a) => D.cleanText(a, 200)).filter(Boolean).slice(0, 3),
        canSteal: body.canSteal === true,
        teamName: D.cleanText(body.teamName, D.MAX_TEAM_NAME_LENGTH) || 'Team',
        otherName: D.cleanText(body.otherName, D.MAX_TEAM_NAME_LENGTH) || 'the other team',
        settings
      });
      sendJson(res, 200, ruling);
    } catch (err) {
      opts.log.error('[judge]', err.message);
      sendJson(res, 502, { error: 'The AI judge failed.' });
    }
  }

  // ---------- the quizmaster's voice ----------
  // GET /api/tts?t=<game ticket>&text=<line>[&k=q]   a line from a game (k=q: a question, checked word for word)
  // GET /api/tts?p=<quizmaster>&sample=1             the quizmaster's sample line, for the setup screen
  // Audio comes back as raw 16-bit little-endian PCM at 24 kHz, streamed as it's spoken.
  async function handleTts(req, res, url) {
    if (!studio || voiceStatus === 'failed') return sendJson(res, 404, { error: 'No AI voices on this server.' });
    let text;
    let personaId;
    let strict = false;
    if (url.searchParams.get('sample') === '1') {
      const persona = D.getPersonality(url.searchParams.get('p'));
      if (!allow(req, 'sample')) return sendJson(res, 429, { error: 'Too many samples. Try again in a minute.' });
      text = D.sampleLine(persona);
      personaId = persona.id;
    } else {
      const ticket = passes.checkTicket(url.searchParams.get('t'));
      if (!ticket) return sendJson(res, 403, { error: 'Start a game to hear the quizmaster.' });
      text = D.cleanText(url.searchParams.get('text'), 400);
      if (!text) return sendJson(res, 400, { error: 'Nothing to say.' });
      const used = ticketUse.get(ticket.g) || 0;
      if (used >= 30 + (Number(ticket.n) || 10) * 12) return sendJson(res, 429, { error: 'This game has used up its lines.' });
      if (!allow(req, 'tts')) return sendJson(res, 429, { error: 'Too many lines from here. Try again in a minute.' });
      ticketUse.set(ticket.g, used + 1);
      if (ticketUse.size > 20000) ticketUse.delete(ticketUse.keys().next().value);
      personaId = ticket.p; // the game's quizmaster: a ticket can't switch to another one
      strict = url.searchParams.get('k') === 'q';
    }
    if (req.method === 'HEAD') {
      return send(res, 200, '', { 'Content-Type': 'application/octet-stream' });
    }
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'X-Audio-Format': `pcm16le; rate=${studio.sampleRate}; channels=1`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
    };
    try {
      await studio.line(text, personaId, strict).subscribe((chunk) => {
        start();
        if (!res.destroyed) res.write(chunk);
      });
      start();
      res.end();
    } catch (err) {
      opts.log.error('[voice]', err.message);
      if (!started) sendJson(res, 502, { error: 'The quizmaster’s voice failed.' });
      else res.destroy();
    }
  }

  // ---------- AI hearing (premium) ----------
  async function handleTranscribe(req, res, url) {
    if (!ai) return sendJson(res, 404, { error: 'No AI hearing on this server.' });
    if (!isPremium(req, url)) return sendJson(res, 403, { error: 'AI hearing is a premium feature.' });
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
    if (!/^audio\/[\w.+-]+$/.test(mime)) return sendJson(res, 415, { error: 'Send the answer as audio.' });
    let audio;
    try {
      audio = await readBody(req, 3 * 1024 * 1024);
    } catch (_) {
      return sendJson(res, 413, { error: 'That recording is too long.' });
    }
    if (!audio.length) return sendJson(res, 400, { error: 'Empty recording.' });
    if (!allow(req, 'transcribe')) return sendJson(res, 429, { error: 'Too many answers from here. Try again in a minute.' });
    try {
      const text = await ai.transcribe({ audio, mime, question: D.cleanText(url.searchParams.get('q'), 300) });
      sendJson(res, 200, { text });
    } catch (err) {
      opts.log.error('[transcribe]', err.message);
      sendJson(res, 502, { error: 'AI hearing failed.' });
    }
  }

  // ---------- premium passes ----------
  /**
   * Is this phone's pass still good, and whose is it? An admin's or account holder's pass that is
   * within a month of running out is renewed, so a phone that keeps playing stays signed in.
   */
  function handleEntitlement(req, res) {
    const info = passInfo(req);
    const out = { premium: info.premium };
    if (info.reason) out.reason = info.reason;
    if (info.premium) {
      out.kind = info.kind;
      if (info.kind === 'account') Object.assign(out, { name: info.name, expires: info.expires });
      const left = Number(info.data.exp) - Date.now();
      if (left < 30 * 86400000 && info.kind !== 'code') {
        out.renew = (info.kind === 'admin' ? adminPass() : accountPass(accounts.get(info.data.a))).token;
      }
    }
    sendJson(res, 200, out);
  }

  /** The Premium sheet's code box: a tester's unlock code, or an account code the admin handed out. */
  async function handleUnlock(req, res) {
    if (!allow(req, 'unlock')) return sendJson(res, 429, { error: 'Too many tries. Wait a minute.' });
    let body;
    try {
      body = await readJson(req, 1024);
    } catch (_) {
      return sendJson(res, 400, { error: 'Expected a small JSON body.' });
    }
    if (opts.unlockCode && passes.codeMatches(body.code, opts.unlockCode)) return sendJson(res, 200, Object.assign({ kind: 'code' }, passes.issuePass()));
    const result = accounts.signIn(body.code);
    if (result.ok) {
      opts.log.log(`[accounts] ${result.account.id} signed in`);
      return sendJson(res, 200, Object.assign({ kind: 'account', name: result.account.name, ends: result.account.expires }, accountPass(result.account)));
    }
    const why = {
      removed: 'That account has been closed. Ask whoever gave you the code.',
      ended: 'That account’s Premium has ended. Ask whoever gave you the code.',
      full: 'This server can’t take any more accounts.'
    };
    sendJson(res, 403, { error: why[result.reason] || 'That code didn’t work. Check it and try again.' });
  }

  // ---------- the admin ----------
  // POST /api/admin/login { password }       -> { admin: session, pass: Premium for the admin's phone }
  // GET  /api/admin/accounts                 -> { accounts, dataLasts, max }
  // POST /api/admin/accounts { name, ends }  -> { account }      ends: never | 1w | 1m | 3m | 1y
  // POST /api/admin/accounts/update { id, name?, ends? }  (ends may also be 'keep')
  // POST /api/admin/accounts/new-code { id } (the old code stops working)
  // POST /api/admin/accounts/remove { id }
  // Everything but login needs the session in an X-Duel-Admin header.
  async function handleAdminLogin(req, res) {
    if (!adminKey) return sendJson(res, 404, { error: 'There is no admin on this server. Set ADMIN_PASSWORD to have one.' });
    if (!allow(req, 'admin')) return sendJson(res, 429, { error: 'Too many tries. Wait a minute.' });
    let body;
    try {
      body = await readJson(req, 1024);
    } catch (_) {
      return sendJson(res, 400, { error: 'Expected a small JSON body.' });
    }
    if (!passes.secretMatches(body.password, adminPassword)) {
      opts.log.warn(`[admin] wrong password from ${clientIp(req)}`);
      return sendJson(res, 403, { error: 'That’s not the admin password.' });
    }
    opts.log.log(`[admin] signed in from ${clientIp(req)}`);
    sendJson(res, 200, { admin: passes.issueToken('admin', { k: adminKey }, 30 * 86400000), pass: adminPass().token, dataLasts: opts.dataLasts });
  }

  function adminRoute(fn) {
    return async (req, res, url) => {
      if (!adminKey) return sendJson(res, 404, { error: 'There is no admin on this server.' });
      const session = passes.checkToken('admin', String(req.headers['x-duel-admin'] || ''));
      if (!session || session.k !== adminKey) return sendJson(res, 401, { error: 'Sign in as the admin again.' });
      if (!allow(req, 'adminApi')) return sendJson(res, 429, { error: 'Too many changes at once. Wait a minute.' });
      let body = {};
      if (req.method === 'POST') {
        try {
          body = await readJson(req, 2048);
        } catch (_) {
          return sendJson(res, 400, { error: 'Expected a small JSON body.' });
        }
      }
      try {
        const out = fn(body, url);
        if (out === null) return sendJson(res, 404, { error: 'There’s no such account. It may have been removed.' });
        sendJson(res, 200, out);
      } catch (err) {
        sendJson(res, 400, { error: err.message });
      }
    };
  }

  const listAccounts = () => ({ accounts: accounts.list(), dataLasts: opts.dataLasts, max: accounts.max });
  const one = (account) => (account ? { account } : null);
  const adminRoutes = {
    'GET /api/admin/accounts': adminRoute(listAccounts),
    'POST /api/admin/accounts': adminRoute((b) => {
      const account = accounts.create({ name: b.name, ends: b.ends });
      opts.log.log(`[admin] made account ${account.id}`);
      return { account };
    }),
    'POST /api/admin/accounts/update': adminRoute((b) => one(accounts.update(String(b.id || ''), { name: b.name, ends: b.ends }))),
    'POST /api/admin/accounts/new-code': adminRoute((b) => one(accounts.newCode(String(b.id || '')))),
    'POST /api/admin/accounts/remove': adminRoute((b) => (accounts.remove(String(b.id || '')) ? { ok: true } : null))
  };

  // ---------- reports (Play policy: players can flag AI content) ----------
  async function handleReport(req, res) {
    let body;
    try {
      body = await readJson(req, 4 * 1024);
    } catch (_) {
      return sendJson(res, 400, { error: 'Expected a small JSON body.' });
    }
    if (!allow(req, 'report')) return sendJson(res, 429, { error: 'Too many reports. Wait a minute.' });
    const entry = {
      at: new Date().toISOString(),
      reason: D.cleanText(body.reason, 40),
      note: D.cleanText(body.note, 500),
      question: D.cleanText(body.question, 300),
      answer: D.cleanText(body.answer, 80),
      line: D.cleanText(body.line, 300),
      source: D.cleanText(body.source, 10)
    };
    // Into the log as well as the file: on hosting services the disk is often wiped on restart.
    opts.log.log('[report]', JSON.stringify(entry));
    try {
      fs.mkdirSync(opts.dataDir, { recursive: true });
      fs.appendFileSync(path.join(opts.dataDir, 'reports.jsonl'), JSON.stringify(entry) + '\n');
    } catch (err) {
      opts.log.warn('[report] not saved to disk:', err.message);
    }
    sendJson(res, 200, { ok: true });
  }

  // ---------- static files ----------
  function serveStatic(res, pathname) {
    let rel = decodeURIComponent(pathname).replace(/^\/+/, '');
    if (rel === '') rel = 'index.html';
    const parts = rel.split('/');
    const allowed = parts.length === 1 ? PUBLIC_FILES.has(rel) : PUBLIC_DIRS.has(parts[0]);
    const file = path.join(ROOT, rel);
    if (!allowed || parts.some((p) => p === '..' || p.startsWith('.')) || !file.startsWith(ROOT + path.sep)) {
      return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    fs.readFile(file, (err, data) => {
      if (err) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
      const ext = path.extname(file).toLowerCase();
      send(res, 200, data, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.html' || ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=3600'
      });
    });
  }

  const routes = {
    'GET /api/config': (req, res) => sendJson(res, 200, config()),
    'GET /api/entitlement': handleEntitlement,
    'POST /api/questions': handleQuestions,
    'POST /api/judge': handleJudge,
    'GET /api/tts': handleTts,
    'HEAD /api/tts': handleTts,
    'POST /api/transcribe': handleTranscribe,
    'POST /api/unlock': handleUnlock,
    'POST /api/report': handleReport,
    'POST /api/admin/login': handleAdminLogin,
    ...adminRoutes
  };

  /**
   * Try the AI voice once (and again later if it fails), so a wrong key or a retired voice model
   * shows up in the logs at start-up, and the app falls back to the phone's voice instead of
   * failing line by line.
   */
  async function checkVoice({ retryMs = 10 * 60000 } = {}) {
    if (!studio) return voiceStatus;
    const t0 = Date.now();
    try {
      const audio = await studio.render('Testing, testing, one two three.', 'max', false);
      voiceStatus = 'ok';
      opts.log.log(`Voice check: OK (${studio.model}, ${(audio.length / 2 / studio.sampleRate).toFixed(1)} s of audio in ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    } catch (err) {
      voiceStatus = 'failed';
      opts.log.error(`Voice check FAILED (${studio.model}): ${err.message}. Quizmasters will use the phone's voice; trying again in ${Math.round(retryMs / 60000)} minutes.`);
      if (retryMs) setTimeout(() => checkVoice({ retryMs }), retryMs).unref();
    }
    return voiceStatus;
  }

  const server = http.createServer((req, res) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch (_) {
      return send(res, 400, 'Bad request');
    }
    if (url.pathname.startsWith('/api/') && cors(req, res)) return;
    const route = routes[`${req.method} ${url.pathname}`];
    if (route) {
      return Promise.resolve(route(req, res, url)).catch((err) => {
        opts.log.error('[server]', err);
        if (!res.headersSent) sendJson(res, 500, { error: 'Unexpected error.' });
      });
    }
    if (url.pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Not found.' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
    try {
      serveStatic(res, url.pathname);
    } catch (_) {
      send(res, 400, 'Bad request');
    }
  });
  server.checkVoice = checkVoice;
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 8080;
  const server = createServer();
  server.listen(port, () => {
    const key = !!process.env.OPENAI_API_KEY;
    console.log(`Duel of Wits running at http://localhost:${port}`);
    console.log(key ? 'AI: on (questions, judging, quizmaster voices, AI hearing)' : 'AI: off — built-in questions and local judging (set OPENAI_API_KEY to turn it on)');
    console.log(process.env.ADMIN_PASSWORD ? 'Admin: sign in from the Premium sheet with ADMIN_PASSWORD' : 'Admin: off (set ADMIN_PASSWORD to manage Premium accounts)');
    console.log(process.env.PREMIUM_UNLOCK_CODE ? 'Premium: testers can unlock with PREMIUM_UNLOCK_CODE' : 'Premium: no unlock code set');
    if (key) server.checkVoice();
  });
}

module.exports = { createServer };
