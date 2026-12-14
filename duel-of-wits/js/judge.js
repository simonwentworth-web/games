/*
 * Duel of Wits — local answer matching and scoring.
 *
 * Speech recognition hands us things like "um I think it's the river Nile" or "nineteen sixty
 * nine". This file normalises those and compares them with a question's accepted answers. It is
 * the whole judge when no AI is available, and a fast path when it is: an exact match is ruled
 * correct straight away, without waiting for the AI.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DWJudge = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SMALL = {
    zero: 0, oh: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
    ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
    seventeen: 17, eighteen: 18, nineteen: 19
  };
  const TENS = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  const SCALES = { hundred: 100, thousand: 1000, million: 1000000 };

  const LEADING_PHRASES = [
    'i think the answer is', 'i think its', 'i think it is', 'i think', 'i believe its', 'i believe',
    'the answer is', 'answer is', 'is it', 'its', 'it is', 'it was', 'thats', 'that is', 'maybe',
    'is that', 'how about', 'we think', 'we say', 'i say', 'i guess', 'oh', 'ok', 'okay', 'right'
  ];
  const FILLERS = new Set(['um', 'umm', 'uh', 'uhh', 'er', 'erm', 'err', 'hmm', 'hm', 'ah', 'mm', 'like']);
  const ARTICLES = new Set(['the', 'a', 'an']);

  function stripAccents(s) {
    return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
  }

  // Number words to digits: "nineteen sixty nine" -> "1969", "two hundred and six" -> "206".
  function wordsToNumbers(tokens) {
    const out = [];
    let i = 0;
    while (i < tokens.length) {
      const t = tokens[i];
      if (!(t in SMALL) && !(t in TENS) && !(t in SCALES)) {
        out.push(t);
        i++;
        continue;
      }
      // Year style: two groups of 10-99, e.g. "nineteen sixty nine", "eighteen oh five".
      const year = readYear(tokens, i);
      if (year) {
        out.push(String(year.value));
        i = year.next;
        continue;
      }
      let total = 0;
      let current = 0;
      let used = 0;
      let j = i;
      while (j < tokens.length) {
        const w = tokens[j];
        if (w in SMALL && w !== 'oh') current += SMALL[w];
        else if (w in TENS) current += TENS[w];
        else if (w === 'hundred') current = (current || 1) * 100;
        else if (w === 'thousand' || w === 'million') {
          total += (current || 1) * SCALES[w];
          current = 0;
        } else if (w === 'and' && used && j + 1 < tokens.length && (tokens[j + 1] in SMALL || tokens[j + 1] in TENS)) {
          // "two hundred and six"
        } else break;
        used++;
        j++;
      }
      if (!used) {
        out.push(t);
        i++;
        continue;
      }
      out.push(String(total + current));
      i = j;
    }
    return out;
  }

  function twoDigit(tokens, i) {
    const a = tokens[i];
    if (a in TENS) {
      const b = tokens[i + 1];
      if (b in SMALL && SMALL[b] > 0 && SMALL[b] < 10 && b !== 'oh') return { value: TENS[a] + SMALL[b], next: i + 2 };
      return { value: TENS[a], next: i + 1 };
    }
    if (a in SMALL && SMALL[a] >= 10) return { value: SMALL[a], next: i + 1 };
    return null;
  }

  function readYear(tokens, i) {
    const first = twoDigit(tokens, i);
    if (!first || first.value < 10) return null;
    const j = first.next;
    if (tokens[j] === 'hundred') {
      // "nineteen hundred" -> 1900
      if (first.value >= 11 && first.value <= 20 && !(tokens[j + 1] in SMALL) && !(tokens[j + 1] in TENS) && tokens[j + 1] !== 'and') {
        return { value: first.value * 100, next: j + 1 };
      }
      return null;
    }
    if (tokens[j] === 'oh' && tokens[j + 1] in SMALL && SMALL[tokens[j + 1]] < 10) {
      return { value: first.value * 100 + SMALL[tokens[j + 1]], next: j + 2 };
    }
    const second = twoDigit(tokens, j);
    if (!second || second.value < 10) return null;
    return { value: first.value * 100 + second.value, next: second.next };
  }

  /** Lower-case, accent-free words with fillers, lead-ins and articles removed. */
  function normalize(text) {
    let s = stripAccents(String(text || '').toLowerCase())
      .replace(/&/g, ' and ')
      .replace(/(\d),(\d{3})/g, '$1$2')
      .replace(/['’`]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    let tokens = s ? s.split(' ') : [];
    tokens = tokens.filter((t) => !FILLERS.has(t));
    // Peel lead-ins such as "um I think it's" (repeatedly, they stack up).
    let changed = true;
    while (changed && tokens.length) {
      changed = false;
      const joined = tokens.join(' ');
      for (const phrase of LEADING_PHRASES) {
        if (joined === phrase) break;
        if (joined.startsWith(phrase + ' ')) {
          tokens = tokens.slice(phrase.split(' ').length);
          changed = true;
          break;
        }
      }
    }
    tokens = wordsToNumbers(tokens);
    const kept = tokens.filter((t) => !ARTICLES.has(t));
    return (kept.length ? kept : tokens).join(' ');
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }

  function similarity(a, b) {
    const max = Math.max(a.length, b.length);
    return max ? 1 - levenshtein(a, b) / max : 1;
  }

  const isNumber = (s) => /^\d+$/.test(s);

  // Does `heard` contain `target` as whole words?
  function containsPhrase(heard, target) {
    return (' ' + heard + ' ').includes(' ' + target + ' ');
  }

  /**
   * How well does one heard text match one list of answers?
   * Returns 'exact' | 'contains' | 'fuzzy' | null.
   */
  function matchList(heardNorm, answers) {
    let best = null;
    const rank = { exact: 3, contains: 2, fuzzy: 1 };
    for (const answer of answers) {
      const target = normalize(answer);
      if (!target) continue;
      let m = null;
      if (heardNorm === target || heardNorm.replace(/ /g, '') === target.replace(/ /g, '')) m = 'exact';
      else if (isNumber(target)) m = containsPhrase(heardNorm, target) && heardNorm.split(' ').filter(isNumber).length === 1 ? 'contains' : null;
      else if (containsPhrase(heardNorm, target) && heardNorm.split(' ').length <= target.split(' ').length + 3) m = 'contains';
      else if (target.length >= 5 && !isNumber(heardNorm) && similarity(heardNorm, target) >= 0.8) m = 'fuzzy';
      else if (target.length >= 4 && heardNorm.length >= 4) {
        // Fuzzy against each run of words the same length as the target ("the river nial" vs "nile").
        const words = heardNorm.split(' ');
        const n = target.split(' ').length;
        for (let i = 0; i + n <= words.length && words.length <= n + 3; i++) {
          if (similarity(words.slice(i, i + n).join(' '), target) >= 0.84) {
            m = 'fuzzy';
            break;
          }
        }
      }
      if (m && (!best || rank[m] > rank[best])) best = m;
    }
    return best;
  }

  /**
   * Rule on an answer locally.
   *   question: { answer, accept: [], partial: [] }
   *   heard: string or array of alternative transcripts (best first)
   * Returns { verdict: 'correct'|'partial'|'incorrect', confidence: 'exact'|'contains'|'fuzzy'|'none'|'silent' }.
   */
  function localJudge(question, heard) {
    const alternatives = (Array.isArray(heard) ? heard : [heard]).map(normalize).filter(Boolean);
    if (!alternatives.length) return { verdict: 'incorrect', confidence: 'silent' };
    const full = [question.answer].concat(question.accept || []);
    const partial = question.partial || [];
    const order = ['exact', 'contains', 'fuzzy'];
    for (const level of order) {
      for (const alt of alternatives) {
        if (matchList(alt, full) === level) return { verdict: 'correct', confidence: level };
      }
      for (const alt of alternatives) {
        if (matchList(alt, partial) === level) return { verdict: 'partial', confidence: level };
      }
    }
    return { verdict: 'incorrect', confidence: 'none' };
  }

  /** Points for a ruling. */
  function pointsFor(verdict, settings) {
    if (verdict === 'correct') return 1;
    if (verdict === 'partial') return 0.5;
    if (verdict === 'incorrect') return settings && settings.penalty === false ? 0 : -1;
    return 0;
  }

  /** True when the words are only "um", "er" and the like, so we should keep listening. */
  function isOnlyFiller(text) {
    const words = stripAccents(String(text || '').toLowerCase()).replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
    return words.every((w) => FILLERS.has(w));
  }

  return { normalize, localJudge, pointsFor, isOnlyFiller, similarity, _internals: { wordsToNumbers, matchList } };
});
