// Forwards /api/portal/* from myseattlesearch.com to the campaigns worker over a private service binding.
// Everything else on the site is served as static files and never reaches this code.
// The proxy adds a shared secret so the campaigns worker only answers requests that came through here.

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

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
    const out = new Response(response.body, response);
    out.headers.set('Cache-Control', 'private, no-store');
    return out;
  }
};
