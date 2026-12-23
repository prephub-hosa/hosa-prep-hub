# Database rules

`database.rules.json` is the **complete** set of rules for the site. To publish:

1. **Back up first.** [Firebase console](https://console.firebase.google.com/) →
   **hosa-prep-hub** → **Realtime Database** → **Data** → ⋮ → **Export JSON**.
   Keep that file private; it holds student information. Also copy your
   current rules somewhere, so you can paste them back.
2. Make sure the matching site code is live (merged to `main` and deployed).
3. **Rules** tab → select everything → paste all of `database.rules.json` over
   it → **Publish**.
4. Open the site, study a card, and check `/admin.html` still loads. If
   anything breaks, paste the old rules back.

Never edit the JSON by hand: change `build-rules.py`, run
`python3 firebase/build-rules.py`, and publish the result. It rebuilds the chat
and rewards rules too.

| Section | Who can write | Who can read |
|---|---|---|
| `users/` | The student, their own record only | The student and the admin |
| `leaderboard/level/` | Signed-in students: their own row. Guest rows: anyone, but not delete | Everyone |
| `analytics/` counters, visits | Everyone, add only | Admin |
| `analytics/chapters/` | Anyone may register a new chapter; after that only the admin | Admin |
| `feedback/` | Everyone, add only | Admin |
| `guest-stats/` | Everyone, no deleting | Admin |
| `premium/` | The admin and the payment server | The student (their own) and the admin |
| `bank/` (paid questions) | Admin | Accounts with Premium |
| `subscribers/`, `requests/` | Nobody (nothing uses them) | Admin |

Known limits: guests do not sign in, so a guest row can still be edited by
anyone who looks up its id, and any signed-in student can join any chapter.

The sections below cover chat and rewards in detail. If you have published
`database.rules.json`, skip their "publish the rules" steps.

# Chapter chat — switching it on

The chat is already on the site, but it stays **hidden** until the database
rules below are published. That's deliberate: without the rules, nobody can
read or post, and a chat button that only ever errors is worse than none.

Only you can do this step — it's in the Firebase console, not the code.

## Publish the rules (about two minutes)

1. Open the [Firebase console](https://console.firebase.google.com/) →
   **hosa-prep-hub** → **Realtime Database** → **Rules** tab.
2. Near the top you'll see a line that reads `"rules": {`.
   Click at the very end of that line, just after the `{`, and press Enter.
3. Open [`PASTE-INTO-FIREBASE-RULES.txt`](PASTE-INTO-FIREBASE-RULES.txt),
   copy **all** of it, and paste it on the new line. It ends with a comma on
   purpose — that is what lets it sit in front of your existing rules.
4. Click **Publish**. If the console reports an error, nothing has changed —
   undo the paste and message me the error.
5. Reload `/admin.html`. The "Chapter chats" section should list your
   chapters instead of saying the chat is switched off.

Nothing already in your rules is changed; this only adds a new `chat` section.

### One check before you publish

Look at the lines directly under `"rules": {`. If you see a `".read"` or
`".write"` set to `true` or `"auth != null"` **at that top level** (not
inside a named section), tell me before publishing. Firebase rules cascade:
a blanket grant at the top would override the chat's privacy rules, and the
private founder line would not be private.

## What the rules guarantee

These are enforced by Firebase itself, so a modified copy of the page can't
get around them:

| | |
|---|---|
| **Who can read the chapter room** | Signed-in members of that chapter, its founder, and you |
| **Who can read the founder line** | That chapter's founder and you — no members, no other founders |
| **Posting** | Signed-in only, only as yourself, 1–500 characters, server-stamped time, at most one post every 1.5 s |
| **Badges** | "Founder" and "HOSA Prep Hub" can only be used by the real founder and by you |
| **Editing** | Nobody, including you |
| **Deleting** | The author, the chapter's founder (in their own room), and you |
| **Listing every chapter's chat** | You only |

Messages are shown as plain text: no HTML is rendered and no links are made
clickable. The people using this are mostly high-school students.

## How founders get verified

A chapter's founder gets the private line to you when either:

- they sign in with **the same email the chapter was registered under** and
  verify it — the chapter chat shows them a "Verify your email" link; or
- **you** make them founder from the chapter's chat on the admin page
  (Chapter chats → open the chapter → "Make them founder" when an account
  matches the registration, or "Make a member founder…"). A match is not
  proof: anyone can sign up with someone else's email or name.

A founder who registered with a school email they can't sign in with needs
the second route. They must have joined their own chapter and signed in at
least once to appear in that list.

## If the admin email ever changes

It appears in three places, which must agree:

- `firebase/build-chat-rules.py` — the address itself; this is what grants access
- `admin.html` — the address itself (`ADMIN_EMAIL`)
- `chapter-chat.js` — only a SHA-256 **hash** of it (`ADMIN_EMAIL_SHA256`),
  because that file loads on every page for every visitor. Regenerate with
  `python3 -c "import hashlib;print(hashlib.sha256(b'new@email.com').hexdigest())"`

Change all three (and `build-proof-rules.py`), run `python3 firebase/build-rules.py`, and publish the
regenerated rules.

## Testing the rules locally

`chat.rules.test.mjs` runs 60 checks against Firebase's real rules engine in
the local emulator; `database.rules.test.mjs` covers the rest of the site. See the comment at the top of that file for how to run it.

## Rewards (reviews, competition results, chapter shout-outs)

The Rewards tab stores its proof under `proof/`. Until its rules are
published, students still see their improvement, the offers wait, and the
admin page's Impact section shows the block to paste with a Copy button.

1. Firebase console → Realtime Database → **Rules**.
2. Click at the end of the `"rules": {` line, press Enter.
3. Paste all of `PASTE-PROOF-INTO-FIREBASE-RULES.txt` (it ends with a comma).
4. **Publish**, then reload `/admin.html`.

What the rules guarantee: every review and result belongs to a signed-in
account and is stamped with server time; only the chapter's founder can post
its shout-out; snapshots are admin-only. Reviews and results can be read only
by their author and the admin.

Regenerate with `python3 firebase/build-proof-rules.py`; tests are in
`proof.rules.test.mjs` (50 checks, each confirmed to fail when its rule is removed).
