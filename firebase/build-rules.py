"""
Generates the complete Realtime Database rules for the site.

  database.rules.json   everything, ready to replace the whole Rules tab

It runs the chat and proof generators first and adds the rest: accounts,
analytics, the leaderboard, feedback. Anything not named here is refused.

Two things about this rules language shape the file:
  * .validate is skipped when something is deleted, so every "you may not
    erase this" has to be in .write (newData.exists()).
  * a .write granted higher up cannot be taken back lower down, so nothing
    is granted at the top of a section.

Run:  python3 firebase/build-rules.py
"""
import json, os, runpy

here = os.path.dirname(os.path.abspath(__file__))
chat = runpy.run_path(os.path.join(here, 'build-chat-rules.py'))
proof = runpy.run_path(os.path.join(here, 'build-proof-rules.py'))
assert chat['ADMIN_EMAIL'] == proof['ADMIN_EMAIL'], 'the two generators disagree about the admin'

is_admin = chat['is_admin']
own = "(auth != null && auth.uid === $uid)"
# Guests are not signed in; they are keyed by a random id the page makes up.
# Account ids never contain a dash, so a guest key can never be an account.
def guest_key(var): return var + ".matches(/^g-[a-z0-9]{2,40}$/)"

def v(expr): return {".validate": expr}
def text(n): return v("newData.isString() && newData.val().length <= %d" % n)
def number(top): return v("newData.isNumber() && newData.val() >= 0 && newData.val() <= %d" % top)
flag = v("newData.isBoolean()")
nothing_else = {"$other": v(False)}
own_email = v("newData.isString() && (newData.val() === '' || (auth != null && newData.val() === auth.token.email))")
own_uid = v("auth != null && newData.val() === auth.uid")

DAY = "$day.matches(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/)"

def counter(key):
    """Can only ever go up by one: no resetting, no inflating, no deleting."""
    return {"$day": {key: {".write":
        DAY + " && " + key + ".length <= 100 && newData.isNumber() && "
        "((!data.exists() && newData.val() === 1) || (data.isNumber() && newData.val() === data.val() + 1))"}}}

seen = "$id.length <= 128 && newData.val() === true"

def mark(expr):
    """Founding / Featured: set by the page once a registered chapter
    qualifies, then permanent as far as visitors are concerned."""
    return {
        ".write": "!data.exists() && newData.exists() && data.parent().child('contactEmail').exists()",
        ".validate": expr,
    }

chapter = {
    # Register a chapter that is not registered yet. Afterwards only the
    # admin changes it: the contact email decides who may become founder.
    ".write": is_admin + " || (!data.child('contactEmail').exists() && "
              "newData.hasChildren(['slug', 'school', 'name', 'contactName', 'contactEmail', 'createdAt']) && "
              "newData.child('slug').val() === $slug)",
    ".validate": "$slug.matches(/^[a-z0-9-]{1,44}$/)",
    "slug": text(44), "school": text(200), "name": text(200), "state": text(60),
    "contactName": text(200), "contactRole": text(100),
    "contactEmail": v("newData.isString() && newData.val().length <= 254 && newData.val().matches(/^[^@ ]+@[^@ ]+[.][^@ ]+$/)"),
    "createdAt": text(40),
    "founding": mark("newData.val() === true"), "foundingAt": mark("newData.isString() && newData.val().length <= 40"),
    "featured": mark("newData.val() === true"), "featuredAt": mark("newData.isString() && newData.val().length <= 40"),
    "activeMembers": mark("newData.isNumber()"),
}
chapter.update(nothing_else)

school = {
    # The guest id is public, so a record that belongs to an account can
    # only be changed by that account.
    ".write": guest_key("$gid") + " && newData.exists() && "
              "(!data.child('uid').exists() || (auth != null && data.child('uid').val() === auth.uid))",
    ".validate": "newData.hasChildren(['school', 'updatedAt'])",
    "school": text(200), "updatedAt": text(40), "firstPage": text(100),
    "uid": own_uid, "email": own_email,
}
school.update(nothing_else)

session = {
    ".write": "!data.exists() && newData.exists()",
    ".validate": "newData.hasChildren(['id', 'page', 'sec', 'ts'])",
    "id": text(128), "page": text(100), "sec": number(10000000),
    "dev": text(20), "src": text(20), "ts": text(40),
}
session.update(nothing_else)

row = {
    ".write": own + " || " + is_admin + " || (" + guest_key("$uid") + " && newData.exists())",
    # What chapters, the board and chat all read.
    "xp": number(10000000), "name": text(100), "guest": flag, "days": number(100000),
    "updatedAt": text(40),
    "chapter": v("newData.isString() && newData.val().matches(/^[a-z0-9-]{1,44}$/)"),
    "chapterName": text(200),
    # Badges are for accounts; a guest row has none to show.
    "badges": {"$kind": v("newData.isBoolean() && !" + guest_key("$uid"))},
}
row.update(nothing_else)

guest_stat = {
    ".write": guest_key("$gid") + " && newData.exists()",
    ".validate": "$event.length <= 100 && newData.hasChildren(['lastActive'])",
    "studied": number(1000000), "mastered": number(1000000),
    "questions": number(10000000), "quizzes": number(1000000), "lastActive": text(40),
}
guest_stat.update(nothing_else)

feedback = {
    ".write": "!data.exists() && newData.exists()",
    ".validate": "newData.hasChildren(['page', 'submittedAt'])",
    "rating": v("newData.isNumber() && newData.val() >= 1 && newData.val() <= 5"),
    "text": text(10000), "email": text(254), "page": text(200), "url": text(2000),
    "userAgent": text(200), "submittedAt": text(40),
    "userId": own_uid, "userEmail": own_email,
}
feedback.update(nothing_else)

rules = {}
rules.update(proof['rules'])
rules.update(chat['rules'])
rules.update({
    "users": {
        ".read": is_admin,
        "$uid": {
            ".read": own, ".write": own,
            # The admin page matches accounts to chapters by these.
            "email": own_email,
            "profile": {"email": own_email},
        },
    },
    # Nothing on the site writes these two any more; the admin still reads them.
    "subscribers": {".read": is_admin},
    "requests": {".read": is_admin},
    "guest-stats": {".read": is_admin, "$gid": {"$event": guest_stat}},
    "analytics": {
        ".read": is_admin,
        "pv": counter("$page"), "dev": counter("$dev"), "src": counter("$src"),
        "vis": {"$day": {"$id": {".write": DAY + " && " + seen}}},
        "vis-alltime": {"$id": {".write": seen}},
        "sess": {"$sid": session},
        "chapters": {"$slug": chapter},
        "schools": {"$gid": school},
    },
    "feedback": {".read": is_admin, "$fid": feedback},
    # Who has Premium. Only the payment server (which bypasses rules) and the
    # admin write it, so nobody can give it to themselves.
    "premium": {".read": is_admin, "$uid": {".read": own, ".write": is_admin,
        ".validate": "newData.child('until').isNumber()"}},
    # The paid questions. The repo is public, so this is the only copy online.
    "bank": {".read": is_admin, "$slug": {".write": is_admin, ".read":
        "auth != null && root.child('premium/' + auth.uid + '/until').isNumber() && "
        "root.child('premium/' + auth.uid + '/until').val() > now"}},
    # How many there are per event, for the sales page.
    "bank-index": {".read": True, ".write": is_admin},
    "leaderboard": {".read": True, "level": {"$uid": row}},
})

out = os.path.join(here, 'database.rules.json')
with open(out, 'w') as f:
    json.dump({"rules": rules}, f, indent=2)
    f.write('\n')
print('wrote', out)
