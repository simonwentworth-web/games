/*
 * Duel of Wits — sound effects, synthesised with Web Audio (no audio files to download).
 */
(function (root) {
  'use strict';

  let ctx = null;
  let enabled = true;

  function audio() {
    if (!ctx) {
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  function tone(freq, start, dur, opts) {
    const c = audio();
    if (!c) return;
    const o = Object.assign({ type: 'sine', gain: 0.18, slide: 0 }, opts);
    const t0 = c.currentTime + start;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = o.type;
    osc.frequency.setValueAtTime(freq, t0);
    if (o.slide) osc.frequency.linearRampToValueAtTime(freq + o.slide, t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(o.gain, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(c.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  const SOUNDS = {
    buzz() {
      tone(220, 0, 0.32, { type: 'sawtooth', gain: 0.16 });
      tone(330, 0, 0.32, { type: 'square', gain: 0.07 });
    },
    correct() {
      [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.08, 0.22, { type: 'triangle', gain: 0.2 }));
    },
    partial() {
      tone(523, 0, 0.18, { type: 'triangle' });
      tone(659, 0.12, 0.28, { type: 'triangle' });
    },
    wrong() {
      tone(180, 0, 0.45, { type: 'sawtooth', gain: 0.14, slide: -60 });
    },
    locked() {
      tone(140, 0, 0.12, { type: 'square', gain: 0.08 });
    },
    open() {
      // The buzzers just opened: a soft, high ping that sits under the quizmaster's voice.
      tone(1319, 0, 0.09, { type: 'sine', gain: 0.06 });
      tone(1760, 0.07, 0.14, { type: 'sine', gain: 0.05 });
    },
    tick() {
      tone(1200, 0, 0.04, { type: 'square', gain: 0.05 });
    },
    win() {
      [523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.12, 0.3, { type: 'triangle', gain: 0.18 }));
    }
  };

  root.DWSfx = {
    unlock() {
      audio();
    },
    /** The shared Web Audio context (the quizmaster's AI voice plays through it too). */
    context: audio,
    play(name) {
      if (!enabled || !SOUNDS[name]) return;
      try {
        SOUNDS[name]();
      } catch (_) {
        /* sound is a nice-to-have */
      }
    },
    setEnabled(on) {
      enabled = !!on;
    },
    vibrate(pattern) {
      if (root.DWNative) root.DWNative.vibrate(Array.isArray(pattern) ? pattern[0] : pattern);
      else if (navigator.vibrate) navigator.vibrate(pattern);
    }
  };
})(typeof self !== 'undefined' ? self : this);
