#!/usr/bin/env node
/*
 * Duel of Wits — the game server (no dependencies).
 *
 *   npm start                          serve the game on http://localhost:8080 (built-in questions)
 *   OPENAI_API_KEY=sk-... npm start    AI questions, AI judging, studio voices and AI hearing
 *   PREMIUM_UNLOCK_CODE=... npm start  lets testers unlock premium with that code
 *
 * The API key never leaves this server. Questions it sends out are signed, so /api/judge only
 * rules on real quiz questions; premium features check a signed pass; everything is rate-limited
 * per client because every AI call costs money.
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const D = require('./js/data.js');
const J = require('./js/judge.js');
const { pickFromBank } = require('./js/bank.js');
const { createAI } = require('./ai.js');
const { createEntitlements, loadSecret } = require('./entitlements.js');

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
      ttsModel: process.env.OPENAI_TTS_MODEL || 'gpt-4o-mini-tts',
      transcribeModel: process.env.OPENAI_TRANSCRIBE_MODEL || 'gpt-transcribe',
      reasoningEffort: process.env.OPENAI_REASONING_EFFORT === undefined ? 'low' : process.env.OPENAI_REASONING_EFFORT,
      studioVoice: process.env.STUDIO_VOICE !== 'off',
      factCheck: process.env.FACT_CHECK !== 'off',
      unlockCode: process.env.PREMIUM_UNLOCK_CODE || '',
      secret: process.env.ENTITLEMENT_SECRET || '',
      dataDir: process.env.DATA_DIR || path.join(ROOT, 'data'),
      // Pages on other origins allowed to call the API: the Android app's WebView by default.
      corsOrigins: process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean) : APP_ORIGINS,
      limits: { questions: 6, judge: 40, tts: 60, transcribe: 30, unlock: 5, report: 10 }, // per client per minute
      fetch: globalThis.fetch,
      log: console
    },
    options
  );
  const ai = opts.apiKey ? createAI(opts) : null;
  const passes = createEntitlements(loadSecret(opts.secret, opts.dataDir));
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
      'Access-Control-Allow-Headers': 'Content-Type, X-Duel-Pass',
      'Access-Control-Max-Age': '600'
    });
    return true;
  }

  function clientIp(req) {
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

  function isPremium(req, url) {
    const token = req.headers['x-duel-pass'] || (url && url.searchParams.get('pass')) || '';
    return passes.checkPass(String(token));
  }

  function config() {
    return {
      ai: !!ai,
      studioVoice: !!ai && opts.studioVoice,
      aiHearing: !!ai,
      unlock: !!opts.unlockCode,
      models: ai ? ai.models : null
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
    const { settings, downgraded } = D.sanitizeSettings(body.settings, premium);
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
    sendJson(res, 200, { settings, downgraded, intro, notice, source, questions: questions.slice(0, settings.count).map(publicQuestion) });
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

  // ---------- voice and hearing (premium) ----------
  async function handleTts(req, res, url) {
    if (!ai || !opts.studioVoice) return sendJson(res, 404, { error: 'No studio voice on this server.' });
    if (!isPremium(req, url)) return sendJson(res, 403, { error: 'Studio voices are a premium feature.' });
    const text = D.cleanText(url.searchParams.get('text'), 400);
    if (!text) return sendJson(res, 400, { error: 'Nothing to say.' });
    if (!allow(req, 'tts')) return sendJson(res, 429, { error: 'Too many lines from here. Try again in a minute.' });
    try {
      const upstream = await ai.speech({ text, personality: D.getPersonality(url.searchParams.get('p')).id });
      res.writeHead(200, {
        'Content-Type': upstream.headers.get('content-type') || 'audio/mpeg',
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff'
      });
      if (req.method === 'HEAD' || !upstream.body) return res.end();
      Readable.fromWeb(upstream.body).on('error', () => res.destroy()).pipe(res);
    } catch (err) {
      opts.log.error('[tts]', err.message);
      sendJson(res, 502, { error: 'The studio voice failed.' });
    }
  }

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
  async function handleUnlock(req, res) {
    if (!opts.unlockCode) return sendJson(res, 404, { error: 'Unlock codes are not set up on this server.' });
    if (!allow(req, 'unlock')) return sendJson(res, 429, { error: 'Too many tries. Wait a minute.' });
    let body;
    try {
      body = await readJson(req, 1024);
    } catch (_) {
      return sendJson(res, 400, { error: 'Expected a small JSON body.' });
    }
    if (!passes.codeMatches(body.code, opts.unlockCode)) return sendJson(res, 403, { error: 'That code didn’t work.' });
    sendJson(res, 200, passes.issuePass());
  }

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
    try {
      fs.mkdirSync(opts.dataDir, { recursive: true });
      fs.appendFileSync(path.join(opts.dataDir, 'reports.jsonl'), JSON.stringify(entry) + '\n');
    } catch (err) {
      opts.log.error('[report]', err.message);
      return sendJson(res, 500, { error: 'Could not save the report.' });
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
    'GET /api/entitlement': (req, res) => sendJson(res, 200, { premium: isPremium(req) }),
    'POST /api/questions': handleQuestions,
    'POST /api/judge': handleJudge,
    'GET /api/tts': handleTts,
    'HEAD /api/tts': handleTts,
    'POST /api/transcribe': handleTranscribe,
    'POST /api/unlock': handleUnlock,
    'POST /api/report': handleReport
  };

  return http.createServer((req, res) => {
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
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 8080;
  createServer().listen(port, () => {
    const key = !!process.env.OPENAI_API_KEY;
    console.log(`Duel of Wits running at http://localhost:${port}`);
    console.log(key ? 'AI: on (questions, judging, studio voices, AI hearing)' : 'AI: off — built-in questions and local judging (set OPENAI_API_KEY to turn it on)');
    console.log(process.env.PREMIUM_UNLOCK_CODE ? 'Premium: testers can unlock with PREMIUM_UNLOCK_CODE' : 'Premium: no unlock code set');
  });
}

module.exports = { createServer };
