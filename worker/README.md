# Hosting on Cloudflare and selling Premium

The site runs on Cloudflare Workers' free plan. `wrangler.jsonc` in the root
tells Cloudflare what to serve. Nothing here changes the Vercel site: Premium
stays hidden there because `/api/config` does not exist.

Do these in order. Nobody can be charged until step 5.

## 1. Publish the rules
Paste `firebase/database.rules.json` over the Rules tab (see `firebase/README.md`).

## 2. Put the site on Cloudflare
1. Make a free account at https://dash.cloudflare.com.
2. **Workers & Pages** → **Create** → import a Git repository → `hosa-prep-hub`.
3. Name it `hosa-prep-hub` (it must match `wrangler.jsonc`). Leave the build
   command empty and the deploy command as `npx wrangler deploy`. Branch: `main`.
4. Deploy. You get an address like `https://hosa-prep-hub.<yours>.workers.dev`.
   Open it, sign in, study a card. The Vercel site keeps working throughout.

## 3. Upload the paid questions
`/admin.html` → **Premium** → **Upload premium questions**. The file is never
committed, because this repo is public.

## 4. Test the payments
In Cloudflare: your Worker → **Settings** → **Variables and Secrets**. Add each
as type **Secret**:

| Name | Where it comes from |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | Firebase console → Project settings → Service accounts → Generate new private key. Paste the whole file, then delete the download. |
| `STRIPE_SECRET_KEY` | Stripe, in test mode or a sandbox → Developers → API keys → Secret key (`sk_test_…`) |
| `STRIPE_WEBHOOK_SECRET` | Stripe → Developers → Webhooks → add an endpoint for `https://<your address>/api/stripe-webhook` with the events `checkout.session.completed`, `checkout.session.async_payment_succeeded` and `charge.refunded`. Copy its signing secret (`whsec_…`). |

Never put these in the repo, a chat or an email. The Firebase one opens the
whole database.

Buy Premium with card `4242 4242 4242 4242`, any future date, any CVC. The page
should unlock by itself. Then refund it in Stripe: Premium should turn off.

## 5. Go live
The free limits (3 timed tests a week, 3 study sets, no cram mode or cheat
sheets) switch on by themselves once live payments work and questions are
uploaded. In test mode nothing is limited. They live in `premium-link.js`.

Turn on live payments in Stripe, make a live webhook with the same three events,
and replace the two Stripe secrets with the live ones.

## Sales tax
Checkout uses Stripe's Managed Payments: Stripe is the seller, adds the tax on top of
the price and pays it, for about 3.5% more per sale. It has to be on in Stripe under
Settings → Managed Payments, or checkout fails. The tax code in `worker/premium.json` is
"Software as a service, personal use". Sales in `/admin.html` are counted without tax.
To stop using it, set `managed_payments[enabled]` to `false` in `worker/index.js`.

## Home page numbers
`/api/stats` gives exact totals. `engage.js` reports each finished quiz and each new
visitor to `/api/count`, which adds them at once. Accounts and chapters are recounted
at most every five minutes, and all visitors every six hours. Opening the Impact section
of `/admin.html` adds up every quiz ever taken, and the questions total restarts from that
exact figure, so open it now and then.
`/api/chapters` is the exact number of registered chapters shown above the chapter
leaderboard, recounted at most every five minutes. `site-stats.js` sets the smallest total worth showing.

## 6. Moving again later
`NEW_HOME` near the top of `pwa.js` is where the old Vercel site forwards
visitors, with their saved progress. For another address (your own domain,
say), change it there and in the pages, `sitemap.xml` and `robots.txt`, and
update the webhook address in Stripe. Keep the Vercel site up for as long as
old links are around. Students with accounts sign in again once.

## Price and season
`worker/premium.json` sets the price, the end date and the refund window. The
end date is also in `premium-admin.js`, and the refund window in `legal.html`.
