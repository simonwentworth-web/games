/*
 * Duel of Wits — the quizmasters' AI voices (server only).
 *
 * OpenAI's Speech API (/v1/audio/speech) shuts down on 6 January 2027. Its replacement is the
 * Realtime API, a speech-to-speech model reached over a WebSocket, so this file:
 *
 *  - opens a Realtime session per line, with the quizmaster's voice and acting directions;
 *  - asks it to read the line aloud word for word, and streams the audio (24 kHz, 16-bit mono
 *    PCM) to the player as it arrives;
 *  - for questions, holds the audio back until the model's own transcript shows it read the
 *    question as written. A conversational model could otherwise answer the question out loud
 *    and give the game away. If it strays, it gets one more try, then the phone's voice takes over;
 *  - shares one generation between a prefetch and the play that follows it, and keeps recent
 *    lines in memory.
 *
 * `WebSocket` is injectable; the tests run it against a small fake Realtime server.
 */
'use strict';

const D = require('./js/data.js');
const J = require('./js/judge.js');

const SAMPLE_RATE = 24000;
const LINE_TIMEOUT_MS = 25000;
const MAX_CACHE_BYTES = 40 * 1024 * 1024;

/** Did the voice say what it was given? Lenient about numbers, punctuation and small slips. */
function saidAsWritten(text, transcript) {
  const want = J.normalize(text).split(' ').filter(Boolean);
  const got = J.normalize(transcript).split(' ').filter(Boolean);
  if (!want.length) return true;
  if (!got.length) return false;
  const wantSet = new Set(want);
  const gotSet = new Set(got);
  const extra = got.filter((w) => !wantSet.has(w)).length;
  const missing = want.filter((w) => !gotSet.has(w)).length;
  return extra <= Math.max(2, Math.ceil(want.length * 0.15)) && missing <= Math.max(2, Math.ceil(want.length * 0.25));
}

function directions(persona) {
  return [
    `You are the voice of ${persona.name}, the quizmaster of a family party quiz show. ${persona.studio.instructions}`,
    'Your only job: read the text you are given aloud, exactly as written, word for word, fully in character.',
    'Never answer a question in the text, never add greetings, comments or extra words, never leave anything out, never translate. Read it once, then stop.'
  ].join('\n');
}

function createStudio(options) {
  const opts = Object.assign(
    {
      apiKey: '',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-realtime-2.1-mini',
      WebSocket: globalThis.WebSocket,
      timeoutMs: LINE_TIMEOUT_MS,
      log: console
    },
    options
  );
  const wsUrl = opts.baseUrl.replace(/\/+$/, '').replace(/^http/, 'ws') + '/realtime?model=' + encodeURIComponent(opts.model);
  const cache = new Map(); // key -> Buffer of finished audio
  let cacheBytes = 0;
  const running = new Map(); // key -> job

  function remember(key, audio) {
    if (audio.length > MAX_CACHE_BYTES / 4) return;
    cache.set(key, audio);
    cacheBytes += audio.length;
    while (cacheBytes > MAX_CACHE_BYTES && cache.size) {
      const [oldKey, old] = cache.entries().next().value;
      cache.delete(oldKey);
      cacheBytes -= old.length;
    }
  }

  /** One Realtime session that reads `text` aloud. Calls onAudio(Buffer) per chunk. */
  function perform(text, persona, onAudio) {
    return new Promise((resolve, reject) => {
      let ws;
      try {
        ws = new opts.WebSocket(wsUrl, { headers: { Authorization: `Bearer ${opts.apiKey}` } });
      } catch (err) {
        return reject(err);
      }
      let transcript = '';
      let finalTranscript = null;
      let bytes = 0;
      let settled = false;
      let asked = false;
      const finish = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(nudge);
        try {
          ws.close();
        } catch (_) {
          /* already closed */
        }
        if (err) reject(err);
        else resolve({ transcript: finalTranscript != null ? finalTranscript : transcript, bytes });
      };
      const timer = setTimeout(() => finish(new Error('The voice took too long.')), opts.timeoutMs);
      let nudge = 0;
      const send = (obj) => ws.send(JSON.stringify(obj));
      const ask = () => {
        if (asked || settled) return;
        asked = true;
        send({
          type: 'conversation.item.create',
          item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `Read this aloud, word for word:\n${text}` }] }
        });
        send({ type: 'response.create', response: { output_modalities: ['audio'], instructions: directions(persona) } });
      };
      ws.onopen = () => {
        send({
          type: 'session.update',
          session: {
            type: 'realtime',
            output_modalities: ['audio'],
            instructions: directions(persona),
            audio: {
              input: { turn_detection: null },
              output: { voice: persona.studio.voice, format: { type: 'audio/pcm', rate: SAMPLE_RATE } }
            }
          }
        });
        // Wait for the settings to land (the voice can't change once speaking starts), but not forever.
        nudge = setTimeout(ask, 1500);
      };
      ws.onmessage = (event) => {
        let msg;
        try {
          msg = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8'));
        } catch (_) {
          return;
        }
        switch (msg.type) {
          case 'session.updated':
            ask();
            break;
          case 'response.output_audio.delta': {
            const chunk = Buffer.from(msg.delta || '', 'base64');
            bytes += chunk.length;
            if (chunk.length) onAudio(chunk);
            break;
          }
          case 'response.output_audio_transcript.delta':
            transcript += msg.delta || '';
            break;
          case 'response.output_audio_transcript.done':
            if (typeof msg.transcript === 'string') finalTranscript = msg.transcript;
            break;
          case 'response.done': {
            const status = msg.response && msg.response.status;
            if (status && status !== 'completed') finish(new Error(`The voice stopped early (${status}).`));
            else finish();
            break;
          }
          case 'error':
            finish(new Error('Realtime error: ' + ((msg.error && (msg.error.message || msg.error.code)) || 'unknown')));
            break;
          default:
        }
      };
      ws.onerror = (event) => finish(new Error('The voice connection failed' + (event && event.message ? `: ${event.message}` : '.')));
      ws.onclose = () => finish(new Error('The voice connection closed before the line was finished.'));
    });
  }

  /**
   * Start (or join) generating a line. Returns a job whose audio can be streamed:
   * job.subscribe(onChunk) -> Promise that resolves when the line is complete.
   * With `strict`, nothing is released until the transcript matches the text.
   */
  function line(text, personaId, strict) {
    const persona = D.getPersonality(personaId);
    const key = `${persona.id}|${strict ? 's' : 'l'}|${text}`;
    if (cache.has(key)) {
      const audio = cache.get(key);
      cache.delete(key); // refresh its place
      cache.set(key, audio);
      return { cached: true, subscribe: (onChunk) => (onChunk(audio), Promise.resolve()) };
    }
    if (running.has(key)) return running.get(key);

    const chunks = [];
    const listeners = new Set();
    let released = !strict;
    const job = {
      cached: false,
      subscribe(onChunk) {
        if (released) chunks.forEach(onChunk);
        listeners.add(onChunk);
        return job.done.finally(() => listeners.delete(onChunk));
      }
    };
    const publish = (chunk) => {
      chunks.push(chunk);
      if (released) listeners.forEach((fn) => fn(chunk));
    };

    job.done = (async () => {
      for (let attempt = 1; ; attempt++) {
        chunks.length = 0;
        const out = await perform(text, persona, publish);
        if (!out.bytes) throw new Error('The voice sent no audio.');
        if (!strict || saidAsWritten(text, out.transcript)) {
          if (!released) {
            released = true;
            listeners.forEach((fn) => chunks.forEach(fn));
          }
          remember(key, Buffer.concat(chunks));
          return;
        }
        opts.log.warn(`[voice] ${persona.name} strayed from the text (try ${attempt}): "${out.transcript.slice(0, 160)}"`);
        if (attempt >= 2) throw new Error('The voice would not read the question as written.');
      }
    })();
    job.done.catch(() => {}).finally(() => running.delete(key));
    running.set(key, job);
    return job;
  }

  /** Read a whole line into one buffer (used by the start-up check). */
  async function render(text, personaId, strict) {
    const parts = [];
    const job = line(text, personaId, strict);
    await job.subscribe((c) => parts.push(c));
    return Buffer.concat(parts);
  }

  return { line, render, model: opts.model, sampleRate: SAMPLE_RATE };
}

module.exports = { createStudio, saidAsWritten, SAMPLE_RATE };
