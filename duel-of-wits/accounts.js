/*
 * Duel of Wits — Premium accounts the admin hands out (server only).
 *
 * The admin creates an account for someone ("Sam, my nephew") and gives them its code, such as
 * 7KQ2-M9PX-HTAB-3WRD. They type it into the Premium sheet once and that phone has Premium.
 *
 * A code checks itself: it is a random account id plus a signature made with the server's secret,
 * so only this server can make codes, and a code keeps working even if the server loses its
 * files. The list of accounts (names, end dates, removals, when each was last used) is kept in
 * accounts.json in the data folder. On hosting whose disk is wiped at every restart, such as
 * Render's free plan, that list starts again empty: accounts re-appear as they are used, and
 * phones that are signed in bring their account's name and end date back with them, but a
 * removal is forgotten. A persistent disk keeps everything.
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford's base 32: no I, L, O or U
const ID_LENGTH = 6; // 30 random bits
const SIG_LENGTH = 10; // 50 bits of signature
const DAY = 86400000;
const MAX_NAME = 40;
/** End dates the admin can pick, in days from today. */
const ENDS = { never: 0, '1w': 7, '1m': 30, '3m': 91, '1y': 365 };

function toBase32(bytes, length) {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5 && out.length < length) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    if (out.length >= length) break;
  }
  return out;
}

/** What someone typed, tidied up: case, spaces and dashes don't matter, and O, I and L read as 0, 1 and 1. */
function normalizeCode(text) {
  const clean = String(text || '')
    .toUpperCase()
    .replace(/[\s\-_.]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return new RegExp(`^[${ALPHABET}]{${ID_LENGTH + SIG_LENGTH}}$`).test(clean) ? clean : '';
}

const formatCode = (raw) => raw.match(/.{1,4}/g).join('-');

function cleanName(text) {
  return String(text == null ? '' : text)
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME);
}

function createAccounts(options) {
  const o = Object.assign({ secret: '', dataDir: '', maxAccounts: 500, now: () => Date.now(), log: console }, options);
  if (!o.secret) throw new Error('Accounts need the server secret.');
  const file = o.dataDir ? path.join(o.dataDir, 'accounts.json') : null;
  const accounts = new Map(); // id -> { id, name, created, expires, signIns, lastSeen, found }
  const removed = new Map(); // id -> when it was removed
  let writing = false;
  let dirty = false;

  if (file) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const a of Array.isArray(saved.accounts) ? saved.accounts : []) if (a && typeof a.id === 'string') accounts.set(a.id, a);
      for (const [id, t] of Array.isArray(saved.removed) ? saved.removed : []) if (typeof id === 'string') removed.set(id, Number(t) || 0);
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
    const data = JSON.stringify({ accounts: Array.from(accounts.values()), removed: Array.from(removed) });
    const tmp = file + '.tmp';
    fs.promises
      .mkdir(path.dirname(file), { recursive: true })
      .then(() => fs.promises.writeFile(tmp, data))
      .then(() => fs.promises.rename(tmp, file))
      .catch((err) => o.log.warn('[accounts] could not save:', err.message))
      .finally(() => {
        writing = false;
        if (dirty) persist();
      });
  }

  const signature = (id) => toBase32(crypto.createHmac('sha256', o.secret).update('account:' + id).digest(), SIG_LENGTH);
  const codeFor = (id) => formatCode(id + signature(id));

  /** The account id in a code, or '' if the code is mistyped or wasn't made by this server. */
  function parse(text) {
    const raw = normalizeCode(text);
    if (!raw) return '';
    const id = raw.slice(0, ID_LENGTH);
    const a = Buffer.from(raw.slice(ID_LENGTH));
    const b = Buffer.from(signature(id));
    return crypto.timingSafeEqual(a, b) ? id : '';
  }

  function newId() {
    for (;;) {
      const id = toBase32(crypto.randomBytes(4), ID_LENGTH);
      if (!accounts.has(id) && !removed.has(id)) return id;
    }
  }

  const ended = (a) => !!a.expires && a.expires <= o.now();

  function view(a) {
    return {
      id: a.id,
      code: codeFor(a.id),
      name: a.name,
      created: a.created,
      expires: a.expires || 0,
      signIns: a.signIns || 0,
      lastSeen: a.lastSeen || 0,
      found: !!a.found,
      status: ended(a) ? 'ended' : 'active'
    };
  }

  function endsAt(choice, current) {
    if (choice === 'keep' || choice === undefined) return current || 0;
    if (!Object.prototype.hasOwnProperty.call(ENDS, choice)) throw new Error('Pick when Premium ends.');
    return ENDS[choice] ? o.now() + ENDS[choice] * DAY : 0;
  }

  function create({ name, ends } = {}) {
    const clean = cleanName(name);
    if (!clean) throw new Error('Give the account a name, so you know whose it is.');
    if (accounts.size >= o.maxAccounts) throw new Error(`That's the most accounts this server keeps (${o.maxAccounts}). Remove some first.`);
    const a = { id: newId(), name: clean, created: o.now(), expires: endsAt(ends || 'never', 0), signIns: 0, lastSeen: 0 };
    accounts.set(a.id, a);
    persist();
    return view(a);
  }

  function update(id, { name, ends } = {}) {
    const a = accounts.get(id);
    if (!a) return null;
    if (name !== undefined) {
      const clean = cleanName(name);
      if (!clean) throw new Error('The name can’t be empty.');
      a.name = clean;
      a.found = false;
    }
    a.expires = endsAt(ends, a.expires);
    persist();
    return view(a);
  }

  /** A fresh code for an account whose code got out: the old code, and phones signed in with it, stop working. */
  function newCode(id) {
    const a = accounts.get(id);
    if (!a) return null;
    accounts.delete(id);
    removed.set(id, o.now());
    const b = Object.assign({}, a, { id: newId(), signIns: 0, lastSeen: 0 });
    accounts.set(b.id, b);
    persist();
    return view(b);
  }

  function remove(id) {
    if (!accounts.has(id)) return false;
    accounts.delete(id);
    removed.set(id, o.now());
    persist();
    return true;
  }

  /**
   * An account this server made but has no record of: its list was lost (a wiped disk). Add it
   * back, with whatever a signed-in phone remembers of it.
   */
  function relearn(id, name, expires) {
    if (accounts.size >= o.maxAccounts) return null;
    const a = { id, name: cleanName(name), created: o.now(), expires: Number(expires) || 0, signIns: 0, lastSeen: 0, found: true };
    accounts.set(id, a);
    o.log.log(`[accounts] found account ${id} again`);
    return a;
  }

  /** Someone typing their code: { ok, account } or { ok: false, reason: 'invalid' | 'removed' | 'ended' | 'full' }. */
  function signIn(text) {
    const id = parse(text);
    if (!id) return { ok: false, reason: 'invalid' };
    if (removed.has(id)) return { ok: false, reason: 'removed' };
    const a = accounts.get(id) || relearn(id, '', 0);
    if (!a) return { ok: false, reason: 'full' };
    if (ended(a)) return { ok: false, reason: 'ended' };
    a.signIns = (a.signIns || 0) + 1;
    a.lastSeen = o.now();
    persist();
    return { ok: true, account: view(a) };
  }

  /** A signed-in phone's pass ({ a: id, nm: name, x: end date }): is its account still good? */
  function check(pass) {
    const id = pass && typeof pass.a === 'string' ? pass.a : '';
    if (!id) return { ok: false, reason: 'invalid' };
    if (removed.has(id)) return { ok: false, reason: 'removed' };
    const a = accounts.get(id) || relearn(id, pass.nm, pass.x);
    if (!a) return { ok: false, reason: 'full' };
    if (ended(a)) return { ok: false, reason: 'ended' };
    if (o.now() - (a.lastSeen || 0) > 3600000) {
      a.lastSeen = o.now();
      persist();
    }
    return { ok: true, account: view(a) };
  }

  function list() {
    return Array.from(accounts.values())
      .sort((x, y) => y.created - x.created)
      .map(view);
  }

  return {
    codeFor,
    parse,
    create,
    update,
    newCode,
    remove,
    signIn,
    check,
    list,
    get: (id) => (accounts.has(id) ? view(accounts.get(id)) : null),
    count: () => accounts.size,
    max: o.maxAccounts
  };
}

module.exports = { createAccounts, normalizeCode, formatCode, ENDS, MAX_NAME };
