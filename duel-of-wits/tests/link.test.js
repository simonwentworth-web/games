'use strict';

// The line to the game server: an asleep server is waited for, a wrong address or no internet
// ends the wait at once, and the player can always give up and play offline.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLink } = require('../js/link.js');

/** A link with a fake clock: each probe takes `ms` of pretend time and gives the next answer. */
function setup(answers, opts) {
  let now = 0;
  const calls = [];
  const states = [];
  const link = createLink(
    Object.assign(
      {
        now: () => now,
        sleep: async (ms) => {
          now += ms;
        },
        probe: async (timeoutMs) => {
          calls.push(timeoutMs);
          const a = answers.shift() || { error: 'timeout', ms: timeoutMs };
          now += a.ms == null ? 100 : a.ms;
          return a.cfg ? { cfg: a.cfg } : { error: a.error };
        },
        onChange: (s) => states.push(s.status)
      },
      opts
    )
  );
  return { link, calls, states, clock: () => now };
}

const CFG = { ai: true, studioVoice: true };

test('an awake server: online on the first call', async () => {
  const { link, states } = setup([{ cfg: CFG }]);
  assert.deepEqual(await link.connect(), CFG);
  assert.deepEqual(states, ['connecting', 'online']);
  assert.equal(link.state.cfg, CFG);
});

test('a sleeping server is waited for, with longer calls, until it wakes', async () => {
  const { link, calls, states, clock } = setup([
    { error: 'timeout', ms: 6000 },
    { error: 'timeout', ms: 20000 },
    { error: 'server-error', ms: 500 },
    { cfg: CFG, ms: 9000 }
  ]);
  assert.deepEqual(await link.connect(), CFG);
  assert.deepEqual(calls, [6000, 20000, 20000, 20000]);
  assert.deepEqual(states, ['connecting', 'waking', 'online']);
  assert.ok(clock() < 90000);
});

test('a server that never wakes: offline once the wait is over', async () => {
  const { link, states, clock } = setup([], { wakeBudgetMs: 60000 });
  assert.equal(await link.connect(), null);
  assert.equal(link.state.status, 'offline');
  assert.deepEqual(states.slice(-2), ['waking', 'offline']);
  assert.ok(clock() >= 60000 && clock() < 80000);
  assert.ok(link.failedWithin(1000));
});

test('a refused connection is tried a few times, then offline (the server is down, not asleep)', async () => {
  const { link, calls } = setup([{ error: 'network' }, { error: 'network' }, { error: 'network' }, { cfg: CFG }]);
  assert.equal(await link.connect(), null);
  assert.equal(link.state.status, 'offline');
  assert.equal(calls.length, 3);
});

test('a wrong address, no address, or no internet end the wait at once', async () => {
  let s = setup([{ error: 'not-a-server' }]);
  await s.link.connect();
  assert.equal(s.link.state.status, 'wrong');
  assert.equal(s.calls.length, 1);

  s = setup([{ error: 'no-server' }]);
  await s.link.connect();
  assert.equal(s.link.state.status, 'none');

  s = setup([], { isOnline: () => false });
  await s.link.connect();
  assert.equal(s.link.state.status, 'offline');
  assert.equal(s.link.state.error, 'no-internet');
  assert.equal(s.calls.length, 0);
});

test('calls in progress are shared; a fresh one (new address) wins over the old', async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  let n = 0;
  const link = createLink({
    probe: async () => {
      n++;
      if (n === 1) {
        await gate;
        return { cfg: { ai: false, who: 'old' } };
      }
      return { cfg: { ai: true, who: 'new' } };
    }
  });
  const a = link.connect();
  const b = link.connect();
  assert.equal(a, b);
  const c = link.connect(true);
  assert.equal((await c).who, 'new');
  release();
  assert.equal((await a).who, 'new'); // the stale answer is dropped
  assert.equal(link.state.cfg.who, 'new');
});

test('giving up stops the wait: offline, and the late answer is ignored', async () => {
  let release;
  const link = createLink({ probe: () => new Promise((r) => (release = r)) });
  const p = link.connect();
  assert.equal(link.busy(), true);
  link.giveUp();
  assert.equal(link.state.status, 'offline');
  assert.equal(link.state.error, 'gave-up');
  release({ cfg: CFG });
  await p;
  assert.equal(link.state.status, 'offline');
  assert.equal(link.busy(), false);
});
