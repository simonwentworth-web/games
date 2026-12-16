'use strict';

// The bridge to the phone (src/native.js), run against stand-in plugins: the listening loop has
// to cope with every way Android's recogniser ends, and a hung voice must never stall a game.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const vm = require('vm');
const esbuild = require('esbuild');

const MODULES = {
  '@capacitor/core': 'export const Capacitor = globalThis.__fake.Capacitor; export const SystemBars = globalThis.__fake.SystemBars; export const SystemBarsStyle = { Dark: "DARK", Light: "LIGHT", Default: "DEFAULT" };',
  '@capacitor-community/text-to-speech': 'export const TextToSpeech = globalThis.__fake.TextToSpeech; export const QueueStrategy = { Flush: 0, Add: 1 };',
  '@capacitor-community/speech-recognition': 'export const SpeechRecognition = globalThis.__fake.SpeechRecognition;',
  '@capacitor-community/keep-awake': 'export const KeepAwake = globalThis.__fake.KeepAwake;',
  '@capacitor/haptics': 'export const Haptics = globalThis.__fake.Haptics;'
};

let bundled;
async function bundle() {
  if (bundled) return bundled;
  const out = await esbuild.build({
    entryPoints: [path.join(__dirname, '..', 'src', 'native.js')],
    bundle: true,
    write: false,
    format: 'iife',
    logLevel: 'silent',
    plugins: [
      {
        name: 'fakes',
        setup(b) {
          b.onResolve({ filter: /^@capacitor/ }, (a) => ({ path: a.path, namespace: 'fake' }));
          b.onLoad({ filter: /.*/, namespace: 'fake' }, (a) => ({ contents: MODULES[a.path], loader: 'js' }));
        }
      }
    ]
  });
  bundled = out.outputFiles[0].text;
  return bundled;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const plain = (v) => JSON.parse(JSON.stringify(v)); // objects from the sandbox have its own prototypes

/** Load the bridge with a scripted recogniser. Each start() takes the next outcome in `runs`. */
async function load({ native = true, runs = [], permission = 'granted', speak } = {}) {
  const calls = { start: [], stop: 0, speak: [], ttsStop: 0, awake: [], vibrate: [], bars: [] };
  const fake = {
    Capacitor: { isNativePlatform: () => native, getPlatform: () => (native ? 'android' : 'web') },
    TextToSpeech: {
      speak(opts) {
        calls.speak.push(opts);
        return speak ? speak(opts) : Promise.resolve();
      },
      stop() {
        calls.ttsStop++;
        return Promise.resolve();
      },
      addListener(name, fn) {
        calls.listeners = calls.listeners || {};
        calls.listeners[name] = fn;
        return Promise.resolve({ remove() {} });
      }
    },
    SpeechRecognition: {
      available: () => Promise.resolve({ available: true }),
      checkPermissions: () => Promise.resolve({ speechRecognition: permission }),
      requestPermissions: () => Promise.resolve({ speechRecognition: permission === 'prompt' ? 'granted' : permission }),
      start(opts) {
        calls.start.push(opts);
        const run = runs.shift() || { hang: true };
        if (run.hang) return new Promise(() => {}); // the recogniser never reports back
        return wait(run.after || 10).then(() => (run.reject ? Promise.reject(new Error(run.reject)) : { matches: run.matches }));
      },
      stop() {
        calls.stop++;
        return Promise.resolve();
      }
    },
    KeepAwake: {
      keepAwake: () => (calls.awake.push(true), Promise.resolve()),
      allowSleep: () => (calls.awake.push(false), Promise.resolve())
    },
    Haptics: { vibrate: (o) => (calls.vibrate.push(o.duration), Promise.resolve()) },
    SystemBars: { setStyle: (o) => (calls.bars.push(o.style), Promise.resolve()) }
  };
  const ctx = { __fake: fake, setTimeout, clearTimeout, console };
  ctx.window = ctx;
  vm.runInNewContext(await bundle(), ctx);
  await wait(0); // let the availability checks settle
  return { N: ctx.window.DWNative, calls };
}

const isFiller = (t) => /^(um+|uh+|er+|hmm+)$/i.test(t.trim());

test('only runs inside the app', async () => {
  const { N } = await load({ native: false });
  assert.equal(N, undefined);
});

test('hears an answer, with the alternatives, and skips past "um"', async () => {
  const { N, calls } = await load({ runs: [{ matches: ['um'] }, { matches: ['Paris', 'pairs'] }] });
  const heard = [];
  const r = plain(await N.listen({ ms: 2000, lang: 'en-GB', isFiller, onInterim: (t) => heard.push(t) }).done);
  assert.deepEqual(r, { text: 'Paris', alternatives: ['Paris', 'pairs'], error: '' });
  assert.equal(calls.start.length, 2);
  assert.equal(calls.start[0].language, 'en-GB');
  assert.equal(calls.start[0].partialResults, false);
  assert.deepEqual(heard, ['Paris']);
});

test('keeps listening after silence, then gives up at the deadline', async () => {
  const runs = Array.from({ length: 50 }, () => ({ reject: 'No match', after: 20 }));
  const { N, calls } = await load({ runs });
  const t0 = Date.now();
  const r = await N.listen({ ms: 1500, isFiller }).done;
  assert.equal(r.text, '');
  assert.equal(r.error, '');
  assert.ok(calls.start.length >= 3, 'restarted after each silence');
  assert.ok(Date.now() - t0 < 2800, 'finished soon after the deadline');
});

test('a recogniser that never answers cannot stall the game', async () => {
  const { N, calls } = await load({ runs: [{ hang: true }] });
  const t0 = Date.now();
  const r = await N.listen({ ms: 300, isFiller }).done;
  assert.equal(r.text, '');
  assert.ok(calls.stop >= 1, 'asked the recogniser for a final result');
  assert.ok(Date.now() - t0 < 2000);
});

test('a blocked microphone or no network is reported, so the game can switch to typing', async () => {
  let { N } = await load({ runs: [{ reject: 'Missing permission' }] });
  assert.equal((await N.listen({ ms: 2000, isFiller }).done).error, 'mic-blocked');
  ({ N } = await load({ runs: [{ reject: 'Network error' }] }));
  assert.equal((await N.listen({ ms: 2000, isFiller }).done).error, 'network');
  ({ N } = await load({ runs: [{ reject: 'Speech recognition service is not available.' }] }));
  assert.equal((await N.listen({ ms: 2000, isFiller }).done).error, 'start-failed');
  assert.equal(N.canRecognise(), false);
});

test('stopping early ends the listen at once, and late results are ignored', async () => {
  const { N } = await load({ runs: [{ matches: ['London'], after: 200 }] });
  const l = N.listen({ ms: 2000, isFiller });
  setTimeout(l.cancel, 30);
  const r = await l.done;
  assert.equal(r.text, '');
});

test('asks for the microphone once, and remembers a refusal', async () => {
  let { N } = await load({ permission: 'prompt' });
  assert.equal(await N.requestMic(), true);
  ({ N } = await load({ permission: 'denied' }));
  assert.equal(await N.requestMic(), false);
});

test('speaking: finishes when the voice does, survives a failure, and can be cut off', async () => {
  let { N, calls } = await load();
  assert.equal(await N.speak('Question 1.', { lang: 'en-GB', rate: 1.1, pitch: 0.9 }), true);
  assert.deepEqual([calls.speak[0].text, calls.speak[0].lang, calls.speak[0].rate, calls.speak[0].pitch], ['Question 1.', 'en-GB', 1.1, 0.9]);

  ({ N } = await load({ speak: () => Promise.reject(new Error('This language is not supported.')) }));
  assert.equal(await N.speak('Hello', {}), false);
  assert.equal(N.canSpeak(), false, 'no English voice: the game shows the text instead');

  ({ N, calls } = await load({ speak: () => new Promise(() => {}) })); // a voice that never finishes
  const pending = N.speak('A very long question', {});
  N.stopSpeaking();
  assert.equal(await pending, true);
  assert.ok(calls.ttsStop >= 1);
});

test('speaking: reports each word as the phone starts it, so the buzzers can open halfway', async () => {
  let release;
  const { N, calls } = await load({ speak: () => new Promise((r) => (release = r)) });
  const words = [];
  const pending = N.speak('Question 1. What is the capital of France?', { onWord: (i) => words.push(i) });
  calls.listeners.onRangeStart({ start: 0, end: 8, spokenWord: 'Question' });
  calls.listeners.onRangeStart({ start: 21, end: 23, spokenWord: 'is' });
  release();
  assert.equal(await pending, true);
  calls.listeners.onRangeStart({ start: 30, end: 37, spokenWord: 'capital' }); // after it finished: ignored
  assert.deepEqual(words, [0, 21]);
});

test('keep-awake and haptics go to the plugins', async () => {
  const { N, calls } = await load();
  await N.keepAwake(true);
  await N.keepAwake(false);
  N.vibrate(80);
  N.vibrate(5000);
  assert.deepEqual(calls.awake, [true, false]);
  assert.deepEqual(calls.vibrate, [80, 400]);
});

test('the system bars follow the screen: light icons on the dark board, dark ones on cream', async () => {
  const { N, calls } = await load();
  N.barStyle(true);
  N.barStyle(false);
  await wait(0);
  assert.deepEqual(plain(calls.bars), ['DARK', 'LIGHT']);
});
