/*
 * Cloudflare Worker entry (Workers Builds deploys with `wrangler deploy`).
 * Static files are served from the repository root as Workers static assets;
 * only /clanak/<id> runs code: the article-preview handler in
 * functions/clanak/[id].js, written in the Pages Functions style, is called
 * here with the same context shape it expects.
 */
import { onRequestGet as clanak } from '../functions/clanak/[id].js';

export default {
  async fetch(request, env, ctx) {
    var url = new URL(request.url);
    var m = /^\/clanak\/([^/]+)\/?$/.exec(url.pathname);
    if (m && (request.method === 'GET' || request.method === 'HEAD')) {
      // Workers assets redirect /index.html to /, so ask for / instead
      var assets = {
        fetch: function (req) {
          var u = new URL(req.url);
          if (u.pathname === '/index.html') u.pathname = '/';
          return env.ASSETS.fetch(new Request(u.toString(), { method: 'GET' }));
        }
      };
      var e = Object.assign({}, env, { ASSETS: assets });
      return clanak({ request: request, env: e, params: { id: decodeURIComponent(m[1]) }, waitUntil: ctx.waitUntil.bind(ctx) });
    }
    return env.ASSETS.fetch(request);
  }
};
