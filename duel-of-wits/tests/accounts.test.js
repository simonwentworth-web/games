'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createAccounts, normalizeCode } = require('../accounts.js');

const quiet = { error() {}, warn() {}, log() {} };
const SECRET = 'account-test-secret-account-test-secret';
const DAY = 86400000;

function setup(fn) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duel-acct-'));
  let clock = 1_800_000_000_000;
  const make = (extra) => createAccounts(Object.assign({ secret: SECRET, dataDir, log: quiet, now: () => clock }, extra));
  const tick = (ms) => (clock += ms);
  const settle = () => new Promise((r) => setTimeout(r, 30));
  return Promise.resolve(fn({ make, tick, settle, dataDir })).finally(() => fs.rmSync(dataDir, { recursive: true, force: true }));
}

test('codes are easy to type and check themselves', () =>
  setup(({ make }) => {
    const accounts = make();
    const a = accounts.create({ name: '  Sam   (nephew) ' });
    assert.equal(a.name, 'Sam (nephew)');
    assert.match(a.code, /^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
    assert.equal(accounts.parse(a.code), a.id);
    // Case, spaces and dashes don't matter, and O / I / L read as 0 / 1 / 1.
    const sloppy = a.code.toLowerCase().replace(/-/g, ' ').replace(/0/g, 'o').replace(/1/g, 'l');
    assert.equal(accounts.parse(sloppy), a.id);
    // One wrong character, or a code from another server, doesn't work.
    const last = a.code.slice(-1);
    assert.equal(accounts.parse(a.code.slice(0, -1) + (last === 'A' ? 'B' : 'A')), '');
    assert.equal(createAccounts({ secret: 'another-secret-another-secret-another', log: quiet }).parse(a.code), '');
    assert.equal(normalizeCode('too-short'), '');
    assert.equal(normalizeCode('UUUU-UUUU-UUUU-UUUU'), '');
  }));

test('sign in, rename, end dates, new codes and removal', () =>
  setup(({ make, tick }) => {
    const accounts = make();
    assert.throws(() => accounts.create({ name: '   ' }), /name/);
    assert.throws(() => accounts.create({ name: 'X', ends: '2y' }), /ends/);
    const a = accounts.create({ name: 'Grandma', ends: '1w' });
    assert.equal(a.expires, 1_800_000_000_000 + 7 * DAY);

    const first = accounts.signIn(a.code);
    assert.equal(first.ok, true);
    assert.equal(first.account.signIns, 1);
    assert.deepEqual(accounts.signIn('0000-0000-0000-0000'), { ok: false, reason: 'invalid' });

    assert.equal(accounts.update(a.id, { name: 'Granny' }).name, 'Granny');
    assert.throws(() => accounts.update(a.id, { name: '' }), /empty/);
    assert.equal(accounts.update('NOPE00', { name: 'x' }), null);

    // Premium ends after a week, unless the admin gives it longer.
    tick(8 * DAY);
    assert.deepEqual(accounts.signIn(a.code), { ok: false, reason: 'ended' });
    assert.deepEqual(accounts.check({ a: a.id }), { ok: false, reason: 'ended' });
    assert.equal(accounts.list()[0].status, 'ended');
    assert.equal(accounts.update(a.id, { ends: 'never' }).expires, 0);
    assert.equal(accounts.check({ a: a.id }).ok, true);
    assert.equal(accounts.update(a.id, { ends: 'keep' }).expires, 0);

    // A new code: same person, old code and its phones stop working.
    const b = accounts.newCode(a.id);
    assert.notEqual(b.id, a.id);
    assert.equal(b.name, 'Granny');
    assert.deepEqual(accounts.signIn(a.code), { ok: false, reason: 'removed' });
    assert.deepEqual(accounts.check({ a: a.id }), { ok: false, reason: 'removed' });
    assert.equal(accounts.signIn(b.code).ok, true);

    assert.equal(accounts.remove(b.id), true);
    assert.equal(accounts.remove(b.id), false);
    assert.deepEqual(accounts.signIn(b.code), { ok: false, reason: 'removed' });
    assert.equal(accounts.count(), 0);
  }));

test('the list is saved, and accounts survive a server that lost it', () =>
  setup(async ({ make, settle, dataDir }) => {
    const accounts = make();
    const a = accounts.create({ name: 'Sam', ends: '1y' });
    const gone = accounts.create({ name: 'Old friend' });
    accounts.remove(gone.id);
    await settle();
    const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'accounts.json'), 'utf8'));
    assert.equal(saved.accounts.length, 1);
    assert.ok(!JSON.stringify(saved).includes(a.code.replace(/-/g, '').slice(6)), 'codes are worked out, not stored');

    // A restart with the disk: everything is there.
    const again = make();
    assert.equal(again.get(a.id).name, 'Sam');
    assert.deepEqual(again.signIn(gone.code), { ok: false, reason: 'removed' });

    // A restart without the disk (Render's free plan): the code still works, and a signed-in
    // phone's pass brings the name and end date back.
    fs.rmSync(path.join(dataDir, 'accounts.json'));
    const wiped = make();
    assert.equal(wiped.count(), 0);
    const back = wiped.check({ a: a.id, nm: 'Sam', x: a.expires });
    assert.equal(back.ok, true);
    assert.deepEqual([back.account.name, back.account.expires, back.account.found], ['Sam', a.expires, true]);
    // Renaming it clears the "found again" mark.
    assert.equal(wiped.update(a.id, { name: 'Sam' }).found, false);
    // A code typed on a wiped server works too, just without a name.
    const fresh = make({ dataDir: '' });
    assert.equal(fresh.signIn(gone.code).ok, true, 'removals are what a wiped server forgets');
    assert.equal(fresh.list()[0].name, '');
  }));

test('the number of accounts is capped', () =>
  setup(({ make }) => {
    const accounts = make({ maxAccounts: 2 });
    accounts.create({ name: 'A' });
    accounts.create({ name: 'B' });
    assert.throws(() => accounts.create({ name: 'C' }), /most accounts/);
  }));
