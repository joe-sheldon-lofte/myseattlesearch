// Site Worker for myseattlesearch.com.
// - /api/portal/* forwards to the campaigns worker over a private service binding.
// - /unsubscribe* uses the email preferences route.
// - Everything else is served from the static assets (_site), and UTM-tagged
//   page views are counted in D1 (ANALYTICS_DB.utm_landings_daily).
// The proxy adds a shared secret so the campaigns worker only answers
// requests that came through here.

import { preferencesRoute } from './preferences.js';

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign'];

function pacificDate(now = new Date()) {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now);
}

// Aggregate-on-write UTM landing counter. Stores the Pacific date, the path,
// the three UTM values, and the referrer host only. No IP addresses, no user
// agents, no cookies, nothing per-visitor. Any failure is swallowed: logging
// must never fail or delay a page.
async function logUtmLanding(request, env, url, response) {
  try {
    if (!env.ANALYTICS_DB) return;
    if (request.method !== 'GET') return;
    if (!UTM_KEYS.some((k) => url.searchParams.has(k))) return;
    if (response.status !== 200) return;
    const contentType = response.headers.get('Content-Type') || '';
    if (!contentType.includes('text/html')) return;

    let referrerHost = '';
    const referer = request.headers.get('Referer');
    if (referer) {
      try {
        referrerHost = new URL(referer).host;
      } catch {}
    }
    const trim = (v) => (v || '').slice(0, 200);
    await env.ANALYTICS_DB.prepare(
      `INSERT INTO utm_landings_daily (date, path, utm_source, utm_medium, utm_campaign, referrer_host, hits)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1)
       ON CONFLICT(date, path, utm_source, utm_medium, utm_campaign, referrer_host)
       DO UPDATE SET hits = hits + 1`
    )
      .bind(
        pacificDate(),
        url.pathname,
        trim(url.searchParams.get('utm_source')),
        trim(url.searchParams.get('utm_medium')),
        trim(url.searchParams.get('utm_campaign')),
        trim(referrerHost)
      )
      .run();
  } catch {}
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/unsubscribe' || url.pathname.startsWith('/unsubscribe/')) {
      return preferencesRoute(request, env);
    }

    if (url.pathname.startsWith('/api/portal/')) {
      if (!env.PORTAL_PROXY_SECRET || !env.CAMPAIGNS) {
        return new Response(JSON.stringify({ ok: false, error: 'not_configured', message: 'The portal is not switched on yet.' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' }
        });
      }

      const headers = new Headers(request.headers);
      // Drop anything a visitor might have tried to set themselves, then add the real values.
      headers.delete('X-Portal-Proxy');
      headers.delete('X-Portal-Client-Ip');
      headers.set('X-Portal-Proxy', env.PORTAL_PROXY_SECRET);
      headers.set('X-Portal-Client-Ip', request.headers.get('CF-Connecting-IP') || '');

      const forwarded = new Request(request, { headers, redirect: 'manual' });

      const response = await env.CAMPAIGNS.fetch(forwarded);
      if (response.status === 101) return response;
      const out = new Response(response.body, response);
      out.headers.set('Cache-Control', 'private, no-store');
      return out;
    }

    if (!env.ASSETS) {
      return new Response('Not found', { status: 404 });
    }
    const response = await env.ASSETS.fetch(request);
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(logUtmLanding(request, env, url, response));
    }
    return response;
  }
};
