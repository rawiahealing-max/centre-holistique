// Gives an enrolled student a short-lived link to a course video stored in Cloudflare R2 (private bucket).
// The site calls it with the student's session; the video key is in lessons.storage_path as "r2/<key>".
// Secrets (Edge Functions → Secrets), entered by Rawia: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET
import { AwsClient } from 'npm:aws4fetch@1.0.20';

const SB = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const ACC = Deno.env.get('R2_ACCOUNT_ID') || '';
const AK = Deno.env.get('R2_ACCESS_KEY_ID') || '';
const SK = Deno.env.get('R2_SECRET_ACCESS_KEY') || '';
const BUCKET = Deno.env.get('R2_BUCKET') || '';
const TTL = 60 * 60 * 3; // 3 hours

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };
const rest = (p: string) => fetch(`${SB}/rest/v1/${p}`, { headers: H }).then(r => r.json());

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (!ACC || !AK || !SK || !BUCKET) return json({ error: 'r2_not_configured' }, 503);
  const auth = req.headers.get('Authorization') || '';
  const u = await fetch(`${SB}/auth/v1/user`, { headers: { apikey: ANON, Authorization: auth } });
  if (!u.ok) return json({ error: 'login_required' }, 401);
  const user = await u.json();
  let path = '';
  try { path = String((await req.json()).path || ''); } catch { /* empty */ }
  if (!/^r2\/[^\s]+$/.test(path) || path.includes('..')) return json({ error: 'bad_path' }, 400);

  // which course is this file in, and may this person watch it?
  const ls = await rest(`lessons?storage_path=eq.${encodeURIComponent(path)}&select=course_id&limit=1`);
  if (!Array.isArray(ls) || !ls[0]) return json({ error: 'not_found' }, 404);
  const prof = await rest(`profiles?id=eq.${user.id}&select=role`);
  const admin = Array.isArray(prof) && prof[0]?.role === 'admin';
  if (!admin) {
    const now = new Date().toISOString();
    const en = await rest(`enrollments?user_id=eq.${user.id}&item_id=eq.${encodeURIComponent(ls[0].course_id)}&status=eq.active&or=(expires_at.is.null,expires_at.gt.${now})&select=id&limit=1`);
    if (!Array.isArray(en) || !en[0]) return json({ error: 'not_enrolled' }, 403);
  }

  const key = path.slice(3).split('/').map(encodeURIComponent).join('/');
  const r2 = new AwsClient({ accessKeyId: AK, secretAccessKey: SK, service: 's3', region: 'auto' });
  const url = new URL(`https://${ACC}.r2.cloudflarestorage.com/${BUCKET}/${key}`);
  url.searchParams.set('X-Amz-Expires', String(TTL));
  const signed = await r2.sign(new Request(url, { method: 'GET' }), { aws: { signQuery: true } });
  return json({ url: signed.url, expires_in: TTL });
});
