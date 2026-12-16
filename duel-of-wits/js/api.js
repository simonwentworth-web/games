/*
 * Duel of Wits — talking to the game server, with offline fallbacks.
 *
 * On static hosting (or with the server down) the game still works: questions come from the
 * built-in bank and answers are judged on the phone.
 */
(function (root) {
  'use strict';

  const D = root.DWData;
  const PASS_KEY = 'duel.pass';
  const SERVER_KEY = 'duel.server';
  const IS_APP = !!(root.DW_CONFIG && root.DW_CONFIG.app);

  // Where the game server is. On the web the server serves the page, so the API is on the same
  // origin. The Android app gets the address from the build (DW_CONFIG.apiBase), or from the
  // player, who can type it in on the connection sheet.
  function normalizeServer(raw) {
    let text = String(raw || '').trim();
    if (!text) return '';
    if (!/^https?:\/\//i.test(text)) text = 'https://' + text;
    try {
      const u = new URL(text);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
      return u.origin + u.pathname.replace(/\/+$/, '') + '/';
    } catch (_) {
      return '';
    }
  }
  const builtIn = normalizeServer(root.DW_CONFIG && root.DW_CONFIG.apiBase);
  function base() {
    if (!IS_APP) return '';
    try {
      return normalizeServer(localStorage.getItem(SERVER_KEY)) || builtIn;
    } catch (_) {
      return builtIn;
    }
  }
  const url = (path) => base() + path;

  function withTimeout(ms) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), ms);
    return { signal: ctrl.signal, done: () => clearTimeout(t) };
  }

  async function call(path, init, ms) {
    const t = withTimeout(ms || 10000);
    try {
      const res = await fetch(url(path), Object.assign({ signal: t.signal }, init));
      let data = null;
      try {
        data = await res.json();
      } catch (_) {
        /* not JSON */
      }
      if (!res.ok) {
        const err = new Error((data && data.error) || `Server error ${res.status}`);
        err.status = res.status;
        throw err;
      }
      return data;
    } finally {
      t.done();
    }
  }

  const pass = () => {
    try {
      return localStorage.getItem(PASS_KEY) || '';
    } catch (_) {
      return '';
    }
  };

  /**
   * A random id for this installation of the game, so the server can give each phone one free
   * game with the AI voice. It identifies nothing else: no name, account or device details.
   */
  function installId() {
    const KEY = 'duel.install';
    try {
      let id = localStorage.getItem(KEY);
      if (!id || !/^[A-Za-z0-9-]{16,64}$/.test(id)) {
        const bytes = new Uint8Array(16);
        root.crypto.getRandomValues(bytes);
        id = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
        localStorage.setItem(KEY, id);
      }
      return id;
    } catch (_) {
      return '';
    }
  }

  function headers(json) {
    const h = {};
    if (json) h['Content-Type'] = 'application/json';
    if (pass()) h['X-Duel-Pass'] = pass();
    return h;
  }

  const api = {
    isApp: IS_APP,
    /** The game server's address ('' on the web, where it's this page's own origin). */
    server: base,
    builtInServer: builtIn,
    /** Save the server address typed on the connection sheet ('' goes back to the built-in one). */
    setServer(raw) {
      const clean = normalizeServer(raw);
      if (raw && !clean) throw new Error('That doesn’t look like a web address.');
      if (clean && clean !== builtIn) localStorage.setItem(SERVER_KEY, clean);
      else localStorage.removeItem(SERVER_KEY);
      return base();
    },
    normalizeServer,

    /**
     * One call to the game server: { cfg } with its capabilities, or { error } — 'no-server'
     * (none set up), 'timeout', 'network' (refused or unreachable), 'server-error' (5xx, as a
     * host gives while the server wakes) or 'not-a-server' (something else lives there).
     */
    async probe(timeoutMs) {
      if (IS_APP && !base()) return { error: 'no-server' };
      const t = withTimeout(timeoutMs || 6000);
      try {
        const res = await fetch(url('api/config'), { signal: t.signal, cache: 'no-store' });
        if (res.status >= 500) return { error: 'server-error', status: res.status };
        let cfg = null;
        try {
          cfg = await res.json();
        } catch (_) {
          /* not JSON */
        }
        if (!res.ok || !cfg || typeof cfg.ai !== 'boolean') return { error: 'not-a-server', status: res.status };
        return { cfg };
      } catch (err) {
        return { error: err && err.name === 'AbortError' ? 'timeout' : 'network' };
      } finally {
        t.done();
      }
    },

    /** Server capabilities, or null when the game server can't be reached. */
    async config(timeoutMs) {
      const out = await api.probe(timeoutMs || 4000);
      return out.cfg || null;
    },

    hasPass: () => !!pass(),

    /** Whether this device's Premium pass is good. Removes a pass the server turns down. */
    async checkPass() {
      if (!pass()) return false;
      try {
        const out = await call('api/entitlement', { headers: headers() }, 4000);
        if (!out.premium) localStorage.removeItem(PASS_KEY);
        return !!out.premium;
      } catch (err) {
        if (err && (err.status === 401 || err.status === 403)) {
          localStorage.removeItem(PASS_KEY);
          return false;
        }
        return true; // can't check now (offline): trust the pass this device was given
      }
    },

    async unlock(code) {
      const out = await call('api/unlock', { method: 'POST', headers: headers(true), body: JSON.stringify({ code }) }, 8000);
      localStorage.setItem(PASS_KEY, out.token);
      return out;
    },

    forgetPass() {
      localStorage.removeItem(PASS_KEY);
    },

    /**
     * Questions for a game: from the server if there is one, otherwise the built-in bank.
     * `extra.trial` asks for this phone's one free game with the AI voice.
     */
    async questions(settings, avoid, useServer, extra) {
      if (useServer) {
        const body = { settings, avoid };
        if (extra && extra.trial) Object.assign(body, { trial: true, install: installId() });
        try {
          return await call('api/questions', { method: 'POST', headers: headers(true), body: JSON.stringify(body) }, 90000);
        } catch (err) {
          if (err.status === 422 || err.status === 429) throw err;
          // Server unreachable: fall through to the bank.
        }
      }
      const slots = D.planSlots(settings);
      return { settings, downgraded: [], intro: '', notice: '', source: 'bank', questions: root.DWBank.pickFromBank(settings, slots, avoid) };
    },

    async judge(body) {
      return call('api/judge', { method: 'POST', headers: headers(true), body: JSON.stringify(body) }, 8000);
    },

    /** A line of the quizmaster's AI voice. Questions (`question`) are checked word for word. */
    ttsUrl(text, ticket, question) {
      return url(`api/tts?t=${encodeURIComponent(ticket)}&text=${encodeURIComponent(text.slice(0, 400))}${question ? '&k=q' : ''}`);
    },

    sampleUrl(personality) {
      return url(`api/tts?p=${encodeURIComponent(personality)}&sample=1`);
    },

    async transcribe(blob, question) {
      const out = await call(`api/transcribe?q=${encodeURIComponent(String(question || '').slice(0, 300))}`, { method: 'POST', headers: Object.assign(headers(), { 'Content-Type': blob.type || 'audio/webm' }), body: blob }, 15000);
      return out.text || '';
    },

    async report(entry) {
      return call('api/report', { method: 'POST', headers: headers(true), body: JSON.stringify(entry) }, 8000);
    }
  };

  root.DWApi = api;
})(typeof self !== 'undefined' ? self : this);
