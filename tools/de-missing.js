#!/usr/bin/env node
/* Keep the German translation (data/de.json) up to date.
 *
 *   node tools/de-missing.js [--todo FILE] [--days N]
 *       Renders every section, every click and every article in English,
 *       exactly as the site does, today and for the next N days (default 40,
 *       for the texts that rotate by day), and lists the English texts that have no
 *       German yet. With --todo, writes them to FILE as {"English": ""}
 *       for you to fill in. Exit status 1 if anything is missing.
 *
 *   node tools/de-missing.js --merge FILE
 *       Adds the filled-in translations from FILE to data/de.json
 *       (entries left empty are skipped) and removes German entries whose
 *       English text is no longer used anywhere on the site.
 *
 * German entries go in "strings" (exact English text). Texts that change
 * every day only by a date or number (e.g. "in 15 days") belong in
 * "templates" with {0}, {1}, ... placeholders; see app.js.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.dirname(__dirname);
const DE_FILE = path.join(ROOT, 'data', 'de.json');

function loadSite() {
  const noop = function () {};
  // a clock the tool can move, to render the texts that rotate by day
  const RealDate = Date;
  let offsetMs = 0;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + offsetMs); }
    static now() { return RealDate.now() + offsetMs; }
  }
  const ctx = {
    console, URLSearchParams, Intl, Date: FakeDate,
    window: { scrollTo: noop, addEventListener: noop, scrollY: 0 },
    document: { addEventListener: noop },
    localStorage: { setItem: noop, getItem: function () { return null; } },
    location: { hash: '', pathname: '/', search: '' },
    history: {},
    navigator: {}
  };
  vm.createContext(ctx);
  const code = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  vm.runInContext(code + '\n;this.__x = { Component, DATA, DATA_FILES, deText, prepDE };', ctx);
  const x = ctx.__x;
  x.day = 0;
  x.setDay = function (days) { x.day = days; offsetMs = days * 86400000; };
  for (const k of Object.keys(x.DATA_FILES)) {
    x.DATA[k] = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', x.DATA_FILES[k]), 'utf8'));
  }
  return { x, code };
}

const SKIP_KEYS = /^(url|href|img|src|photoUrl|file|id|bg|fg|color|accent|pressed|style)$/;

function englishTexts(x, days) {
  const app = new x.Component({ accent: '#9E1B1B', showSummaries: true });
  app.setState = function (p) {
    this.state = Object.assign({}, this.state, typeof p === 'function' ? p(this.state) : p);
  };
  const base = Object.assign({}, app.state, { lang: 'en', cyr: false });
  const found = new Set();
  const walk = (v, key) => {
    if (typeof v === 'string') {
      if (!(key && SKIP_KEYS.test(key)) && /[A-Za-z]/.test(v)) found.add(v);
    } else if (Array.isArray(v)) {
      v.forEach((y) => walk(y));
    } else if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) walk(v[k], k);
    }
  };
  const funcs = (v, out, depth) => {
    if (depth > 10 || !v || typeof v !== 'object') return out;
    for (const k of Object.keys(v)) {
      if (typeof v[k] === 'function') out.push(v[k]);
      else funcs(v[k], out, depth + 1);
    }
    return out;
  };
  const seen = new Set();
  const visit = (state) => {
    const sig = x.day + JSON.stringify(state);
    if (seen.has(sig)) return null;
    seen.add(sig);
    app.state = state;
    const vals = app.renderVals();
    walk(vals);
    return vals;
  };
  const tabs = ['home', 'kg', 'sum', 'eko', 'pol', 'srb', 'dij', 'ist', 'servis', 'zaj'];
  // every section, then every click from it (two clicks deep)
  for (const tab of tabs) {
    const s0 = Object.assign({}, base, { tab, reader: null });
    const v0 = visit(s0);
    if (!v0) continue;
    for (const f of funcs(v0, [], 0)) {
      app.state = Object.assign({}, s0);
      try { f(); } catch (e) { continue; }
      const s1 = Object.assign({}, app.state, { lang: 'en', cyr: false });
      const v1 = visit(s1);
      if (!v1 || s1.reader) continue;
      for (const g of funcs(v1, [], 0)) {
        app.state = Object.assign({}, s1);
        try { g(); } catch (e) { continue; }
        visit(Object.assign({}, app.state, { lang: 'en', cyr: false }));
      }
    }
  }
  // the coming days: home and history sections, where texts rotate by
  // day, and the articles they link to
  const opens = (v, out, depth) => {
    if (depth > 10 || !v || typeof v !== 'object') return out;
    for (const k of Object.keys(v)) {
      if (typeof v[k] === 'function') { if (/^open/.test(k)) out.push(v[k]); } else opens(v[k], out, depth + 1);
    }
    return out;
  };
  for (let day = 1; day <= days; day++) {
    x.setDay(day);
    for (const tab of ['home', 'ist']) {
      const s0 = Object.assign({}, base, { tab, reader: null });
      const v0 = visit(s0);
      if (!v0) continue;
      for (const f of opens(v0, [], 0)) {
        app.state = Object.assign({}, s0);
        try { f(); } catch (e) { continue; }
        if (app.state.reader) visit(Object.assign({}, app.state, { lang: 'en', cyr: false }));
      }
    }
  }
  x.setDay(0);
  // every feast day article, whatever the date
  (x.DATA.extras.feasts || []).forEach(function (f, i) { visit(Object.assign({}, base, { tab: 'home', reader: 'f' + i })); });
  return found;
}

function allDataStrings(x) {
  const out = new Set();
  const walk = (v) => {
    if (typeof v === 'string') out.add(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(x.DATA);
  return out;
}

function readDE() {
  return fs.existsSync(DE_FILE) ? JSON.parse(fs.readFileSync(DE_FILE, 'utf8')) : { strings: {}, templates: {}, patterns: [] };
}

function main() {
  const args = process.argv.slice(2);
  const { x, code } = loadSite();
  const de = readDE();
  const daysAt = args.indexOf('--days');
  const texts = englishTexts(x, daysAt >= 0 ? +args[daysAt + 1] : 40);

  const mergeAt = args.indexOf('--merge');
  if (mergeAt >= 0) {
    const todo = JSON.parse(fs.readFileSync(args[mergeAt + 1], 'utf8'));
    let added = 0;
    for (const [en, ger] of Object.entries(todo)) {
      if (typeof ger === 'string' && ger.trim()) { de.strings[en] = ger; added++; }
    }
    // drop German for English text the site no longer uses
    for (const s of [...texts]) for (const sep of [' · ', ' — ']) if (s.indexOf(sep) > 0) s.split(sep).forEach((p) => texts.add(p));
    const data = allDataStrings(x);
    let removed = 0;
    for (const en of Object.keys(de.strings)) {
      if (!texts.has(en) && !data.has(en) && code.indexOf(en) < 0) { delete de.strings[en]; removed++; }
    }
    const sorted = {};
    for (const k of Object.keys(de.strings).sort()) sorted[k] = de.strings[k];
    de.strings = sorted;
    fs.writeFileSync(DE_FILE, JSON.stringify(de, null, 1) + '\n');
    console.log('de-missing: added ' + added + ', removed ' + removed + ' unused, ' + Object.keys(de.strings).length + ' German texts in data/de.json.');
    return 0;
  }

  const d = x.prepDE(de);
  // texts made of parts ("Kragujevac · Sport · 3 December") are translated part by part
  const parts = new Set();
  const split = (s) => {
    if (x.deText(s, d) !== null) return [s];
    for (const sep of [' · ', ' — ']) if (s.indexOf(sep) > 0) return [].concat(...s.split(sep).map(split));
    return [s];
  };
  for (const s of texts) split(s).forEach((p) => parts.add(p));
  const missing = [...parts].filter((s) => x.deText(s, d) === null).sort();
  const todoAt = args.indexOf('--todo');
  if (todoAt >= 0) {
    const out = {};
    missing.forEach((s) => { out[s] = ''; });
    fs.writeFileSync(args[todoAt + 1], JSON.stringify(out, null, 1) + '\n');
  } else {
    missing.forEach((s) => console.log(JSON.stringify(s)));
  }
  console.error('de-missing: ' + missing.length + ' of ' + texts.size + ' English texts (or parts) have no German yet.');
  return missing.length ? 1 : 0;
}

process.exitCode = main();
