/*
 * Lepenica service worker: makes the site installable as an app and keeps
 * the last news readable offline.
 *
 * - Page, app.js, style.css and data/*.json: network first, so every morning's
 *   refresh shows up at once. On a slow connection (over 4 s) or offline, the
 *   last saved copy is shown instead and refreshed in the background.
 * - Photos and icons: from the saved copy first (they never change under the
 *   same name), fetched and saved the first time they are seen.
 * - Google Fonts: saved copy first, refreshed in the background.
 *
 * Bump VERSION only when the list of files below changes shape; content
 * updates need no change here.
 */
var VERSION = 'v1';
var CORE = 'lepenica-core-' + VERSION;
var MEDIA = 'lepenica-media-' + VERSION;
var FONTS = 'lepenica-fonts-' + VERSION;
var MEDIA_MAX = 150;
var SLOW_MS = 4000;

var PRECACHE = [
  '/', '/app.js', '/style.css', '/manifest.webmanifest',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/favicon-64.png',
  '/data/news.json', '/data/history.json', '/data/history-daily.json',
  '/data/articles.json', '/data/villages.json', '/data/photo-of-day.json',
  '/data/kragujevac-photos.json', '/data/i18n.json', '/data/feasts.json',
  '/data/extras.json', '/data/static.json', '/data/images.json', '/data/de.json'
];

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CORE).then(function (cache) {
    // one by one, so a single missing file does not stop the install
    return Promise.all(PRECACHE.map(function (url) {
      return fetch(new Request(url, { cache: 'reload' })).then(function (res) {
        if (res.ok) return cache.put(url, res);
      }).catch(function () {});
    }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  var keep = [CORE, MEDIA, FONTS];
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) {
      return k.indexOf('lepenica-') === 0 && keep.indexOf(k) < 0;
    }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

// Network first; falls back to the saved copy when offline or slower than SLOW_MS.
function networkFirst(request, cacheKey) {
  return caches.open(CORE).then(function (cache) {
    var fromNet = fetch(request).then(function (res) {
      if (res.ok) cache.put(cacheKey, res.clone());
      return res;
    });
    return cache.match(cacheKey).then(function (saved) {
      if (!saved) return fromNet;
      var timer;
      var slow = new Promise(function (resolve) { timer = setTimeout(function () { resolve(saved); }, SLOW_MS); });
      return Promise.race([
        fromNet.then(function (res) { clearTimeout(timer); return res.ok ? res : saved; },
                     function () { clearTimeout(timer); return saved; }),
        slow
      ]);
    });
  });
}

function trim(cacheName, max) {
  caches.open(cacheName).then(function (cache) {
    cache.keys().then(function (keys) {
      if (keys.length > max) cache.delete(keys[0]).then(function () { trim(cacheName, max); });
    });
  });
}

function cacheFirst(request, cacheName, max) {
  return caches.open(cacheName).then(function (cache) {
    return cache.match(request).then(function (saved) {
      if (saved) return saved;
      return fetch(request).then(function (res) {
        if (res.ok || res.type === 'opaque') {
          cache.put(request, res.clone());
          if (max) trim(cacheName, max);
        }
        return res;
      });
    });
  });
}

function staleWhileRevalidate(request, cacheName) {
  return caches.open(cacheName).then(function (cache) {
    return cache.match(request).then(function (saved) {
      var fresh = fetch(request).then(function (res) {
        if (res.ok || res.type === 'opaque') cache.put(request, res.clone());
        return res;
      }).catch(function () { return saved; });
      return saved || fresh;
    });
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);

  if (url.origin === self.location.origin) {
    if (req.mode === 'navigate') {
      // the home page, any ?tab=… address and /clanak/… previews all run the same app
      var key = url.pathname === '/' ? '/' : req;
      event.respondWith(networkFirst(req, key).catch(function () {
        return caches.match('/');
      }));
      return;
    }
    var p = url.pathname;
    if (p.indexOf('/images/') === 0 || p.indexOf('/icons/') === 0) {
      event.respondWith(cacheFirst(req, MEDIA, MEDIA_MAX));
      return;
    }
    if (p.indexOf('/data/') === 0 || p === '/app.js' || p === '/style.css' || p === '/manifest.webmanifest') {
      event.respondWith(networkFirst(req, p));
      return;
    }
    return;
  }

  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(staleWhileRevalidate(req, FONTS));
  }
});
