# Hosting on Cloudflare

The site runs on Cloudflare Workers' free plan. `wrangler.jsonc` in the root
tells Cloudflare what to serve, and pushing to `main` publishes it. Every
feature is free and nothing is sold.

## Setting it up from scratch
1. Publish the database rules (see `firebase/README.md`).
2. https://dash.cloudflare.com → **Workers & Pages** → **Create** → import a Git
   repository → `hosa-prep-hub`. Name it `hosa-prep-hub` (it must match
   `wrangler.jsonc`). Leave the build command empty and the deploy command as
   `npx wrangler deploy`. Branch: `main`.
3. For the home page numbers: your Worker → **Settings** → **Variables and
   Secrets** → add `FIREBASE_SERVICE_ACCOUNT` as type **Secret**. It comes from
   Firebase console → Project settings → Service accounts → Generate new private
   key. Paste the whole file, then delete the download. It opens the whole
   database, so never put it in the repo, a chat or an email.

## Home page numbers
`/api/stats` gives exact totals. `engage.js` reports each finished quiz and each new
visitor to `/api/count`, which adds them at once. Accounts and chapters are recounted
at most every five minutes, and all visitors every six hours. Opening the Impact section
of `/admin.html` adds up every quiz ever taken, and the questions total restarts from that
exact figure, so open it now and then.
`/api/chapters` is the exact number of registered chapters shown above the chapter
leaderboard, recounted at most every five minutes. `site-stats.js` sets the smallest total worth showing.

## Exam-style questions
One file per event in `questions/`: `q` the question, `o` four answers with the right
one first, `c` the topic, `w` why. After adding or removing any, update the count in
`questions/index.json`. An event only shows its questions if it is listed there.

## Premium, which has ended
The site sold an upgrade called Premium until December 2026. What is left of it:
- `premium.html` sends old links to `practice.html`.
- Mock exam results are still saved under `users/<uid>/premium` in the database.
- `premium/` in the database lists who paid. Keep it until everyone is refunded.
- `bank/` and `bank-index/` in the database are old copies of `questions/` and can be deleted.

## Moving again later
`NEW_HOME` near the top of `pwa.js` is where the old Vercel site forwards
visitors, with their saved progress. For another address (your own domain,
say), change it there and in the pages, `sitemap.xml` and `robots.txt`. Keep the
Vercel site up for as long as old links are around. Students with accounts sign in
again once.
