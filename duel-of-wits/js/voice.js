/*
 * Duel of Wits — the quizmaster's voice and ears.
 *
 * Speaking: the phone's built-in voice (speechSynthesis), or a studio voice streamed from the
 * server as MP3 (premium), falling back to the built-in voice if that fails.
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
  const prefetched = new Map(); // url -> HTMLAudioElement

  function estimateMs(text, rate) {
    const words = String(text).split(/\s+/).filter(Boolean).length;
    return 700 + (words * 400) / (rate || 1);
  }

  function speakDevice(text, persona) {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(watch);
        resolve();
      };
      const watch = setTimeout(finish, estimateMs(text, persona.device.rate) + 4000);
      if (N && N.canSpeak()) {
        N.speak(text, { lang: LANG, pitch: persona.device.pitch, rate: persona.device.rate }).then((ok) => {
          if (ok || done) return finish();
          // The phone couldn't say it: give the players time to read it instead.
          clearTimeout(watch);
          setTimeout(finish, estimateMs(text, 1));
        });
        active = {
          stop() {
            finish();
            N.stopSpeaking();
          }
        };
        return;
      }
      if (!synth) {
        // No voice on this device: give the players time to read instead.
        clearTimeout(watch);
        const t = setTimeout(finish, estimateMs(text, 1));
        active = { stop: () => { clearTimeout(t); finish(); } };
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
      u.onend = finish;
      u.onerror = finish;
      synth.cancel();
      // Chrome can swallow an utterance queued in the same tick as cancel().
      setTimeout(() => {
        if (!done) synth.speak(u);
      }, 40);
      active = {
        stop() {
          finish();
          synth.cancel();
        }
      };
    });
  }

  function speakStudio(url, text, persona) {
    return new Promise((resolve) => {
      const audio = prefetched.get(url) || new Audio(url);
      prefetched.delete(url);
      let done = false;
      let watch = setTimeout(() => fallback(), 9000); // nothing playing after 9s: give up on it
      const cleanup = () => {
        clearTimeout(watch);
        audio.onended = audio.onerror = audio.onplaying = null;
      };
      const finish = () => {
        if (done) return;
        done = true;
        cleanup();
        resolve();
      };
      const fallback = () => {
        if (done) return;
        done = true;
        cleanup();
        audio.pause();
        speakDevice(text, persona).then(resolve);
      };
      audio.onended = finish;
      audio.onerror = fallback;
      audio.onplaying = () => {
        clearTimeout(watch);
        const left = isFinite(audio.duration) ? (audio.duration - audio.currentTime) * 1000 : estimateMs(text, 1);
        watch = setTimeout(finish, left + 3000);
      };
      const played = audio.play();
      if (played && played.catch) played.catch(fallback);
      active = {
        stop() {
          if (done) return;
          done = true;
          cleanup();
          audio.pause();
          resolve();
        }
      };
    });
  }

  function stop() {
    if (active) active.stop();
    active = null;
    if (synth) synth.cancel();
    if (N) N.stopSpeaking();
  }

  /** Speak a line. Resolves when it has finished (or was stopped). */
  function speak(text, opts) {
    stop();
    return opts.studioUrl ? speakStudio(opts.studioUrl, text, opts.persona) : speakDevice(text, opts.persona);
  }

  function prefetch(url) {
    if (!url || prefetched.has(url)) return;
    const audio = new Audio();
    audio.preload = 'auto';
    audio.src = url;
    prefetched.set(url, audio);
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
    hasVoice: () => (N ? N.canSpeak() : !!synth),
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
