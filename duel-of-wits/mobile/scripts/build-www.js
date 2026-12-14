#!/usr/bin/env node
/*
 * Builds mobile/www, the web part of the Android app, from the game in the folder above:
 *
 *  - copies the page, styles, scripts and pictures;
 *  - bundles the fonts, so the app looks right without an internet connection;
 *  - writes js/config.js with the game server's address (DUEL_SERVER_URL, optional);
 *  - bundles src/native.js (the phone's voice, speech recognition, keep-awake and haptics);
 *  - adds both scripts to the page, ahead of the game's own.
 *
 * Usage: DUEL_SERVER_URL=https://quiz.example.com node scripts/build-www.js
 * Without DUEL_SERVER_URL the app plays offline: built-in questions, judged on the phone.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');

const MOBILE = path.resolve(__dirname, '..');
const GAME = path.resolve(MOBILE, '..');
const OUT = path.join(MOBILE, 'www');
const FONT_SUBSETS = ['latin', 'latin-ext'];
const SKIP_ASSETS = new Set(['og-image.png']); // only for link previews on the web

function serverUrl() {
  const raw = String(process.env.DUEL_SERVER_URL || '').trim();
  if (!raw) return '';
  let url;
  try {
    url = new URL(raw);
  } catch (_) {
    throw new Error(`DUEL_SERVER_URL is not a URL: ${raw}`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('DUEL_SERVER_URL must start with https:// (or http:// for testing).');
  return url.origin + url.pathname.replace(/\/+$/, '') + '/';
}

function copyDir(from, to, skip) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || (skip && skip.has(entry.name))) continue;
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dest);
    else fs.copyFileSync(src, dest);
  }
}

function bundleFonts() {
  // Archivo, the variable version with both a width and a weight axis (the condensed headlines
  // use the width axis). Keep the Latin subsets and point them at our copies of the woff2 files.
  const pkg = path.dirname(require.resolve('@fontsource-variable/archivo/package.json'));
  const dir = path.join(OUT, 'fonts');
  fs.mkdirSync(dir, { recursive: true });
  const rules = fs.readFileSync(path.join(pkg, 'wdth.css'), 'utf8').split('/*').slice(1);
  const css = [];
  for (const subset of FONT_SUBSETS) {
    const file = `archivo-${subset}-wdth-normal.woff2`;
    const rule = rules.find((r) => r.startsWith(` archivo-${subset}-wdth-normal `));
    if (!rule) throw new Error(`No ${subset} rule in @fontsource-variable/archivo/wdth.css.`);
    const body = rule
      .slice(rule.indexOf('@font-face'))
      .replace(/font-family:[^;]*;/, "font-family: 'Archivo';")
      .replace(/src:[^;]*;/, `src: url(../fonts/${file}) format('woff2-variations'), url(../fonts/${file}) format('woff2');`);
    fs.copyFileSync(path.join(pkg, 'files', file), path.join(dir, file));
    css.push(body.trim());
  }
  fs.writeFileSync(path.join(OUT, 'css', 'fonts.css'), '/* Archivo, SIL Open Font License 1.1 (fonts/LICENSE-Archivo.txt) */\n' + css.join('\n') + '\n');
  fs.copyFileSync(path.join(pkg, 'LICENSE'), path.join(dir, 'LICENSE-Archivo.txt'));
}

function rewritePage(apiBase) {
  const file = path.join(OUT, 'index.html');
  let html = fs.readFileSync(file, 'utf8');
  const before = html;
  // Local fonts instead of Google Fonts.
  html = html.replace(/\s*<link rel="preconnect" href="https:\/\/fonts\.(googleapis|gstatic)\.com"[^>]*>/g, '');
  html = html.replace(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com[^>]*>/, '<link rel="stylesheet" href="css/fonts.css">');
  // The app's own scripts run first, so the game sees DW_CONFIG and DWNative when it starts.
  html = html.replace('<script src="js/data.js"></script>', '<script src="js/config.js"></script>\n  <script src="js/native.js"></script>\n  <script src="js/data.js"></script>');
  // Link previews and the web manifest mean nothing inside the app.
  html = html.replace(/\s*<meta (property="og:|name="twitter:)[^>]*>/g, '');
  html = html.replace(/\s*<link rel="manifest"[^>]*>/, '');
  if (!html.includes('css/fonts.css') || !html.includes('js/native.js') || html === before) {
    throw new Error('index.html has changed shape: update scripts/build-www.js to match.');
  }
  fs.writeFileSync(file, html);
  fs.writeFileSync(path.join(OUT, 'js', 'config.js'), `window.DW_CONFIG = ${JSON.stringify({ apiBase, app: 'android' })};\n`);
}

async function main() {
  const apiBase = serverUrl();
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  fs.copyFileSync(path.join(GAME, 'index.html'), path.join(OUT, 'index.html'));
  for (const dir of ['css', 'js']) copyDir(path.join(GAME, dir), path.join(OUT, dir));
  copyDir(path.join(GAME, 'assets'), path.join(OUT, 'assets'), SKIP_ASSETS);
  bundleFonts();
  rewritePage(apiBase);
  await esbuild.build({
    entryPoints: [path.join(MOBILE, 'src', 'native.js')],
    outfile: path.join(OUT, 'js', 'native.js'),
    bundle: true,
    format: 'iife',
    target: ['chrome100'],
    minify: true,
    legalComments: 'none',
    logLevel: 'warning'
  });
  console.log(`Built ${path.relative(process.cwd(), OUT) || OUT}`);
  console.log(apiBase ? `Game server: ${apiBase}` : 'No DUEL_SERVER_URL: the app will play offline (built-in questions, judged on the phone).');
  if (apiBase.startsWith('http:')) console.log('Warning: an http:// server is for testing on your own network only. Use https:// for a release.');
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
