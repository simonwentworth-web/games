# Duel of Wits

One phone. Two teams. One AI quizmaster.

Lay the phone flat between two players or teams. Each half of the screen is one team's buzzer;
the half at the far end is turned round so that team can read it. The round yellow button in the
middle starts and pauses the game. A quizmaster with a personality of its own reads every question
aloud. Questions are only ever spoken, never shown, and the buzzers stay shut until the quizmaster
is halfway through. The first team to buzz answers out loud, and the quizmaster rules on the
answer: full credit, half credit, or a point off.

It's **online first**: with the game server, the AI quizmasters write fresh questions and judge
the answers, free for everyone. Premium players also hear them speak in their own AI voices, and
every phone gets one free game with the voices to try them. With no connection it still plays,
**offline**: built-in questions, judged on the phone and read aloud by the phone's own voice.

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
3. **Tap ▶** and the quizmaster introduces the teams, then reads each question. Questions are only
   ever spoken: they never appear on screen while you play (only the topic does).
4. **Buzz** once the buzzers open: halfway through the question, with a soft ping (or, if you
   choose "At the end" under Rules, once it has been read). The quizmaster stops talking. Buzz too
   soon and your buzzer stays locked for a moment after they open, so hammering it doesn't pay.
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

Each quizmaster has:

- a written personality, used when the AI writes the questions' lead-ins, the intro and the
  reactions to answers;
- an AI voice of its own (Premium, with one free game to try it), with an accent and a way of
  speaking (Professor Hoot is a gentle, posh British owl; Captain Blaze a booming West Country
  pirate; Circuit a flat, deadpan robot);
- a tuned pitch and speed for the phone's voice, used by free players and offline;
- a set of in-character lines for when the AI isn't used.

When the audience is **Kids** or **Family**, every quizmaster stays kind: Dame Frost teases gently
instead of withering. The game tells players that the quizmasters and their voices are
AI-generated, as OpenAI's usage policies require.

## Free and Premium

| | Free | Premium |
| --- | --- | --- |
| The AI quizmaster: fresh questions, judging, in-character reactions | Yes, when the server has a key | Yes |
| Quizmaster voice | The phone's own voice, plus **one free game** with the AI voice | Each quizmaster's AI voice |
| Quizmasters | Max Velvet, Professor Hoot | All 7 |
| Topics | 6 core topics | All 16, plus up to 3 of your own |
| Difficulty | Easy, Medium, Hard | Plus Brainbox and Ramp up (gets harder as it goes) |
| Questions per game | Up to 10 | Up to 50 |
| Hearing answers | The phone's speech recognition | AI transcription (better with names and noise) |
| Head start for kids | – | Keep one team's buzzer locked for 1–3 s after the buzzers open |

The limits are enforced on the server as well as in the app, from the same rules
(`sanitizeSettings` in `js/data.js`), so a free player can't unlock features by editing the page.

The quizmaster's brain is free because it's cheap: about 2 cents a game. The AI voices cost three
or four times that, so they're Premium. Every phone gets **one free game** with them: the app
makes a random install id, and the server gives each id one trial game, and at most 3 trials a day
to any one connection, so clearing the app's data doesn't buy endless free games. The server keeps
the used ids hashed, in `data/trials.json` (on hosting without a disk the list starts again after
a restart). After the trial game, the results screen says so and points to Premium.

**Getting Premium in this prototype**: there's no payment yet. Premium comes from
[the admin and the accounts they hand out](#accounts-premium-for-the-people-you-choose), or from a
tester's unlock code (`PREMIUM_UNLOCK_CODE`). Each gives the phone a signed pass that lasts a year.
Once Google Play Billing is added, a verified purchase will issue the same kind of pass (see below).

## Accounts: Premium for the people you choose

Whoever runs the game server is its **admin**. Set `ADMIN_PASSWORD` on the server (8 characters
or more), then in the game:

1. Tap the **crown**, then **Admin sign-in** at the bottom of the Premium sheet, and type the
   password. Your phone now has Premium, and the **Accounts** screen opens.
2. Make an account: type who it's for ("Sam (nephew)"), pick when its Premium ends (no end date,
   a week, a month, three months or a year) and tap **Create account**. You get a code like
   `7KQ2-M9PX-HTAB-3WRD`. **Copy** puts the code and how to use it on the clipboard, ready to paste
   into a message.
3. They tap the crown in their game, type the code and tap **Sign in**. Premium is on for that
   phone. They can use the same code on more phones; the list shows how often it was used and
   when it was last played.
4. Tap an account to rename it, change its end date, give it a **new code** (if the code got out:
   the old one stops working, and so does Premium on phones signed in with it) or **remove** it
   (Premium goes off on their phones the next time they open the game online).

Later, the crown's **Manage accounts** button takes you back to the list. An admin session lasts
30 days, then the game asks for the password again; your own Premium carries on. Changing
`ADMIN_PASSWORD` signs out every admin session and the admin's Premium.

How it's built:

- **Codes check themselves.** A code is a random account id plus a signature made with the
  server's secret (`ENTITLEMENT_SECRET`), in Crockford's base 32: case, spaces and dashes don't
  matter, and O, I and L are read as 0, 1 and 1. Only this server can make codes, and guessing one
  means guessing a 50-bit signature, at 5 tries a minute. Codes aren't stored anywhere: the list
  works them out from the ids.
- **The list** (names, end dates, removals, use) is in `accounts.json` in the data folder.
- **The secret matters.** If `ENTITLEMENT_SECRET` changes (say the Render service is deleted and
  made again), every code and pass stops working. Keep a copy of it somewhere safe.
- **Hosting without a disk.** Render's free plan wipes the disk whenever the server restarts,
  which is every time it wakes up. Codes and signed-in phones keep working anyway, and accounts
  come back to the list as people use them: a signed-in phone's pass carries its account's name
  and end date, so those come back too. What's lost is a **removal** (the removed code works
  again) and any rename or new end date made since the phone last signed in. The Accounts screen
  warns you when that's the case. For a list that lasts, give the server a disk: on Render that
  needs the Starter plan ($7 a month) plus a 1 GB disk (about $0.25 a month), and the lines to
  uncomment are in [`render.yaml`](../render.yaml). With Docker, mount a volume at `/data`.

## Run it

You need Node 22 or newer. There's no build step and nothing to install.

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
OPENAI_API_KEY=sk-... ADMIN_PASSWORD='a long password' npm start
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `OPENAI_API_KEY` | none | Turns on AI questions, judging, the quizmasters' voices and AI hearing |
| `OPENAI_QUESTION_MODEL` | `gpt-5.4-mini` | Writes and fact-checks the questions |
| `OPENAI_JUDGE_MODEL` | `gpt-6-luna` | Rules on answers and writes the quizmaster's reaction (needs to be fast) |
| `OPENAI_VOICE_MODEL` | `gpt-realtime-2.1-mini` | The quizmasters' voices (Realtime API) |
| `OPENAI_TRANSCRIBE_MODEL` | `gpt-transcribe` | AI hearing |
| `OPENAI_REASONING_EFFORT` | `low` | Sent to the text models; set it empty to send none |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Any OpenAI-compatible endpoint |
| `FACT_CHECK` | on | `off` skips the second fact-checking pass (faster, cheaper, riskier) |
| `STUDIO_VOICE` | on | `off` turns the AI voices off (the phone's voice reads instead) |
| `ADMIN_PASSWORD` | none | Lets you sign in as the admin: Premium for you, and accounts to hand out (8+ characters) |
| `PREMIUM_UNLOCK_CODE` | none | Lets testers unlock Premium with this code |
| `ENTITLEMENT_SECRET` | generated | Signs premium passes, account codes and questions; otherwise one is kept in `data/secret.key` |
| `DATA_DIR` | `data/` | Where the secret, the account list, the trial list and player reports are kept |
| `CORS_ORIGINS` | the Android app | Comma-separated pages on other origins allowed to call the API; defaults to the app's `https://localhost` |
| `TRIALS_PER_IP_PER_DAY` | `3` | Free AI-voice games handed to any one connection a day (`0` turns the trial off) |
| `TRUST_PROXY` | off | `1` behind a hosting service's proxy, so rate limits count each player, not the proxy |
| `PORT` | `8080` | Port to listen on |

The model defaults were OpenAI's current small models in December 2026; change them with the
variables above if OpenAI retires them. If a model rejects the reasoning setting, the server
retries without it.

When the server starts with a key, it says one test line in Max Velvet's voice and logs
`Voice check: OK` or `Voice check FAILED (…)` with OpenAI's reason. Look for that line after a
deploy.

## How the voices work

The quizmasters speak through OpenAI's Realtime API (`studio.js`), which replaced the
`/v1/audio/speech` voices that shut down on 6 January 2027.

- Each quizmaster has a different voice (Max is `cedar`, Professor Hoot `ballad`, Dame Frost
  `sage`, Captain Blaze `ash`, Circuit `echo`, Roxy `marin`, Granny Gumdrop `coral`), and
  directions for the accent and delivery.
- The server streams the audio to the phone as it's spoken, so a line starts playing within a
  moment. The next question is fetched while the current one is being answered.
- **Questions are read word for word.** The Realtime models act out text rather than read it, so
  the server checks the transcript of every question against the text. If it drifted, or slipped
  in the answer, it tries once more, then gives up. The phone's own voice then reads the question.
  Lead-ins, reactions and the intro are read in character without that check.
- The voice only works for a game in progress: the server hands out a ticket with a premium
  game's questions (or a phone's one trial game) and caps the lines per ticket, so it can't be
  used as a free text-to-speech service. Samples on the setup screen are a fixed line per
  quizmaster.
- Anything that goes wrong (no connection, a slow reply, a failed check) falls back to the phone's
  voice for that line, and the game carries on.

**What it costs** (December 2026 prices, a 10-question game):

- **The brain, about 2 cents.** Writing and fact-checking the questions with `gpt-5.4-mini`
  ($0.75 in, $4.50 out per million tokens) is most of it. Judging answers with `gpt-6-luna`
  ($0.10 / $0.50) is a fraction of a cent. Every game played online costs this, free or not.
- **The voice, about 5 to 8 cents.** About $0.025 a minute of speech with
  `gpt-realtime-2.1-mini`, and a game has two to three minutes of it. Only premium games and each
  phone's trial game use it. Repeated lines are cached.

These are estimates from the prompts' sizes, not measured bills: check your OpenAI usage page
after a few games, and set a monthly budget there.

## Put it online

The app needs the game server on the internet, with HTTPS. Any Node 22 host works. These steps use
Render, whose settings are already in [`render.yaml`](../render.yaml) at the top of the repository.

1. Sign in to [Render](https://render.com) with GitHub, and allow it to see this repository.
2. **New → Blueprint**, pick this repository and the branch to deploy. Render reads `render.yaml`.
3. When asked, paste your **OpenAI API key** into `OPENAI_API_KEY`, choose an `ADMIN_PASSWORD`
   (see [Accounts](#accounts-premium-for-the-people-you-choose)), and a `PREMIUM_UNLOCK_CODE` for
   testers (or leave it empty). `ENTITLEMENT_SECRET` is made for you. If the service already
   exists, add `ADMIN_PASSWORD` under the service's **Environment** instead: Render only asks for
   these values when a Blueprint is first set up.
4. Deploy. In the service's **Logs**, look for `Voice check: OK`.
5. Copy the service's address (like `https://duel-of-wits.onrender.com`). In the app, tap the
   connection label at the top of the setup screen and type it in. Or build it into the app
   with `DUEL_SERVER_URL` (see [The Android app](#the-android-app)).

The **free** plan sleeps after 15 minutes without players and takes up to a minute to wake. The
app copes: it shows "Waking the quizmaster…" and waits, or you can play offline straight away.
The **Starter** plan ($7 a month) never sleeps. Reports go to the server's log, as the free plan's
disk is wiped on every restart. That wipe also empties the admin's account list (codes keep
working): a disk fixes it, see [Accounts](#accounts-premium-for-the-people-you-choose).

There's also a `Dockerfile` for hosts that run containers (Fly.io, Railway, Google Cloud Run…):
set the same variables, and mount a volume at `/data` if you want reports kept on disk.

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
- Every AI endpoint is rate-limited per player. The voices need a game ticket, given only to
  premium games and each phone's one trial game; AI hearing needs a premium pass.
- Custom topics are checked by the question writer, which refuses anything unsuitable for the
  chosen audience. Every prompt carries the audience's tone rules.
- Players can report any question or quizmaster line. Google Play requires apps that generate AI
  content to offer this. Reports are written to the server's log and added to
  `data/reports.jsonl`.
- Recent answers are remembered on the phone and sent with the next request, so games don't repeat.

## The Android app

[`mobile/`](mobile/) packages this game as an Android app with Capacitor. Its build script copies
the page, styles and scripts from this folder each time, so there's one copy of the game. Online,
premium players (and every phone's first game) hear the AI voices, as on the web. Otherwise the
phone's own text-to-speech reads the questions, reporting each word as it says it so the buzzers
open halfway through. Answers are always heard by Android's speech recogniser. Both go through
native plugins (Android's WebView can't do either through the web APIs).

The app looks for its game server at the address built into it, or the one typed into the
connection sheet (tap the label at the top of the setup screen).

```bash
cd mobile
npm install
DUEL_SERVER_URL=https://your-server.example npm run apk
```

Leave out `DUEL_SERVER_URL` and players type the address in the app instead. See
[mobile/README.md](mobile/README.md) for what you need installed, putting it on a phone, and
releasing on Google Play.

## Road to the Play Store

- **Phase 1, this prototype.** Play it with real people. The biggest open question is whether
  the phone's speech recognition is good enough in a noisy room; AI hearing exists so you can
  compare the two.
- **Phase 2, Android app (done, in `mobile/`).** Next steps:
  - Try it on real phones, especially speech in a noisy room.
  - Put the server online (see [Put it online](#put-it-online)) and build the app with its
    address.
  - Run the closed test Google Play requires of new personal developer accounts (currently 12
    testers for 14 days).
- **Phase 3, Premium.** Add Google Play Billing, for example through RevenueCat's Capacitor
  plugin. Add an endpoint that checks the purchase token with Google and then issues the same
  kind of signed pass that `/api/unlock` gives for an account code. Nothing else on the server
  needs to change; admin accounts can stay for family, friends and testers. Add a privacy
  policy (the app uses the microphone) and fill in Play's data-safety form.

## Project layout

```
index.html            all screens: setup, loading, game board, results, dialogs
manifest.webmanifest  install-to-home-screen details
css/styles.css        the poster look (cream, indigo, berry and teal; Archivo); the board for a phone lying flat
js/data.js            topics, difficulties, audiences, quizmasters (lines, voices), free/premium rules
js/art.js             the quizmasters' portraits, topic stickers and icons, as SVG
js/bank.js            148 built-in questions and how they're picked
js/judge.js           cleaning up speech, matching answers, points
js/engine.js          the game rules as a state machine (no timers or audio of its own)
js/voice.js           speaking (AI voice, streamed, or the phone's) and listening (phone or AI hearing)
js/sfx.js             buzzer and jingle sounds, made with Web Audio
js/api.js             calls to the server, with offline fallbacks
js/link.js            the line to the server: waits for a sleeping one to wake, else offline
js/app.js             the screens, wiring the engine to the voice, the server and the board
server.js             zero-dependency server: static files plus the API
ai.js                 OpenAI calls: questions, fact-check, judge, transcription
studio.js             the quizmasters' voices, through the Realtime API, with the word-for-word check
entitlements.js       signed premium passes, game tickets, question signatures and the free-trial list
accounts.js           the admin's Premium accounts: self-checking codes and the account list
Dockerfile            the server as a container
../render.yaml        one-click hosting on Render
assets/               logo, favicon, app icons, social preview image
tests/                node:test suites
mobile/               the Android app (Capacitor): build script, native bridge, Android project
```

## Tests

```bash
npm test
```

There are 60 tests here, plus 11 for the Android app's native bridge (`cd mobile && npm test`).
They cover:

- **The rules engine:** the buzzers opening halfway (after any lead-in) or at the end, the
  too-soon lockout, buzzing and lockout, steals, penalties, half credit, silence, pause and resume
  (including a ruling that arrives during a pause), the head start, skip, changing a ruling, and
  draws.
- **The answer matcher.**
- **The settings and premium rules.**
- **The question bank:** every built-in question must accept its own answers.
- **The server, against a fake OpenAI and a fake Realtime API:** batching, the fact-check,
  signatures, premium gating, fallbacks, rate limits, reports and calls from the app; a voice per
  quizmaster, game tickets, the one free AI-voice game per phone, the word-for-word check, and a
  broken voice set-up caught at start-up.
- **Accounts and the admin:** codes that survive sloppy typing but not forgery, end dates, new
  codes, removal, the admin password and its rate limit, sessions that end when the password
  changes, pass renewal, and accounts that outlive a wiped disk.
- **The line to the server:** waiting for a sleeping server, giving up on a down one, a wrong
  address, no internet, and playing offline instead.
- **The native bridge, against stand-in plugins:** hearing an answer, listening through silence,
  a recogniser that never answers, a blocked microphone, a voice that fails or is cut off, word
  progress for opening the buzzers, and the status bar colours.
