/* ═════════════════════════════════════════════════════════════════
   The only server code the site has.

     GET  /api/stats           totals for the home page
     GET  /api/chapters        how many chapters have registered
     POST /api/count           a finished quiz or a new visitor, for those totals

   Everything else is a file from the repo.

   One secret, set in the Cloudflare dashboard and never in the repo:
     FIREBASE_SERVICE_ACCOUNT
   ═════════════════════════════════════════════════════════════════ */
const DB = 'https://hosa-prep-hub-default-rtdb.firebaseio.com';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
});

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await api(req, env, url, ctx); }
      catch (e) {
        console.error(url.pathname, e && e.message);
        return json({ error: 'Something went wrong. Please try again.' }, 500);
      }
    }
    // Reached only when no file has exactly this path.
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Not found', { status: 404 });
    const file = p => env.ASSETS.fetch(new Request(new URL(p, url), req));
    if (url.pathname === '/') return file('/index.html');
    if (!/\.[a-z0-9]+$/i.test(url.pathname)) {
      const page = await file(url.pathname.replace(/\/+$/, '') + '.html');
      if (page.status !== 404) return page;
    }
    return new Response('Not found', { status: 404 });
  }
};

async function api(req, env, url, ctx) {
  const route = req.method + ' ' + url.pathname;
  if (route === 'GET /api/stats') return stats(env, ctx);
  if (route === 'GET /api/chapters') return chapterCount(env);
  if (route === 'POST /api/count') return count(req, env, url);
  return json({ error: 'Not found' }, 404);
}

/* ── How much the site is used ────────────────────────────────────── */

/* Exact totals, kept in public-stats, which browsers cannot read or write
   directly. Recounting everything each time would use up the database's free
   download allowance, so each total is a full recount plus what has happened
   since: browsers report finished quizzes and new visitors to /api/count. */
const STATS_V = 3;               // raise when the shape changes, so it is redone
const QUICK_AGE = 5 * 60e3;      // accounts, and a newer figure from Impact
const VISITORS_AGE = 6 * 3600e3; // the long list; new visitors are added live
let saved = null, savedAt = 0, recounting = false;

async function stats(env, ctx) {
  if (!env.FIREBASE_SERVICE_ACCOUNT) return json({ error: 'Not found' }, 404);
  const db = await database(env);
  if (!saved || Date.now() - savedAt > 5e3) { saved = await db('public-stats'); savedAt = Date.now(); }
  if (!saved || saved.v !== STATS_V) saved = await recount(db, null);
  else if (!recounting && Date.now() - saved.at > QUICK_AGE) {
    // Answer now with what we have; the page asks again in a few seconds.
    recounting = true;
    ctx.waitUntil(recount(db, saved).catch(e => console.error('stats', e.message)).finally(() => { recounting = false; }));
  }
  const s = saved, out = {
    questions: (s.questions || 0) + (s.newQuestions || 0),
    visitors: (s.visitors || 0) + (s.newVisitors || 0),
    accounts: s.accounts || 0,
    chapters: await chaptersNow(db)
  };
  for (const k in out) if (!(out[k] > 0)) delete out[k];
  return json(out);
}

async function recount(db, old) {
  const now = Date.now(), visitorsDue = !old || !(now - old.visitorsAt < VISITORS_AGE);
  const keysOf = async p => Object.keys(await db(p, 'GET', undefined, 'shallow=true') || {});
  const [users, snaps, seen] = await Promise.all([
    keysOf('users'), db('proof/snapshots', 'GET', undefined, 'orderBy="$key"&limitToLast=1'),
    visitorsDue ? keysOf('analytics/vis-alltime') : null]);
  const change = { v: STATS_V, at: now, accounts: users.length };
  // One per browser. An account id is the same person again, so leave those out.
  if (seen) Object.assign(change, { visitors: seen.filter(id => id.startsWith('g-')).length, visitorsAt: now, newVisitors: 0 });
  // The admin page's Impact section adds up every quiz ever taken. When it has
  // done so again, start from its figure; until then keep adding to the last.
  const snap = Object.values(snaps || {})[0] || {}, snapAt = +snap.at || 0;
  if (!old || snapAt !== old.questionsAt) Object.assign(change, { questions: +snap.questions || 0, questionsAt: snapAt, newQuestions: 0 });
  // A patch, so anything counted meanwhile is not overwritten.
  await db('public-stats', 'PATCH', change);
  savedAt = 0;
  return { ...old, ...change };
}

/** Sent by engage.js. Nothing about who: only that it happened. */
async function count(req, env, url) {
  if (!env.FIREBASE_SERVICE_ACCOUNT) return json({ error: 'Not found' }, 404);
  if (req.headers.get('origin') !== url.origin) return json({ error: 'Not allowed' }, 403);
  let b = null;
  try { b = JSON.parse((await req.text()).slice(0, 200)); } catch (e) {}
  const n = b && b.answered, add = by => ({ '.sv': { increment: by } });
  const change = b && b.visitor === true ? { newVisitors: add(1) }
    : Number.isInteger(n) && n > 0 && n <= 100 ? { newQuestions: add(n) } : null;
  if (!change) return json({ error: 'Bad request' }, 400);
  await (await database(env))('public-stats', 'PATCH', change);
  return json({ ok: true });
}

/** The leaderboard also leaves marks here for chapters nobody registered. */
function registered(chapters) {
  return Object.values(chapters || {}).filter(c => c && c.contactEmail).length;
}

const CHAPTERS_AGE = 5 * 60e3;
let chapterTotal = null;

/** The exact number, for the home page and above the chapter leaderboard.
    Recounted at most every five minutes, however many people are looking. */
async function chaptersNow(db) {
  const old = t => !t || !(Date.now() - t.at < CHAPTERS_AGE);
  if (old(chapterTotal)) {
    chapterTotal = await db('public-chapters');
    if (old(chapterTotal)) {
      chapterTotal = { n: registered(await db('analytics/chapters')), at: Date.now() };
      await db('public-chapters', 'PUT', chapterTotal);
    }
  }
  return chapterTotal.n;
}

async function chapterCount(env) {
  if (!env.FIREBASE_SERVICE_ACCOUNT) return json({ error: 'Not found' }, 404);
  const res = json({ registered: await chaptersNow(await database(env)) });
  res.headers.set('cache-control', 'public, max-age=60');
  return res;
}

/* ── Firebase ─────────────────────────────────────────────────────── */

const enc = new TextEncoder();
const b64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const b64url = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const RS256 = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };

let access = null, accessUntil = 0;
async function accessToken(env) {
  if (access && Date.now() < accessUntil) return access;
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT), now = Math.floor(Date.now() / 1000);
  const part = o => b64url(enc.encode(JSON.stringify(o)));
  const body = part({ alg: 'RS256', typ: 'JWT' }) + '.' + part({
    iss: sa.client_email, aud: sa.token_uri, iat: now, exp: now + 3600,
    scope: 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email' });
  const key = await crypto.subtle.importKey('pkcs8', b64(sa.private_key.replace(/-----[^-]+-----|\s/g, '')), RS256, false, ['sign']);
  const jwt = body + '.' + b64url(await crypto.subtle.sign(RS256, key, enc.encode(body)));
  const r = await fetch(sa.token_uri, { method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }) });
  const t = await r.json();
  if (!t.access_token) throw new Error('Firebase key was refused: ' + (t.error_description || r.status));
  access = t.access_token; accessUntil = Date.now() + (t.expires_in - 120) * 1000;
  return access;
}

/** db(path) reads, db(path, 'PUT', value) writes. query is extra REST options. */
async function database(env) {
  const token = await accessToken(env);
  return async (path, method = 'GET', value, query) => {
    const q = [(env.FIREBASE_NS || '').replace('?', ''), query].filter(Boolean).join('&');
    const r = await fetch((env.FIREBASE_DB || DB) + '/' + path + '.json' + (q && '?' + q), {
      method, headers: { authorization: 'Bearer ' + token }, body: value === undefined ? undefined : JSON.stringify(value) });
    if (!r.ok) throw new Error('Database ' + method + ' ' + r.status);
    return r.json();
  };
}
