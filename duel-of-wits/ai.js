/*
 * Duel of Wits — the OpenAI layer (server only).
 *
 *   writeQuestions  one batch of questions for a plan of topic/difficulty slots
 *   checkQuestions  a second, fact-checking pass that rejects shaky questions
 *   judge           rules on a spoken answer and writes the quizmaster's reaction
 *   speech          the quizmaster's studio voice (streamed MP3)
 *   transcribe      AI hearing: turns a recorded answer into text
 *
 * Text calls use the Responses API with a strict JSON schema. Every model is configurable, and
 * `fetch` is injectable so the tests can run without a key or a network.
 */
'use strict';

const D = require('./js/data.js');

const LEVEL_WORDS = { 1: 'easy', 2: 'medium', 3: 'hard', 4: 'brainbox' };

const QUESTION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['topic_ok', 'refusal', 'intro', 'questions'],
  properties: {
    topic_ok: { type: 'boolean' },
    refusal: { type: 'string' },
    intro: { type: 'string' },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['topic', 'level', 'question', 'answer', 'accept', 'partial', 'fact'],
        properties: {
          topic: { type: 'string' },
          level: { type: 'integer' },
          question: { type: 'string' },
          answer: { type: 'string' },
          accept: { type: 'array', items: { type: 'string' } },
          partial: { type: 'array', items: { type: 'string' } },
          fact: { type: 'string' }
        }
      }
    }
  }
};

const CHECK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['results'],
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['index', 'ok', 'issue', 'remove'],
        properties: {
          index: { type: 'integer' },
          ok: { type: 'boolean' },
          issue: { type: 'string' },
          remove: { type: 'array', items: { type: 'string' } }
        }
      }
    }
  }
};

const JUDGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'line'],
  properties: {
    verdict: { type: 'string', enum: ['correct', 'partial', 'incorrect'] },
    line: { type: 'string' }
  }
};

const TONE = {
  kids: 'The players are children: be warm and encouraging, especially when they are wrong. Gentle teasing at most.',
  family: 'Children may be playing: keep it kind and family-friendly.',
  adults: 'You may tease in character, but keep it good-natured.'
};

const clip = (s, n) => D.cleanText(s, n);
const list = (arr, max, len) => (Array.isArray(arr) ? arr : []).map((x) => clip(x, len)).filter(Boolean).slice(0, max);

function extractText(json) {
  if (json && typeof json.output_text === 'string') return json.output_text;
  for (const item of (json && json.output) || []) {
    for (const part of item.content || []) {
      if ((part.type === 'output_text' || part.type === 'text') && typeof part.text === 'string') return part.text;
      if (part.type === 'refusal') throw new Error('The model refused: ' + String(part.refusal).slice(0, 120));
    }
  }
  throw new Error('No text in the model response');
}

function parseJson(text) {
  const trimmed = String(text).trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  return JSON.parse(trimmed);
}

function createAI(options) {
  const opts = Object.assign(
    {
      apiKey: '',
      baseUrl: 'https://api.openai.com/v1',
      questionModel: 'gpt-5.4-mini',
      judgeModel: 'gpt-6-luna',
      ttsModel: 'gpt-4o-mini-tts',
      transcribeModel: 'gpt-transcribe',
      reasoningEffort: 'low',
      fetch: globalThis.fetch
    },
    options
  );
  const base = opts.baseUrl.replace(/\/+$/, '');
  const auth = { Authorization: `Bearer ${opts.apiKey}` };

  async function respond({ model, instructions, input, schema, name, maxTokens }) {
    const body = {
      model,
      instructions,
      input,
      text: { format: { type: 'json_schema', name, schema, strict: true } },
      max_output_tokens: maxTokens
    };
    if (opts.reasoningEffort) body.reasoning = { effort: opts.reasoningEffort };
    let res = await post(body);
    if (!res.ok && res.status === 400 && body.reasoning) {
      const detail = await res.text();
      if (!/reasoning/i.test(detail)) throw new Error(`OpenAI responded 400: ${detail.slice(0, 300)}`);
      delete body.reasoning; // this model takes no reasoning setting
      res = await post(body);
    }
    if (!res.ok) throw new Error(`OpenAI responded ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return parseJson(extractText(await res.json()));
  }

  function post(body) {
    return opts.fetch(`${base}/responses`, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, auth),
      body: JSON.stringify(body)
    });
  }

  // ---------- questions ----------

  function questionBrief(settings) {
    const audience = D.getAudience(settings.audience);
    return [
      'You write questions for "Duel of Wits", a spoken buzzer quiz. A quizmaster reads each question aloud, two teams race to buzz in, and they answer out loud. Speech recognition turns the spoken answer into text.',
      '',
      'Every question must:',
      '- have exactly one correct answer that can be said in a few words (a name, place, number, word or short phrase);',
      '- read naturally aloud in under 25 words: no multiple choice, no lists, nothing visual, no spelling out letters, no symbols that are hard to say;',
      '- be about a well-established fact that will not change (no current champions, record holders, office holders, prices or populations);',
      '- not give its answer away, and be different from every other question;',
      `- suit ${audience.prompt}.`,
      '',
      'Levels: 1 easy (almost every player knows it), 2 medium (a typical player should know it), 3 hard (a keen quizzer knows it), 4 brainbox (experts only). Judge the level relative to the players.',
      '"accept": other ways of saying the full answer that deserve full credit (alternative names or spellings, the surname alone when that is unambiguous, digits for numbers, likely mishearings of unusual words). At most 6.',
      '"partial": answers that deserve half credit because they are right but incomplete or too vague ("whale" for "blue whale"). Often empty. Never list wrong answers.',
      '"fact": one short, surprising follow-up sentence about the answer, or "".',
      'Topics marked (custom) were typed in by the players. If any custom topic is unsuitable for these players or not something a quiz can fairly cover (harmful, hateful, sexual, or about a private person), set topic_ok to false, give a short reason in "refusal" and return no questions. Otherwise topic_ok is true and refusal is "".'
    ].join('\n');
  }

  async function writeQuestions({ settings, slots, spares, avoid, withIntro }) {
    const persona = D.getPersonality(settings.personality);
    const plan = slots.map((s, i) => `${i + 1}. ${s.topic.name}${s.topic.custom ? ' (custom)' : ` (${s.topic.hint})`}: level ${s.level} ${LEVEL_WORDS[s.level]}`);
    const spareTopics = Array.from(new Set(slots.map((s) => s.topic.name))).join(', ');
    const spareLevel = slots[slots.length - 1].level;
    const input = [
      `Write ${slots.length} questions, in this order:`,
      ...plan,
      spares ? `Then write ${spares} spare questions on any of these topics (${spareTopics}) at level ${spareLevel}, in case some are rejected.` : '',
      avoid.length ? `Do not use any of these recent answers: ${avoid.join('; ')}.` : '',
      withIntro
        ? `"intro": the quizmaster's opening line, under 35 words, welcoming the teams "${settings.teams[0]}" and "${settings.teams[1]}" to Duel of Wits, spoken by ${persona.style}. ${TONE[settings.audience]} Plain text, no emoji.`
        : '"intro": "".',
      'Set each question\'s "level" to its planned level and "topic" to its topic name.'
    ]
      .filter(Boolean)
      .join('\n');
    const out = await respond({
      model: opts.questionModel,
      instructions: questionBrief(settings),
      input,
      schema: QUESTION_SCHEMA,
      name: 'quiz_questions',
      maxTokens: 9000
    });
    return {
      topicOk: out.topic_ok !== false,
      refusal: clip(out.refusal, 200),
      intro: clip(out.intro, 300),
      questions: (out.questions || [])
        .map((q) => ({
          topic: clip(q.topic, 40),
          level: Math.min(4, Math.max(1, Math.round(Number(q.level)) || spareLevel)),
          q: clip(q.question, 300),
          answer: clip(q.answer, 80),
          accept: list(q.accept, 8, 80),
          partial: list(q.partial, 6, 80),
          fact: clip(q.fact, 240)
        }))
        .filter((q) => q.q && q.answer)
    };
  }

  async function checkQuestions(questions, settings) {
    if (!questions.length) return [];
    const audience = D.getAudience(settings.audience);
    const out = await respond({
      model: opts.questionModel,
      instructions: [
        'You are a meticulous quiz fact-checker for a spoken buzzer quiz.',
        `For each question set ok to true only if: the stated answer is definitely correct; the question has only one defensible answer; it does not give the answer away; and it suits ${audience.prompt}.`,
        'If the answer is right but an entry in "accept" or "partial" is wrong, keep ok true and list those entries in "remove".',
        'Explain any problem in "issue" (or ""). Return one result per question, using its index.'
      ].join('\n'),
      input: questions
        .map((q, i) => `#${i} ${q.q}\nAnswer: ${q.answer}\nAccept: ${q.accept.join('; ') || '-'}\nHalf credit: ${q.partial.join('; ') || '-'}`)
        .join('\n\n'),
      schema: CHECK_SCHEMA,
      name: 'fact_check',
      maxTokens: 6000
    });
    const verdicts = new Map((out.results || []).map((r) => [Number(r.index), r]));
    return questions.map((q, i) => {
      const r = verdicts.get(i);
      if (!r || !r.ok) return null; // unchecked counts as rejected
      const remove = new Set(list(r.remove, 20, 80).map((x) => x.toLowerCase()));
      return Object.assign({}, q, {
        accept: q.accept.filter((a) => !remove.has(a.toLowerCase())),
        partial: q.partial.filter((a) => !remove.has(a.toLowerCase()))
      });
    });
  }

  // ---------- judging ----------

  async function judge({ question, transcript, alternatives, canSteal, teamName, otherName, settings }) {
    const persona = D.getPersonality(settings.personality);
    const audience = D.getAudience(settings.audience) || D.getAudience('family');
    const instructions = [
      `You are ${persona.style}, hosting "Duel of Wits", a spoken buzzer quiz for ${audience.prompt}.`,
      'A team buzzed in and answered out loud. Speech recognition turned the answer into text and can mishear words: treat anything that sounds like the right answer as the right answer (homophones, misspellings, odd word breaks), but never accept a genuinely different answer.',
      '',
      'verdict:',
      '- "correct": the answer clearly identifies the right answer (any accepted form or an equivalent).',
      '- "partial": on the right lines but incomplete or too vague, as in the half-credit list, or so close that a fair host would give half a point. Use sparingly.',
      '- "incorrect": wrong, a different answer, several different guesses, or no real answer.',
      '',
      'line: ONE short spoken reaction, at most 25 words, fully in character. Address the answering team by name.',
      '- correct: celebrate briefly.',
      '- partial: say it is half a point and give the full answer.',
      canSteal
        ? `- incorrect: do NOT reveal the answer; invite ${otherName} to buzz in and steal.`
        : '- incorrect: reveal the right answer.',
      `${TONE[settings.audience] || TONE.family} Never mock anyone's appearance, identity, accent or intelligence, never swear, nothing adult. Plain text only: no emoji, no stage directions.`
    ].join('\n');
    const input = [
      `Question: ${question.q}`,
      `Right answer: ${question.answer}`,
      `Also full credit: ${question.accept.join('; ') || '-'}`,
      `Half credit: ${question.partial.join('; ') || '-'}`,
      `Answering team: ${teamName}. Other team: ${otherName}.`,
      `Speech recognition heard: "${transcript}"` + (alternatives.length ? ` (it may also have been: ${alternatives.map((a) => `"${a}"`).join(', ')})` : '')
    ].join('\n');
    const out = await respond({ model: opts.judgeModel, instructions, input, schema: JUDGE_SCHEMA, name: 'ruling', maxTokens: 1500 });
    const verdict = ['correct', 'partial', 'incorrect'].includes(out.verdict) ? out.verdict : 'incorrect';
    const line = clip(String(out.line || '').replace(/[*_#"]/g, ''), 300);
    return { verdict, line };
  }

  // ---------- voice ----------

  /** Returns the upstream fetch Response (MP3 stream). */
  async function speech({ text, personality }) {
    const persona = D.getPersonality(personality);
    const body = { model: opts.ttsModel, voice: persona.studio.voice, input: text, response_format: 'mp3' };
    if (!/^tts-1/.test(opts.ttsModel)) body.instructions = persona.studio.instructions;
    const res = await opts.fetch(`${base}/audio/speech`, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, auth),
      body: JSON.stringify(body)
    });
    if (!res.ok) throw new Error(`OpenAI speech responded ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res;
  }

  async function transcribe({ audio, mime, question }) {
    const form = new FormData();
    const ext = /mp4|aac|m4a/.test(mime) ? 'm4a' : /ogg/.test(mime) ? 'ogg' : /wav/.test(mime) ? 'wav' : 'webm';
    form.append('file', new Blob([audio], { type: mime }), `answer.${ext}`);
    form.append('model', opts.transcribeModel);
    // Context helps with names and places. The answer itself is never sent, so this can't tip
    // the transcription towards it.
    if (question) form.append('prompt', `A contestant answers a quiz question out loud. The question was: ${question}`);
    const res = await opts.fetch(`${base}/audio/transcriptions`, { method: 'POST', headers: auth, body: form });
    if (!res.ok) throw new Error(`OpenAI transcription responded ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const json = await res.json();
    return clip(json.text, 300);
  }

  return { writeQuestions, checkQuestions, judge, speech, transcribe, models: { question: opts.questionModel, judge: opts.judgeModel, tts: opts.ttsModel, transcribe: opts.transcribeModel } };
}

module.exports = { createAI, extractText, parseJson };
