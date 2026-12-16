/*
 * Duel of Wits — shared game data.
 *
 * Topics, difficulties, audiences, quizmasters (with their canned lines and voices), the free and
 * premium tiers, settings validation and question planning. Used by the browser (window.DWData)
 * and by the server (require), so both enforce the same rules.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DWData = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- topics ----------
  // `hint` steers the AI question writer; free topics are the first six.
  const TOPICS = [
    { id: 'general', name: 'General knowledge', icon: '💡', premium: false, hint: 'a broad mix of everyday facts' },
    { id: 'science', name: 'Science', icon: '🔬', premium: false, hint: 'physics, chemistry, biology, the human body and inventions' },
    { id: 'geography', name: 'Geography', icon: '🌍', premium: false, hint: 'countries, capitals, rivers, mountains, flags and landmarks' },
    { id: 'history', name: 'History', icon: '🏛️', premium: false, hint: 'ancient to modern history, famous people and events' },
    { id: 'animals', name: 'Animals & nature', icon: '🐾', premium: false, hint: 'animals, plants, habitats and the natural world' },
    { id: 'sport', name: 'Sport', icon: '⚽', premium: false, hint: 'sports, rules, famous athletes and competitions' },
    { id: 'music', name: 'Music', icon: '🎵', premium: true, hint: 'instruments, composers, bands, songs and musicals' },
    { id: 'film', name: 'Film & TV', icon: '🎬', premium: true, hint: 'films, TV shows, animation and characters' },
    { id: 'books', name: 'Books & stories', icon: '📚', premium: true, hint: 'novels, authors, fairy tales and famous characters' },
    { id: 'space', name: 'Space', icon: '🚀', premium: true, hint: 'planets, stars, astronauts and space exploration' },
    { id: 'food', name: 'Food & drink', icon: '🍕', premium: true, hint: 'dishes, ingredients, cuisines and where foods come from' },
    { id: 'tech', name: 'Technology & games', icon: '🎮', premium: true, hint: 'computers, inventions, the internet and video games' },
    { id: 'myths', name: 'Myths & legends', icon: '🐉', premium: true, hint: 'Greek, Roman, Norse and world myths, legendary creatures' },
    { id: 'words', name: 'Words & language', icon: '🔤', premium: true, hint: 'spelling, word meanings, languages and famous phrases' },
    { id: 'maths', name: 'Maths & puzzles', icon: '➗', premium: true, hint: 'mental arithmetic, shapes, numbers and quick logic puzzles that can be answered in a word or number' },
    { id: 'art', name: 'Art & design', icon: '🎨', premium: true, hint: 'famous paintings, artists, architecture and design' }
  ];

  const DIFFICULTIES = [
    { id: 'easy', name: 'Easy', level: 1, premium: false },
    { id: 'medium', name: 'Medium', level: 2, premium: false },
    { id: 'hard', name: 'Hard', level: 3, premium: false },
    { id: 'expert', name: 'Brainbox', level: 4, premium: true },
    { id: 'ramp', name: 'Ramp up', level: 0, premium: true } // easy to Brainbox over the game
  ];

  const LEVEL_NAMES = { 1: 'easy', 2: 'medium', 3: 'hard', 4: 'expert' };

  const AUDIENCES = [
    {
      id: 'kids',
      name: 'Kids',
      blurb: 'Ages 7–12. Kind host, child-friendly questions.',
      prompt: 'children aged about 7 to 12. Pitch every question at what a child that age could know, keep everything child-friendly, and keep the host kind and encouraging'
    },
    {
      id: 'family',
      name: 'Family',
      blurb: 'Kids and grown-ups together.',
      prompt: 'a family: children (about 8 and up) playing alongside adults. Questions must be fair for both, with nothing adult-only, and the host stays family-friendly'
    },
    {
      id: 'adults',
      name: 'Adults',
      blurb: 'Grown-up questions, cheekier host.',
      prompt: 'adults. Questions can assume adult general knowledge; the host may tease, but never crudely'
    }
  ];

  const COUNTS = [5, 10, 15, 20, 30, 50];
  const ANSWER_SECONDS = [5, 7, 10];
  const HANDICAP_SECONDS = [1, 2, 3];
  // When the buzzers open during a question: halfway through it, or once it has been read.
  const BUZZ_FROM = [
    { id: 'half', name: 'Halfway' },
    { id: 'end', name: 'At the end' }
  ];
  const MAX_CUSTOM_TOPIC_LENGTH = 40;
  const MAX_TEAM_NAME_LENGTH = 18;

  // ---------- quizmasters ----------
  // Line placeholders: {team} {other} {answer} {team1} {team2} {winner} {loser} {ws} {ls} {score}
  const PERSONALITIES = [
    {
      id: 'max',
      name: 'Max Velvet',
      icon: '🎩',
      tagline: 'Classic TV game-show host',
      premium: false,
      style: 'Max Velvet, a smooth, warm, classic TV game-show host: upbeat, a little cheesy, full of showbiz sparkle and generous with praise',
      device: { pitch: 1, rate: 1.02 },
      studio: { voice: 'cedar', instructions: 'Voice: a smooth, warm baritone TV game-show host with a light mid-Atlantic accent. Upbeat and confident, a little showbiz sparkle, playful drama before big moments. Lively pace.' },
      lines: {
        intro: [
          "Good evening, and welcome to Duel of Wits! I'm Max Velvet. Tonight, {team1} take on {team2}. Fingers on buzzers... let's play!",
          "Ladies and gentlemen, it's showtime! {team1} versus {team2}. Buzz first, think fast. Here we go!"
        ],
        correct: ["Yes! That's right, {team}!", 'Correct! Lovely stuff, {team}.', 'Spot on! The point goes to {team}.', "That's the one! Well played, {team}."],
        partial: ['Ooh, close enough for half a point! I was after {answer}.', 'Half marks, {team}. The full answer is {answer}.'],
        wrongSteal: ["Oh, I'm sorry, that's not it. {other}, can you steal?", "No, I'm afraid not! Over to you, {other}.", 'Ooh, unlucky. {other}, buzz in if you know it!'],
        wrongReveal: ["Oh, I'm sorry, no. The answer was {answer}.", 'Not this time! We were looking for {answer}.', 'Unlucky! It was {answer}.'],
        noBuzz: ['No takers? The answer was {answer}.', 'Silence in the studio! It was {answer}.'],
        outroWin: [
          "And that's the game! {winner} win it, {ws} to {ls}. Commiserations, {loser}. Goodnight, everybody!",
          'What a contest! The champions are {winner}, with {ws} to {ls}. Thanks for playing Duel of Wits!'
        ],
        outroDraw: ["It's a draw! {score} points apiece. You'll just have to play again!"]
      }
    },
    {
      id: 'hoot',
      name: 'Professor Hoot',
      icon: '🦉',
      tagline: 'Kindly owl professor, great for kids',
      premium: false,
      style: "Professor Hoot, a kindly owl professor: gentle, encouraging, delighted by curiosity, says 'hoo-hoo' now and then and loves a fun fact",
      device: { pitch: 1.12, rate: 0.94 },
      studio: { voice: 'ballad', instructions: 'Voice: a kindly old professor who is also an owl. Gentle, slightly posh British accent, warm and unhurried, delighted by curiosity, with a soft chuckle. Says "hoo-hoo" softly, like a gentle owl.' },
      lines: {
        intro: [
          'Hello, hello, my clever friends! Professor Hoot here. {team1} and {team2}, sharpen those brains and get ready to buzz. Let us begin!',
          "Welcome to my quiz, everyone! Hoo-hoo! {team1}, {team2}, I can't wait to see what you know. Off we go!"
        ],
        correct: ['Hoo-hoo! Absolutely right, {team}!', 'Splendid, {team}! What a clever answer.', 'Correct! My feathers are tingling, {team}!', 'Yes, yes, yes! Well done, {team}!'],
        partial: ['Very nearly! Half a point for that. The whole answer is {answer}.', "You're on the right branch! Half a point. It's {answer}."],
        wrongSteal: ['Not quite, but good try! {other}, would you like a go?', 'Hmm, not that one. {other}, can you help?', 'Good guess, but no. Over to you, {other}!'],
        wrongReveal: ['Good try! The answer was {answer}. Now you know!', 'Not quite, my friend. It was {answer}.', 'Hmm, no, it was {answer}. Tricky one, that!'],
        noBuzz: ['A tricky one! The answer was {answer}.', 'Nobody? Hoo! It was {answer}. Now we all know!'],
        outroWin: [
          'What a wonderful game! {winner} win with {ws}, and {loser} were brilliant with {ls}. Hoo-hoo, well done, everyone!',
          "Well, my clever friends, {winner} take the prize, {ws} to {ls}! Keep asking questions, and I'll see you next time."
        ],
        outroDraw: ["A draw! {score} each. You're all as wise as owls!"]
      }
    },
    {
      id: 'frost',
      name: 'Dame Frost',
      icon: '❄️',
      tagline: 'Icy, exacting, hard to impress',
      premium: true,
      style: 'Dame Frost, an icy, exacting quizmaster: crisp, dry and unimpressed, with withering one-liners; her praise is rare and grudging',
      device: { pitch: 0.92, rate: 0.96 },
      studio: { voice: 'sage', instructions: 'Voice: an icy, exacting grande dame. Crisp, clipped upper-class English accent, cool and unimpressed, dry wit, small dramatic pauses before the verdict. Measured pace.' },
      lines: {
        intro: [
          "Good evening. I'm Dame Frost. {team1}, {team2}: I expect accuracy, speed and no excuses. Begin.",
          'Welcome to Duel of Wits. Tonight, {team1} face {team2}. Do try to impress me.'
        ],
        correct: ['Correct. Adequate, {team}.', "That is right. I'm almost impressed, {team}.", "Correct. Don't let it go to your head, {team}.", 'Yes. A point to {team}. How refreshing.'],
        partial: ['Half a point. Precision matters. The answer is {answer}.', "Partly right, which means partly wrong. It's {answer}."],
        wrongSteal: ['No. {other}, do try to do better.', 'Wrong. {other}, the floor is yours.', 'Incorrect. {other}, impress me.'],
        wrongReveal: ['Wrong. The answer, of course, was {answer}.', 'No. It was {answer}. Do keep up.', 'Incorrect. {answer}. Moving on.'],
        noBuzz: ['Nothing? The answer was {answer}. How disappointing.', 'Silence. It was {answer}.'],
        outroWin: ['The game is over. {winner} win, {ws} to {ls}. {loser}, you may leave.', '{winner} are victorious, {ws} to {ls}. Acceptable. Good night.'],
        outroDraw: ['A draw at {score} each. Neither of you wins. How fitting.']
      }
    },
    {
      id: 'blaze',
      name: 'Captain Blaze',
      icon: '🏴‍☠️',
      tagline: 'Boisterous pirate captain',
      premium: true,
      style: "Captain Blaze, a boisterous pirate captain: says 'arr' and 'me hearties', uses treasure and sea metaphors, loud and theatrical",
      device: { pitch: 0.82, rate: 1 },
      studio: { voice: 'ash', instructions: 'Voice: a boisterous pirate captain. Hearty, gravelly West Country pirate accent, theatrical and booming, rolls his Rs, laughs easily, full of swagger. Brisk pace.' },
      lines: {
        intro: [
          "Ahoy, me hearties! Captain Blaze here. {team1} and {team2}, the treasure goes to the sharpest crew. Hoist the buzzers and let's sail!",
          "Arr! Welcome aboard! Tonight {team1} battle {team2} for the captain's gold. Ready the cannons!"
        ],
        correct: ['Arr, that be right, {team}! A doubloon for ye!', 'Shiver me timbers, correct! Well done, {team}!', 'Aye! Right as a compass, {team}!', "Yo ho ho! That's treasure, {team}!"],
        partial: ['Half a doubloon for that! The full treasure be {answer}.', "Close, ye scallywag! Half a point. 'Twas {answer}."],
        wrongSteal: ['Arr, that be wrong! {other}, can ye steal the loot?', "Walk the plank! {other}, it's yours to plunder!", 'Nay! {other}, man the buzzer!'],
        wrongReveal: ['Nay, that be wrong! The answer was {answer}.', "Arr, no! 'Twas {answer}, ye landlubbers!", 'Wrong, matey! It was {answer}.'],
        noBuzz: ['Nobody? The answer be {answer}, me hearties!', 'Lost at sea! It was {answer}.'],
        outroWin: ['Land ho! {winner} claim the treasure, {ws} to {ls}! {loser}, swab the decks!', 'Victory to {winner}, {ws} to {ls}! Arr, a fine voyage, crew!'],
        outroDraw: ['A tie! {score} each. Split the treasure, me hearties!']
      }
    },
    {
      id: 'circuit',
      name: 'Circuit',
      icon: '🤖',
      tagline: 'Grumpy robot, secretly fond of you',
      premium: true,
      style: "Circuit, a grumpy robot quizmaster: deadpan and literal, full of computer jargon ('does not compute', 'beep'), secretly fond of the players",
      device: { pitch: 0.6, rate: 1.04 },
      studio: { voice: 'echo', instructions: 'Voice: a grumpy quiz-show robot. Flat, deadpan, slightly mechanical monotone with crisp consonants and even rhythm, tiny pauses between phrases as if processing. Very dry humour, no warmth in the voice.' },
      lines: {
        intro: [
          'Booting up. I am Circuit, your quizmaster. {team1} versus {team2}. Probability of fun: moderate. Begin.',
          'Greetings, humans. {team1}, {team2}: prepare your buzzers. My circuits are ready. Yours are questionable.'
        ],
        correct: ['Correct. Point awarded to {team}. Beep.', 'Answer verified. Well computed, {team}.', 'Affirmative! {team}, your processors are functioning.', 'Correct. I am... almost proud, {team}.'],
        partial: ['Partial match detected. Half a point. Full answer: {answer}.', 'Close. Half credit. The data says {answer}.'],
        wrongSteal: ['Error. Incorrect. {other}, you may attempt to steal.', 'Negative. {other}, your turn to compute.', 'Does not compute. {other}, buzz in.'],
        wrongReveal: ['Incorrect. The correct answer was {answer}. Updating your file.', 'Error. The answer was {answer}. Beep boop.', 'Negative. The answer: {answer}.'],
        noBuzz: ['No input detected. The answer was {answer}.', 'Silence logged. It was {answer}.'],
        outroWin: ['Game complete. Winner: {winner}, {ws} to {ls}. {loser}, please reboot and try again.', 'Final calculation: {winner} win, {ws} to {ls}. Shutting down. Beep.'],
        outroDraw: ['Result: tie. {score} each. This does not compute. Play again.']
      }
    },
    {
      id: 'roxy',
      name: 'Roxy Rocket',
      icon: '📣',
      tagline: 'Breathless sports commentator',
      premium: true,
      style: 'Roxy Rocket, a breathless sports commentator: huge energy, football-commentary metaphors, celebrates everything',
      device: { pitch: 1.2, rate: 1.12 },
      studio: { voice: 'marin', instructions: 'Voice: a breathless British sports commentator in the final minute of a cup final. Huge energy, fast, rising excitement, punchy emphasis, celebrates everything.' },
      lines: {
        intro: [
          "Hello and welcome to Duel of Wits! I'm Roxy Rocket and the crowd is going wild! {team1}! {team2}! Let's get this match started!",
          "It's game day, people! {team1} against {team2}! Buzzers ready, here comes the kick-off!"
        ],
        correct: ["And it's in! Correct, {team}!", 'What a shot! {team} score!', "Unbelievable! That's right, {team}!", 'Yes! Yes! Yes! Point to {team}!'],
        partial: ['Off the post! Half a point. The full answer: {answer}!', 'So close! Half a point for that. It was {answer}!'],
        wrongSteal: ["Ooh, it's wide! {other}, can you capitalise?", 'Saved! Not right! {other}, the ball is yours!', "Oh, that's a miss! {other}, go go go!"],
        wrongReveal: ["Ooh, it's a miss! The answer was {answer}!", 'Over the bar! It was {answer}!', 'Agonising! The answer was {answer}!'],
        noBuzz: ['Nobody went for it! The answer was {answer}!', 'The clock runs out! It was {answer}!'],
        outroWin: ["That's the final whistle! {winner} win it, {ws} to {ls}! What a match!", '{winner} are the champions, {ws} to {ls}! Hard luck, {loser}, what a performance!'],
        outroDraw: ['It finishes all square at {score} each! We need a rematch!']
      }
    },
    {
      id: 'gumdrop',
      name: 'Granny Gumdrop',
      icon: '🧁',
      tagline: 'Sweet granny, secretly ruthless',
      premium: true,
      style: "Granny Gumdrop, a sweet, doting granny who is secretly fiercely competitive: calls everyone 'dear' or 'poppet' and makes baking references",
      device: { pitch: 1.16, rate: 0.9 },
      studio: { voice: 'coral', instructions: 'Voice: a sweet, doting grandmother with a soft Northern English accent. Warm, cosy and slightly slower, but with a cheeky, fiercely competitive edge when it counts.' },
      lines: {
        intro: [
          "Hello, my darlings! Granny Gumdrop here. {team1}, {team2}, I've baked a quiz, and I want to see who's been paying attention. Let's go!",
          'Come in, come in! Sit down, dears. {team1} against {team2}, and Granny is very competitive. Here we go!'
        ],
        correct: ["Ooh, clever clogs! That's right, {team}!", 'Correct, sweetheart! Have a toffee, {team}.', "That's right! I knew you'd know it, {team}.", 'Lovely! A point for {team}.'],
        partial: ["Nearly, dear! Half a point. It's {answer}.", 'Half marks, poppet. The answer is {answer}.'],
        wrongSteal: ['Oh, bless you, no. {other}, do you know it?', 'Not quite, dear. {other}, your turn!', 'Oh dear, no. {other}, buzz in, sweetheart!'],
        wrongReveal: ['Oh, bless. It was {answer}, dear.', 'Not quite, poppet. The answer was {answer}.', "No, dear, it was {answer}. You'll know next time!"],
        noBuzz: ['Nobody? It was {answer}, my darlings.', 'Too tricky? The answer was {answer}, dears.'],
        outroWin: [
          'Well done, {winner}! You win, {ws} to {ls}. And {loser}, you were lovely too. Who wants a biscuit?',
          "{winner} win it, {ws} to {ls}! Granny's so proud of all of you!"
        ],
        outroDraw: ['A draw! {score} each. Everybody gets a cake!']
      }
    }
  ];

  // ---------- free vs premium ----------
  const TIERS = {
    free: {
      maxQuestions: 10,
      maxCustomTopics: 0,
      studioVoice: false, // the AI quizmaster writes and judges for free; its AI voice is premium (one free trial game)
      aiHearing: false,
      handicap: false
    },
    premium: {
      maxQuestions: 50,
      maxCustomTopics: 3,
      studioVoice: true,
      aiHearing: true,
      handicap: true
    }
  };

  // Shown on the upgrade sheet.
  const PREMIUM_FEATURES = [
    { icon: '🎙️', title: 'AI voices', text: 'Every quizmaster speaks in their own AI voice, with an accent and attitude to match. Free players get one game with the voices to try them.' },
    { icon: '🎭', title: 'All 7 quizmasters', text: 'Dame Frost, Captain Blaze, Circuit, Roxy Rocket and Granny Gumdrop join Max and Professor Hoot.' },
    { icon: '👂', title: 'Sharper hearing', text: 'AI transcription that copes better with names, places and noisy rooms.' },
    { icon: '🗂️', title: 'Every topic + your own', text: '10 more topics, plus up to 3 custom topics of your choice (“dinosaurs”, “90s pop”…).' },
    { icon: '🧠', title: 'Brainbox & Ramp up', text: 'Expert questions, or a game that gets harder as it goes.' },
    { icon: '🔢', title: 'Longer games', text: 'Up to 50 questions a game, instead of 10.' },
    { icon: '⚖️', title: 'Head start for kids', text: 'Lock the grown-ups’ buzzer for a second or three, so mixed games stay fair.' }
  ];

  const DEFAULT_SETTINGS = {
    teams: ['Berry Team', 'Teal Team'],
    audience: 'family',
    personality: 'max',
    topics: ['general', 'science', 'geography', 'history', 'animals', 'sport'],
    custom: [],
    difficulty: 'medium',
    count: 10,
    answerSec: 7,
    steals: true,
    penalty: true,
    buzzFrom: 'half',
    voice: 'studio', // 'studio' (AI voice when online) | 'device' (the phone's own voice)
    hearing: 'device', // 'device' | 'ai'
    handicapTeam: -1, // index of the team whose buzzer unlocks late, -1 for none
    handicapSec: 2
  };

  // ---------- lookups ----------
  const byId = (list) => Object.fromEntries(list.map((x) => [x.id, x]));
  const TOPIC_MAP = byId(TOPICS);
  const DIFFICULTY_MAP = byId(DIFFICULTIES);
  const AUDIENCE_MAP = byId(AUDIENCES);
  const PERSONALITY_MAP = byId(PERSONALITIES);

  const getTopic = (id) => TOPIC_MAP[id] || null;
  const getDifficulty = (id) => DIFFICULTY_MAP[id] || null;
  const getAudience = (id) => AUDIENCE_MAP[id] || null;
  const getPersonality = (id) => PERSONALITY_MAP[id] || PERSONALITY_MAP.max;

  /** What a quizmaster says when you tap "Hear a sample" on the setup screen. */
  function sampleLine(persona) {
    return fillLine(persona.lines.intro[0], { team1: DEFAULT_SETTINGS.teams[0], team2: DEFAULT_SETTINGS.teams[1] });
  }

  function cleanText(value, max) {
    return String(value == null ? '' : value)
      .replace(/[\u0000-\u001f\u007f<>{}]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  }

  /**
   * Validate settings from the UI or a request. Anything unknown falls back to a default, and
   * premium-only choices are downgraded when `premium` is false. `opts.trial` lets a free player
   * keep the AI voice for their one trial game. Returns { settings, downgraded: [what was changed] }.
   */
  function sanitizeSettings(raw, premium, opts) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const tier = premium ? TIERS.premium : TIERS.free;
    const out = {};
    const downgraded = [];

    const teams = Array.isArray(src.teams) ? src.teams : [];
    out.teams = [0, 1].map((i) => cleanText(teams[i], MAX_TEAM_NAME_LENGTH) || DEFAULT_SETTINGS.teams[i]);
    if (out.teams[0].toLowerCase() === out.teams[1].toLowerCase()) out.teams = DEFAULT_SETTINGS.teams.slice();

    out.audience = getAudience(src.audience) ? src.audience : DEFAULT_SETTINGS.audience;

    const persona = PERSONALITY_MAP[src.personality];
    if (!persona) out.personality = DEFAULT_SETTINGS.personality;
    else if (persona.premium && !premium) {
      out.personality = DEFAULT_SETTINGS.personality;
      downgraded.push('quizmaster');
    } else out.personality = persona.id;

    const topics = [];
    for (const id of Array.isArray(src.topics) ? src.topics : []) {
      const t = TOPIC_MAP[id];
      if (!t || topics.includes(id)) continue;
      if (t.premium && !premium) {
        if (!downgraded.includes('topics')) downgraded.push('topics');
        continue;
      }
      topics.push(id);
    }

    const custom = [];
    for (const c of Array.isArray(src.custom) ? src.custom : []) {
      const text = cleanText(c, MAX_CUSTOM_TOPIC_LENGTH);
      if (!text || custom.some((x) => x.toLowerCase() === text.toLowerCase())) continue;
      if (custom.length >= tier.maxCustomTopics) {
        if (!downgraded.includes('custom topics')) downgraded.push('custom topics');
        continue;
      }
      custom.push(text);
    }
    out.topics = topics.length || custom.length ? topics : ['general'];
    out.custom = custom;

    const diff = DIFFICULTY_MAP[src.difficulty];
    if (!diff) out.difficulty = DEFAULT_SETTINGS.difficulty;
    else if (diff.premium && !premium) {
      out.difficulty = 'hard';
      downgraded.push('difficulty');
    } else out.difficulty = diff.id;

    let count = Math.round(Number(src.count));
    if (!Number.isFinite(count) || count < 1) count = DEFAULT_SETTINGS.count;
    if (count > tier.maxQuestions) {
      count = tier.maxQuestions;
      downgraded.push('number of questions');
    }
    out.count = count;

    const answerSec = Number(src.answerSec);
    out.answerSec = ANSWER_SECONDS.includes(answerSec) ? answerSec : DEFAULT_SETTINGS.answerSec;

    for (const key of ['steals', 'penalty']) {
      out[key] = typeof src[key] === 'boolean' ? src[key] : DEFAULT_SETTINGS[key];
    }
    out.buzzFrom = BUZZ_FROM.some((b) => b.id === src.buzzFrom) ? src.buzzFrom : DEFAULT_SETTINGS.buzzFrom;

    out.voice = src.voice === 'device' ? 'device' : 'studio';
    if (out.voice === 'studio' && !tier.studioVoice && !(opts && opts.trial)) {
      out.voice = 'device';
      downgraded.push('studio voice');
    }
    out.hearing = src.hearing === 'ai' ? 'ai' : 'device';
    if (out.hearing === 'ai' && !tier.aiHearing) {
      out.hearing = 'device';
      downgraded.push('AI hearing');
    }

    const ht = Number(src.handicapTeam);
    const hs = Number(src.handicapSec);
    out.handicapTeam = ht === 0 || ht === 1 ? ht : -1;
    out.handicapSec = HANDICAP_SECONDS.includes(hs) ? hs : DEFAULT_SETTINGS.handicapSec;
    if (out.handicapTeam !== -1 && !tier.handicap) {
      out.handicapTeam = -1;
      downgraded.push('head start');
    }

    return { settings: out, downgraded };
  }

  // ---------- planning ----------

  function shuffle(list, rng) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /** Difficulty level (1–4) of question `i` out of `count`. */
  function levelFor(difficulty, i, count) {
    const d = DIFFICULTY_MAP[difficulty] || DIFFICULTY_MAP.medium;
    if (d.level) return d.level;
    return Math.min(4, 1 + Math.floor((i * 4) / Math.max(1, count)));
  }

  /**
   * One slot per question: which topic and difficulty level it should be. Topics rotate in a
   * shuffled order so the same one rarely comes up twice in a row.
   */
  function planSlots(settings, rng) {
    const random = rng || Math.random;
    const pool = settings.topics
      .map((id) => ({ id, name: TOPIC_MAP[id].name, hint: TOPIC_MAP[id].hint, custom: false }))
      .concat(settings.custom.map((name) => ({ id: 'custom', name, hint: name, custom: true })));
    const slots = [];
    let order = [];
    for (let i = 0; i < settings.count; i++) {
      if (!order.length) {
        order = shuffle(pool, random);
        const prev = slots[slots.length - 1];
        if (prev && order.length > 1 && order[0].name === prev.topic.name) order.push(order.shift());
      }
      slots.push({ topic: order.shift(), level: levelFor(settings.difficulty, i, settings.count) });
    }
    return slots;
  }

  // ---------- lines and scores ----------

  function fillLine(template, vars) {
    return String(template).replace(/\{(\w+)\}/g, (m, key) => (vars && vars[key] != null ? String(vars[key]) : m));
  }

  function pick(list, rng) {
    return list[Math.floor((rng || Math.random)() * list.length)];
  }

  /** Score as shown on screen: 2.5 -> "2½", -1 -> "−1". */
  function formatScore(n) {
    const whole = Math.trunc(n);
    const half = Math.abs(n - whole) >= 0.25;
    if (n < 0) return '−' + formatScore(-n);
    if (!half) return String(whole);
    return (whole === 0 ? '' : String(whole)) + '½';
  }

  /** Score as the quizmaster says it: 2.5 -> "2 and a half", -1 -> "minus 1". */
  function sayScore(n) {
    if (n < 0) return 'minus ' + sayScore(-n);
    const whole = Math.trunc(n);
    const half = Math.abs(n - whole) >= 0.25;
    if (!half) return String(whole);
    return whole === 0 ? 'a half' : `${whole} and a half`;
  }

  return {
    TOPICS,
    DIFFICULTIES,
    LEVEL_NAMES,
    AUDIENCES,
    COUNTS,
    ANSWER_SECONDS,
    HANDICAP_SECONDS,
    BUZZ_FROM,
    MAX_CUSTOM_TOPIC_LENGTH,
    MAX_TEAM_NAME_LENGTH,
    PERSONALITIES,
    TIERS,
    PREMIUM_FEATURES,
    DEFAULT_SETTINGS,
    getTopic,
    getDifficulty,
    getAudience,
    getPersonality,
    sanitizeSettings,
    planSlots,
    levelFor,
    shuffle,
    fillLine,
    sampleLine,
    pick,
    formatScore,
    sayScore,
    cleanText
  };
});
