// A fruit bowl for OpenSing: every banana its owner's kitchens have peeled, kept so each kitchen can find and take
// them. The fruit is in the bucket, the list of it is in the database. README.md says how to set one up.
//
// A doorman stands in front of the bowl and lets in only the people he was told about. He is checked twice: at the
// door, and here, by reading the signed pass he pins to each visitor, so the bowl stays shut even if the doorman is
// sent home by mistake.
const ID = /^[A-Za-z0-9_-]{11}$/;
const FILES = {
  'backing.m4a': 'audio/mp4', 'lead.m4a': 'audio/mp4', 'bvox.m4a': 'audio/mp4', 'lyrics.json': 'application/json',
  'video.mp4': 'video/mp4', 'graphics.cdg': 'application/octet-stream', original: 'application/octet-stream',
};

let keys = null, keysAt = 0;
async function allowed(request, env) {
  const pass = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!pass || !env.TEAM_DOMAIN || !env.AUD) return false;
  const [head, body, signature] = pass.split('.');
  if (!signature) return false;
  const decode = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const json = (s) => JSON.parse(new TextDecoder().decode(decode(s)));
  try {
    const { kid, alg } = json(head), claims = json(body);
    if (alg !== 'RS256' || claims.exp * 1000 < Date.now() || claims.iss !== `https://${env.TEAM_DOMAIN}`) return false;
    if (![claims.aud].flat().includes(env.AUD)) return false;
    if (!keys || Date.now() - keysAt > 3600_000) { // the doorman changes his keys every few weeks
      keys = (await (await fetch(`https://${env.TEAM_DOMAIN}/cdn-cgi/access/certs`)).json()).keys;
      keysAt = Date.now();
    }
    const jwk = keys.find((k) => k.kid === kid);
    if (!jwk) return false;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, decode(signature), new TextEncoder().encode(`${head}.${body}`));
  } catch {
    return false;
  }
}

export default {
  async fetch(request, env) {
    if (!(await allowed(request, env))) return new Response('Not allowed', { status: 403 });
    const url = new URL(request.url), [, kind, id, name] = url.pathname.split('/');

    // Signing in from the app: it opens this page in the owner's browser with a port it listens on and a word only it
    // knows. By now the doorman has let them in, so this hands their pass to the app on their own computer (127.0.0.1
    // never leaves it), as a form so the pass isn't kept in the browser's history.
    if (kind === 'signin') {
      const port = Number(url.searchParams.get('port')), state = url.searchParams.get('state') || '';
      if (!Number.isInteger(port) || port < 1024 || port > 65535 || !/^[A-Za-z0-9-]{8,64}$/.test(state)) return new Response('Not found', { status: 404 });
      const pass = request.headers.get('Cf-Access-Jwt-Assertion').replace(/[^\w.-]/g, '');
      return new Response(`<!doctype html><meta charset="utf-8"><title>OpenSing</title><body onload="document.forms[0].submit()">
<form method="post" action="http://127.0.0.1:${port}/"><input type="hidden" name="state" value="${state}"><input type="hidden" name="token" value="${pass}">
<noscript><button>Go back to OpenSing</button></noscript></form>`, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    }

    if (kind === 'bananas' && !id && request.method === 'GET') {
      const { results } = await env.DB.prepare('SELECT id, title, artist, duration, lyrics, files FROM bananas ORDER BY artist, title').all();
      return Response.json(results.map((s) => ({ ...s, files: JSON.parse(s.files) })));
    }
    if (!ID.test(id || '')) return new Response('Not found', { status: 404 });

    // A banana is listed once its files are here: the kitchen sends this last.
    if (kind === 'bananas' && request.method === 'PUT') {
      const s = await request.json();
      const files = [s.files].flat().filter((f) => Object.hasOwn(FILES, f));
      await env.DB.prepare('INSERT OR REPLACE INTO bananas (id, title, artist, duration, lyrics, files) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id, String(s.title).slice(0, 150), String(s.artist).slice(0, 100), Number(s.duration) || 0, String(s.lyrics).slice(0, 20), JSON.stringify(files)).run();
      return Response.json({ ok: true });
    }

    if (kind === 'files' && Object.hasOwn(FILES, name || '')) {
      const path = `${id}/${name}`;
      if (request.method === 'PUT') {
        await env.BOWL.put(path, request.body, { httpMetadata: { contentType: FILES[name] } });
        return Response.json({ ok: true });
      }
      if (request.method === 'GET') {
        const file = await env.BOWL.get(path, { range: request.headers });
        if (!file) return new Response('Not found', { status: 404 });
        const headers = new Headers({ 'Content-Type': FILES[name], 'Accept-Ranges': 'bytes', ETag: file.httpEtag });
        if (file.range) headers.set('Content-Range', `bytes ${file.range.offset}-${file.range.offset + file.range.length - 1}/${file.size}`);
        headers.set('Content-Length', file.range ? file.range.length : file.size);
        return new Response(file.body, { status: file.range ? 206 : 200, headers });
      }
    }
    return new Response('Not found', { status: 404 });
  },
};
