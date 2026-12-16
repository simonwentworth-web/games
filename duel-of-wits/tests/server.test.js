'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createServer } = require('../server.js');
const { startWsServer } = require('./helpers/ws-server.js');

const quiet = { error() {}, warn() {}, log() {} };

async function withServer(options, fn) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duel-'));
  const server = createServer(Object.assign({ apiKey: '', dataDir, secret: 'test-secret-test-secret-test-secret', log: quiet }, options));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base, dataDir, server);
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
        questions.push({ topic: 'Science', level: 2, lead: i % 2 ? 'Here comes a *tricky* one!' : '', question: `Question ${calls.length}-${i}${shaky ? ' SHAKY' : ''}?`, answer: `Answer ${calls.length}-${i}`, accept: ['alt', 'wrong alt'], partial: [], fact: '' });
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
    for (const p of ['/server.js', '/ai.js', '/entitlements.js', '/accounts.js', '/data/accounts.json', '/package.json', '/tests/server.test.js', '/js/../server.js', '/%2e%2e/%2e%2e/etc/passwd', '/.git/config', '/data/secret.key']) {
      assert.equal((await fetch(base + p)).status, 404, p);
    }
  });
});

test('without a key: built-in questions, no AI endpoints', async () => {
  await withServer({}, async (base) => {
    assert.deepEqual(await (await fetch(`${base}/api/config`)).json(), { ai: false, studioVoice: false, aiHearing: false, unlock: false, admin: false, models: null });
    const res = await post(`${base}/api/questions`, { settings: { count: 8, topics: ['science', 'history'], personality: 'frost', difficulty: 'expert' } });
    assert.equal(res.status, 200);
    const out = await res.json();
    assert.equal(out.source, 'bank');
    assert.equal(out.questions.length, 8);
    assert.ok(out.questions.every((q) => q.sig && q.q && q.answer));
    // Premium choices are downgraded for a free player.
    assert.equal(out.settings.personality, 'max');
    assert.equal(out.settings.difficulty, 'hard');
    assert.deepEqual(out.downgraded.sort(), ['difficulty', 'quizmaster', 'studio voice']);
    assert.equal(out.voice, 'none');
    assert.equal(out.ticket, '');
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
    assert.deepEqual(await (await fetch(`${base}/api/entitlement`, { headers: pass })).json(), { premium: true, kind: 'code' });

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
    // The quizmaster's in-character lead-ins come through, cleaned of markup.
    assert.ok(out.questions.some((q) => q.lead === 'Here comes a tricky one!'));
    assert.ok(out.ticket, 'a game ticket for the AI voice');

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

// A fake OpenAI Realtime API: reads back whatever it's given, as PCM, with a transcript. A line
// containing "STRAY" gets the model chatting instead of reading, as a conversational model might.
async function fakeRealtime(behaviour = {}) {
  const sessions = [];
  const srv = await startWsServer((conn, req) => {
    const session = { url: req.url, auth: req.headers.authorization, events: [] };
    sessions.push(session);
    conn.onMessage = (msg) => {
      session.events.push(msg);
      if (behaviour.fail) return conn.send({ type: 'error', error: { message: 'Incorrect API key provided' } });
      if (msg.type === 'session.update') {
        session.voice = msg.session.audio.output.voice;
        session.instructions = msg.session.instructions;
        conn.send({ type: 'session.updated', session: msg.session });
      }
      if (msg.type === 'conversation.item.create') session.text = msg.item.content[0].text.split('\n').slice(1).join('\n');
      if (msg.type === 'response.create') {
        const said = session.text.includes('STRAY') ? session.text + ' Ooh, I know this one! The answer is Paris, of course, everybody knows that.' : session.text;
        const pcm = Buffer.alloc(4800, 7); // 0.1 s of "audio"
        for (let i = 0; i < 3; i++) conn.send({ type: 'response.output_audio.delta', delta: pcm.toString('base64') });
        conn.send({ type: 'response.output_audio_transcript.done', transcript: said });
        conn.send({ type: 'response.done', response: { status: 'completed' } });
      }
    };
  });
  return { sessions, baseUrl: srv.url + '/v1', close: () => (srv.server.closeAllConnections(), srv.close()) };
}

test('AI voices: game tickets, a distinct voice per quizmaster, streamed audio, questions read as written', async () => {
  const rt = await fakeRealtime();
  const calls = [];
  try {
    await withServer({ apiKey: 'sk-test', baseUrl: rt.baseUrl, fetch: fakeOpenAI(calls) }, async (base) => {
      assert.equal((await (await fetch(`${base}/api/config`)).json()).studioVoice, true);
      // No game, no voice: it isn't a free text-to-speech service.
      assert.equal((await fetch(`${base}/api/tts?text=Hello`)).status, 403);
      assert.equal((await fetch(`${base}/api/tts?t=forged.ticket&text=Hello`)).status, 403);

      // A free game is read by the phone: the AI voice is premium...
      const free = await (await post(`${base}/api/questions`, { settings: { count: 5, personality: 'hoot' } })).json();
      assert.deepEqual([free.voice, free.ticket, free.settings.voice], ['none', '', 'device']);
      // ...but every phone gets one free game with it.
      const game = await (await post(`${base}/api/questions`, { settings: { count: 5, personality: 'hoot' }, trial: true, install: 'install-0123456789abcdef' })).json();
      assert.equal(game.voice, 'trial');
      assert.equal(game.settings.voice, 'studio');
      assert.ok(game.ticket);
      const line = (text, extra = '') => fetch(`${base}/api/tts?t=${encodeURIComponent(game.ticket)}&text=${encodeURIComponent(text)}${extra}`);

      const res = await line('Hoo-hoo! Correct, Berry Team!', '&p=blaze');
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-audio-format'), 'pcm16le; rate=24000; channels=1');
      assert.equal((await res.arrayBuffer()).byteLength, 3 * 4800);
      const s1 = rt.sessions.at(-1);
      assert.equal(s1.auth, 'Bearer sk-test');
      assert.match(s1.url, /^\/v1\/realtime\?model=gpt-realtime-2\.1-mini$/);
      assert.equal(s1.voice, 'ballad', "the game's quizmaster, not the one asked for");
      assert.match(s1.instructions, /owl/);
      assert.match(s1.instructions, /word for word/);
      assert.equal(s1.text, 'Hoo-hoo! Correct, Berry Team!');

      // The same line again (a prefetch, then the play) is made once.
      const before = rt.sessions.length;
      const [a, b] = await Promise.all([line('Question 2. What is the largest planet?', '&k=q'), line('Question 2. What is the largest planet?', '&k=q')]);
      assert.deepEqual([a.status, b.status], [200, 200]);
      assert.equal((await a.arrayBuffer()).byteLength, (await b.arrayBuffer()).byteLength);
      assert.equal(rt.sessions.length, before + 1);
      await (await line('Question 2. What is the largest planet?', '&k=q')).arrayBuffer();
      assert.equal(rt.sessions.length, before + 1, 'cached');

      // A question the voice won't read as written (it starts answering it) is never played.
      const strayed = await line('Question 3. STRAY What is the capital of France?', '&k=q');
      assert.equal(strayed.status, 502);
      assert.equal(rt.sessions.length, before + 3, 'one retry, then the phone voice takes over');
      // Outside questions a slip doesn't matter so much, so it streams straight away.
      assert.equal((await line('STRAY Well played!')).status, 200);

      // The setup screen's sample needs no game.
      const sample = await fetch(`${base}/api/tts?p=frost&sample=1`);
      assert.equal(sample.status, 200);
      await sample.arrayBuffer();
      assert.equal(rt.sessions.at(-1).voice, 'sage');
      assert.match(rt.sessions.at(-1).text, /Berry Team/);
    });
  } finally {
    await rt.close();
  }
});

test('the AI voice trial: one game per phone, a few a day per connection; premium always has the voice', async () => {
  const rt = await fakeRealtime();
  try {
    await withServer({ apiKey: 'sk-test', baseUrl: rt.baseUrl, fetch: fakeOpenAI([]), unlockCode: 'code', trialsPerIpPerDay: 2, limits: { questions: 20, judge: 40, tts: 90, sample: 12, transcribe: 30, unlock: 5, report: 10 } }, async (base, dataDir) => {
      const game = (body, headers) => post(`${base}/api/questions`, Object.assign({ settings: { count: 3 } }, body), headers).then((r) => r.json());

      // Asking for the trial with the phone's voice chosen doesn't use it up.
      const quiet = await game({ settings: { count: 3, voice: 'device' }, trial: true, install: 'phone-aaaaaaaaaaaaaaaa' });
      assert.deepEqual([quiet.voice, quiet.trialRefused], ['none', undefined]);

      const first = await game({ trial: true, install: 'phone-aaaaaaaaaaaaaaaa' });
      assert.equal(first.voice, 'trial');
      assert.ok(first.ticket);
      const again = await game({ trial: true, install: 'phone-aaaaaaaaaaaaaaaa' });
      assert.deepEqual([again.voice, again.trialRefused, again.ticket, again.settings.voice], ['none', 'used', '', 'device']);

      // A new install id (the app's data cleared) works a couple of times a day per connection, no more.
      assert.equal((await game({ trial: true, install: 'phone-bbbbbbbbbbbbbbbb' })).voice, 'trial');
      assert.equal((await game({ trial: true, install: 'phone-cccccccccccccccc' })).trialRefused, 'busy');
      assert.equal((await game({ trial: true, install: 'x' })).trialRefused, 'invalid');

      // The list of used trials is kept hashed, never the ids themselves.
      await new Promise((r) => setTimeout(r, 50));
      const saved = fs.readFileSync(path.join(dataDir, 'trials.json'), 'utf8');
      assert.equal(JSON.parse(saved).installs.length, 2);
      assert.doesNotMatch(saved, /phone-/);

      // Premium games always have the AI voice.
      const { token } = await (await post(`${base}/api/unlock`, { code: 'code' })).json();
      const paid = await game({ settings: { count: 3, personality: 'blaze' } }, { 'X-Duel-Pass': token });
      assert.deepEqual([paid.voice, paid.settings.voice, paid.settings.personality], ['premium', 'studio', 'blaze']);
      assert.ok(paid.ticket);
    });
  } finally {
    await rt.close();
  }
});

test('a broken voice set-up is caught at start-up and the phone voice is used', async () => {
  const rt = await fakeRealtime({ fail: true });
  const errors = [];
  try {
    await withServer({ apiKey: 'sk-bad', baseUrl: rt.baseUrl, fetch: fakeOpenAI([]), log: { error: (...a) => errors.push(a.join(' ')), log() {}, warn() {} } }, async (base, _dir, server) => {
      assert.equal(await server.checkVoice({ retryMs: 0 }), 'failed');
      assert.match(errors.join('\n'), /Voice check FAILED .*Incorrect API key/);
      assert.equal((await (await fetch(`${base}/api/config`)).json()).studioVoice, false);
      assert.equal((await fetch(`${base}/api/tts?p=max&sample=1`)).status, 404);
    });
  } finally {
    await rt.close();
  }
});

test('the AI voice model follows the voice list the Realtime API offers', () => {
  const D = require('../js/data.js');
  const REALTIME_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse', 'marin', 'cedar'];
  const voices = D.PERSONALITIES.map((p) => p.studio.voice);
  for (const v of voices) assert.ok(REALTIME_VOICES.includes(v), v);
  assert.equal(new Set(voices).size, voices.length, 'every quizmaster sounds different');
});

test('AI hearing needs a premium pass', async () => {
  const calls = [];
  await withServer({ apiKey: 'sk-test', fetch: fakeOpenAI(calls), unlockCode: 'code' }, async (base) => {
    assert.equal((await post(`${base}/api/unlock`, { code: 'nope' })).status, 403);
    const { token } = await (await post(`${base}/api/unlock`, { code: 'code' })).json();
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

test('behind a hosting proxy, rate limits count each player, not the proxy', async () => {
  const limits = { questions: 1, judge: 40, tts: 60, sample: 12, transcribe: 30, unlock: 5, report: 10 };
  await withServer({ trustProxy: true, limits }, async (base) => {
    const game = (ip) => post(`${base}/api/questions`, { settings: { count: 3 } }, { 'X-Forwarded-For': `${ip}, 10.0.0.1` });
    assert.equal((await game('203.0.113.1')).status, 200);
    assert.equal((await game('203.0.113.2')).status, 200);
    assert.equal((await game('203.0.113.1')).status, 429);
  });
  await withServer({ limits }, async (base) => {
    // Without trustProxy the header is ignored, so it can't be used to dodge the limit.
    const game = (ip) => post(`${base}/api/questions`, { settings: { count: 3 } }, { 'X-Forwarded-For': ip });
    assert.equal((await game('203.0.113.1')).status, 200);
    assert.equal((await game('203.0.113.2')).status, 429);
  });
});

test('passes are signed and expire', async () => {
  const { createEntitlements } = require('../entitlements.js');
  const e = createEntitlements('s'.repeat(40));
  const { token } = e.issuePass(1, 0);
  assert.equal(e.checkPass(token, 1000).tier, 'premium');
  assert.equal(e.checkPass(token, 2 * 86400000), null);
  assert.equal(e.checkPass(token.slice(0, -2) + 'xx', 1000), null);
  assert.equal(createEntitlements('t'.repeat(40)).checkPass(token, 1000), null);
  assert.equal(e.checkPass('garbage', 1000), null);
  // An account's pass carries whose it is, signed so it can't be changed.
  const acct = e.issuePass(365, 0, { a: 'ABC123', nm: 'Sam', x: 0 }).token;
  assert.deepEqual([e.checkPass(acct, 1000).a, e.checkPass(acct, 1000).nm], ['ABC123', 'Sam']);
  const [payload, sig] = acct.split('.');
  const forged = Buffer.from(JSON.stringify(Object.assign(JSON.parse(Buffer.from(payload, 'base64url')), { a: 'ZZZ999' }))).toString('base64url');
  assert.equal(e.checkPass(`${forged}.${sig}`, 1000), null);
});

test('the admin: signs in for Premium, hands out accounts, and can take them back', async () => {
  const pw = 'correct horse battery';
  await withServer({ adminPassword: pw }, async (base, dataDir) => {
    const cfg = await (await fetch(`${base}/api/config`)).json();
    assert.deepEqual([cfg.admin, cfg.unlock], [true, true]);

    // Signing in: wrong password refused, admin endpoints need the session.
    assert.equal((await post(`${base}/api/admin/login`, { password: 'nope' })).status, 403);
    assert.equal((await fetch(`${base}/api/admin/accounts`)).status, 401);
    const login = await (await post(`${base}/api/admin/login`, { password: pw })).json();
    assert.ok(login.admin && login.pass);
    assert.equal(login.dataLasts, true);
    const admin = { 'X-Duel-Admin': login.admin };
    // The admin's own phone has Premium.
    assert.deepEqual(await (await fetch(`${base}/api/entitlement`, { headers: { 'X-Duel-Pass': login.pass } })).json(), { premium: true, kind: 'admin' });
    // The admin's pass is not an admin session.
    assert.equal((await fetch(`${base}/api/admin/accounts`, { headers: { 'X-Duel-Admin': login.pass } })).status, 401);

    // An account for someone.
    assert.equal((await post(`${base}/api/admin/accounts`, { name: '' }, admin)).status, 400);
    const { account } = await (await post(`${base}/api/admin/accounts`, { name: 'Sam (nephew)', ends: '1y' }, admin)).json();
    assert.match(account.code, /^\w{4}-\w{4}-\w{4}-\w{4}$/);
    assert.ok(account.expires > Date.now() + 300 * 86400000);

    // Sam types the code into the Premium sheet.
    assert.equal((await post(`${base}/api/unlock`, { code: 'AAAA-BBBB-CCCC-DDDD' })).status, 403);
    const signedIn = await (await post(`${base}/api/unlock`, { code: account.code.toLowerCase() })).json();
    assert.deepEqual([signedIn.kind, signedIn.name], ['account', 'Sam (nephew)']);
    const sam = { 'X-Duel-Pass': signedIn.token };
    const ent = await (await fetch(`${base}/api/entitlement`, { headers: sam })).json();
    assert.deepEqual([ent.premium, ent.kind, ent.name, ent.expires], [true, 'account', 'Sam (nephew)', account.expires]);
    // Premium features work for Sam.
    const game = await (await post(`${base}/api/questions`, { settings: { count: 20, personality: 'frost' } }, sam)).json();
    assert.deepEqual([game.questions.length, game.settings.personality], [20, 'frost']);

    // The admin sees it in the list, renames it, and Sam's phone hears about it.
    const listed = await (await fetch(`${base}/api/admin/accounts`, { headers: admin })).json();
    assert.equal(listed.accounts.length, 1);
    assert.deepEqual([listed.accounts[0].signIns, listed.accounts[0].code], [1, account.code]);
    await post(`${base}/api/admin/accounts/update`, { id: account.id, name: 'Sam' }, admin);
    assert.equal((await (await fetch(`${base}/api/entitlement`, { headers: sam })).json()).name, 'Sam');
    assert.equal((await post(`${base}/api/admin/accounts/update`, { id: 'NOPE00', name: 'x' }, admin)).status, 404);

    // Taking it back: Sam's phone loses Premium, and the code stops working.
    assert.equal((await post(`${base}/api/admin/accounts/remove`, { id: account.id }, admin)).status, 200);
    assert.deepEqual(await (await fetch(`${base}/api/entitlement`, { headers: sam })).json(), { premium: false, reason: 'removed' });
    const again = await post(`${base}/api/unlock`, { code: account.code });
    assert.equal(again.status, 403);
    assert.match((await again.json()).error, /closed/);
    const capped = await (await post(`${base}/api/questions`, { settings: { count: 20 } }, sam)).json();
    assert.equal(capped.questions.length, 10);

    // A new code for someone whose code got out.
    const { account: b } = await (await post(`${base}/api/admin/accounts`, { name: 'Ali' }, admin)).json();
    const ali = { 'X-Duel-Pass': (await (await post(`${base}/api/unlock`, { code: b.code })).json()).token };
    const { account: b2 } = await (await post(`${base}/api/admin/accounts/new-code`, { id: b.id }, admin)).json();
    assert.notEqual(b2.code, b.code);
    assert.equal((await (await fetch(`${base}/api/entitlement`, { headers: ali })).json()).premium, false);
    assert.equal((await post(`${base}/api/unlock`, { code: b2.code })).status, 200);

    // Names stay out of the server's files except the account list, and codes aren't stored.
    await new Promise((r) => setTimeout(r, 50));
    const saved = fs.readFileSync(path.join(dataDir, 'accounts.json'), 'utf8');
    assert.ok(saved.includes('Ali') && !saved.includes(b2.code) && !saved.includes(b2.code.replace(/-/g, '')));
  });
});

test('admin sessions end when the password changes, and accounts outlive a wiped disk', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duel-'));
  const start = async (options) => {
    const server = createServer(Object.assign({ apiKey: '', dataDir, secret: 'test-secret-test-secret-test-secret', log: quiet }, options));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return { server, base: `http://127.0.0.1:${server.address().port}` };
  };
  const stop = ({ server }) => new Promise((resolve) => server.close(resolve));
  try {
    let s = await start({ adminPassword: 'first-password', dataLasts: false });
    const login = await (await post(`${s.base}/api/admin/login`, { password: 'first-password' })).json();
    assert.equal(login.dataLasts, false);
    const { account } = await (await post(`${s.base}/api/admin/accounts`, { name: 'Robin', ends: '3m' }, { 'X-Duel-Admin': login.admin })).json();
    const robin = { 'X-Duel-Pass': (await (await post(`${s.base}/api/unlock`, { code: account.code })).json()).token };
    await new Promise((r) => setTimeout(r, 50));
    await stop(s);

    // A new password and a wiped disk.
    fs.rmSync(path.join(dataDir, 'accounts.json'));
    s = await start({ adminPassword: 'second-password' });
    assert.equal((await fetch(`${s.base}/api/admin/accounts`, { headers: { 'X-Duel-Admin': login.admin } })).status, 401);
    assert.deepEqual(await (await fetch(`${s.base}/api/entitlement`, { headers: { 'X-Duel-Pass': login.pass } })).json(), { premium: false, reason: 'signed-out' });
    // Robin's phone still has Premium, and brings the account back to the admin's list.
    const ent = await (await fetch(`${s.base}/api/entitlement`, { headers: robin })).json();
    assert.deepEqual([ent.premium, ent.name, ent.expires], [true, 'Robin', account.expires]);
    const login2 = await (await post(`${s.base}/api/admin/login`, { password: 'second-password' })).json();
    const list = await (await fetch(`${s.base}/api/admin/accounts`, { headers: { 'X-Duel-Admin': login2.admin } })).json();
    assert.deepEqual(list.accounts.map((a) => [a.name, a.found]), [['Robin', true]]);
    await stop(s);

    // No admin password: no admin, but handed-out codes still work.
    s = await start({});
    assert.equal((await post(`${s.base}/api/admin/login`, { password: 'x' })).status, 404);
    assert.equal((await post(`${s.base}/api/unlock`, { code: account.code })).status, 200);
    await stop(s);

    // Too short a password turns the admin off.
    s = await start({ adminPassword: 'short' });
    assert.equal((await (await fetch(`${s.base}/api/config`)).json()).admin, false);
    await stop(s);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('admin sign-in is rate-limited', async () => {
  await withServer({ adminPassword: 'long-enough-password' }, async (base) => {
    for (let i = 0; i < 5; i++) assert.equal((await post(`${base}/api/admin/login`, { password: 'guess' + i })).status, 403);
    assert.equal((await post(`${base}/api/admin/login`, { password: 'long-enough-password' })).status, 429);
  });
});

test('passes near their end are renewed for accounts and the admin, not for unlock codes', async () => {
  const { createEntitlements } = require('../entitlements.js');
  await withServer({ adminPassword: 'long-enough-password', unlockCode: 'tester' }, async (base) => {
    const e = createEntitlements('test-secret-test-secret-test-secret');
    const login = await (await post(`${base}/api/admin/login`, { password: 'long-enough-password' })).json();
    const { account } = await (await post(`${base}/api/admin/accounts`, { name: 'Jo' }, { 'X-Duel-Admin': login.admin })).json();
    const soon = Date.now() - 350 * 86400000; // issued 350 days ago: 15 days left
    const k = e.checkPass(login.pass).k;
    const old = { admin: e.issuePass(365, soon, { adm: 1, k }).token, account: e.issuePass(365, soon, { a: account.id, nm: 'Jo', x: 0 }).token, code: e.issuePass(365, soon).token };
    for (const [kind, token] of Object.entries(old)) {
      const out = await (await fetch(`${base}/api/entitlement`, { headers: { 'X-Duel-Pass': token } })).json();
      assert.equal(out.premium, true, kind);
      if (kind === 'code') assert.equal(out.renew, undefined);
      else assert.ok(e.checkPass(out.renew).exp > Date.now() + 360 * 86400000, kind);
    }
  });
});

test('reports are saved and rate-limited', async () => {
  await withServer({ limits: { questions: 6, judge: 40, tts: 60, sample: 12, transcribe: 30, unlock: 5, report: 2 } }, async (base, dataDir) => {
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
  await withServer({ limits: { questions: 1, judge: 40, tts: 60, sample: 12, transcribe: 30, unlock: 5, report: 10 } }, async (base) => {
    assert.equal((await post(`${base}/api/questions`, { settings: {} })).status, 200);
    assert.equal((await post(`${base}/api/questions`, { settings: {} })).status, 429);
  });
});

test('the Android app can call the API across origins, other sites cannot', async () => {
  await withServer({}, async (base) => {
    const pre = await fetch(base + '/api/judge', {
      method: 'OPTIONS',
      headers: { Origin: 'https://localhost', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-duel-pass,x-duel-admin' }
    });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), 'https://localhost');
    assert.match(pre.headers.get('access-control-allow-headers'), /X-Duel-Pass, X-Duel-Admin/);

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
