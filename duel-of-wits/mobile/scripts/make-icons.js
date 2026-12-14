#!/usr/bin/env node
/*
 * Draws the Android launcher icons and splash screens from ../assets/logo.svg.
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
const NAVY = '#11132e';
const logo = fs.readFileSync(path.join(MOBILE, '..', 'assets', 'logo.svg'), 'utf8');
const art = logo.replace(/<rect [^>]*\/>/, ''); // the logo without its dark tile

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
    `<!doctype html><style>html,body{margin:0;width:${w}px;height:${h}px;overflow:hidden;background:${transparent ? 'transparent' : NAVY};display:grid;place-items:center}svg{display:block}</style>${body}`
  );
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await page.screenshot({ path: file, omitBackground: !!transparent });
}

const sized = (svg, px) => svg.replace('<svg ', `<svg width="${px}" height="${px}" `);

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
      `<div style="width:${legacy}px;height:${legacy}px;border-radius:50%;background:${NAVY};display:grid;place-items:center">${sized(art, Math.round(legacy * 0.78))}</div>`,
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
  await browser.close();
  console.log('Icons and splash screens written to', path.relative(process.cwd(), RES));
})();
