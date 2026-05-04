// Cloudflare Worker — serves feed.json from R2 with correct headers.
// Deploy with: wrangler deploy
export default {
  async fetch(request, env) {
    const key = env.FEED_KEY ?? 'signal.json';
    const object = await env.FEED_BUCKET.get(key);

    if (!object) {
      return new Response('Feed not found', { status: 404 });
    }

    const headers = new Headers();
    headers.set('Content-Type', 'application/json; charset=utf-8');
    headers.set('Cache-Control', 'public, max-age=60');
    headers.set('Access-Control-Allow-Origin', '*');
    headers.set('Access-Control-Allow-Methods', 'GET, HEAD');

    if (request.method === 'HEAD') {
      return new Response(null, { status: 200, headers });
    }

    return new Response(object.body, { status: 200, headers });
  }
};
