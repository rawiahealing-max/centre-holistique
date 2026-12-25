// Centre Holistique — protected course videos (Cloudflare Worker + private R2 bucket)
//
// The videos live in a PRIVATE R2 bucket. Nobody can read the bucket directly.
//  - POST /sign            (student or admin, signed in on the site)
//      body { path: "courses/<course-id>/<file>" }
//      → checks the Supabase session and that the student bought the course (public.has_course),
//        then returns a link that works for a few hours only.
//  - GET|HEAD /v/<path>?e=<expiry>&s=<signature>
//      → streams the video (with seeking / Range support) if the link is valid and not expired.
//  - POST /mpu/create, PUT /mpu/part, POST /mpu/complete, POST /mpu/abort, POST /delete   (admin only)
//      → upload big videos from the dashboard in pieces (each request stays under the 100 MB Worker limit).
//
// No secret has to be configured: the signing key is created once and kept inside the private bucket.

const LINK_HOURS = 3;
const KEY_FILE = '_config/signing-key';
// free preview videos anyone may watch (course sales page)
const PUBLIC = new Set(['courses/sahwa/sahwa-intro-mouqaddima.mp4', 'courses/sahwa/sahwa-intro-man-hiya-rawia.mp4']);
const PATH_RE = /^(courses|members)\/[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/i;

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      const url = new URL(request.url);
      const p = url.pathname;
      if (p.startsWith('/v/') && (request.method === 'GET' || request.method === 'HEAD')) return await serveVideo(request, env, url);
      if (p.startsWith('/pub/') && (request.method === 'GET' || request.method === 'HEAD')) return await servePublic(request, env, url);
      if (p === '/sign' && request.method === 'POST') return json(await sign(request, env, url), 200, cors);
      if (p.startsWith('/mpu/') || p === '/delete') return json(await adminUpload(request, env, url), 200, cors);
      if (p === '/' || p === '/health') return json({ ok: true }, 200, cors);
      return json({ error: 'not_found' }, 404, cors);
    } catch (e) {
      const status = e.status || 500;
      return json({ error: e.code || 'error', message: status === 500 ? 'server error' : e.message }, status, cors);
    }
  }
};

// ---------- helpers ----------
function fail(status, code, message) { const e = new Error(message || code); e.status = status; e.code = code; return e; }
function json(obj, status, headers) { return new Response(JSON.stringify(obj), { status, headers: { ...headers, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } }); }

function corsHeaders(request, env) {
  const origin = request.headers.get('origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const h = { 'vary': 'origin' };
  if (allowed.includes(origin)) {
    h['access-control-allow-origin'] = origin;
    h['access-control-allow-methods'] = 'GET, HEAD, POST, PUT, OPTIONS';
    h['access-control-allow-headers'] = 'authorization, content-type, range';
    h['access-control-expose-headers'] = 'content-range, content-length, accept-ranges, etag';
    h['access-control-max-age'] = '86400';
  }
  return h;
}

function cleanPath(path) {
  path = String(path || '').replace(/^r2\//, '');
  if (!PATH_RE.test(path) || path.includes('..')) throw fail(400, 'bad_path');
  return path;
}

// ---------- Supabase session checks ----------
async function supa(env, token, path, body) {
  const r = await fetch(env.SUPABASE_URL + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { apikey: env.SUPABASE_KEY, authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  if (!r.ok) return null;
  return r.json();
}
async function currentUser(request, env) {
  const m = (request.headers.get('authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (!m) throw fail(401, 'not_signed_in');
  const user = await supa(env, m[1], '/auth/v1/user');
  if (!user || !user.id) throw fail(401, 'not_signed_in');
  return { user, token: m[1] };
}
const isAdmin = (env, token) => supa(env, token, '/rest/v1/rpc/is_admin', {}).then(v => v === true);
const hasCourse = (env, token, cid) => supa(env, token, '/rest/v1/rpc/has_course', { cid }).then(v => v === true);
const isMember = (env, token) => supa(env, token, '/rest/v1/rpc/is_member', {}).then(v => v === true);

// ---------- signed links ----------
let keyPromise = null;
async function signingKey(env) {
  if (!keyPromise) keyPromise = (async () => {
    let obj = await env.VIDEOS.get(KEY_FILE);
    let raw = obj ? await obj.text() : '';
    if (!raw) {
      raw = [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('');
      await env.VIDEOS.put(KEY_FILE, raw);
      // if two requests raced, keep whichever was written first
      raw = await (await env.VIDEOS.get(KEY_FILE)).text();
    }
    return crypto.subtle.importKey('raw', new TextEncoder().encode(raw), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  })().catch(e => { keyPromise = null; throw e; });
  return keyPromise;
}
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function unb64url(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(s + '==='.slice((s.length + 3) % 4)); return Uint8Array.from(bin, c => c.charCodeAt(0)); }

async function sign(request, env, url) {
  const { token } = await currentUser(request, env);
  const body = await request.json().catch(() => ({}));
  const path = cleanPath(body.path);
  const [area, group] = path.split('/');
  const ok = (await isAdmin(env, token)) || (area === 'courses' ? await hasCourse(env, token, group) : await isMember(env, token));
  if (!ok) throw fail(403, 'no_access');
  const exp = Math.floor(Date.now() / 1000) + LINK_HOURS * 3600;
  const sig = b64url(await crypto.subtle.sign('HMAC', await signingKey(env), new TextEncoder().encode(path + '\n' + exp)));
  return { url: `${url.origin}/v/${path}?e=${exp}&s=${sig}`, expires: exp };
}

async function servePublic(request, env, url) {
  const path = decodeURIComponent(url.pathname.slice(5));
  if (!PUBLIC.has(path)) return new Response('Forbidden', { status: 403 });
  return streamObject(request, env, path, 'public, max-age=86400');
}

async function serveVideo(request, env, url) {
  const path = cleanPath(decodeURIComponent(url.pathname.slice(3)));
  const exp = parseInt(url.searchParams.get('e') || '0', 10), sig = url.searchParams.get('s') || '';
  if (!exp || exp < Date.now() / 1000) return new Response('Link expired', { status: 403 });
  let good = false;
  try { good = await crypto.subtle.verify('HMAC', await signingKey(env), unb64url(sig), new TextEncoder().encode(path + '\n' + exp)); } catch (e) { good = false; }
  if (!good) return new Response('Forbidden', { status: 403 });

  return streamObject(request, env, path, 'private, max-age=3600');
}

async function streamObject(request, env, path, cache) {
  const base = { 'accept-ranges': 'bytes', 'cache-control': cache, 'content-disposition': 'inline', 'x-content-type-options': 'nosniff' };
  if (request.method === 'HEAD') {
    const head = await env.VIDEOS.head(path);
    if (!head) return new Response(null, { status: 404 });
    const h = new Headers(base); head.writeHttpMetadata(h); h.set('etag', head.httpEtag); h.set('content-length', String(head.size));
    return new Response(null, { status: 200, headers: h });
  }
  const range = request.headers.get('range');
  const obj = await env.VIDEOS.get(path, range ? { range: request.headers } : {});
  if (!obj) return new Response('Not found', { status: 404 });
  const h = new Headers(base); obj.writeHttpMetadata(h); h.set('etag', obj.httpEtag);
  if (range && obj.range) {
    const r = obj.range;
    const off = r.offset !== undefined ? r.offset : (r.suffix !== undefined ? obj.size - r.suffix : 0);
    const len = r.length !== undefined ? r.length : obj.size - off;
    h.set('content-range', `bytes ${off}-${off + len - 1}/${obj.size}`);
    h.set('content-length', String(len));
    return new Response(obj.body, { status: 206, headers: h });
  }
  h.set('content-length', String(obj.size));
  return new Response(obj.body, { status: 200, headers: h });
}

// ---------- admin: multipart upload of big videos ----------
async function adminUpload(request, env, url) {
  const { token } = await currentUser(request, env);
  if (!(await isAdmin(env, token))) throw fail(403, 'admin_only');
  const p = url.pathname;
  if (p === '/mpu/create' && request.method === 'POST') {
    const b = await request.json();
    const key = cleanPath(b.path);
    const up = await env.VIDEOS.createMultipartUpload(key, { httpMetadata: { contentType: String(b.contentType || 'video/mp4').slice(0, 100) } });
    return { key: up.key, uploadId: up.uploadId };
  }
  if (p === '/mpu/part' && request.method === 'PUT') {
    const key = cleanPath(url.searchParams.get('key'));
    const n = parseInt(url.searchParams.get('part') || '0', 10);
    if (!(n >= 1 && n <= 10000)) throw fail(400, 'bad_part');
    const up = env.VIDEOS.resumeMultipartUpload(key, url.searchParams.get('uploadId') || '');
    const part = await up.uploadPart(n, request.body);
    return { partNumber: part.partNumber, etag: part.etag };
  }
  if (p === '/mpu/complete' && request.method === 'POST') {
    const b = await request.json();
    const up = env.VIDEOS.resumeMultipartUpload(cleanPath(b.key), b.uploadId);
    const obj = await up.complete(b.parts);
    return { key: obj.key, size: obj.size };
  }
  if (p === '/mpu/abort' && request.method === 'POST') {
    const b = await request.json();
    await env.VIDEOS.resumeMultipartUpload(cleanPath(b.key), b.uploadId).abort();
    return { ok: true };
  }
  if (p === '/delete' && request.method === 'POST') {
    const b = await request.json();
    await env.VIDEOS.delete(cleanPath(b.path));
    return { ok: true };
  }
  throw fail(404, 'not_found');
}
