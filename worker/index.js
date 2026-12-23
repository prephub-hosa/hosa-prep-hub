/* ═════════════════════════════════════════════════════════════════
   The only server code the site has.

     GET  /api/config          price and whether Premium can be bought
     GET  /api/stats           totals for the home page
     GET  /api/chapters        how many chapters have registered
     POST /api/count           a finished quiz or a new visitor, for those totals
     POST /api/checkout        signed-in student -> a Stripe payment page
     POST /api/stripe-webhook  Stripe -> unlock (or, on refund, lock)

   Everything else is a file from the repo. A student's browser can never
   unlock Premium: the database rules let only the admin and this server
   write premium/, and this server only writes it when Stripe says so.

   Secrets, set in the Cloudflare dashboard and never in the repo:
     STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, FIREBASE_SERVICE_ACCOUNT
   ═════════════════════════════════════════════════════════════════ */
import PREMIUM from './premium.json';

const PROJECT = 'hosa-prep-hub';
const DB = 'https://hosa-prep-hub-default-rtdb.firebaseio.com';
const UNTIL = Date.parse(PREMIUM.until);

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

function ready(env) {
  return !!(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && env.FIREBASE_SERVICE_ACCOUNT) && Date.now() < UNTIL;
}

async function api(req, env, url, ctx) {
  const route = req.method + ' ' + url.pathname;
  if (route === 'GET /api/config') {
    return json({ payments: ready(env), priceCents: PREMIUM.priceCents, until: UNTIL,
                  untilLabel: PREMIUM.untilLabel, refundDays: PREMIUM.refundDays,
                  test: /^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY || '') });
  }
  if (route === 'GET /api/stats') return stats(env, ctx);
  if (route === 'GET /api/chapters') return chapterCount(env);
  if (route === 'POST /api/count') return count(req, env, url);
  if (route === 'POST /api/checkout') return checkout(req, env, url);
  if (route === 'POST /api/stripe-webhook') return webhook(req, env);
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

/* ── Buying ───────────────────────────────────────────────────────── */

async function checkout(req, env, url) {
  if (!ready(env)) return json({ error: 'Premium is not on sale right now.' }, 503);
  const user = await verifyIdToken((req.headers.get('authorization') || '').replace(/^Bearer /, ''), env);
  if (!user) return json({ error: 'Please sign in again.' }, 401);
  const db = await database(env);
  const have = await db('premium/' + user.sub);
  if (have && have.until > Date.now()) return json({ error: 'You already have Premium.' }, 409);

  const form = {
    mode: 'payment',
    // Stripe is the seller: it works out, collects and pays the sales tax, for
    // an extra 3.5%. It must also be on in the Stripe dashboard, and it refuses
    // a product without a tax code.
    'managed_payments[enabled]': 'true',
    'line_items[0][quantity]': 1,
    'line_items[0][price_data][currency]': PREMIUM.currency,
    'line_items[0][price_data][unit_amount]': PREMIUM.priceCents,
    // Tax goes on top of the price, never out of it.
    'line_items[0][price_data][tax_behavior]': 'exclusive',
    'line_items[0][price_data][product_data][name]': PREMIUM.name,
    'line_items[0][price_data][product_data][description]': PREMIUM.description,
    'line_items[0][price_data][product_data][tax_code]': PREMIUM.taxCode,
    client_reference_id: user.sub,
    'metadata[product]': 'premium', 'metadata[uid]': user.sub,
    // Copied onto the charge, which is what a refund event carries.
    'payment_intent_data[metadata][product]': 'premium',
    'payment_intent_data[metadata][uid]': user.sub,
    success_url: url.origin + '/premium.html?paid=1',
    cancel_url: url.origin + '/premium.html?cancelled=1'
  };
  if (user.email) form.customer_email = user.email;
  const res = await fetch((env.STRIPE_API || 'https://api.stripe.com') + '/v1/checkout/sessions', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form)
  });
  const session = await res.json();
  if (!res.ok || !session.url) throw new Error('Stripe: ' + ((session.error && session.error.message) || res.status));
  return json({ url: session.url });
}

/* ── Stripe telling us what happened ──────────────────────────────── */

async function webhook(req, env) {
  const raw = await req.text();
  if (!env.STRIPE_WEBHOOK_SECRET || !await signedByStripe(raw, req.headers.get('stripe-signature') || '', env.STRIPE_WEBHOOK_SECRET))
    return json({ error: 'Bad signature' }, 400);
  const event = JSON.parse(raw), o = event.data.object, meta = o.metadata || {};
  // Anything else sold on the same Stripe account is not ours to act on.
  if (meta.product !== 'premium' || !/^[A-Za-z0-9_-]{1,128}$/.test(meta.uid || '')) return json({ ignored: true });
  const db = await database(env), path = 'premium/' + meta.uid;

  // Any error below becomes a 500, and Stripe retries for up to three days.
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    if (o.payment_status !== 'paid') return json({ waiting: true });
    const have = await db(path);
    // Events can arrive twice or late: never re-open a refunded payment.
    if (have && have.intent === o.payment_intent) return json({ already: true });
    // Without the tax, which Stripe keeps back and pays.
    const amount = o.amount_total - ((o.total_details && o.total_details.amount_tax) || 0);
    await db(path, 'PUT', { until: UNTIL, paidAt: event.created * 1000, amount,
                            intent: o.payment_intent, source: event.livemode ? 'stripe' : 'stripe-test' });
    return json({ unlocked: true });
  }
  if (event.type === 'charge.refunded' && o.refunded === true) {
    const have = await db(path);
    // Refunding an older payment must not lock someone who has since paid again.
    if (have && have.intent && have.intent !== o.payment_intent) return json({ ignored: true });
    await db(path, 'PUT', { until: 0, refundedAt: event.created * 1000, intent: o.payment_intent, source: 'refunded' });
    return json({ locked: true });
  }
  return json({ ignored: true });
}

const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');

async function signedByStripe(raw, header, secret) {
  const parts = header.split(',').map(p => p.trim().split('='));
  const t = (parts.find(p => p[0] === 't') || [])[1];
  if (!t || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;   // replayed
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const want = hex(await crypto.subtle.sign('HMAC', key, enc.encode(t + '.' + raw)));
  return parts.some(([k, v]) => {
    if (k !== 'v1' || !v || v.length !== want.length) return false;
    let diff = 0;
    for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ v.charCodeAt(i);
    return diff === 0;
  });
}

/* ── Firebase ─────────────────────────────────────────────────────── */

const b64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const b64url = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const RS256 = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };

let keys = null, keysUntil = 0;
/** Who is asking, according to Firebase's signature — not the browser's word. */
async function verifyIdToken(token, env) {
  try {
    const [h, p, s] = token.split('.');
    const head = JSON.parse(new TextDecoder().decode(b64(h))), claims = JSON.parse(new TextDecoder().decode(b64(p)));
    const now = Date.now() / 1000;
    if (head.alg !== 'RS256' || claims.aud !== PROJECT || claims.iss !== 'https://securetoken.google.com/' + PROJECT ||
        !(claims.exp > now) || !(claims.iat <= now + 60) || !claims.sub) return null;
    if (!keys || Date.now() > keysUntil || !keys.some(k => k.kid === head.kid)) {
      const r = await fetch(env.FIREBASE_JWKS || 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
      keys = (await r.json()).keys; keysUntil = Date.now() + 3600e3;
    }
    const jwk = keys.find(k => k.kid === head.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, RS256, false, ['verify']);
    return await crypto.subtle.verify(RS256, key, b64(s), enc.encode(h + '.' + p)) ? claims : null;
  } catch (e) { return null; }
}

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
