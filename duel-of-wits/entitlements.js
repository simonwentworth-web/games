/*
 * Duel of Wits — premium passes and question signatures (server only).
 *
 * A premium pass is a small signed token the server hands out after an unlock (today a test
 * code; later, a verified Google Play purchase). Questions the server sends out are signed too,
 * so the judge endpoint only rules on real quiz questions and can't be used as a free
 * general-purpose AI, and each game gets a ticket for the quizmaster's voice.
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

  function issuePass(days = 365, now = Date.now()) {
    const payload = b64url(JSON.stringify({ tier: 'premium', exp: now + days * 86400000, n: crypto.randomBytes(6).toString('hex') }));
    const expires = now + days * 86400000;
    return { token: `${payload}.${b64url(hmac('pass:' + payload))}`, expires };
  }

  function checkPass(token, now = Date.now()) {
    if (typeof token !== 'string' || token.length > 400) return false;
    const [payload, sig] = token.split('.');
    if (!payload || !sig || !safeEqual(sig, b64url(hmac('pass:' + payload)))) return false;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      return data.tier === 'premium' && Number(data.exp) > now;
    } catch (_) {
      return false;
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

  /**
   * A game ticket: handed out with a game's questions, it lets that game use the quizmaster's AI
   * voice for a few hours, so the voice can't be used as a free text-to-speech service.
   */
  function issueTicket(data, hours = 4, now = Date.now()) {
    const payload = b64url(JSON.stringify(Object.assign({}, data, { exp: now + hours * 3600000, g: crypto.randomBytes(6).toString('hex') })));
    return `${payload}.${b64url(hmac('ticket:' + payload)).slice(0, 32)}`;
  }

  /** The ticket's data, or null if it is forged or expired. */
  function checkTicket(token, now = Date.now()) {
    if (typeof token !== 'string' || token.length > 400) return null;
    const [payload, sig] = token.split('.');
    if (!payload || !sig || !safeEqual(sig, b64url(hmac('ticket:' + payload)).slice(0, 32))) return null;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      return Number(data.exp) > now ? data : null;
    } catch (_) {
      return null;
    }
  }

  /** Constant-time comparison for unlock codes. */
  function codeMatches(given, expected) {
    if (!expected || typeof given !== 'string') return false;
    return safeEqual(hmac('code:' + given.trim().toUpperCase()), hmac('code:' + String(expected).trim().toUpperCase()));
  }

  return { issuePass, checkPass, signQuestion, checkQuestion, issueTicket, checkTicket, codeMatches };
}

module.exports = { createEntitlements, loadSecret };
