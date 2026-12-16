/*
 * Duel of Wits — the artwork: each quizmaster's colours and portrait, the topic stickers and the
 * small interface icons. Plain SVG strings drawn on a 64 × 64 grid, so they stay crisp on any
 * screen and need no image files.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DWArt = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const INK = '#1E1B4B';
  const PAPER = '#FFF6E9';
  const BERRY = '#C42A62';
  const TEAL = '#0B7A6E';
  const SUN = '#FFC93C';
  const MINT = '#9ADBC5';

  const svg = (body, extra) =>
    `<svg viewBox="0 0 64 64" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"${extra || ''}>${body}</svg>`;

  // ---------- quizmasters: card colour, text colour, portrait ----------
  const s = `stroke="${INK}"`;
  const snowArm = `<path d="M32 31V7M25.5 12.5 32 19l6.5-6.5M27 23l5 5 5-5"/>`;
  const PERSONAS = {
    max: {
      bg: SUN,
      fg: INK,
      art: `<path fill="${INK}" ${s} d="M20 7h24l-2 29H22z"/><path fill="${BERRY}" ${s} stroke-width="2.5" d="M21.4 27h21.2l-.6 8H22z"/><path fill="${INK}" ${s} d="M8 38c0-3 9-4.5 24-4.5S56 35 56 38s-9 5-24 5S8 41 8 38z"/><path fill="${BERRY}" ${s} d="M32 52 20 45v14zM32 52l12-7v14z"/><circle cx="32" cy="52" r="3.5" fill="${BERRY}" ${s}/><path fill="${PAPER}" stroke="none" d="M52 6l1.8 4.2L58 12l-4.2 1.8L52 18l-1.8-4.2L46 12l4.2-1.8z"/>`
    },
    hoot: {
      bg: MINT,
      fg: INK,
      art: `<path fill="#C98B5A" ${s} d="M13 30c0-9 8-14 19-14s19 5 19 14v10c0 11-8 19-19 19S13 51 13 40z"/><circle cx="24" cy="33" r="8" fill="${PAPER}" ${s}/><circle cx="40" cy="33" r="8" fill="${PAPER}" ${s}/><circle cx="25.5" cy="33.5" r="3.4" fill="${INK}" stroke="none"/><circle cx="38.5" cy="33.5" r="3.4" fill="${INK}" stroke="none"/><path fill="${SUN}" ${s} stroke-width="2.5" d="M28.5 41h7L32 47z"/><path ${s} stroke-width="2.5" d="M26 52l2 2 2-2M34 52l2 2 2-2"/><path fill="${INK}" ${s} d="M22 14v6c3 2 6.5 2.6 10 2.6s7-.6 10-2.6v-6"/><path fill="${INK}" ${s} d="M32 4 52 11 32 18 12 11z"/><path stroke="${SUN}" stroke-width="2.5" d="M48 12.5V22"/><circle cx="48" cy="24" r="2.4" fill="${SUN}" stroke="none"/>`
    },
    frost: {
      bg: '#BFD7F2',
      fg: INK,
      art: `<g ${s} stroke-width="4">${[0, 60, 120, 180, 240, 300].map((a) => `<g transform="rotate(${a} 32 32)">${snowArm}</g>`).join('')}</g><path fill="${PAPER}" ${s} stroke-width="3" d="M32 25.5l5.6 3.25v6.5L32 38.5l-5.6-3.25v-6.5z"/>`
    },
    blaze: {
      bg: '#E8590C',
      fg: PAPER,
      art: `<path fill="${PAPER}" ${s} stroke-width="2.5" d="M44 20c3-8.5 9.5-12 15-11-2.5 4-6 9.5-11 13z"/><path fill="${INK}" ${s} d="M4 47c6-19 16.5-29 28-29s22 10 28 29c-7.5-4-16-5.5-28-5.5S11.5 43 4 47z"/><path stroke="${SUN}" stroke-width="3" d="M9.5 43c7-3.4 14.5-5 22.5-5s15.5 1.6 22.5 5"/><path stroke="${PAPER}" stroke-width="3.5" d="M23.5 24.5l17 11M40.5 24.5l-17 11"/><circle cx="32" cy="28" r="6.8" fill="${PAPER}" stroke="none"/><rect x="28.3" y="31.5" width="7.4" height="5" rx="1.4" fill="${PAPER}"/><circle cx="29.6" cy="27.6" r="1.8" fill="${INK}" stroke="none"/><circle cx="34.4" cy="27.6" r="1.8" fill="${INK}" stroke="none"/><path stroke="${INK}" stroke-width="1.4" d="M30.5 33.5v2.5M33.5 33.5v2.5"/>`
    },
    circuit: {
      bg: '#3B37A8',
      fg: PAPER,
      art: `<path stroke="${PAPER}" d="M32 15V8"/><circle cx="32" cy="7" r="3.5" fill="${SUN}" ${s} stroke-width="2.5"/><rect x="6" y="27" width="6" height="11" rx="2.5" fill="${MINT}" ${s} stroke-width="2.5"/><rect x="52" y="27" width="6" height="11" rx="2.5" fill="${MINT}" ${s} stroke-width="2.5"/><rect x="11" y="15" width="42" height="35" rx="9" fill="${PAPER}" ${s}/><circle cx="23.5" cy="31" r="5.2" fill="${SUN}" ${s} stroke-width="3"/><circle cx="40.5" cy="31" r="5.2" fill="${SUN}" ${s} stroke-width="3"/><circle cx="23.5" cy="31" r="1.6" fill="${INK}" stroke="none"/><circle cx="40.5" cy="31" r="1.6" fill="${INK}" stroke="none"/><path ${s} d="M17.5 22.5l10 3M46.5 22.5l-10 3"/><rect x="22" y="40" width="20" height="5" rx="2" fill="${INK}" stroke="none"/><path stroke="${PAPER}" stroke-width="1.6" d="M27 40v5M32 40v5M37 40v5"/><path fill="${MINT}" ${s} stroke-width="2.5" d="M24 50h16l-2 7H26z"/>`
    },
    roxy: {
      bg: '#7B3FE4',
      fg: PAPER,
      art: `<path fill="${INK}" ${s} d="M19 39l4 14h7l-3-14z"/><path fill="${SUN}" ${s} d="M13 25h8l22-12v38L21 39h-8c-2.5 0-4.5-2-4.5-4.5v-5c0-2.5 2-4.5 4.5-4.5z"/><ellipse cx="43" cy="32" rx="4.5" ry="19" fill="${PAPER}" ${s}/><path stroke="${PAPER}" stroke-width="3.5" d="M52 24c2.5 4.5 2.5 11.5 0 16M57 18c5 8 5 20 0 28"/><path stroke="${INK}" stroke-width="2.5" d="M21 25v14"/>`
    },
    gumdrop: {
      bg: '#F7A8C4',
      fg: INK,
      art: `<path fill="${MINT}" ${s} d="M13 35h38l-5.5 22h-27z"/><path ${s} stroke-width="2.5" d="M23 35l2 22M32 35v22M41 35l-2 22"/><path fill="${PAPER}" ${s} d="M12 36c-4-1-5-7.5-.5-9.5-1-5.5 4-9.5 9.5-8 1.5-5.5 8-8.5 13-6 4.5-3 11-1.5 12.5 4 5.5-.5 9.5 4.5 7.5 9.5 4.5 2 3.5 9-1 10z"/><path stroke="${BERRY}" stroke-width="2.5" d="M21 25l3-1.5M30 21l2.5 2M40 24.5l3-1M26 31l2.5 1.5M37 30.5l3 .5"/><path ${s} stroke-width="2.5" d="M33 8.5c.5-3 3-5 6-5"/><circle cx="32" cy="12" r="5" fill="${BERRY}" ${s} stroke-width="2.5"/>`
    }
  };

  // ---------- topics: sticker colour and icon ----------
  // `f` parts take the sticker's accent fill; everything else is drawn in ink.
  const TOPIC_COLORS = [SUN, MINT, '#BFD7F2', '#FFB38A', '#F7A8C4', '#CDB8FF'];
  const TOPIC_ICONS = {
    general: `<path class="f" d="M32 7C21.5 7 14 14.8 14 24.5c0 6.6 3.6 10.6 6.6 14 2 2.3 3.4 4.6 3.4 7.5h16c0-2.9 1.4-5.2 3.4-7.5 3-3.4 6.6-7.4 6.6-14C50 14.8 42.5 7 32 7z"/><path d="M25 52h14M27 58h10M27 29l5 5 5-5M32 34v12"/>`,
    science: `<path class="f" stroke="none" d="M18.4 40h27.2l4.9 9.5c1.5 3.5-.5 6.5-4.5 6.5H18c-4 0-6-3-4.5-6.5z"/><path d="M24 7h16M27 7v17L13 50c-2.2 4 .3 7 4.6 7h28.8c4.3 0 6.8-3 4.6-7L37 24V7"/><circle cx="28" cy="48" r="2.5" fill="currentColor" stroke="none"/><circle cx="36.5" cy="51" r="1.8" fill="currentColor" stroke="none"/><path d="M27 17h5"/>`,
    geography: `<circle class="f" cx="32" cy="32" r="24"/><ellipse cx="32" cy="32" rx="10" ry="24"/><path d="M8 32h48M12 19.5h40M12 44.5h40"/>`,
    history: `<path class="f" d="M7 22 32 8l25 14z"/><path d="M10 22h44M16 27v19M26.5 27v19M37.5 27v19M48 27v19M11 51h42M7 57h50"/>`,
    animals: `<path class="f" d="M32 33c-7.5 0-15 8.5-15 15.5 0 4.6 3.4 7.5 7.5 7.5 3 0 5-1.6 7.5-1.6s4.5 1.6 7.5 1.6c4.1 0 7.5-2.9 7.5-7.5C47 41.5 39.5 33 32 33z"/><ellipse class="f" cx="15.5" cy="28" rx="5" ry="6.5" transform="rotate(-24 15.5 28)"/><ellipse class="f" cx="25.5" cy="16" rx="5" ry="6.8" transform="rotate(-8 25.5 16)"/><ellipse class="f" cx="38.5" cy="16" rx="5" ry="6.8" transform="rotate(8 38.5 16)"/><ellipse class="f" cx="48.5" cy="28" rx="5" ry="6.5" transform="rotate(24 48.5 28)"/>`,
    sport: `<circle class="f" cx="32" cy="32" r="24"/><path fill="currentColor" d="M32 24l7.6 5.5-2.9 9h-9.4l-2.9-9z"/><path d="M32 24V8.5M39.6 29.5l14.6-4.8M36.7 38.5l9 12.5M27.3 38.5l-9 12.5M24.4 29.5 9.8 24.7"/>`,
    music: `<path d="M24 47V15l27-7v32"/><path stroke-width="6" d="M24 19l27-7"/><ellipse class="f" cx="17.5" cy="47.5" rx="7.5" ry="5.8" transform="rotate(-18 17.5 47.5)"/><ellipse class="f" cx="44.5" cy="40.5" rx="7.5" ry="5.8" transform="rotate(-18 44.5 40.5)"/>`,
    film: `<rect class="f" x="8" y="27" width="48" height="29" rx="3"/><path d="M8 35h48"/><path stroke-width="3" d="M17 27l-4 8M29 27l-4 8M41 27l-4 8M53 27l-4 8"/><g transform="rotate(-14 8 24)"><rect x="8" y="13" width="48" height="10" rx="2.5"/><path stroke-width="3" d="M19 13l-5 10M31 13l-5 10M43 13l-5 10M55 13l-5 10"/></g>`,
    books: `<path class="f" d="M32 16c-6.5-4.4-14.5-5.4-24-4.3v37c9.5-1.1 17.5-.1 24 4.3 6.5-4.4 14.5-5.4 24-4.3v-37c-9.5-1.1-17.5-.1-24 4.3z"/><path d="M32 16v37M14 21.5c4.3-.4 8.4.2 12 1.7M14 29.5c4.3-.4 8.4.2 12 1.7M14 37.5c4.3-.4 8.4.2 12 1.7M38 23.2c3.6-1.5 7.7-2.1 12-1.7M38 31.2c3.6-1.5 7.7-2.1 12-1.7"/>`,
    space: `<path class="f" d="M32 4.5C41 11.5 45 23 43 42H21C19 23 23 11.5 32 4.5z"/><circle cx="32" cy="22" r="5.5"/><path d="M21 30l-9 10v8l10-4M43 30l9 10v8l-10-4M26 47c0 5 2.5 9 6 13 3.5-4 6-8 6-13"/>`,
    food: `<path class="f" d="M9 14c15-6.5 31-6.5 46 0L32 59z"/><path d="M9 14c15-6.5 31-6.5 46 0l-3 7c-13-5-27-5-40 0z" fill="currentColor"/><circle cx="25" cy="29" r="4" fill="currentColor" stroke="none"/><circle cx="39" cy="32" r="4" fill="currentColor" stroke="none"/><circle cx="31.5" cy="44" r="3.5" fill="currentColor" stroke="none"/>`,
    tech: `<path class="f" d="M20 19h24c8 0 12.2 6 13.8 15l1.6 9.5c1.1 6.4-5.2 9.4-9.4 5.2L43.5 42h-23L14 48.7c-4.2 4.2-10.5 1.2-9.4-5.2L6.2 34C7.8 25 12 19 20 19z"/><path d="M19 27v12M13 33h12"/><circle cx="42.5" cy="28.5" r="2.8" fill="currentColor" stroke="none"/><circle cx="49" cy="35" r="2.8" fill="currentColor" stroke="none"/>`,
    myths: `<path d="M32 13v45"/><path d="M17 10v8c0 6 6.5 9.5 15 9.5S47 24 47 18v-8"/><path class="f" d="M12.5 13 17 5.5l4.5 7.5zM27.5 11 32 3.5l4.5 7.5zM42.5 13 47 5.5l4.5 7.5z"/><path d="M27 34h10"/>`,
    words: `<path class="f" d="M13 9h38c3.9 0 7 3.1 7 7v21c0 3.9-3.1 7-7 7H29L17 55V44h-4c-3.9 0-7-3.1-7-7V16c0-3.9 3.1-7 7-7z"/><path d="M17 36l7.5-19L32 36M19.6 30h9.8"/><circle cx="41.5" cy="30.5" r="5.5"/><path d="M47 25v11"/>`,
    maths: `<rect class="f" x="6" y="6" width="52" height="52" rx="12"/><path d="M14 21h13M20.5 14.5v13M37 21h13M15.5 37.5l10 10M25.5 37.5l-10 10M37 43h13"/><circle cx="43.5" cy="36.5" r="2.2" fill="currentColor" stroke="none"/><circle cx="43.5" cy="49.5" r="2.2" fill="currentColor" stroke="none"/>`,
    art: `<path class="f" d="M32 7C18 7 6.5 17 6.5 30.5S17 56 30.5 56c4 0 6.5-2.2 6.5-5.3 0-2.2-1.4-3.3-1.4-5.3 0-3 2.4-5.4 5.4-5.4h6.3c6.4 0 11.2-5 11.2-11.4C58.5 17.4 46.6 7 32 7z"/><circle cx="19" cy="27" r="4.2" fill="${BERRY}"/><circle cx="29" cy="17" r="4.2" fill="${SUN}"/><circle cx="42" cy="18.5" r="4.2" fill="${TEAL}"/><circle cx="18.5" cy="40" r="4.2" fill="#7B3FE4"/>`,
    custom: `<path class="f" d="M41 9l14 14-29 29-16 2 2-16z"/><path d="M35 15l14 14M12 38l14 14"/>`
  };

  // ---------- small interface icons ----------
  const UI = {
    search: `<circle cx="27" cy="27" r="16"/><path d="M39 39l15 15"/>`,
    crown: `<path d="M10 46 6 18l15 12 11-18 11 18 15-12-4 28z"/><path d="M12 54h40"/>`,
    speaker: `<path fill="currentColor" d="M9 24h10l14-11v38L19 40H9z"/><path d="M42 23c3.5 5 3.5 13 0 18M49 16c7 9 7 23 0 32"/>`,
    lock: `<rect x="14" y="28" width="36" height="27" rx="5" fill="currentColor"/><path d="M22 28v-7a10 10 0 0 1 20 0v7"/>`,
    check: `<path d="M13 33l12 12 26-27"/>`,
    cross: `<path d="M17 17l30 30M47 17 17 47"/>`,
    half: `<path d="M14 50 50 14"/><path stroke-width="3" d="M14 14h6v14M34 40c0-4 10-4 10 1 0 4-10 9-10 13h11"/>`,
    play: `<path fill="currentColor" d="M22 13v38l30-19z"/>`,
    pause: `<path fill="currentColor" stroke="none" d="M17 12h11v40H17zM36 12h11v40H36z"/>`,
    arrow: `<path d="M10 32h42M36 16l16 16-16 16"/>`,
    plus: `<path d="M32 12v40M12 32h40"/>`,
    back: `<path d="M54 32H12M28 16 12 32l16 16"/>`,
    copy: `<rect x="22" y="22" width="32" height="34" rx="6"/><path d="M42 22v-8a6 6 0 0 0-6-6H16a6 6 0 0 0-6 6v22a6 6 0 0 0 6 6h6"/>`,
    key: `<circle cx="21" cy="32" r="11"/><path d="M32 32h24M48 32v10M56 32v8"/>`,
    user: `<circle cx="32" cy="21" r="11"/><path d="M10 56c2-11 11-18 22-18s20 7 22 18"/>`,
    wifi: `<path d="M8 25c13.5-12 34.5-12 48 0M16 34c9-8 23-8 32 0M24 43c4.5-4 11.5-4 16 0"/><circle cx="32" cy="51" r="3" fill="currentColor" stroke="none"/>`
  };

  const topicIndex = {};
  Object.keys(TOPIC_ICONS).forEach((id, i) => (topicIndex[id] = i));

  return {
    INK,
    PAPER,
    persona(id) {
      return PERSONAS[id] || PERSONAS.max;
    },
    /** A quizmaster's portrait, in full colour. */
    portrait(id) {
      const p = PERSONAS[id] || PERSONAS.max;
      return `<svg viewBox="0 0 64 64" aria-hidden="true" focusable="false" stroke-linecap="round" stroke-linejoin="round" stroke-width="3.5">${p.art}</svg>`;
    },
    topicColor(id) {
      return TOPIC_COLORS[(topicIndex[id] == null ? 0 : topicIndex[id]) % TOPIC_COLORS.length];
    },
    topicIcon(id) {
      return svg(TOPIC_ICONS[id] || TOPIC_ICONS.custom);
    },
    icon(name) {
      return svg(UI[name] || '');
    },
    names: { personas: Object.keys(PERSONAS), topics: Object.keys(TOPIC_ICONS), ui: Object.keys(UI) }
  };
});
