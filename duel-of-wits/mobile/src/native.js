/*
 * Duel of Wits — the Android app's bridge to the phone.
 *
 * Android's WebView has no working Web Speech API, so in the app the quizmaster speaks with the
 * phone's own text-to-speech engine and listens with its speech recogniser, through Capacitor
 * plugins. This file is bundled by scripts/build-www.js and sets window.DWNative, which
 * js/voice.js and js/app.js use when it is there. In a plain browser it does nothing.
 */
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { TextToSpeech, QueueStrategy } from '@capacitor-community/text-to-speech';
import { SpeechRecognition } from '@capacitor-community/speech-recognition';
import { KeepAwake } from '@capacitor-community/keep-awake';
import { Haptics } from '@capacitor/haptics';

const errorText = (err) => String((err && (err.message || err.errorMessage)) || err || '');

function createNative() {
  const state = { recognition: true, tts: true, micGranted: null };

  // Check what this phone can do; until the answers come back, assume the usual.
  SpeechRecognition.available()
    .then((r) => (state.recognition = !!(r && r.available)))
    .catch(() => (state.recognition = false));
  SpeechRecognition.checkPermissions()
    .then((p) => (state.micGranted = p.speechRecognition === 'granted' ? true : p.speechRecognition === 'denied' ? false : null))
    .catch(() => {});

  // ---------- speaking ----------
  let speaking = null;

  // Android reports each word as it starts to say it: that's how the game knows when the
  // quizmaster is halfway through a question, and the buzzers can open.
  try {
    Promise.resolve(
      TextToSpeech.addListener('onRangeStart', (info) => {
        if (speaking && speaking.onWord && info && typeof info.start === 'number') speaking.onWord(info.start);
      })
    ).catch(() => {});
  } catch (_) {
    /* an older plugin without word events: the game estimates instead */
  }

  /**
   * Speak a line with the phone's voice. Resolves when it has finished, failed or was stopped.
   * `opts.onWord(index)` is called as each word starts, where the phone reports them.
   */
  function speak(text, opts) {
    stopSpeaking();
    return new Promise((resolve) => {
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        if (speaking && speaking.finish === finish) speaking = null;
        resolve(ok);
      };
      speaking = { finish, onWord: opts.onWord || null };
      TextToSpeech.speak({
        text,
        lang: opts.lang || 'en-GB',
        rate: opts.rate || 1,
        pitch: opts.pitch || 1,
        volume: 1,
        queueStrategy: QueueStrategy.Flush
      }).then(
        () => finish(true),
        (err) => {
          // No voice data for English, or no engine at all: say so once, then read on screen.
          if (/not supported|unsupported/i.test(errorText(err))) state.tts = false;
          finish(false);
        }
      );
    });
  }

  function stopSpeaking() {
    if (speaking) speaking.finish(true);
    speaking = null;
    TextToSpeech.stop().catch(() => {});
  }

  // ---------- listening ----------
  async function requestMic() {
    try {
      let p = await SpeechRecognition.checkPermissions();
      if (p.speechRecognition !== 'granted') p = await SpeechRecognition.requestPermissions();
      state.micGranted = p.speechRecognition === 'granted';
    } catch (_) {
      state.micGranted = false;
    }
    return state.micGranted;
  }

  /**
   * Listen for one answer. Same contract as DWVoice.listenDevice:
   * returns { done: Promise<{text, alternatives, error}>, stop(), cancel() }.
   *
   * Each recogniser run ends on its own when the speaker stops; if it ended on silence or "um",
   * start another while the answer window is still open. At the deadline, ask for a final result
   * and wait briefly for it.
   */
  function listen(opts) {
    let resolveDone;
    const done = new Promise((r) => (resolveDone = r));
    const startedAt = Date.now();
    const isFiller = opts.isFiller || (() => false);
    let finished = false;
    let attempt = 0;
    let error = '';
    let best = null;
    let grace = 0;
    let retryTimer = 0;

    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(deadline);
      clearTimeout(grace);
      clearTimeout(retryTimer);
      SpeechRecognition.stop().catch(() => {});
      resolveDone({ text: best ? best.text : '', alternatives: best ? best.alternatives : [], error });
    };

    const deadline = setTimeout(() => {
      SpeechRecognition.stop().catch(() => {}); // ask for a final result…
      grace = setTimeout(finish, 1200); // …but don't wait long for it
    }, opts.ms);

    const timeLeft = () => opts.ms - (Date.now() - startedAt);
    const again = (delay) => {
      if (finished) return;
      if (timeLeft() < 900) return finish();
      retryTimer = setTimeout(begin, delay);
    };

    function begin() {
      if (finished) return;
      const mine = ++attempt;
      SpeechRecognition.start({ language: opts.lang || 'en-GB', maxResults: 3, partialResults: false, popup: false }).then(
        (res) => {
          if (finished || mine !== attempt) return;
          const alternatives = ((res && res.matches) || []).map((s) => String(s).trim()).filter(Boolean);
          if (alternatives.length && !isFiller(alternatives[0])) {
            best = { text: alternatives[0], alternatives };
            if (opts.onInterim) opts.onInterim(best.text);
            return finish();
          }
          again(80);
        },
        (err) => {
          if (finished || mine !== attempt) return;
          const msg = errorText(err);
          if (/permission/i.test(msg)) {
            error = 'mic-blocked';
            state.micGranted = false;
            return finish();
          }
          if (/not available/i.test(msg)) {
            error = 'start-failed';
            state.recognition = false;
            return finish();
          }
          if (/^network/i.test(msg)) {
            error = 'network';
            return finish();
          }
          // "No match", "No speech input", "busy", "Client side error": try again if there's time.
          again(/busy/i.test(msg) ? 300 : 80);
        }
      );
    }

    begin();
    return { done, stop: finish, cancel: finish };
  }

  return {
    platform: Capacitor.getPlatform(),
    canSpeak: () => state.tts,
    canRecognise: () => state.recognition,
    speak,
    stopSpeaking,
    requestMic,
    listen,
    keepAwake(on) {
      return (on ? KeepAwake.keepAwake() : KeepAwake.allowSleep()).catch(() => {});
    },
    vibrate(ms) {
      Haptics.vibrate({ duration: Math.max(20, Math.min(400, ms || 60)) }).catch(() => {});
    },
    /** Status and navigation bar icons: light ones on a dark screen (`dark`), dark ones on cream. */
    barStyle(dark) {
      if (!SystemBars) return;
      Promise.resolve()
        .then(() => SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }))
        .catch(() => {});
    }
  };
}

if (Capacitor.isNativePlatform()) window.DWNative = createNative();
