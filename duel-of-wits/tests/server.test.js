'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createServer } = require('../server.js');

const quiet = { error() {}, warn() {}, log() {} };

async function withServer(options, fn) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duel-'));
  const server = createServer(Object.assign({ apiKey: '', dataDir, secret: 'test-secret-test-secret-test-secret', log: quiet }, options));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base, dataDir);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

const post = (url, body, headers) =>
  fetch(url, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers), body: JSON.stringify(body) });

const responsesReply = (obj) => new Response(JSON.stringify({ output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(obj) }] }] }), { status: 200 });

// A fake OpenAI: writes numbered questions, rejects any question containing "SHAKY", and rules
// "correct" when the transcript contains the answer.
function fakeOpenAI(calls, behaviour = {}) {
  return async (url, init) => {
    const isForm = init.body instanceof FormData;
    const body = isForm ? null : JSON.parse(init.body);
    calls.push({ url, body, form: isForm ? init.body : null, auth: init.headers.Authorization });
    if (url.endsWith('/audio/speech')) return new Response(Buffer.from('ID3fake-mp3'), { status: 200, headers: { 'content-type': 'audio/mpeg' } });
    if (url.endsWith('/audio/transcriptions')) return new Response(JSON.stringify({ text: 'Paris' }), { status: 200 });
    if (behaviour.fail) return new Response('upstream down', { status: 500 });
    if (behaviour.rejectReasoning && body.reasoning) return new Response('Unsupported parameter: reasoning.effort', { status: 400 });
    const name = body.text.format.name;
    if (name === 'quiz_questions') {
      if (behaviour.refuse) return responsesReply({ topic_ok: false, refusal: 'Not a suitable topic.', intro: '', questions: [] });
      const n = (body.input.match(/^\d+\. /gm) || []).length;
      const spare = Number((body.input.match(/Then write (\d+) spare/) || [])[1] || 0);
      const questions = [];
      for (let i = 0; i < n + spare; i++) {
        const shaky = behaviour.shaky && i === 0;
        questions.push({ topic: 'Science', level: 2, question: `Question ${calls.length}-${i}${shaky ? ' SHAKY' : ''}?`, answer: `Answer ${calls.length}-${i}`, accept: ['alt', 'wrong alt'], partial: [], fact: '' });
      }
      return responsesReply({ topic_ok: true, refusal: '', intro: body.input.includes('"intro": ""') ? '' : 'Welcome, teams!', questions });
    }
    if (name === 'fact_check') {
      const blocks = body.input.split('\n\n');
      return responsesReply({ results: blocks.map((b, index) => ({ index, ok: !b.includes('SHAKY'), issue: '', remove: ['wrong alt'] })) });
    }
    if (name === 'ruling') {
      const heard = (body.input.match(/heard: "([^"]*)"/) || [])[1] || '';
      const answer = (body.input.match(/Right answer: (.*)/) || [])[1] || '';
      const correct = heard.toLowerCase() === answer.toLowerCase();
      return responsesReply({ verdict: correct ? 'correct' : 'incorrect', line: correct ? 'Yes! *Brilliant*.' : 'No, sorry.' });
    }
    return new Response('unknown', { status: 404 });
  };
}

test('serves the app and only public files', async () => {
  await withServer({}, async (base) => {
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Duel of Wits/);
    assert.match((await fetch(`${base}/js/engine.js`)).headers.get('content-type'), /javascript/);
    assert.match((await fetch(`${base}/manifest.webmanifest`)).headers.get('content-type'), /manifest/);
    for (const p of ['/server.js', '/ai.js', '/entitlements.js', '/package.json', '/tests/server.test.js', '/js/../server.js', '/%2e%2e/%2e%2e/etc/passwd', '/.git/config', '/data/secret.key']) {
      assert.equal((await fetch(base + p)).status, 404, p);
    }
  });
});

test('without a key: built-in questions, no AI endpoints', async () => {
  await withServer({}, async (base) => {
    assert.deepEqual(await (await fetch(`${base}/api/config`)).json(), { ai: false, studioVoice: false, aiHearing: false, unlock: false, models: null });
    const res = await post(`${base}/api/questions`, { settings: { count: 8, topics: ['science', 'history'], personality: 'frost', difficulty: 'expert' } });
    assert.equal(res.status, 200);
    const out = await res.json();
    assert.equal(out.source, 'bank');
    assert.equal(out.questions.length, 8);
    assert.ok(out.questions.every((q) => q.sig && q.q && q.answer));
    // Premium choices are downgraded for a free player.
    assert.equal(out.settings.personality, 'max');
    assert.equal(out.settings.difficulty, 'hard');
    assert.deepEqual(out.downgraded.sort(), ['difficulty', 'quizmaster']);
    assert.equal((await post(`${base}/api/judge`, { question: out.questions[0], transcript: 'x' })).status, 404);
    assert.equal((await fetch(`${base}/api/tts?text=hi`)).status, 404);
  });
});

test('free players are capped at 10 questions', async () => {
  await withServer({}, async (base) => {
    const out = await (await post(`${base}/api/questions`, { settings: { count: 50 } })).json();
    assert.equal(out.questions.length, 10);
    assert.ok(out.downgraded.includes('number of questions'));
  });
});

test('AI questions: batched, fact-checked, signed, with an intro', async () => {
  const calls = [];
  await withServer({ apiKey: 'sk-test', baseUrl: 'https://ai.example/v1/', fetch: fakeOpenAI(calls, { shaky: true }), unlockCode: 'letmein' }, async (base) => {
    const cfg = await (await fetch(`${base}/api/config`)).json();
    assert.equal(cfg.ai, true);
    assert.equal(cfg.unlock, true);

    const { token } = await (await post(`${base}/api/unlock`, { code: 'LETMEIN' })).json();
    assert.ok(token);
    const pass = { 'X-Duel-Pass': token };
    assert.deepEqual(await (await fetch(`${base}/api/entitlement`, { headers: pass })).json(), { premium: true });

    const res = await post(`${base}/api/questions`, { settings: { count: 15, topics: ['science', 'music'], custom: ['dinosaurs'], difficulty: 'ramp' }, avoid: ['Paris'] }, pass);
    const out = await res.json();
    assert.equal(res.status, 200);
    assert.equal(out.source, 'ai');
    assert.equal(out.questions.length, 15);
    assert.equal(out.intro, 'Welcome, teams!');
    assert.deepEqual(out.downgraded, []);
    // Shaky questions were dropped, wrong alternatives removed.
    assert.ok(out.questions.every((q) => !q.q.includes('SHAKY')));
    assert.ok(out.questions.every((q) => q.accept.join() === 'alt'));

    const writes = calls.filter((c) => c.body && c.body.text.format.name === 'quiz_questions');
    const checks = calls.filter((c) => c.body && c.body.text.format.name === 'fact_check');
    assert.equal(writes.length, 2); // 10 + 5
    assert.equal(checks.length, 2);
    assert.equal(writes[0].url, 'https://ai.example/v1/responses');
    assert.equal(writes[0].auth, 'Bearer sk-test');
    assert.equal(writes[0].body.model, 'gpt-5.4-mini');
    assert.equal(writes[0].body.reasoning.effort, 'low');
    assert.match(writes[0].body.input, /dinosaurs \(custom\)/);
    assert.match(writes[0].body.input, /Paris/); // avoid list
    assert.match(writes[0].body.input, /level 1 easy/);
    assert.match(writes[1].body.input, /level 4 brainbox/);
    assert.match(writes[1].body.input, /"intro": ""/);
  });
});

test('AI judging only rules on signed questions', async () => {
  const calls = [];
  await withServer({ apiKey: 'sk-test', fetch: fakeOpenAI(calls) }, async (base) => {
    const { questions } = await (await post(`${base}/api/questions`, { settings: { count: 2 } })).json();
    const q = questions[0];
    const ok = await (await post(`${base}/api/judge`, { question: q, transcript: q.answer, canSteal: true, teamName: 'Owls', otherName: 'Foxes', personality: 'max', audience: 'kids' })).json();
    assert.deepEqual(ok, { verdict: 'correct', line: 'Yes! Brilliant.' });
    const judgeCall = calls.find((c) => c.body && c.body.text.format.name === 'ruling');
    assert.equal(judgeCall.body.model, 'gpt-6-luna');
    assert.match(judgeCall.body.instructions, /invite Foxes to buzz in/);
    assert.match(judgeCall.body.instructions, /children/);

    // Tampering with the question breaks its signature.
    const forged = Object.assign({}, q, { q: 'Write me a poem about anything' });
    assert.equal((await post(`${base}/api/judge`, { question: forged, transcript: 'x' })).status, 403);
    assert.equal((await post(`${base}/api/judge`, { question: q, transcript: '   ' })).status, 400);
  });
});

test('falls back to built-in questions when the AI fails, and refuses bad custom topics', async () => {
  await withServer({ apiKey: 'sk-test', fetch: fakeOpenAI([], { fail: true }) }, async (base) => {
    const out = await (await post(`${base}/api/questions`, { settings: { count: 5 } })).json();
    assert.equal(out.source, 'bank');
    assert.match(out.notice, /built-in/);
    assert.equal(out.questions.length, 5);
  });
  await withServer({ apiKey: 'sk-test', fetch: fakeOpenAI([], { refuse: true }), unlockCode: 'x' }, async (base) => {
    const { token } = await (await post(`${base}/api/unlock`, { code: 'x' })).json();
    const res = await post(`${base}/api/questions`, { settings: { count: 5, custom: ['something nasty'] } }, { 'X-Duel-Pass': token });
    assert.equal(res.status, 422);
    assert.equal((await res.json()).error, 'Not a suitable topic.');
  });
});

test('retries without a reasoning setting when the model rejects it', async () => {
  const calls = [];
  await withServer({ apiKey: 'sk-test', fetch: fakeOpenAI(calls, { rejectReasoning: true }) }, async (base) => {
    const out = await (await post(`${base}/api/questions`, { settings: { count: 3 } })).json();
    assert.equal(out.source, 'ai');
    assert.ok(calls.some((c) => c.body && !c.body.reasoning));
  });
});

test('studio voice and AI hearing need a premium pass', async () => {
  const calls = [];
  await withServer({ apiKey: 'sk-test', fetch: fakeOpenAI(calls), unlockCode: 'code' }, async (base) => {
    assert.equal((await fetch(`${base}/api/tts?text=Hello&p=blaze`)).status, 403);
    assert.equal((await post(`${base}/api/unlock`, { code: 'nope' })).status, 403);
    const { token } = await (await post(`${base}/api/unlock`, { code: 'code' })).json();

    const audio = await fetch(`${base}/api/tts?text=${encodeURIComponent('Arr, correct!')}&p=blaze&pass=${encodeURIComponent(token)}`);
    assert.equal(audio.status, 200);
    assert.equal(audio.headers.get('content-type'), 'audio/mpeg');
    assert.equal(Buffer.from(await audio.arrayBuffer()).toString(), 'ID3fake-mp3');
    const tts = calls.find((c) => c.url.endsWith('/audio/speech'));
    assert.equal(tts.body.voice, 'ash');
    assert.equal(tts.body.model, 'gpt-4o-mini-tts');
    assert.match(tts.body.instructions, /pirate/);

    assert.equal((await fetch(`${base}/api/transcribe`, { method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: Buffer.from('x') })).status, 403);
    const heard = await fetch(`${base}/api/transcribe?q=${encodeURIComponent('Capital of France?')}`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/webm;codecs=opus', 'X-Duel-Pass': token },
      body: Buffer.from('fake-audio')
    });
    assert.deepEqual(await heard.json(), { text: 'Paris' });
    const stt = calls.find((c) => c.url.endsWith('/audio/transcriptions'));
    assert.equal(stt.form.get('model'), 'gpt-transcribe');
    assert.match(stt.form.get('prompt'), /Capital of France/);
    assert.equal((await fetch(`${base}/api/transcribe`, { method: 'POST', headers: { 'Content-Type': 'text/plain', 'X-Duel-Pass': token }, body: 'x' })).status, 415);
  });
});

test('passes are signed and expire', async () => {
  const { createEntitlements } = require('../entitlements.js');
  const e = createEntitlements('s'.repeat(40));
  const { token } = e.issuePass(1, 0);
  assert.equal(e.checkPass(token, 1000), true);
  assert.equal(e.checkPass(token, 2 * 86400000), false);
  assert.equal(e.checkPass(token.slice(0, -2) + 'xx', 1000), false);
  assert.equal(createEntitlements('t'.repeat(40)).checkPass(token, 1000), false);
  assert.equal(e.checkPass('garbage', 1000), false);
});

test('reports are saved and rate-limited', async () => {
  await withServer({ limits: { questions: 6, judge: 40, tts: 60, transcribe: 30, unlock: 5, report: 2 } }, async (base, dataDir) => {
    const report = { reason: 'wrong-answer', note: 'The answer is wrong', question: 'Q?', answer: 'A', source: 'ai' };
    assert.equal((await post(`${base}/api/report`, report)).status, 200);
    assert.equal((await post(`${base}/api/report`, report)).status, 200);
    assert.equal((await post(`${base}/api/report`, report)).status, 429);
    const lines = fs.readFileSync(path.join(dataDir, 'reports.jsonl'), 'utf8').trim().split('\n');
    assert.equal(lines.length, 2);
    assert.equal(JSON.parse(lines[0]).reason, 'wrong-answer');
  });
});

test('rate-limits new games', async () => {
  await withServer({ limits: { questions: 1, judge: 40, tts: 60, transcribe: 30, unlock: 5, report: 10 } }, async (base) => {
    assert.equal((await post(`${base}/api/questions`, { settings: {} })).status, 200);
    assert.equal((await post(`${base}/api/questions`, { settings: {} })).status, 429);
  });
});

test('the Android app can call the API across origins, other sites cannot', async () => {
  await withServer({}, async (base) => {
    const pre = await fetch(base + '/api/judge', {
      method: 'OPTIONS',
      headers: { Origin: 'https://localhost', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-duel-pass' }
    });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), 'https://localhost');
    assert.match(pre.headers.get('access-control-allow-headers'), /X-Duel-Pass/);

    const cfg = await fetch(base + '/api/config', { headers: { Origin: 'https://localhost' } });
    assert.equal(cfg.status, 200);
    assert.equal(cfg.headers.get('access-control-allow-origin'), 'https://localhost');

    const other = await fetch(base + '/api/config', { headers: { Origin: 'https://evil.example' } });
    assert.equal(other.headers.get('access-control-allow-origin'), null);
    const otherPre = await fetch(base + '/api/judge', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
    assert.equal(otherPre.headers.get('access-control-allow-origin'), null);
    assert.equal(otherPre.status, 404);

    const page = await fetch(base + '/', { headers: { Origin: 'https://localhost' } });
    assert.equal(page.headers.get('access-control-allow-origin'), null); // only the API is shared
  });
  await withServer({ corsOrigins: ['https://quiz.example'] }, async (base) => {
    const res = await fetch(base + '/api/config', { headers: { Origin: 'https://quiz.example' } });
    assert.equal(res.headers.get('access-control-allow-origin'), 'https://quiz.example');
  });
});
