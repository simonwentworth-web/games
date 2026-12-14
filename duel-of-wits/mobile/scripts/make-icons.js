#!/usr/bin/env node
/*
 * Draws the Android launcher icons and splash screens from ../assets/logo.svg, and the web
 * app's icons and link-preview picture (../assets/icon-*.png, og-image.png).
 * Run it again after changing the logo. It needs Playwright with Chromium:
 *   npm install --no-save playwright && npx playwright install chromium
 *   node scripts/make-icons.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const MOBILE = path.resolve(__dirname, '..');
const RES = path.join(MOBILE, 'android', 'app', 'src', 'main', 'res');
const PAPER = '#FFF6E9';
const logo = fs.readFileSync(path.join(MOBILE, '..', 'assets', 'logo.svg'), 'utf8');
const art = logo.replace(/<rect [^>]*\/>/, ''); // the logo without its cream tile
const ASSETS = path.join(MOBILE, '..', 'assets');

const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const SPLASH = {
  'port-mdpi': [320, 480],
  'port-hdpi': [480, 800],
  'port-xhdpi': [720, 1280],
  'port-xxhdpi': [960, 1600],
  'port-xxxhdpi': [1280, 1920],
  'land-mdpi': [480, 320],
  'land-hdpi': [800, 480],
  'land-xhdpi': [1280, 720],
  'land-xxhdpi': [1600, 960],
  'land-xxxhdpi': [1920, 1280]
};

async function shot(page, w, h, body, file, transparent) {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(
    `<!doctype html><style>html,body{margin:0;width:${w}px;height:${h}px;overflow:hidden;background:${transparent ? 'transparent' : PAPER};display:grid;place-items:center}svg{display:block}</style>${body}`
  );
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await page.screenshot({ path: file, omitBackground: !!transparent });
}

const sized = (svg, px) => svg.replace('<svg ', `<svg width="${px}" height="${px}" `);

/** The link-preview picture: the title in the game's poster type, the logo and the quizmasters. */
function ogPage() {
  const A = require('../../js/art.js');
  const D = require('../../js/data.js');
  const font = fs.readFileSync(require.resolve('@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2')).toString('base64');
  const hosts = D.PERSONALITIES.map((p) => `<span class="h" style="background:${A.persona(p.id).bg}">${A.portrait(p.id)}</span>`).join('');
  return `<!doctype html><style>
    @font-face { font-family: Archivo; src: url(data:font/woff2;base64,${font}) format('woff2'); font-weight: 100 900; font-stretch: 62% 125%; }
    html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; background: ${PAPER}; font-family: Archivo; color: #1E1B4B; }
    .t { position: absolute; left: 70px; top: 58px; margin: 0; font-weight: 900; font-stretch: 62%; font-size: 200px; line-height: .84; text-transform: uppercase; word-spacing: .12em; }
    .t span { display: block; } .a { color: #C42A62; } .b { color: #0B7A6E; }
    .s { position: absolute; left: 74px; top: 420px; margin: 0; font-size: 34px; font-weight: 700; }
    .row { position: absolute; left: 70px; top: 500px; display: flex; gap: 14px; }
    .h { width: 74px; height: 74px; border-radius: 50%; padding: 9px; box-sizing: border-box; box-shadow: inset 0 0 0 3px #1E1B4B; }
    .h svg, .logo svg { display: block; width: 100%; height: 100%; }
    .logo { position: absolute; right: 70px; top: 115px; width: 400px; height: 400px; }
  </style><h1 class="t"><span class="a">Duel</span><span class="b">of wits</span></h1>
  <p class="s">One phone. Two teams. One AI quizmaster.</p><div class="row">${hosts}</div><div class="logo">${art}</div>`;
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const [name, k] of Object.entries(DENSITIES)) {
    const dir = path.join(RES, `mipmap-${name}`);
    const legacy = Math.round(48 * k);
    const fg = Math.round(108 * k);
    // Before Android 8: the square tile, and a round version.
    await shot(page, legacy, legacy, sized(logo, legacy), path.join(dir, 'ic_launcher.png'), true);
    await shot(
      page,
      legacy,
      legacy,
      `<div style="width:${legacy}px;height:${legacy}px;border-radius:50%;background:${PAPER};display:grid;place-items:center">${sized(art, Math.round(legacy * 0.78))}</div>`,
      path.join(dir, 'ic_launcher_round.png'),
      true
    );
    // Android 8+: adaptive icon. The art stays inside the 66dp safe circle of the 108dp canvas.
    await shot(page, fg, fg, sized(art, Math.round(fg * 0.62)), path.join(dir, 'ic_launcher_foreground.png'), true);
  }
  // Before Android 12: a full-screen splash picture. (12+ draws its own from the icon.)
  for (const [name, [w, h]] of Object.entries(SPLASH)) {
    await shot(page, w, h, sized(logo, Math.round(Math.min(w, h) * 0.32)), path.join(RES, `drawable-${name}`, 'splash.png'));
  }
  await shot(page, 480, 320, sized(logo, 104), path.join(RES, 'drawable', 'splash.png'));

  // The web app: icons, a maskable icon (art inside the safe circle), and the link preview.
  await shot(page, 192, 192, sized(logo, 192), path.join(ASSETS, 'icon-192.png'), true);
  await shot(page, 512, 512, sized(logo, 512), path.join(ASSETS, 'icon-512.png'), true);
  await shot(page, 512, 512, sized(art, 330), path.join(ASSETS, 'icon-maskable-512.png'));
  await page.setViewportSize({ width: 1200, height: 630 });
  await page.setContent(ogPage());
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(ASSETS, 'og-image.png') });

  await browser.close();
  console.log('Icons and splash screens written to', path.relative(process.cwd(), RES), 'and', path.relative(process.cwd(), ASSETS));
})();
