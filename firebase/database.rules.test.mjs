/* The rest of the site's rules (accounts, analytics, leaderboard, feedback),
   run through Firebase's own rules engine. Chat and proof have their own files.

   To run (same setup as chat.rules.test.mjs):
     java -jar ~/.cache/firebase/emulators/firebase-database-emulator-*.jar --port 9000 &
     node firebase/database.rules.test.mjs

   RULES=<file> tests another rules file instead. */
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { ref, set, get, update, remove, push, increment } from 'firebase/database';
import fs from 'fs';

const text = fs.readFileSync(process.env.RULES || new URL('./database.rules.json', import.meta.url), 'utf8');
const ADMIN = /auth\.token\.email === '([^']+)'/.exec(text)[1];
const env = await initializeTestEnvironment({
  projectId: 'demo-hosa-db',
  database: { host: '127.0.0.1', port: +(process.env.PORT || 9000), rules: text }
});

let pass = 0, fail = 0;
async function check(name, p, ok) {
  try { if (ok) await assertSucceeds(p); else await assertFails(p); pass++; }
  catch (e) { fail++; console.log('  FAIL ' + name + (ok ? ' (was denied)' : ' (was ALLOWED)')); }
}
const allow = (n, p) => check(n, p, true);
const deny  = (n, p) => check(n, p, false);

const user = (uid, email, email_verified = false) => env.authenticatedContext(uid, { email, email_verified }).database();
const alice = user('alice', 'alice@gmail.com'), bob = user('bob', 'bob@gmail.com');
const admin = user('admin', ADMIN);
const guest = env.unauthenticatedContext().database();
const G = 'g-abc1234lx9k2', NOW = new Date().toISOString(), DAY = NOW.slice(0, 10);
const reg = (slug, o = {}) => Object.assign({ slug, school: 'New High', name: 'New HOSA', state: 'Ohio',
  contactName: 'Jo', contactRole: 'Member', contactEmail: 'jo@new.org', createdAt: NOW }, o);
const A = 'analytics/', L = 'leaderboard/level/';

async function seed() {
  await env.clearDatabase();
  await env.withSecurityRulesDisabled(c => update(ref(c.database()), {
    'analytics/chapters/haas': reg('haas', { contactEmail: 'fran@haas.org' }),
    'analytics/chapters/marked': { founding: true, foundingAt: NOW },
    'analytics/schools/g-owned99': { school: 'Haas', updatedAt: NOW, uid: 'alice', email: 'alice@gmail.com' },
    ['analytics/pv/' + DAY + '/home']: 41,
    'analytics/sess/s1': { id: G, page: 'home', sec: 9, ts: NOW },
    'feedback/f1': { page: 'home', text: 'hi', submittedAt: NOW },
    'guest-stats/g-other77/medical-math': { studied: 1, lastActive: NOW },
    'leaderboard/level/alice': { xp: 50, name: 'alice', chapter: 'haas' },
    'leaderboard/level/bob': { xp: 9, name: 'bob' },
    'leaderboard/level/g-other77': { xp: 5, name: 'reese.12', guest: true },
    'users/alice': { email: 'alice@gmail.com', xp: 50 },
    'subscribers/x': { email: 'a@b.c' }, 'requests/x': { event: 'y' },
  }));
}

/* ── Erasing things ─────────────────────────────────────────────── */
await seed();
for (const p of ['analytics', A + 'chapters', A + 'chapters/haas', A + 'pv', A + 'sess/s1', 'feedback', 'feedback/f1',
                 'leaderboard', 'leaderboard/level', L + 'g-other77', L + 'alice', 'guest-stats', 'guest-stats/g-other77'])
  await deny('a visitor cannot erase ' + p, remove(ref(guest, p)));
for (const p of ['subscribers', 'requests', 'users', 'users/alice', L + 'alice'])
  await deny('a signed-in student cannot erase ' + p, remove(ref(bob, p)));
await deny('…or add to a list nothing uses', push(ref(bob, 'subscribers'), { email: 'x' }));
await deny('sections that do not exist stay shut', set(ref(bob, 'anything'), 1));

/* ── Private reads ──────────────────────────────────────────────── */
await seed();
for (const p of ['analytics', A + 'chapters/haas', 'feedback', 'users', 'users/alice', 'subscribers', 'requests', 'guest-stats']) {
  await deny('a student cannot read ' + p, get(ref(bob, p)));
  await deny('a visitor cannot read ' + p, get(ref(guest, p)));
  if (p !== 'users/alice') await allow('the admin reads ' + p, get(ref(admin, p)));
}
await allow('anyone reads the leaderboard', get(ref(guest, 'leaderboard/level')));

/* ── The page-view update every page sends ──────────────────────── */
const view = id => ({
  [A + 'pv/' + DAY + '/medical-math']: increment(1), [A + 'vis/' + DAY + '/' + id]: true,
  [A + 'vis-alltime/' + id]: true, [A + 'dev/' + DAY + '/mobile']: increment(1), [A + 'src/' + DAY + '/google']: increment(1) });
await allow('a guest page view counts', update(ref(guest), view(G)));
await allow('…and a second one', update(ref(guest), view(G)));
await allow('…and a signed-in one', update(ref(alice), view('alice')));
await allow('an existing counter goes up', set(ref(guest, A + 'pv/' + DAY + '/home'), increment(1)));
await deny('…by one, not a thousand', set(ref(guest, A + 'pv/' + DAY + '/home'), increment(1000)));
await deny('…never down', set(ref(guest, A + 'pv/' + DAY + '/home'), 0));
await deny('…and never deleted', remove(ref(guest, A + 'pv/' + DAY + '/home')));
await deny('visitors cannot be removed', remove(ref(guest, A + 'vis-alltime/' + G)));
const sess = { id: G, page: 'home', sec: 30, dev: 'mobile', src: 'direct', ts: NOW };
await allow('a visit is logged', push(ref(guest, A + 'sess'), sess));
await deny('…with nothing extra attached', push(ref(guest, A + 'sess'), { ...sess, junk: 'x' }));
await deny('a logged visit cannot be changed', set(ref(guest, A + 'sess/s1'), sess));

/* ── Registering a chapter ──────────────────────────────────────── */
await seed();
await allow('a visitor registers a new chapter', update(ref(guest, A + 'chapters/new-high'), reg('new-high')));
await allow('…also where the page already left a Founding mark', update(ref(guest, A + 'chapters/marked'), reg('marked')));
await deny('nobody re-registers someone else\'s chapter', update(ref(bob, A + 'chapters/haas'), reg('haas', { contactEmail: 'bob@gmail.com' })));
await deny('…or swaps just the contact email', set(ref(bob, A + 'chapters/haas/contactEmail'), 'bob@gmail.com'));
await seed();
await deny('…or deletes the email to make room', remove(ref(bob, A + 'chapters/haas/contactEmail')));
await deny('no registration without a contact email', update(ref(guest, A + 'chapters/no-mail'), reg('no-mail', { contactEmail: null })));
await deny('no odd slugs', update(ref(guest, A + 'chapters/Bad_Slug'), reg('Bad_Slug')));
await deny('chapters/ stays closed, so the page falls back to analytics/', update(ref(guest, 'chapters/new-high'), reg('new-high')));
await allow('the admin renames a chapter', update(ref(admin, A + 'chapters/haas'), { name: 'Haas', school: 'Haas' }));
await allow('…and one that never registered', update(ref(admin, A + 'chapters/untagged'), { name: 'U', school: 'U' }));
await allow('the page records a Founding chapter', update(ref(guest, A + 'chapters/new-reg'), reg('new-reg'))
  .then(() => update(ref(guest, A + 'chapters/new-reg'), { founding: true, foundingAt: NOW })));
await allow('…and a Featured one', update(ref(guest, A + 'chapters/new-reg'), { featured: true, featuredAt: NOW, activeMembers: 15 }));
await deny('…which visitors cannot take away', update(ref(guest, A + 'chapters/new-reg'), { founding: null, foundingAt: null }));

/* The takeover, end to end: point the contact email at yourself, then claim. */
await seed();
const mallory = user('mallory', 'mal@x.com', true);
await deny('takeover step 1: change the contact email', update(ref(mallory, A + 'chapters/haas'), { contactEmail: 'mal@x.com' }));
await deny('takeover step 2: claim the chapter', set(ref(mallory, 'chat/haas/owners/mallory'), true));
await seed();
await deny('takeover by signing up as the founder, unverified', set(ref(user('fake', 'fran@haas.org'), 'chat/haas/owners/fake'), true));
await seed();
await allow('the real founder, verified, still gets it', set(ref(user('fran', 'fran@haas.org', true), 'chat/haas/owners/fran'), true));

/* ── The school prompt ──────────────────────────────────────────── */
const sch = { school: 'New High', updatedAt: NOW, firstPage: 'home', uid: null, email: null };
await allow('a guest gives their school', update(ref(guest, A + 'schools/' + G), sch));
await allow('…then signs up on the same device', update(ref(alice, A + 'schools/' + G), { ...sch, uid: 'alice', email: 'alice@gmail.com' }));
await deny('not in someone else\'s name', update(ref(bob, A + 'schools/g-bob123'), { ...sch, uid: 'alice', email: 'alice@gmail.com' }));
await deny('not with someone else\'s email', update(ref(bob, A + 'schools/g-bob456'), { ...sch, uid: 'bob', email: 'fran@haas.org' }));
await deny('a student\'s record is not a guest\'s to change', update(ref(guest, A + 'schools/g-owned99'), sch));

/* ── Leaderboard ────────────────────────────────────────────────── */
await seed();
await allow('a student syncs their XP', update(ref(alice, L + 'alice'), { xp: 60, name: 'alice', updatedAt: NOW }));
await allow('…joins a chapter', update(ref(alice, L + 'alice'), { chapter: 'haas', chapterName: 'Haas Hall', updatedAt: NOW }));
await allow('…leaves it', update(ref(alice, L + 'alice'), { chapter: null, chapterName: null }));
await allow('…earns a badge', set(ref(alice, L + 'alice/badges/supporter'), true));
await deny('nobody changes another student\'s XP', update(ref(bob, L + 'alice'), { xp: 0 }));
await deny('…signed out either', update(ref(guest, L + 'alice'), { xp: 0 }));
await deny('…or their chapter', set(ref(guest, L + 'alice/chapter'), 'other'));
await deny('no row for a made-up account', update(ref(guest, L + 'someuid'), { xp: 5 }));
await allow('a guest syncs their XP', update(ref(guest, L + G), { xp: 20, name: 'rowan.44', guest: true, days: 2, updatedAt: NOW }));
await allow('…and joins a chapter', update(ref(guest, L + G), { chapter: 'haas', chapterName: 'Haas Hall', updatedAt: NOW }));
await allow('…and leaves it', update(ref(guest, L + G), { chapter: null, chapterName: null }));
await deny('a guest row cannot carry a badge', set(ref(guest, L + G + '/badges/medalist'), true));
await deny('XP is a number', update(ref(alice, L + 'alice'), { xp: 'lots' }));
await deny('nothing extra on a row', update(ref(alice, L + 'alice'), { bio: 'x' }));

/* ── Accounts ───────────────────────────────────────────────────── */
await allow('signing up saves a profile', set(ref(bob, 'users/bob/profile'), { name: 'Bob', username: 'bob', school: 'X', email: 'bob@gmail.com', createdAt: NOW }));
await allow('signing in saves the email', set(ref(bob, 'users/bob/email'), 'bob@gmail.com'));
await deny('…only your own', set(ref(bob, 'users/bob/email'), 'fran@haas.org'));
await deny('…in the profile too', set(ref(bob, 'users/bob/profile/email'), 'fran@haas.org'));
await allow('progress saves', set(ref(bob, 'users/bob/progress/medical-math'), { studied: ['a'], quizzes: [{ score: 1, total: 2 }] }));
await allow('…loads', get(ref(bob, 'users/bob/progress')));
await allow('…and resets', remove(ref(bob, 'users/bob/progress/medical-math')));
await allow('XP saves', update(ref(bob, 'users/bob'), { xp: 5, name: 'bob' }));
await allow('study sets save', set(ref(bob, 'users/bob/sets/s1'), { id: 's1', title: 'T' }));
await deny('not into someone else\'s account', set(ref(bob, 'users/alice/xp'), 0));

/* ── Guest activity and feedback ────────────────────────────────── */
const stat = { studied: 3, mastered: 1, questions: 10, quizzes: 1, lastActive: NOW };
await allow('a guest\'s activity is saved', set(ref(guest, 'guest-stats/' + G + '/medical-math'), stat));
await allow('…and updated', set(ref(guest, 'guest-stats/' + G + '/medical-math'), { ...stat, studied: 4 }));
await deny('…not erased', remove(ref(guest, 'guest-stats/' + G + '/medical-math')));
const fb = { rating: 5, text: 'Great', email: 'me@x.com', page: 'home', url: 'https://example.com/', userAgent: 'browser', submittedAt: NOW };
await allow('a visitor sends feedback', push(ref(guest, 'feedback'), fb));
await allow('…with only a rating', push(ref(guest, 'feedback'), { ...fb, text: null, email: null }));
await allow('a student sends feedback', push(ref(bob, 'feedback'), { ...fb, userId: 'bob', userEmail: 'bob@gmail.com' }));
await deny('…not as someone else', push(ref(bob, 'feedback'), { ...fb, userId: 'alice', userEmail: 'alice@gmail.com' }));
await deny('sent feedback cannot be changed', set(ref(guest, 'feedback/f1/text'), 'x'));

/* ── Premium ────────────────────────────────────────────────────── */
await env.withSecurityRulesDisabled(c => update(ref(c.database()), {
  'premium/alice': { until: Date.now() + 1e6 }, 'premium/bob': { until: Date.now() - 1000 },
  'bank/pharmacology/q1': { q: 'x' }, 'bank-index/pharmacology': 1 }));
await allow('a paying student reads the questions', get(ref(alice, 'bank/pharmacology')));
await deny('…but cannot take the whole bank at once', get(ref(alice, 'bank')));
await deny('expired Premium does not open them', get(ref(bob, 'bank/pharmacology')));
await deny('no Premium does not open them', get(ref(mallory, 'bank/pharmacology')));
await deny('a visitor cannot open them', get(ref(guest, 'bank/pharmacology')));
await deny('nobody gives themselves Premium', set(ref(bob, 'premium/bob'), { until: Date.now() + 1e9 }));
await deny('…or extends it', set(ref(alice, 'premium/alice/until'), Date.now() + 1e9));
await deny('…or edits the questions', set(ref(alice, 'bank/pharmacology/q1'), { q: 'y' }));
await allow('a student sees their own Premium', get(ref(bob, 'premium/bob')));
await deny('…not someone else\'s', get(ref(bob, 'premium/alice')));
await deny('…nor the list of buyers', get(ref(bob, 'premium')));
await allow('anyone sees how many questions there are', get(ref(guest, 'bank-index')));
await allow('the admin sees buyers', get(ref(admin, 'premium')));
await allow('the admin gives someone Premium', set(ref(admin, 'premium/bob'), { until: Date.now() + 1e6, source: 'admin' }));
await allow('the admin uploads questions', set(ref(admin, 'bank/nutrition'), { q1: { q: 'x' } }));

console.log('site rules: ' + pass + ' passed, ' + fail + ' failed');
await env.cleanup();
process.exit(fail ? 1 : 0);
