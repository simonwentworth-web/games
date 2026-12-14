# Duel of Wits

One phone. Two teams. One AI quizmaster.

Lay the phone flat between two players or teams. Each half of the screen is one team's buzzer;
the half at the far end is turned round so that team can read it. The round gold button in the
middle starts and pauses the game. A quizmaster with a personality you choose reads every
question aloud. The first team to buzz answers out loud, and the quizmaster rules on the answer:
full credit, half credit, or a point off.

It runs two ways:

- **On the web.** Chrome on Android plays it straight from the game server.
- **As an Android app.** The same game is built in [`mobile/`](mobile/), where it uses the
  phone's own voice and speech recognition. See [The Android app](#the-android-app).

## How a game works

1. **Set up**: team names, who's playing (Kids, Family or Adults), the quizmaster, topics,
   difficulty, number of questions, time to answer and the rules.
2. **Questions are written**: with AI turned on, a fresh set is written for your topics and
   difficulty, and then fact-checked by a second AI pass that throws out shaky questions. Without
   AI, the game picks from 148 built-in questions.
3. **Tap ▶** and the quizmaster introduces the teams, then reads each question.
4. **Buzz** the moment you know the answer, even mid-question: the quizmaster stops talking.
   The other team is locked out while you answer.
5. **Answer out loud** within the answer time (5, 7 or 10 seconds). What the phone heard shows
   on screen.
6. **The ruling**: ✓ +1, ½ +½, or ✗ −1 (the penalty can be turned off). After a miss the other
   team can **steal**. If nobody gets it, the quizmaster reveals the answer.
7. **Results**: the winner, then every question with what was heard and how it was ruled. Tap a
   ruling to change it if the quizmaster got it wrong. You can also do this from the pause menu
   during the game.

The pause menu (the middle button) also has **Skip this question**, **Report a question or
comment**, and **End game**. Leaving the app or pressing Android's back button pauses the game.

## The quizmasters

| | Quizmaster | Style | Tier |
| --- | --- | --- | --- |
| 🎩 | Max Velvet | Classic TV game-show host | Free |
| 🦉 | Professor Hoot | Kindly owl professor, great for kids | Free |
| ❄️ | Dame Frost | Icy, exacting, hard to impress | Premium |
| 🏴‍☠️ | Captain Blaze | Boisterous pirate captain | Premium |
| 🤖 | Circuit | Grumpy robot, secretly fond of you | Premium |
| 📣 | Roxy Rocket | Breathless sports commentator | Premium |
| 🧁 | Granny Gumdrop | Sweet granny, secretly ruthless | Premium |

Each quizmaster has a written personality (used when the AI writes the intro and reacts to an
answer), a tuned pitch and speed for the phone's voice, a studio voice, and a set of in-character
lines for when the AI isn't used. When the audience is **Kids** or **Family**, every quizmaster
stays kind: Dame Frost teases gently instead of withering.

## Free and Premium

| | Free | Premium |
| --- | --- | --- |
| Quizmasters | Max Velvet, Professor Hoot | All 7 |
| Topics | 6 core topics | All 16, plus up to 3 of your own |
| Difficulty | Easy, Medium, Hard | Plus Brainbox and Ramp up (gets harder as it goes) |
| Questions per game | Up to 10 | Up to 50 |
| Quizmaster voice | The phone's voice | Studio AI voices, acted in character |
| Hearing answers | The phone's speech recognition | AI transcription (better with names and noise) |
| Head start for kids | – | Lock one team's buzzer for 1–3 s at the start of each question |
| AI questions and judging | Yes, when the server has a key | Yes |

The limits are enforced on the server as well as in the app, from the same rules
(`sanitizeSettings` in `js/data.js`), so a free player can't unlock features by editing the page.
The paid features are the ones that cost the most to run: studio voices and AI hearing.

**Unlocking in this prototype**: there's no payment yet. Set `PREMIUM_UNLOCK_CODE` on the server
and testers can type that code in the Premium sheet. They get a signed pass that lasts a year.
Once Google Play Billing is added, a verified purchase will issue the same pass (see below).

## Run it

You need Node 20 or newer. There's no build step and nothing to install.

```bash
cd duel-of-wits
npm start
```

Open http://localhost:8080 in Chrome. Without a key it uses the built-in questions and judges
answers on the phone. To try it on an Android phone, run the server on a computer on the same
Wi-Fi and open `http://<computer's IP>:8080`. Chrome only allows the microphone on `https` or
`localhost`, so for speaking answers either deploy it behind HTTPS or use Chrome's remote
debugging port forwarding (`chrome://inspect` → Port forwarding).

To turn on the AI quizmaster:

```bash
OPENAI_API_KEY=sk-... PREMIUM_UNLOCK_CODE=letmein npm start
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPENAI_API_KEY` | none | Turns on AI questions, judging, studio voices and AI hearing |
| `OPENAI_QUESTION_MODEL` | `gpt-5.4-mini` | Writes and fact-checks the questions |
| `OPENAI_JUDGE_MODEL` | `gpt-6-luna` | Rules on answers and writes the quizmaster's reaction (needs to be fast) |
| `OPENAI_TTS_MODEL` | `gpt-4o-mini-tts` | Studio voices |
| `OPENAI_TRANSCRIBE_MODEL` | `gpt-transcribe` | AI hearing |
| `OPENAI_REASONING_EFFORT` | `low` | Sent to the text models; set it empty to send none |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Any OpenAI-compatible endpoint |
| `FACT_CHECK` | on | `off` skips the second fact-checking pass (faster, cheaper, riskier) |
| `STUDIO_VOICE` | on | `off` hides studio voices |
| `PREMIUM_UNLOCK_CODE` | none | Lets testers unlock Premium with this code |
| `ENTITLEMENT_SECRET` | generated | Signs premium passes and questions; otherwise one is kept in `data/secret.key` |
| `DATA_DIR` | `data/` | Where the secret and player reports are kept |
| `CORS_ORIGINS` | the Android app | Comma-separated pages on other origins allowed to call the API; defaults to the app's `https://localhost` |
| `PORT` | `8080` | Port to listen on |

The model defaults were OpenAI's current small models in December 2026; change them with the
variables above if OpenAI retires them. If a model rejects the reasoning setting, the server
retries without it.

> **Studio voices need attention before launch.** OpenAI's documentation says its
> `/v1/audio/speech` models (`gpt-4o-mini-tts`, `tts-1`, `tts-1-hd`) shut down on
> **6 January 2027**, with the Realtime API as the replacement. Studio voices fall back to the
> phone's voice whenever they fail, so the game keeps working, but before launch they should move
> to the Realtime API or another voice provider. Only `speech()` in `ai.js` would change.

## How judging works

1. **Hearing.** The phone's speech recognition listens from the moment a team buzzes and keeps
   listening through "um…" until the time runs out. It returns up to three guesses at what was
   said. In Chrome it also shows the words as they come. The Android app uses Android's own
   recogniser. AI hearing (premium) records the answer instead, stops
   about a second after the speaker goes quiet, and sends it to OpenAI with the question as
   context (never the answer, so it can't be nudged towards it). If the microphone is blocked,
   the game pauses and switches to typed answers instead of marking the team wrong.
2. **Quick check on the phone.** `js/judge.js` cleans up what was heard ("um, I think it's the
   River Nile" → "river nile", "nineteen sixty nine" → "1969") and compares it with the answer
   and its accepted forms. An exact match is ruled correct straight away, with no wait.
3. **The AI judge.** Anything else goes to the AI with the question, the answer, the forms that
   get full or half credit, and every guess at what was heard. It allows for mishearings
   ("Charles Darwen") but never accepts a different answer. It returns a ruling and one in-character
   line. That line never gives the answer away when the other team can still steal.
4. **Without AI**, the phone's check is the whole judge, with fuzzy matching for longer answers.
5. **Players have the last word**: any ruling can be changed from the pause menu or the results.

## Safety and running costs

- The OpenAI key stays on the server. The page never sees it.
- Questions sent by the server are signed. `/api/judge` only rules on signed questions, so it
  can't be used as a free, general-purpose AI.
- Every AI endpoint is rate-limited per player. Studio voices and AI hearing need a premium pass.
- Custom topics are checked by the question writer, which refuses anything unsuitable for the
  chosen audience. Every prompt carries the audience's tone rules.
- Players can report any question or quizmaster line. Google Play requires apps that generate AI
  content to offer this. Reports are added to `data/reports.jsonl`.
- Recent answers are remembered on the phone and sent with the next request, so games don't repeat.

## The Android app

[`mobile/`](mobile/) packages this game as an Android app with Capacitor. Its build script copies
the page, styles and scripts from this folder each time, so there's one copy of the game. In the
app, the quizmaster speaks with Android's text-to-speech and answers are heard by Android's
speech recogniser, through native plugins. Android's WebView can't do either through the web
APIs.

```bash
cd mobile
npm install
DUEL_SERVER_URL=https://your-server.example npm run apk
```

Leave out `DUEL_SERVER_URL` for an app that plays offline with the built-in questions. See
[mobile/README.md](mobile/README.md) for what you need installed, putting it on a phone, and
releasing on Google Play.

## Road to the Play Store

- **Phase 1, this prototype.** Play it with real people. The biggest open question is whether
  the phone's speech recognition is good enough in a noisy room; AI hearing exists so you can
  compare the two.
- **Phase 2, Android app (done, in `mobile/`).** Next steps:
  - Try it on real phones, especially speech in a noisy room.
  - Host the server on any Node host and build the app with its address.
  - Run the closed test Google Play requires of new personal developer accounts (currently 12
    testers for 14 days).
- **Phase 3, Premium.** Add Google Play Billing, for example through RevenueCat's Capacitor
  plugin. Replace `/api/unlock` with an endpoint that checks the purchase token with Google and
  then issues the same signed pass. Nothing else on the server needs to change. Add a privacy
  policy (the app uses the microphone) and fill in Play's data-safety form.

## Project layout

```
index.html            all screens: setup, loading, game board, results, dialogs
manifest.webmanifest  install-to-home-screen details
css/styles.css        the game-show look; the board layout for a phone lying flat
js/data.js            topics, difficulties, audiences, quizmasters and their lines, free/premium rules
js/bank.js            148 built-in questions and how they're picked
js/judge.js           cleaning up speech, matching answers, points
js/engine.js          the game rules as a state machine (no timers or audio of its own)
js/voice.js           speaking (phone or studio voice) and listening (phone or AI hearing)
js/sfx.js             buzzer and jingle sounds, made with Web Audio
js/api.js             calls to the server, with offline fallbacks
js/app.js             the screens, wiring the engine to the voice, the server and the board
server.js             zero-dependency server: static files plus the API
ai.js                 OpenAI calls: questions, fact-check, judge, voice, transcription
entitlements.js       signed premium passes and question signatures
assets/               logo, favicon, app icons, social preview image
tests/                node:test suites
mobile/               the Android app (Capacitor): build script, native bridge, Android project
```

## Tests

```bash
npm test
```

There are 35 tests here, plus 9 for the Android app's native bridge (`cd mobile && npm test`).
They cover:

- **The rules engine:** buzzing and lockout, steals, penalties, half credit, silence, pause and
  resume (including a ruling that arrives during a pause), the head start, skip, changing a
  ruling, and draws.
- **The answer matcher.**
- **The settings and premium rules.**
- **The question bank:** every built-in question must accept its own answers.
- **The server, against a fake OpenAI:** batching, the fact-check, signatures, premium gating,
  fallbacks, rate limits, reports and calls from the app.
- **The native bridge, against stand-in plugins:** hearing an answer, listening through silence,
  a recogniser that never answers, a blocked microphone, and a voice that fails or is cut off.
