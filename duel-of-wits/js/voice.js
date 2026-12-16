/*
 * Duel of Wits — the quizmaster's voice and ears.
 *
 * Speaking: the quizmaster's AI voice, streamed from the server and played through Web Audio,
 * falling back to the phone's own voice when there's no connection or the AI voice fails.
 * Listening: the phone's speech recognition (fast, free), or AI hearing (premium): record the
 * answer, stop when the speaker goes quiet, and send it to the server to transcribe.
 *
 * Every speak/listen call has a watchdog, so a voice engine that never reports back can't stall
 * the game.
 */
(function (root) {
  'use strict';

  // In the Android app, the phone's own voice and recogniser come through native plugins
  // (mobile/src/native.js): the WebView's Web Speech API doesn't work there.
  const N = root.DWNative || null;
  const synth = N ? null : root.speechSynthesis || null;
  const SR = N ? null : root.SpeechRecognition || root.webkitSpeechRecognition || null;
  const LANG = /^en\b/i.test(navigator.language || '') ? navigator.language : 'en-GB';
  let voices = [];
  let voiceBroken = false; // the browser's voice failed to speak (no voices installed, say)

  function refreshVoices() {
    if (synth) voices = synth.getVoices() || [];
  }
  if (synth) {
    refreshVoices();
    if (synth.addEventListener) synth.addEventListener('voiceschanged', refreshVoices);
    else synth.onvoiceschanged = refreshVoices;
  }

  function englishVoice() {
    const en = voices.filter((v) => /^en([-_]|$)/i.test(v.lang));
    const def = en.find((v) => v.default);
    if (def) return def;
    const want = [LANG, 'en-GB', 'en-US', 'en-AU', 'en-IE', 'en-CA'].map((l) => l.toLowerCase());
    for (const lang of want) {
      const match = en.filter((v) => v.lang.replace('_', '-').toLowerCase() === lang);
      if (match.length) return match.find((v) => v.localService) || match[0];
    }
    return en[0] || null;
  }

  // ---------- speaking ----------
  let active = null;
  const prefetched = new Map(); // url -> Promise<Uint8Array|null> of AI voice audio

  function estimateMs(text, rate) {
    const words = String(text).split(/\s+/).filter(Boolean).length;
    return 700 + (words * 400) / (rate || 1);
  }

  /**
   * Calls `onOpen` once, when the voice has got `openAt` of the way through the line (a fraction,
   * measured in letters): the moment the buzzers open. Engines that report each word as they say
   * it are followed word by word; otherwise the time is estimated from the line's length.
   */
  function createOpener(text, opts) {
    const at = opts && typeof opts.openAt === 'number' && typeof opts.onOpen === 'function' ? opts.openAt : null;
    let fired = at == null;
    let timer = 0;
    let wordsSeen = false;
    // Where `openAt` falls as a character position, counting letters as the engine does.
    let threshold = 0;
    if (at != null) {
      const want = at * (String(text).match(/[\p{L}\p{N}]/gu) || []).length;
      let n = 0;
      threshold = text.length;
      for (let i = 0; i < text.length; i++) {
        if (/[\p{L}\p{N}]/u.test(text[i]) && ++n >= want) {
          threshold = i;
          break;
        }
      }
    }
    const fire = () => {
      if (fired) return;
      fired = true;
      clearTimeout(timer);
      opts.onOpen();
    };
    return {
      at: at == null ? 1 : at,
      fire,
      /** The engine reports it is starting to say the character at `index`. */
      word(index) {
        wordsSeen = true;
        if (!fired && index >= threshold) fire();
      },
      /** Estimate from the time: the voice started now and takes about `totalMs`. */
      estimate(totalMs, unlessWords) {
        if (fired) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (!(unlessWords && wordsSeen)) fire();
        }, Math.max(0, at * totalMs));
      },
      /** Exact: the voice gets there in `delayMs`. */
      exact(delayMs) {
        if (fired) return;
        clearTimeout(timer);
        timer = setTimeout(fire, Math.max(0, delayMs));
      },
      cancel() {
        fired = true;
        clearTimeout(timer);
      }
    };
  }

  function speakDevice(text, persona, opener) {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(watch);
        resolve();
      };
      const watch = setTimeout(finish, estimateMs(text, persona.device.rate) + 4000);
      // The words this engine reports, if any, take over from the estimate as soon as they arrive.
      const spoken = estimateMs(text, persona.device.rate) - 700;
      if (N && N.canSpeak()) {
        opener.estimate(spoken + 300, true);
        N.speak(text, { lang: LANG, pitch: persona.device.pitch, rate: persona.device.rate, onWord: (i) => opener.word(i) }).then((ok) => {
          if (ok || done) return finish();
          // The phone couldn't say it: give the players time to take it in instead.
          clearTimeout(watch);
          opener.estimate(estimateMs(text, 1) - 700);
          setTimeout(finish, estimateMs(text, 1));
        });
        active = {
          stop() {
            opener.cancel();
            finish();
            N.stopSpeaking();
          }
        };
        return;
      }
      if (!synth) {
        // No voice on this device: give the players time to take it in instead.
        clearTimeout(watch);
        opener.estimate(estimateMs(text, 1) - 700);
        const t = setTimeout(finish, estimateMs(text, 1));
        active = {
          stop: () => {
            opener.cancel();
            clearTimeout(t);
            finish();
          }
        };
        return;
      }
      const u = new SpeechSynthesisUtterance(text);
      const v = englishVoice();
      if (v) {
        u.voice = v;
        u.lang = v.lang;
      } else u.lang = LANG;
      u.pitch = persona.device.pitch;
      u.rate = persona.device.rate;
      u.onstart = () => {
        voiceBroken = false;
        opener.estimate(spoken, true);
      };
      u.onboundary = (e) => {
        if (e.name === 'word' || e.name == null) opener.word(e.charIndex);
      };
      u.onend = finish;
      u.onerror = (e) => {
        if (done) return;
        if (e && (e.error === 'interrupted' || e.error === 'canceled')) return finish();
        // It couldn't be said. Questions are never shown while there's a voice, so say there
        // isn't one (the game then shows them) and give the players time to read.
        voiceBroken = true;
        clearTimeout(watch);
        opener.estimate(estimateMs(text, 1) - 700);
        setTimeout(finish, estimateMs(text, 1));
      };
      synth.cancel();
      // In case onstart never comes (some voices don't send it), estimate from now.
      opener.estimate(spoken + 400, true);
      // Chrome can swallow an utterance queued in the same tick as cancel().
      setTimeout(() => {
        if (!done) synth.speak(u);
      }, 40);
      active = {
        stop() {
          opener.cancel();
          finish();
          synth.cancel();
        }
      };
    });
  }

  // The AI voice arrives from the server as raw 16-bit PCM at 24 kHz, streamed while the
  // quizmaster is still speaking. It is played through Web Audio, chunk by chunk, so the first
  // words play almost at once.
  const VOICE_RATE = 24000;

  function pcmToFloat(bytes) {
    const n = bytes.length >> 1;
    const out = new Float32Array(n);
    const view = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
    for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true) / 32768;
    return out;
  }

  /** Plays PCM chunks back to back. */
  function createPlayer(ctx) {
    let next = 0;
    let queued = 0;
    let ended = false;
    let stopped = false;
    let onDone = null;
    const sources = new Set();
    let pending = new Uint8Array(0);
    let startAt = -1; // context time the first chunk plays
    const check = () => {
      if (ended && queued === 0 && onDone) onDone();
    };
    function play(samples) {
      if (stopped || !samples.length) return;
      const buf = ctx.createBuffer(1, samples.length, VOICE_RATE);
      buf.getChannelData(0).set(samples);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      const now = ctx.currentTime;
      if (next < now + 0.02) next = now + 0.06; // first chunk, or we fell behind: leave a hair of room
      if (startAt < 0) startAt = next;
      src.start(next);
      next += buf.duration;
      queued++;
      sources.add(src);
      src.onended = () => {
        sources.delete(src);
        queued--;
        check();
      };
    }
    return {
      push(bytes, flush) {
        // Keep whole samples, and gather ~0.15 s before scheduling to avoid crackles.
        const joined = new Uint8Array(pending.length + bytes.length);
        joined.set(pending);
        joined.set(bytes, pending.length);
        const minBytes = flush ? 2 : VOICE_RATE * 2 * 0.15;
        if (joined.length < minBytes) {
          pending = joined;
          return;
        }
        const usable = joined.length - (joined.length % 2);
        play(pcmToFloat(joined.subarray(0, usable)));
        pending = joined.slice(usable);
      },
      end(cb) {
        if (pending.length >= 2) this.push(new Uint8Array(0), true);
        ended = true;
        onDone = cb;
        check();
      },
      get secondsLeft() {
        return Math.max(0, next - ctx.currentTime);
      },
      /** Once everything has arrived: seconds from now until `fraction` of the clip has played. */
      secondsUntil(fraction) {
        if (startAt < 0) return 0;
        return startAt + fraction * (next - startAt) - ctx.currentTime;
      },
      stop() {
        stopped = true;
        for (const src of sources) {
          try {
            src.stop();
          } catch (_) {
            /* already stopped */
          }
        }
        sources.clear();
      }
    };
  }

  async function* streamBytes(url, signal) {
    const cached = prefetched.get(url);
    if (cached) {
      prefetched.delete(url);
      const bytes = await cached;
      if (bytes) {
        yield bytes;
        return;
      }
    }
    const res = await fetch(url, { signal });
    if (!res.ok || !res.body) throw new Error('voice ' + res.status);
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value && value.length) yield value;
    }
  }

  function speakStudio(url, text, persona, opener) {
    const ctx = root.DWSfx && root.DWSfx.context();
    if (!ctx || !root.fetch) return speakDevice(text, persona, opener);
    return new Promise((resolve) => {
      const ctrl = new AbortController();
      const player = createPlayer(ctx);
      let done = false;
      let heard = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(watch);
        resolve();
      };
      const fallback = () => {
        if (done) return;
        done = true;
        clearTimeout(watch);
        ctrl.abort();
        player.stop();
        speakDevice(text, persona, opener).then(resolve);
      };
      // Nothing after 10 s (a cold server, a dropped connection): the phone's voice takes over.
      let watch = setTimeout(fallback, 10000);
      active = {
        stop() {
          if (done) return;
          done = true;
          opener.cancel();
          clearTimeout(watch);
          ctrl.abort();
          player.stop();
          resolve();
        }
      };
      // The clip's length is known once it has all arrived (the voice streams faster than it
      // speaks), and from then on the opening moment is exact.
      const allIn = () => {
        if (!done) opener.exact(player.secondsUntil(opener.at) * 1000);
      };
      (async () => {
        try {
          for await (const bytes of streamBytes(url, ctrl.signal)) {
            if (done) return;
            if (!heard) {
              heard = true;
              clearTimeout(watch);
              watch = setTimeout(finish, estimateMs(text, 0.7) + 8000); // never hang on a stalled stream
            }
            player.push(bytes);
          }
          if (done) return;
          if (!heard) return fallback(); // an empty answer: the server couldn't voice it
          player.end(finish);
          allIn();
        } catch (_) {
          if (done) return;
          if (!heard) fallback();
          else {
            player.end(finish); // cut off part-way: finish what we have
            allIn();
          }
        }
      })();
    });
  }

  function stop() {
    if (active) active.stop();
    active = null;
    if (synth) synth.cancel();
    if (N) N.stopSpeaking();
  }

  /**
   * Speak a line. Resolves when it has finished (or was stopped). With `openAt` and `onOpen`,
   * also calls onOpen once the voice is that far through the line (see createOpener).
   */
  function speak(text, opts) {
    stop();
    const opener = createOpener(text, opts);
    return opts.studioUrl ? speakStudio(opts.studioUrl, text, opts.persona, opener) : speakDevice(text, opts.persona, opener);
  }

  /** Fetch a line ahead of time (the next question), so it plays the moment it's needed. */
  function prefetch(url) {
    if (!url || prefetched.has(url) || !root.fetch) return;
    const job = fetch(url)
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((buf) => (buf && buf.byteLength ? new Uint8Array(buf) : null))
      .catch(() => null);
    prefetched.set(url, job);
    while (prefetched.size > 4) prefetched.delete(prefetched.keys().next().value);
  }

  // ---------- listening: the phone's speech recognition ----------
  function listenDevice(opts) {
    if (N) return N.listen({ ms: opts.ms, lang: LANG, onInterim: opts.onInterim, isFiller: root.DWJudge.isOnlyFiller });
    let resolveDone;
    const done = new Promise((r) => (resolveDone = r));
    const startedAt = Date.now();
    let finished = false;
    let finalText = '';
    let finalAlts = [];
    let interim = '';
    let error = '';
    let rec = null;
    let grace = 0;

    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(deadline);
      clearTimeout(grace);
      try {
        if (rec) rec.abort();
      } catch (_) {
        /* already stopped */
      }
      resolveDone({ text: (finalText || interim).trim(), alternatives: finalAlts, error });
    };

    const deadline = setTimeout(() => {
      try {
        if (rec) rec.stop(); // ask for a final result…
      } catch (_) {
        /* ignore */
      }
      grace = setTimeout(finish, 900); // …but don't wait long for it
    }, opts.ms);

    function begin() {
      rec = new SR();
      rec.lang = LANG;
      rec.interimResults = true;
      rec.maxAlternatives = 3;
      rec.continuous = false;
      rec.onresult = (e) => {
        let now = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) {
            const t = r[0].transcript.trim();
            if (t && !root.DWJudge.isOnlyFiller(t)) {
              finalText = (finalText ? finalText + ' ' : '') + t;
              finalAlts = Array.from(r)
                .map((a) => a.transcript.trim())
                .filter(Boolean);
            }
          } else now += r[0].transcript;
        }
        if (now.trim()) interim = now.trim();
        if (opts.onInterim) opts.onInterim(finalText || interim);
        if (finalText) finish();
      };
      rec.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'audio-capture') {
          error = 'mic-blocked';
          finish();
        } else if (e.error === 'network') error = 'network';
      };
      rec.onend = () => {
        if (finished) return;
        if (finalText || error) return finish();
        // Ended on silence ("um…"): keep listening while there's time left.
        if (Date.now() - startedAt < opts.ms - 800) {
          try {
            begin();
          } catch (_) {
            finish();
          }
        } else finish();
      };
      try {
        rec.start();
      } catch (_) {
        error = 'start-failed';
        finish();
      }
    }
    begin();
    return { done, stop: finish, cancel: finish };
  }

  // ---------- listening: AI hearing (record, then transcribe on the server) ----------
  let micStream = null;

  async function ensureMic() {
    if (micStream && micStream.active) return micStream;
    micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    return micStream;
  }

  function releaseMic() {
    if (micStream) micStream.getTracks().forEach((t) => t.stop());
    micStream = null;
  }

  function listenRecord(opts) {
    let resolveDone;
    const done = new Promise((r) => (resolveDone = r));
    let finished = false;
    let cancelled = false;
    let recorder = null;
    let raf = 0;
    let ctx = null;
    let heardSpeech = false;
    const chunks = [];

    const finishWith = (text, error) => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(raf);
      if (ctx) ctx.close().catch(() => {});
      resolveDone({ text: text || '', alternatives: [], error: error || '' });
    };
    const stopRecording = () => {
      if (recorder && recorder.state === 'recording') recorder.stop();
      else finishWith('');
    };

    (async () => {
      try {
        const stream = await ensureMic();
        if (finished) return;
        const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
        const mime = types.find((t) => root.MediaRecorder.isTypeSupported && root.MediaRecorder.isTypeSupported(t)) || '';
        recorder = new root.MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size) chunks.push(e.data);
        };
        recorder.onstop = async () => {
          if (finished || cancelled) return finishWith('');
          const blob = new Blob(chunks, { type: (recorder.mimeType || mime || 'audio/webm').split(';')[0] });
          if (!heardSpeech || blob.size < 1200) return finishWith('');
          if (opts.onInterim) opts.onInterim('…');
          try {
            finishWith(await opts.transcribe(blob));
          } catch (_) {
            finishWith('', 'transcribe-failed');
          }
        };
        recorder.start(250);

        // Stop about 1.2 seconds after the speaker goes quiet.
        const AC = root.AudioContext || root.webkitAudioContext;
        ctx = new AC();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const buf = new Float32Array(analyser.fftSize);
        const t0 = Date.now();
        let floor = 0.01;
        let lastLoud = 0;
        const loop = () => {
          analyser.getFloatTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
          const rms = Math.sqrt(sum / buf.length);
          const t = Date.now();
          if (t - t0 < 300) floor = Math.max(floor, rms);
          else if (rms > Math.max(0.03, floor * 2.5)) {
            heardSpeech = true;
            lastLoud = t;
          }
          if (opts.onLevel) opts.onLevel(Math.min(1, rms * 8));
          if ((heardSpeech && t - lastLoud > 1200) || t - t0 > opts.ms) return stopRecording();
          raf = requestAnimationFrame(loop);
        };
        loop();
      } catch (_) {
        finishWith('', 'mic-blocked');
      }
    })();

    return {
      done,
      stop: stopRecording,
      cancel() {
        cancelled = true;
        if (recorder && recorder.state === 'recording') recorder.stop();
        finishWith('');
      }
    };
  }

  root.DWVoice = {
    speak,
    stop,
    prefetch,
    listenDevice,
    listenRecord,
    ensureMic,
    releaseMic,
    native: !!N,
    hasVoice: () => (N ? N.canSpeak() : !!synth && !voiceBroken),
    canRecognise: () => (N ? N.canRecognise() : !!SR),
    /** Ask for the microphone before the game, so the prompt doesn't interrupt a question. */
    requestMic: () => (N ? N.requestMic() : Promise.resolve(true)),
    canRecord: () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && root.MediaRecorder),
    unlock() {
      // Prime speech synthesis inside a user gesture (needed on some Android builds).
      if (synth) {
        const u = new SpeechSynthesisUtterance(' ');
        u.volume = 0;
        synth.speak(u);
      }
    }
  };
})(typeof self !== 'undefined' ? self : this);
