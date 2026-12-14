/*
 * Duel of Wits — built-in question bank.
 *
 * Used when there is no AI (static hosting, no API key, or the AI fails), so the game always
 * works. Every question has a short spoken answer; `accept` lists other ways of saying it that get
 * full credit, `partial` lists answers worth half a point. Levels: 1 easy, 2 medium, 3 hard,
 * 4 brainbox. Facts were chosen to be stable (no "current champion" style questions).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./data.js'));
  else root.DWBank = factory(root.DWData);
})(typeof self !== 'undefined' ? self : this, function (DATA) {
  'use strict';

  // [topic, level, question, answer, accept?, partial?, fact?]
  const RAW = [
    // ----- general -----
    ['general', 1, 'How many days are there in a leap year?', '366', [], [], 'The extra day, 29 February, keeps the calendar in step with the Earth’s orbit.'],
    ['general', 1, 'What colour do you get if you mix blue and yellow paint?', 'Green'],
    ['general', 1, 'How many sides does a hexagon have?', 'Six', [], [], 'Bees build hexagonal cells because the shape wastes no space.'],
    ['general', 2, 'Which famous San Francisco bridge is painted a colour called International Orange?', 'Golden Gate Bridge', ['Golden Gate']],
    ['general', 2, 'How many hours are there in three days?', '72'],
    ['general', 2, 'Which chess piece can only ever move diagonally?', 'Bishop', ['bishops']],
    ['general', 2, "The name of which toy comes from the Danish words for 'play well'?", 'Lego', ['legos', 'lego bricks'], [], 'In Danish, “leg godt” means “play well”.'],
    ['general', 3, 'What is the longest river in the United Kingdom?', 'River Severn', ['Severn']],
    ['general', 3, 'How many minutes are there in a day?', '1440'],
    ['general', 3, 'Which language has the most native speakers in the world?', 'Mandarin Chinese', ['Mandarin', 'Chinese']],
    ['general', 3, 'What is the only number whose name in English has as many letters as its value?', 'Four'],
    ['general', 3, 'What is the national animal of Scotland?', 'Unicorn', ['the unicorn', 'unicorns']],
    ['general', 4, 'In a standard pack of cards, which king is the only one without a moustache?', 'King of Hearts', ['Hearts']],

    // ----- science -----
    ['science', 1, 'What gas do plants take in from the air to make their food?', 'Carbon dioxide', ['CO2', 'C O 2', 'CO two']],
    ['science', 1, 'Which organ pumps blood around your body?', 'Heart', ['the heart']],
    ['science', 1, 'What force pulls objects towards the Earth?', 'Gravity'],
    ['science', 1, 'Which gas, with the chemical symbol O, do we need to breathe?', 'Oxygen'],
    ['science', 2, 'What is the hardest natural substance on Earth?', 'Diamond', ['diamonds']],
    ['science', 2, 'How many bones are there in the adult human body?', '206'],
    ['science', 2, 'What is the boiling point of water at sea level, in degrees Celsius?', '100', ['100 degrees']],
    ['science', 2, 'Which part of a cell contains its genetic material?', 'Nucleus', ['the nucleus']],
    ['science', 2, 'Which blood cells help your body fight infection?', 'White blood cells', ['white cells', 'leukocytes', 'leucocytes', 'white blood cell']],
    ['science', 3, "What is the most abundant gas in the Earth's atmosphere?", 'Nitrogen', [], [], 'About 78 percent of the air is nitrogen; only about 21 percent is oxygen.'],
    ['science', 3, 'Which scientist came up with the theory of general relativity?', 'Albert Einstein', ['Einstein']],
    ['science', 3, 'Which element has the atomic number 1?', 'Hydrogen'],
    ['science', 4, 'What is the smallest bone in the human body, found in the ear?', 'Stapes', ['stirrup', 'the stirrup', 'stapes bone']],
    ['science', 4, 'What is it called when a solid turns straight into a gas without melting?', 'Sublimation'],
    ['science', 4, 'To the nearest hundred thousand, how many kilometres per second does light travel?', '300,000', ['300,000 kilometres per second']],

    // ----- geography -----
    ['geography', 1, 'What is the capital city of France?', 'Paris'],
    ['geography', 1, 'On which continent is Egypt?', 'Africa'],
    ['geography', 1, 'What is the largest ocean on Earth?', 'Pacific Ocean', ['Pacific']],
    ['geography', 2, 'What is the capital city of Australia?', 'Canberra', [], [], 'Canberra was purpose-built as a compromise between Sydney and Melbourne.'],
    ['geography', 2, 'What is the longest river in Africa?', 'Nile', ['River Nile']],
    ['geography', 2, 'In which country is the ancient Inca city of Machu Picchu?', 'Peru'],
    ['geography', 2, 'What is the tallest mountain in the world above sea level?', 'Mount Everest', ['Everest', 'Mt Everest']],
    ['geography', 2, 'Off the coast of which country is the Great Barrier Reef?', 'Australia'],
    ['geography', 2, 'What is the smallest country in the world by area?', 'Vatican City', ['Vatican', 'the Vatican', 'Holy See']],
    ['geography', 3, 'What is the capital city of Canada?', 'Ottawa'],
    ['geography', 3, 'What is the largest hot desert in the world?', 'Sahara', ['Sahara Desert']],
    ['geography', 3, 'What is the capital city of New Zealand?', 'Wellington'],
    ['geography', 4, 'Which river flows through Baghdad?', 'Tigris', ['River Tigris']],
    ['geography', 4, 'Lake Titicaca lies on the border of Peru and which other country?', 'Bolivia'],

    // ----- history -----
    ['history', 1, 'In which country are the pyramids of Giza?', 'Egypt'],
    ['history', 1, 'Which ancient people built the Colosseum?', 'The Romans', ['Romans', 'Ancient Romans', 'Roman']],
    ['history', 1, 'Who was the first person to walk on the Moon?', 'Neil Armstrong', ['Armstrong']],
    ['history', 2, 'In what year did the Titanic sink?', '1912'],
    ['history', 2, 'Who was the first President of the United States?', 'George Washington', ['Washington']],
    ['history', 2, 'Which British queen reigned for over 70 years, until 2022?', 'Elizabeth II', ['Queen Elizabeth', 'Elizabeth', 'Queen Elizabeth II', 'Queen Elizabeth the Second', 'Elizabeth the Second']],
    ['history', 3, 'In which year did the Second World War end?', '1945'],
    ['history', 3, 'Which ship carried the Pilgrims to America in 1620?', 'Mayflower', ['The Mayflower']],
    ['history', 3, 'Who was the British Prime Minister for most of the Second World War?', 'Winston Churchill', ['Churchill']],
    ['history', 3, "Which boy pharaoh's tomb was discovered by Howard Carter in 1922?", 'Tutankhamun', ['Tutankhamen', 'Tutankhamon', 'King Tut', 'Tut']],
    ['history', 3, 'Who was the first woman to win a Nobel Prize?', 'Marie Curie', ['Curie', 'Madame Curie']],
    ['history', 3, 'Which Roman emperor ordered a wall to be built across northern England?', 'Hadrian', ['Emperor Hadrian']],
    ['history', 3, 'In which year did the Berlin Wall fall?', '1989'],
    ['history', 4, 'In which year was the Battle of Hastings?', '1066'],
    ['history', 4, 'Which city was the capital of the Byzantine Empire?', 'Constantinople', ['Byzantium'], ['Istanbul']],

    // ----- animals -----
    ['animals', 1, 'How many legs does a spider have?', 'Eight'],
    ['animals', 1, 'What do caterpillars turn into?', 'Butterflies', ['butterfly', 'moths', 'moth', 'butterflies or moths', 'butterfly or moth']],
    ['animals', 1, 'Which big cat is known as the king of the jungle?', 'Lion', ['lions']],
    ['animals', 1, 'What do giant pandas mostly eat?', 'Bamboo'],
    ['animals', 2, 'What is the largest animal that has ever lived?', 'Blue whale', ['blue whales'], ['whale']],
    ['animals', 2, 'What is a baby kangaroo called?', 'Joey'],
    ['animals', 2, 'How many hearts does an octopus have?', 'Three'],
    ['animals', 2, 'What is the fastest land animal?', 'Cheetah', ['cheetahs']],
    ['animals', 2, 'Which bird is the fastest animal on Earth when it dives?', 'Peregrine falcon', ['peregrine'], ['falcon']],
    ['animals', 3, 'What is a group of crows called?', 'A murder', ['murder', 'murder of crows']],
    ['animals', 3, 'Which is the only mammal that can truly fly?', 'Bat', ['bats']],
    ['animals', 3, 'Apart from the echidna, which is the only mammal that lays eggs?', 'Platypus', ['duck-billed platypus']],
    ['animals', 3, "What colour is a polar bear's skin?", 'Black', [], [], 'Their fur is actually see-through; it only looks white.'],
    ['animals', 4, 'How many compartments does a cow’s stomach have?', 'Four'],

    // ----- sport -----
    ['sport', 1, 'How many players does each team have on the pitch in a football match?', 'Eleven'],
    ['sport', 1, 'In which sport would you hit a shuttlecock?', 'Badminton'],
    ['sport', 1, 'How many rings are there on the Olympic flag?', 'Five'],
    ['sport', 2, 'In tennis, what word means a score of zero?', 'Love'],
    ['sport', 2, 'How many holes are there in a standard round of golf?', '18'],
    ['sport', 2, 'In which city were the 2012 Summer Olympics held?', 'London'],
    ['sport', 2, "Which sport uses the terms 'birdie', 'eagle' and 'albatross'?", 'Golf'],
    ['sport', 3, 'In snooker, how many points is the black ball worth?', 'Seven'],
    ['sport', 3, 'How many players are on the pitch for one team in rugby union?', '15'],
    ['sport', 3, 'In cricket, how many balls are there in a standard over?', 'Six'],
    ['sport', 3, 'In which country were the first modern Olympic Games held, in 1896?', 'Greece', ['Athens']],
    ['sport', 3, 'In which sport do teams compete for the Ryder Cup?', 'Golf'],
    ['sport', 4, 'How long is a marathon, to the nearest mile?', '26 miles', ['26', '26.2', '26.2 miles', '26 point 2 miles']],
    ['sport', 4, 'What is the maximum break in snooker, without free balls?', '147'],

    // ----- music (premium) -----
    ['music', 1, 'How many strings does a standard guitar have?', 'Six'],
    ['music', 2, 'Which instrument usually has 88 keys?', 'Piano', ['the piano', 'pianos']],
    ['music', 2, 'Which band was made up of John, Paul, George and Ringo?', 'The Beatles', ['Beatles']],
    ['music', 3, "Which composer wrote 'The Four Seasons'?", 'Vivaldi', ['Antonio Vivaldi']],
    ['music', 3, 'How many lines are there on a musical stave?', 'Five'],
    ['music', 4, 'Which composer wrote his Ninth Symphony after he had become deaf?', 'Beethoven', ['Ludwig van Beethoven']],

    // ----- film & TV (premium) -----
    ['film', 1, "What is the name of the snowman in Disney's Frozen?", 'Olaf'],
    ['film', 1, 'What kind of fish is Nemo?', 'Clownfish', ['clown fish', 'anemonefish', 'anemone fish']],
    ['film', 2, 'Which school of witchcraft and wizardry does Harry Potter go to?', 'Hogwarts'],
    ['film', 3, 'Which film is about a great white shark terrorising the town of Amity Island?', 'Jaws'],
    ['film', 3, "In the 1939 film The Wizard of Oz, what colour are Dorothy's slippers?", 'Ruby red', ['red', 'ruby']],
    ['film', 4, 'Who directed both Jurassic Park and E.T.?', 'Steven Spielberg', ['Spielberg']],

    // ----- books (premium) -----
    ['books', 1, 'In the fairy tale, what does Jack swap for the magic beans?', 'A cow', ['cow', 'the cow', 'his cow']],
    ['books', 1, "In Charlotte's Web, what kind of animal is Charlotte?", 'Spider', ['a spider']],
    ['books', 2, 'Who wrote the Harry Potter books?', 'J. K. Rowling', ['JK Rowling', 'Rowling', 'Joanne Rowling']],
    ['books', 2, 'Which bear from Peru loves marmalade sandwiches?', 'Paddington', ['Paddington Bear']],
    ['books', 3, 'Which author created the detective Sherlock Holmes?', 'Arthur Conan Doyle', ['Conan Doyle', 'Sir Arthur Conan Doyle'], ['Doyle']],
    ['books', 4, "Which novel begins: 'It is a truth universally acknowledged'?", 'Pride and Prejudice'],
    ['books', 4, 'Who wrote Animal Farm?', 'George Orwell', ['Orwell', 'Eric Blair']],

    // ----- space (premium) -----
    ['space', 1, 'Which planet is known as the Red Planet?', 'Mars'],
    ['space', 2, 'What is the largest planet in our solar system?', 'Jupiter'],
    ['space', 2, 'Which planet is famous for its bright rings?', 'Saturn'],
    ['space', 2, 'What is the name of the galaxy we live in?', 'The Milky Way', ['Milky Way']],
    ['space', 3, 'How many planets are there in our solar system?', 'Eight'],
    ['space', 3, 'What was the first artificial satellite, launched in 1957?', 'Sputnik', ['Sputnik 1']],
    ['space', 4, 'Which is the hottest planet in our solar system?', 'Venus', [], [], 'Venus is hotter than Mercury because its thick atmosphere traps heat.'],

    // ----- food (premium) -----
    ['food', 1, 'What is the main ingredient of guacamole?', 'Avocado', ['avocados']],
    ['food', 2, 'Which country does paella come from?', 'Spain'],
    ['food', 2, 'What is the main ingredient of hummus?', 'Chickpeas', ['chickpea', 'chick peas', 'garbanzo beans', 'garbanzos']],
    ['food', 3, 'Which nut is used to make marzipan?', 'Almond', ['almonds']],
    ['food', 4, 'What kind of pastry is used to make profiteroles?', 'Choux pastry', ['choux', 'shoe pastry', 'shoo pastry']],
    ['food', 4, 'The spice saffron comes from which flower?', 'Crocus', ['saffron crocus', 'crocuses']],

    // ----- tech & games (premium) -----
    ['tech', 1, "What does 'www' stand for in a web address?", 'World Wide Web'],
    ['tech', 2, 'Which company makes the iPhone?', 'Apple'],
    ['tech', 2, 'In which video game do players build with blocks and dodge creepers?', 'Minecraft'],
    ['tech', 3, "What does 'CPU' stand for?", 'Central processing unit', ['central processor unit'], ['processing unit', 'central processor']],
    ['tech', 4, 'Who is often called the first computer programmer, for her work with Charles Babbage?', 'Ada Lovelace', ['Lovelace', 'Countess of Lovelace'], ['Ada']],

    // ----- myths (premium) -----
    ['myths', 1, 'In Greek myth, who had snakes for hair and could turn people to stone?', 'Medusa'],
    ['myths', 2, 'Who is the Norse god of thunder?', 'Thor'],
    ['myths', 2, 'Who was king of the Greek gods?', 'Zeus'],
    ['myths', 3, 'What was the name of the winged horse of Greek myth?', 'Pegasus'],
    ['myths', 3, 'Which Greek hero killed the Minotaur?', 'Theseus'],
    ['myths', 4, 'Which Roman god gives his name to the month of March?', 'Mars'],

    // ----- words (premium) -----
    ['words', 1, 'How many letters are there in the English alphabet?', '26'],
    ['words', 2, "What is the word for something that reads the same backwards as forwards, like 'level'?", 'Palindrome', ['palindromes']],
    ['words', 2, "What is the plural of 'mouse', the animal?", 'Mice'],
    ['words', 3, "Which language does the word 'kindergarten' come from?", 'German'],
    ['words', 3, "What do we call words that sound the same but mean different things, like 'flour' and 'flower'?", 'Homophones', ['homophone']],
    ['words', 3, "What does the Latin phrase 'carpe diem' mean?", 'Seize the day', ['pluck the day'], ['enjoy the day', 'make the most of the day', 'take the day']],

    // ----- maths (premium) -----
    ['maths', 1, 'What is seven times eight?', '56'],
    ['maths', 1, 'How many degrees are there in a right angle?', '90'],
    ['maths', 2, 'What is half of 150?', '75'],
    ['maths', 2, 'What is 12 squared?', '144'],
    ['maths', 3, 'What is 15 percent of 200?', '30'],
    ['maths', 3, 'What is the square root of 225?', '15'],
    ['maths', 4, 'What is the next prime number after 31?', '37'],

    // ----- art (premium) -----
    ['art', 1, 'What colour do you get when you mix red and white paint?', 'Pink'],
    ['art', 2, 'Who painted the Mona Lisa?', 'Leonardo da Vinci', ['Leonardo', 'da Vinci']],
    ['art', 2, "Which Dutch artist painted 'The Starry Night'?", 'Vincent van Gogh', ['Van Gogh']],
    ['art', 3, 'In which city is the Louvre museum?', 'Paris'],
    ['art', 3, 'Which artist painted the ceiling of the Sistine Chapel?', 'Michelangelo'],
    ['art', 3, 'Which Spanish artist helped invent Cubism?', 'Pablo Picasso', ['Picasso']],
    ['art', 4, 'Which pop artist is famous for his paintings of soup cans?', 'Andy Warhol', ['Warhol']]
  ];

  const BANK = RAW.map(([topic, level, q, answer, accept, partial, fact], i) => ({
    id: 'b' + (i + 1),
    topicId: topic,
    topic: DATA.getTopic(topic).name,
    level,
    q,
    answer,
    accept: accept || [],
    partial: partial || [],
    fact: fact || ''
  }));

  const key = (q) => q.q.toLowerCase();

  /**
   * Pick questions for a game from the bank, following the planned slots (topic + level).
   * `avoid` is a list of recently asked questions (texts or answers) to skip where possible.
   */
  function pickFromBank(settings, slots, avoid, rng) {
    const random = rng || Math.random;
    const recent = new Set((avoid || []).map((s) => String(s).toLowerCase()));
    const allowed = new Set(settings.topics);
    const kids = settings.audience === 'kids';
    const used = new Set();
    const out = [];
    for (const slot of slots) {
      const target = kids ? Math.min(slot.level, 2) : slot.level;
      const tiers = [
        (q) => q.topicId === slot.topic.id,
        (q) => allowed.has(q.topicId),
        (q) => q.topicId === 'general' || !DATA.getTopic(q.topicId).premium,
        () => true
      ];
      let choice = null;
      for (const freshOnly of [true, false]) {
        for (const fits of tiers) {
          const pool = BANK.filter((q) => fits(q) && !used.has(q.id) && (!freshOnly || (!recent.has(key(q)) && !recent.has(q.answer.toLowerCase()))));
          if (!pool.length) continue;
          const best = Math.min(...pool.map((q) => Math.abs(q.level - target)));
          const close = pool.filter((q) => Math.abs(q.level - target) === best);
          choice = close[Math.floor(random() * close.length)];
          break;
        }
        if (choice) break;
      }
      if (!choice) break; // bank exhausted
      used.add(choice.id);
      out.push(Object.assign({}, choice, { source: 'bank' }));
    }
    return out;
  }

  return { BANK, pickFromBank };
});
