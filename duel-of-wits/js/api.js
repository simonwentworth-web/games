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

  function withTimeout(ms) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), ms);
    return { signal: ctrl.signal, done: () => clearTimeout(t) };
  }

  async function call(path, init, ms) {
    const t = withTimeout(ms || 10000);
    try {
      const res = await fetch(path, Object.assign({ signal: t.signal }, init));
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

  function headers(json) {
    const h = {};
    if (json) h['Content-Type'] = 'application/json';
    if (pass()) h['X-Duel-Pass'] = pass();
    return h;
  }

  const api = {
    /** Server capabilities, or null when there is no game server. */
    async config() {
      try {
        const cfg = await call('api/config', {}, 3000);
        return cfg && typeof cfg.ai === 'boolean' ? cfg : null;
      } catch (_) {
        return null;
      }
    },

    hasPass: () => !!pass(),

    async checkPass() {
      if (!pass()) return false;
      try {
        const out = await call('api/entitlement', { headers: headers() }, 4000);
        if (!out.premium) localStorage.removeItem(PASS_KEY);
        return !!out.premium;
      } catch (_) {
        return false; // can't check: treat as free for now, keep the pass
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

    /** Questions for a game: from the server if there is one, otherwise the built-in bank. */
    async questions(settings, avoid, useServer) {
      if (useServer) {
        try {
          return await call('api/questions', { method: 'POST', headers: headers(true), body: JSON.stringify({ settings, avoid }) }, 90000);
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

    ttsUrl(text, personality) {
      return `api/tts?p=${encodeURIComponent(personality)}&text=${encodeURIComponent(text.slice(0, 400))}&pass=${encodeURIComponent(pass())}`;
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
