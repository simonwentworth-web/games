/*
 * Duel of Wits — premium passes and question signatures (server only).
 *
 * A premium pass is a small signed token the server hands out when Premium is unlocked: by the
 * admin signing in, by an account code the admin handed out (accounts.js), by a tester's unlock
 * code, and later by a verified Google Play purchase. Questions the server sends out are signed too,
 * so the judge endpoint only rules on real quiz questions and can't be used as a free
 * general-purpose AI, and each game gets a ticket for the quizmaster's voice.
 *
 * The AI voice is premium, but every phone gets one free game with it: createTrials keeps track.
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const b64url = (buf) => Buffer.from(buf).toString('base64url');

/** Secret from the environment, or one generated once and kept in the data folder. */
function loadSecret(explicit, dataDir) {
  if (explicit) return String(explicit);
  const file = path.join(dataDir, 'secret.key');
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch (_) {
    /* create below */
  }
  const fresh = crypto.randomBytes(32).toString('hex');
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, fresh + '\n', { mode: 0o600 });
  } catch (err) {
    console.warn('[duel] could not save the signing secret, passes will reset on restart:', err.message);
  }
  return fresh;
}

function createEntitlements(secret) {
  const hmac = (text) => crypto.createHmac('sha256', secret).update(text).digest();

  function safeEqual(a, b) {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && crypto.timingSafeEqual(x, y);
  }

  /**
   * A Premium pass. `extra` says whose it is: { a, nm, x } for an account (its id, name and end
   * date), { adm: 1, k } for the admin, nothing for an unlock code.
   */
  function issuePass(days = 365, now = Date.now(), extra) {
    const expires = now + days * 86400000;
    const payload = b64url(JSON.stringify(Object.assign({ tier: 'premium', exp: expires, n: crypto.randomBytes(6).toString('hex') }, extra)));
    return { token: `${payload}.${b64url(hmac('pass:' + payload))}`, expires };
  }

  /** The pass's contents if it is genuine and current, otherwise null. */
  function checkPass(token, now = Date.now()) {
    if (typeof token !== 'string' || token.length > 600) return null;
    const [payload, sig] = token.split('.');
    if (!payload || !sig || !safeEqual(sig, b64url(hmac('pass:' + payload)))) return null;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      return data.tier === 'premium' && Number(data.exp) > now ? data : null;
    } catch (_) {
      return null;
    }
  }

  function questionText(q) {
    return ['q', q.q, q.answer, (q.accept || []).join('|'), (q.partial || []).join('|')].join('\n');
  }

  function signQuestion(q) {
    return b64url(hmac(questionText(q))).slice(0, 32);
  }

  function checkQuestion(q) {
    return !!q && typeof q.sig === 'string' && safeEqual(q.sig, signQuestion(q));
  }

  /** A short-lived signed token of some kind ('ticket', 'admin'): its data, or null if forged or expired. */
  function issueToken(kind, data, ms, now = Date.now()) {
    const payload = b64url(JSON.stringify(Object.assign({}, data, { exp: now + ms, g: crypto.randomBytes(6).toString('hex') })));
    return `${payload}.${b64url(hmac(kind + ':' + payload)).slice(0, 32)}`;
  }

  function checkToken(kind, token, now = Date.now()) {
    if (typeof token !== 'string' || token.length > 400) return null;
    const [payload, sig] = token.split('.');
    if (!payload || !sig || !safeEqual(sig, b64url(hmac(kind + ':' + payload)).slice(0, 32))) return null;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      return Number(data.exp) > now ? data : null;
    } catch (_) {
      return null;
    }
  }

  /**
   * A game ticket: handed out with a game's questions, it lets that game use the quizmaster's AI
   * voice for a few hours, so the voice can't be used as a free text-to-speech service.
   */
  const issueTicket = (data, hours = 4, now = Date.now()) => issueToken('ticket', data, hours * 3600000, now);
  /** The ticket's data, or null if it is forged or expired. */
  const checkTicket = (token, now = Date.now()) => checkToken('ticket', token, now);

  /**
   * A short fingerprint of a secret value (the admin password), so passes and sessions can be tied
   * to it: change the password and they all stop working. It can't be turned back into the password
   * without the server's secret.
   */
  const fingerprint = (label, text) => b64url(hmac('fp:' + label + ':' + text)).slice(0, 12);

  /** Constant-time comparison of a typed secret, exactly as typed (the admin password). */
  function secretMatches(given, expected) {
    if (!expected || typeof given !== 'string') return false;
    return safeEqual(hmac('secret:' + given), hmac('secret:' + String(expected)));
  }

  /** Constant-time comparison for unlock codes. */
  function codeMatches(given, expected) {
    if (!expected || typeof given !== 'string') return false;
    return safeEqual(hmac('code:' + given.trim().toUpperCase()), hmac('code:' + String(expected).trim().toUpperCase()));
  }

  return { issuePass, checkPass, signQuestion, checkQuestion, issueTicket, checkTicket, issueToken, checkToken, fingerprint, secretMatches, codeMatches };
}

/**
 * Free trials of the AI voice: one game per installation of the app (a random id the app makes
 * for itself), and only a few a day from any one connection, so clearing the app's data doesn't
 * buy endless free games. Install ids are stored hashed, in trials.json in the data folder. That
 * is best effort: on hosting without a disk the list starts again after a restart.
 */
function createTrials(dataDir, options) {
  const o = Object.assign({ perIpPerDay: 3, maxInstalls: 200000, now: () => Date.now(), log: console }, options);
  const file = dataDir ? path.join(dataDir, 'trials.json') : null;
  const installs = new Map(); // hashed install id -> when its trial was used
  const byIp = new Map(); // `${day}:${ip}` -> trials given today
  let writing = false;
  let dirty = false;

  if (file) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const [k, t] of Array.isArray(saved.installs) ? saved.installs : []) if (typeof k === 'string') installs.set(k, Number(t) || 0);
    } catch (_) {
      /* none yet */
    }
  }

  function persist() {
    if (!file) return;
    if (writing) {
      dirty = true;
      return;
    }
    writing = true;
    dirty = false;
    const data = JSON.stringify({ installs: Array.from(installs) });
    fs.promises
      .mkdir(path.dirname(file), { recursive: true })
      .then(() => fs.promises.writeFile(file, data))
      .catch((err) => o.log.warn('[trials] could not save:', err.message))
      .finally(() => {
        writing = false;
        if (dirty) persist();
      });
  }

  const hash = (install) => crypto.createHash('sha256').update('trial:' + install).digest('base64url').slice(0, 22);
  const valid = (install) => typeof install === 'string' && /^[A-Za-z0-9-]{16,64}$/.test(install);

  /** 'ok' (the trial is now used), 'used' (this install had it), 'busy' (too many from this connection today) or 'invalid'. */
  function claim(install, ip) {
    if (!valid(install)) return 'invalid';
    const key = hash(install);
    if (installs.has(key)) return 'used';
    const day = Math.floor(o.now() / 86400000);
    const ipKey = `${day}:${ip}`;
    const given = byIp.get(ipKey) || 0;
    if (given >= o.perIpPerDay) return 'busy';
    byIp.set(ipKey, given + 1);
    for (const k of byIp.keys()) if (!k.startsWith(day + ':')) byIp.delete(k);
    installs.set(key, o.now());
    while (installs.size > o.maxInstalls) installs.delete(installs.keys().next().value);
    persist();
    return 'ok';
  }

  return { claim, used: (install) => valid(install) && installs.has(hash(install)) };
}

module.exports = { createEntitlements, loadSecret, createTrials };
