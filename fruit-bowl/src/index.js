// A fruit bowl for OpenSing: every banana its owner's kitchens have peeled, kept so each kitchen can find and take
// them. The fruit is in the bucket, the list of it is in the database. README.md says how to set one up.
//
// A doorman stands in front of the bowl and lets in only the people he was told about. He is checked twice: at the
// door, and here, by reading the signed pass he pins to each visitor, so the bowl stays shut even if the doorman is
// sent home by mistake.
const ID = /^[A-Za-z0-9_-]{11}$/;
const WHEN = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/; // when a banana was peeled, as the kitchens write it (UTC)
const FILES = {
  'backing.m4a': 'audio/mp4', 'lead.m4a': 'audio/mp4', 'bvox.m4a': 'audio/mp4', 'lyrics.json': 'application/json',
  'video.mp4': 'video/mp4', 'graphics.cdg': 'application/octet-stream', original: 'application/octet-stream',
};

let keys = null, keysAt = 0;
async function allowed(request, env) {
  // Tried out on the owner's own computer, with no doorman: only for a visitor from this computer itself, which a
  // visitor to the real bowl never is (and the real bowl is never told it is being tried).
  if (env.TRYING === 'on this computer' && ['127.0.0.1', '::1'].includes(request.headers.get('CF-Connecting-IP') ?? '127.0.0.1')) return true;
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

// Whatever the bowl turns away is written down, with which kitchen asked, so "did it ever fail?" has an answer.
// Kitchens also write here what went wrong on their side (a banana too big to send, say).
const KEEP_DAYS = 30; // how long a banana that was thrown away can still be put back
async function note(env, request, status, why) {
  try {
    const url = new URL(request.url);
    await env.DB.prepare('INSERT INTO log (kitchen, what, status, why) VALUES (?, ?, ?, ?)')
      .bind((request.headers.get('X-Kitchen') || '?').slice(0, 60), `${request.method} ${url.pathname}`.slice(0, 200), status, String(why).slice(0, 300)).run();
    await env.DB.prepare('DELETE FROM log WHERE id NOT IN (SELECT id FROM log ORDER BY id DESC LIMIT 500)').run();
  } catch { /* the log must never be why something fails */ }
}
const refuse = async (env, request, status, why) => { await note(env, request, status, why); return new Response(why, { status }); };

export default {
  async fetch(request, env) {
    if (!(await allowed(request, env))) return refuse(env, request, 403, 'Not allowed');
    try {
      return await answer(request, env);
    } catch (e) {
      return refuse(env, request, 500, `The bowl slipped: ${e.message}`);
    }
  },
};

async function answer(request, env) {
  {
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

    // The bananas in the bowl. With ?all=1, also the ones thrown away in the last month (removed_at says when), which
    // is how the other kitchens learn to throw theirs away too. After a month their files go for good.
    if (kind === 'bananas' && !id && request.method === 'GET') {
      const all = url.searchParams.get('all') === '1';
      if (all) {
        const old = await env.DB.prepare(`SELECT id, files FROM bananas WHERE removed_at IS NOT NULL AND removed_at < datetime('now', '-${KEEP_DAYS} days') LIMIT 5`).all();
        for (const s of old.results) {
          await env.BOWL.delete(JSON.parse(s.files).map((f) => `${s.id}/${f}`));
          await env.DB.prepare('DELETE FROM bananas WHERE id = ?').bind(s.id).run();
        }
      }
      const { results } = await env.DB.prepare(`SELECT id, title, artist, duration, lyrics, files, made_at, removed_at, stats FROM bananas ${all ? '' : 'WHERE removed_at IS NULL'} ORDER BY artist, title`).all();
      return Response.json(results.map((s) => ({ ...s, files: JSON.parse(s.files), stats: s.stats ? JSON.parse(s.stats) : {} })));
    }
    // The saved lists, one set for every kitchen. `at` changes with every save: a kitchen that sees another `at` than
    // the one it last had takes the bowl's lists.
    if (kind === 'lists' && !id) {
      if (request.method === 'GET') {
        const row = await env.DB.prepare('SELECT body, at FROM lists WHERE id = 1').first();
        return Response.json(row ? { lists: JSON.parse(row.body), at: row.at } : { lists: null, at: 0 });
      }
      if (request.method === 'PUT') {
        const body = JSON.stringify((await request.json()).lists ?? []);
        if (body.length > 500_000) return refuse(env, request, 413, 'Those lists are too long');
        const at = Date.now();
        await env.DB.prepare('INSERT OR REPLACE INTO lists (id, body, at) VALUES (1, ?, ?)').bind(body, at).run();
        return Response.json({ ok: true, at });
      }
    }
    // What went wrong lately: read by the kitchens' cards, and written by them for what the bowl never saw.
    if (kind === 'log' && !id) {
      if (request.method === 'GET') {
        const { results } = await env.DB.prepare('SELECT at, kitchen, what, status, why FROM log ORDER BY id DESC LIMIT 50').all();
        return Response.json(results);
      }
      if (request.method === 'POST') {
        const m = await request.json();
        await note(env, new Request(new URL(`/${String(m.what || 'kitchen').replace(/[^\w .:/-]/g, '').slice(0, 80)}`, request.url), { method: 'POST', headers: request.headers }), 0, m.why || '');
        return Response.json({ ok: true });
      }
    }
    if (!ID.test(id || '')) return new Response('Not found', { status: 404 });

    // A banana is listed once its files are here: the kitchen sends this last.
    if (kind === 'bananas' && request.method === 'PUT') {
      const s = await request.json();
      // Only when it was peeled: for a banana that is here already and was sent before the bowl kept that.
      if (s.stamp === true) {
        if (!WHEN.test(s.made_at || '')) return refuse(env, request, 400, 'When it was peeled is missing');
        await env.DB.prepare('UPDATE bananas SET made_at = ? WHERE id = ? AND made_at IS NULL').bind(s.made_at, id).run();
        return Response.json({ ok: true });
      }
      const files = [s.files].flat().filter((f) => Object.hasOwn(FILES, f));
      if (!files.includes('lyrics.json')) return refuse(env, request, 400, 'A banana needs its words');
      // Sent again, it replaces the one here and is no longer thrown away: a banana peeled afresh.
      await env.DB.prepare('INSERT OR REPLACE INTO bananas (id, title, artist, duration, lyrics, files, made_at, removed_at, stats) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)')
        .bind(id, String(s.title).slice(0, 150), String(s.artist).slice(0, 100), Number(s.duration) || 0, String(s.lyrics).slice(0, 20), JSON.stringify(files),
          WHEN.test(s.made_at || '') ? s.made_at : null, JSON.stringify(s.stats ?? {}).slice(0, 4000)).run();
      return Response.json({ ok: true });
    }
    // Thrown away: it leaves the list, and every kitchen's shelf, but its files wait a month in case it was a mistake.
    if (kind === 'bananas' && request.method === 'DELETE') {
      await env.DB.prepare("UPDATE bananas SET removed_at = datetime('now') WHERE id = ? AND removed_at IS NULL").bind(id).run();
      return Response.json({ ok: true });
    }
    if (kind === 'bananas' && request.method === 'POST' && name === 'restore') {
      await env.DB.prepare('UPDATE bananas SET removed_at = NULL WHERE id = ?').bind(id).run();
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
  }
}
