/*
 * /clanak/<id> — a separate address for each article (Cloudflare Pages Function).
 *
 * Link previews on Facebook, Viber, WhatsApp, Telegram and X are made by a
 * crawler that reads the page's <meta> tags and runs no JavaScript, and that
 * never sees the #a=… part of the app's own links. So for /clanak/<id> this
 * function serves index.html with the article's own title, summary and photo
 * in the head, and a small script that opens the article in the app
 * (#a=<id>) for people.
 *
 * <id> is the app's reader id with ":" written as "." (n:kg-nis-dizel →
 * n.kg-nis-dizel). ?l=en|ru|de picks the preview language (Serbian if absent).
 * News stories (n.…) get their own title, summary and photo; other articles
 * (history, village of the day, feast days) get the site's title and open
 * normally.
 */

var SITE = 'Lepenica — Vesti iz Šumadije';
var SITE_DESC = {
  sr: 'Vesti iz Kragujevca i Šumadije, istorija, selo dana i lepota Šumadije.',
  en: 'News from Kragujevac and Šumadija, local history, village of the day and the beauty of Šumadija.',
  ru: 'Новости Крагуеваца и Шумадии, история, село дня и красота Шумадии.',
  de: 'Nachrichten aus Kragujevac und der Šumadija, Geschichte, Dorf des Tages und die Schönheit der Šumadija.'
};
var SITE_NAME = { sr: 'Lepenica — Vesti iz Šumadije', en: 'Lepenica — News from Šumadija', ru: 'Lepenica — Новости Шумадии', de: 'Lepenica — Nachrichten aus der Šumadija' };
// the same section photos the app uses for its lead pictures (app.js, leadImg)
var SECTION_IMG = {
  kg: 'images/b707fba40c7792bcd92579fead597488.jpg',
  sum: 'images/11aa4f4b14f6299e5520d883a2f59a45.jpg',
  eko: 'images/b707fba40c7792bcd92579fead597488.jpg',
  pol: 'images/348381188f2c95b0d749d9302c921599.jpg',
  srb: 'images/2927148e8774ddf33687661264f27e7a.jpg',
  dij: 'images/5f6847e7b597f55d76afe8a559d324b0.jpg'
};

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function short(s, n) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  if (s.length <= n) return s;
  var cut = s.slice(0, n);
  var sp = cut.lastIndexOf(' ');
  return (sp > n * 0.6 ? cut.slice(0, sp) : cut) + '…';
}

async function json(env, origin, path) {
  try {
    var r = await env.ASSETS.fetch(new Request(origin + path));
    return r.ok ? await r.json() : null;
  } catch (e) {
    return null;
  }
}

export async function onRequestGet(context) {
  var env = context.env, req = context.request;
  var url = new URL(req.url);
  var origin = url.origin;
  var raw = String(context.params.id || '');
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(raw)) return Response.redirect(origin + '/', 302);
  var readerId = raw.replace(/^([a-z]+)\./, '$1:');
  var lang = /^(sr|en|ru|de)$/.test(url.searchParams.get('l') || '') ? url.searchParams.get('l') : 'sr';

  var title = SITE_NAME[lang], desc = SITE_DESC[lang], img = 'images/b707fba40c7792bcd92579fead597488.jpg', type = 'website';

  var m = /^n:(.+)$/.exec(readerId);
  if (m) {
    var news = await json(env, origin, '/data/news.json');
    var s = news && (news.stories || []).find(function (x) { return x.id === m[1]; });
    if (s) {
      var tx = [s.title, s.summary];
      if (lang === 'en' || lang === 'de') tx = s.en || tx;
      if (lang === 'ru') tx = s.ru || tx;
      if (lang === 'de') {
        var de = await json(env, origin, '/data/de.json');
        var D = (de && de.strings) || {};
        tx = [D[tx[0]] || tx[0], D[tx[1]] || tx[1]];
      }
      title = tx[0];
      desc = short(tx[1], 220);
      img = SECTION_IMG[s.sec] || img;
      type = 'article';
    }
  }

  var page = await env.ASSETS.fetch(new Request(origin + '/index.html'));
  var html = await page.text();
  var canonical = origin + '/clanak/' + raw + (lang !== 'sr' ? '?l=' + lang : '');
  var imgUrl = origin + '/' + img;
  var head =
    '<base href="/">\n' +
    '<link rel="canonical" href="' + esc(canonical) + '">\n' +
    '<meta property="og:type" content="' + type + '">\n' +
    '<meta property="og:site_name" content="' + esc(SITE) + '">\n' +
    '<meta property="og:title" content="' + esc(title) + '">\n' +
    '<meta property="og:description" content="' + esc(desc) + '">\n' +
    '<meta property="og:url" content="' + esc(canonical) + '">\n' +
    '<meta property="og:image" content="' + esc(imgUrl) + '">\n' +
    '<meta name="twitter:card" content="summary_large_image">\n' +
    '<meta name="twitter:title" content="' + esc(title) + '">\n' +
    '<meta name="twitter:description" content="' + esc(desc) + '">\n' +
    '<meta name="twitter:image" content="' + esc(imgUrl) + '">\n' +
    // people: open the article in the app; keep their own language if they chose one before
    '<script>(function(){try{if(!localStorage.getItem("lepenica.prefs")&&' + JSON.stringify(lang) + '!=="sr")localStorage.setItem("lepenica.prefs",JSON.stringify({lang:' + JSON.stringify(lang) + ',cyr:false}));}catch(e){}' +
    'history.replaceState(null,"","/#a="+encodeURIComponent(' + JSON.stringify(readerId) + '));})();</script>\n';

  html = html
    .replace(/<title>[\s\S]*?<\/title>/, '<title>' + esc(title === SITE_NAME[lang] ? title : title + ' — Lepenica') + '</title>')
    .replace(/<meta name="description"[^>]*>/, '<meta name="description" content="' + esc(desc) + '">')
    .replace('<meta charset="utf-8">', '<meta charset="utf-8">\n' + head);

  return new Response(html, {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' }
  });
}
