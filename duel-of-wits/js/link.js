/*
 * Duel of Wits — the line to the game server ("the studio").
 *
 * The game is online first: with the server, the quizmasters write fresh questions, judge
 * answers and speak with their AI voices. Without it the game still plays, offline, with the
 * built-in questions and the phone's own voice.
 *
 * A server on a free hosting plan falls asleep when nobody is playing and takes up to a minute
 * to wake. So a slow or failed first call is not the end: the line keeps calling, and says it is
 * "waking", until the server answers or the time is up. A server that answers with something
 * that isn't the game, or a phone with no internet, ends the wait at once.
 *
 *   status: idle | connecting | waking | online | offline | wrong | none
 *     wrong: something answered at that address, but not a Duel of Wits server
 *     none:  the app has no server address (it plays offline)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DWLink = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * @param {object} o
   * @param {(timeoutMs:number)=>Promise<{cfg?:object,error?:string}>} o.probe one call to the server
   * @param {()=>boolean} [o.isOnline] false when the phone knows it has no internet
   * @param {(ms:number)=>Promise<void>} [o.sleep]
   * @param {()=>number} [o.now]
   * @param {(state:object)=>void} [o.onChange]
   */
  function createLink(o) {
    const opt = Object.assign(
      {
        isOnline: () => true,
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        now: () => Date.now(),
        onChange: () => {},
        firstTimeoutMs: 6000, // an awake server answers in well under a second
        retryTimeoutMs: 20000, // a waking one holds the call until it is up
        wakeBudgetMs: 90000,
        pauseMs: 3000, // between calls that fail at once
        maxQuickFailures: 3 // calls refused outright: the server is down, not asleep
      },
      o
    );
    let state = { status: 'idle', cfg: null, error: '', checkedAt: 0 };
    let generation = 0;
    let pending = null;

    function set(patch) {
      state = Object.assign({}, state, patch);
      opt.onChange(state);
    }

    async function run(gen) {
      const live = () => gen === generation;
      const finish = (status, cfg, error) => {
        if (!live()) return pending || state.cfg; // a newer call took over: its answer
        set({ status, cfg: cfg || null, error: error || '', checkedAt: opt.now() });
        return cfg || null;
      };
      set({ status: 'connecting', cfg: null, error: '' });
      if (!opt.isOnline()) return finish('offline', null, 'no-internet');
      const start = opt.now();
      let quickFailures = 0;
      let out = await opt.probe(opt.firstTimeoutMs);
      while (!(out && out.cfg)) {
        if (!live()) return pending || state.cfg; // a newer call took over: its answer
        const error = (out && out.error) || 'network';
        if (error === 'no-server') return finish('none');
        if (error === 'not-a-server') return finish('wrong', null, error);
        if (!opt.isOnline()) return finish('offline', null, 'no-internet');
        if (error === 'network' && ++quickFailures >= opt.maxQuickFailures) return finish('offline', null, error);
        const spent = opt.now() - start;
        if (spent >= opt.wakeBudgetMs) return finish('offline', null, error);
        if (state.status !== 'waking') set({ status: 'waking' });
        const t0 = opt.now();
        out = await opt.probe(Math.max(1000, Math.min(opt.retryTimeoutMs, opt.wakeBudgetMs - spent)));
        const took = opt.now() - t0;
        if (!(out && out.cfg) && live() && took < opt.pauseMs) await opt.sleep(opt.pauseMs - took);
      }
      return finish('online', out.cfg);
    }

    return {
      get state() {
        return state;
      },
      /** Call the server. Joins a call already under way unless `fresh` (e.g. a new address). */
      connect(fresh) {
        if (pending && !fresh) return pending;
        const gen = ++generation;
        const p = run(gen).finally(() => {
          if (pending === p) pending = null;
        });
        pending = p;
        return p;
      },
      /** Stop waiting: the game goes on offline. */
      giveUp() {
        if (!pending) return;
        generation++;
        pending = null;
        set({ status: 'offline', cfg: null, error: 'gave-up', checkedAt: opt.now() });
      },
      busy: () => !!pending,
      /** Whether the last call failed less than `ms` ago (so trying again now is pointless). */
      failedWithin(ms) {
        return ['offline', 'wrong'].includes(state.status) && opt.now() - state.checkedAt < ms;
      }
    };
  }

  return { createLink };
});
