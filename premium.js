/* ═════════════════════════════════════════════════════════════════
   Premium: mock exams, mistake review, competition plan.

   Whether someone has Premium is decided by the database, not here: the
   paid questions only come back for an account that has paid. Editing
   this file in a browser shows the screens, not the questions.

   The price comes from /api/config. Where that does not answer (the old
   host, or before payments are set up) nothing is offered for sale, and
   the free sample exams still work.

   Kept under users/<uid>/premium: results, missed, seen, plan.
   ═════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var app = document.getElementById('app'), hero = document.getElementById('hero');
  var EVENTS = window.HOSA_EVENTS || {}, TOTAL = window.TOTAL_TERMS || {};
  var SECONDS_EACH = 72;                     // 50 questions in 60 minutes
  var FULL = 50, FROM_BANK = 20, DAY = 86400000;
  var S = { user: null, until: 0, cfg: null, index: {}, samples: {}, mine: {}, view: 'home', loaded: false };
  var stopWatch = null, timer = null;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function db(p) { return firebase.database().ref(p); }
  function mine(p) { return 'users/' + S.user.uid + '/premium' + (p ? '/' + p : ''); }
  function paid() { return S.until > Date.now(); }
  function nameOf(slug) { return EVENTS[slug] || slug.replace(/-/g, ' '); }
  function param(k) { return new URLSearchParams(location.search).get(k); }
  function shuffle(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function hash(s) {
    var h = 5381, g = 52711;
    for (var i = 0; i < s.length; i++) { h = (h * 33 ^ s.charCodeAt(i)) >>> 0; g = (g * 31 + s.charCodeAt(i)) >>> 0; }
    return h.toString(36) + g.toString(36);
  }
  function money(c) { return '$' + (c / 100).toFixed(2); }
  function dayKey(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function on(sel, ev, fn) { app.querySelectorAll(sel).forEach(function (el) { el.addEventListener(ev, fn); }); }
  function options(slugs, picked) {
    return slugs.map(function (s) { return '<option value="' + esc(s) + '"' + (s === picked ? ' selected' : '') + '>' + esc(nameOf(s)) + '</option>'; }).join('');
  }
  function top() { window.scrollTo(0, 0); }

  /* ── Questions ──────────────────────────────────────────────────── */
  // Everywhere: { q, o: [right answer first, three wrong], c: category, w: why, id? }

  /** An event's own term deck, read out of its page. */
  function deck(slug) {
    return fetch(slug + '.html').then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); }).then(function (t) {
      var a = t.indexOf('const TERMS = ['), b = t.indexOf('\n];', a);
      if (a < 0 || b < 0) return [];
      return new Function('return ' + t.slice(a + 14, b + 2))();   // our own page, same origin
    });
  }
  function words(s) { return String(s).toLowerCase().match(/[a-z]{4,}/g) || []; }
  /** Two short meanings that share a word ("kidney", "kidneys") could both be right. */
  function tooClose(a, b) {
    if (a === b || a.indexOf(b) !== -1 || b.indexOf(a) !== -1) return true;
    if (Math.min(a.length, b.length) > 40) return false;
    var w = words(b).map(function (x) { return x.slice(0, 5); });
    return words(a).some(function (x) { return w.indexOf(x.slice(0, 5)) !== -1; });
  }
  /** "SIRS: 2 or more of..." hands over the answer, so blank out the term's own words. */
  function hideAnswer(term, meaning) {
    var acronyms = String(term).match(/\b[A-Z][A-Za-z]*[A-Z0-9][A-Za-z0-9]*\b/g) || [];
    var stems = words(term).filter(function (x) { return x.length > 4; }).map(function (x) { return x.slice(0, 6); });
    return String(meaning).replace(/[A-Za-z][A-Za-z0-9]*/g, function (w) {
      return acronyms.indexOf(w) !== -1 || (w.length > 4 && stems.indexOf(w.toLowerCase().slice(0, 6)) !== -1) ? '_____' : w;
    });
  }
  function fromTerms(terms, n) {
    var out = [];
    // Terms whose description needs a blank only fill up a paper.
    var clean = function (t) { return hideAnswer(t.term, t.meaning) === t.meaning ? 0 : 1; };
    shuffle(terms).sort(function (a, b) { return clean(a) - clean(b); }).some(function (t) {
      if (!t.term || !t.meaning) return false;
      var m = t.meaning.toLowerCase(), wrong = [];
      var pool = shuffle(terms.filter(function (x) { return x.category === t.category; }))
        .concat(shuffle(terms.filter(function (x) { return x.category !== t.category; })));
      pool.some(function (x) {
        if (!x.meaning || x.term === t.term || tooClose(m, x.meaning.toLowerCase())) return false;
        if (wrong.some(function (y) { return y.term === x.term || y.meaning === x.meaning; })) return false;
        wrong.push(x);
        return wrong.length === 3;
      });
      if (wrong.length < 3) return false;
      out.push({ q: 'Which term matches this description? ' + hideAnswer(t.term, t.meaning),
                 o: [t.term].concat(wrong.map(function (x) { return x.term; })),
                 c: 'Key terms', w: t.example || (t.term + ': ' + t.meaning) });
      return out.length === n;
    });
    return out;
  }
  function buildMock(slug) {
    var bank = S.index[slug] ? db('bank/' + slug).get().then(function (s) { return s.val() || {}; }) : Promise.resolve({});
    return Promise.all([bank, deck(slug)]).then(function (r) {
      var seen = ((S.mine.seen || {})[slug]) || {};
      // Questions you have not had yet come first, so papers differ.
      var ids = shuffle(Object.keys(r[0])).sort(function (a, b) { return (seen[a] || 0) - (seen[b] || 0); }).slice(0, FROM_BANK);
      var qs = ids.map(function (id) { return Object.assign({ id: id }, r[0][id]); });
      return shuffle(qs.concat(fromTerms(r[1], FULL - qs.length)));
    });
  }

  /* ── Taking a paper ─────────────────────────────────────────────── */

  function run(opts) {
    // opts: { slug, title, questions, timed, onDone(answers) -> html|Promise }
    var qs = opts.questions.map(function (q) { return { q: q, order: shuffle([0, 1, 2, 3]), pick: null }; });
    var at = 0, ends = opts.timed ? Date.now() + qs.length * SECONDS_EACH * 1000 : 0, over = false;
    hero.style.display = 'none';
    leaving = function () { return !over && qs.some(function (x) { return x.pick !== null; }); };
    function clock() {
      var el = document.getElementById('clock');
      if (!ends) return;
      var s = Math.max(0, Math.ceil((ends - Date.now()) / 1000));
      if (el) el.textContent = Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2) + ' left';
      if (!s) finish();
    }
    function draw(focus) {
      var x = qs[at], left = qs.filter(function (y) { return y.pick === null; }).length;
      app.innerHTML = '<div style="padding-top:26px"><div class="bar"><span>' + esc(opts.title) + '</span><span id="clock" role="timer" aria-live="off"></span></div>'
        + '<div class="meter"><i style="width:' + (100 * (at + 1) / qs.length) + '%"></i></div>'
        + '<div class="card"><div class="kicker">Question ' + (at + 1) + ' of ' + qs.length + '</div>'
        + '<fieldset><legend class="q" id="qtext" tabindex="-1">' + esc(x.q.q) + '</legend>'
        + x.order.map(function (i) { return '<label class="opt"><input type="radio" name="a" value="' + i + '"' + (x.pick === i ? ' checked' : '') + '><span>' + esc(x.q.o[i]) + '</span></label>'; }).join('')
        + '</fieldset><div class="row" style="margin-top:18px">'
        + '<button class="btn ghost small" id="prev"' + (at ? '' : ' disabled') + '>Back</button>'
        + (at < qs.length - 1 ? '<button class="btn small" id="next">Next</button>' : '')
        + '<button class="btn ghost small" id="done" style="margin-left:auto">Finish</button></div>'
        + '<p class="hint" id="left">' + (left ? left + ' unanswered' : 'All answered') + '</p></div></div>';
      clock();
      on('input[name=a]', 'change', function () {
        x.pick = +this.value;
        var n = qs.filter(function (y) { return y.pick === null; }).length;
        document.getElementById('left').textContent = n ? n + ' unanswered' : 'All answered';
      });
      on('#prev', 'click', function () { at--; draw(true); });
      on('#next', 'click', function () { at++; draw(true); });
      on('#done', 'click', function () {
        var n = qs.filter(function (y) { return y.pick === null; }).length;
        if (n && !confirm(n + ' unanswered question' + (n === 1 ? '' : 's') + ' will be marked wrong. Finish anyway?')) return;
        finish();
      });
      if (focus) document.getElementById('qtext').focus();
    }
    function finish() {
      if (over) return;
      over = true; clearInterval(timer); leaving = null;
      var right = qs.filter(function (x) { return x.pick === 0; }).length, cats = {};
      qs.forEach(function (x) { var c = cats[x.q.c] || (cats[x.q.c] = [0, 0]); c[1]++; if (x.pick === 0) c[0]++; });
      var list = Object.keys(cats).sort(function (a, b) { return cats[a][0] / cats[a][1] - cats[b][0] / cats[b][1]; });
      var weak = list[0], extra = opts.onDone ? opts.onDone(qs, right, cats) : '';
      app.innerHTML = '<div style="padding-top:26px"><div class="kicker">' + esc(opts.title) + '</div>'
        + '<div class="big">' + Math.round(100 * right / qs.length) + '%</div><p class="sub">' + right + ' of ' + qs.length + ' right.'
        + (right < qs.length && list.length > 1 ? ' Weakest topic: <strong>' + esc(weak) + '</strong>.' : '') + '</p>'
        + list.map(function (c) { return '<div class="cat"><span>' + esc(c) + '</span><div class="meter"><i style="width:' + (100 * cats[c][0] / cats[c][1]) + '%"></i></div><span>' + cats[c][0] + '/' + cats[c][1] + '</span></div>'; }).join('')
        + '<div id="extra">' + extra + '</div>'
        + '<div class="row" style="margin:22px 0"><button class="btn small" id="back">Back to Premium</button></div>'
        + '<h2>Every answer, explained</h2>'
        + qs.map(function (x, n) {
            return '<div class="rev"><p class="q">' + (n + 1) + '. ' + esc(x.q.q) + '</p>' + x.order.map(function (i) {
              var mark = i === 0 ? '<b>Correct answer</b>' : x.pick === i ? '<b>Your answer</b>' : '';
              return '<div class="opt' + (i === 0 ? ' right' : x.pick === i ? ' wrong' : '') + '"><span>' + esc(x.q.o[i]) + '</span>' + mark + '</div>';
            }).join('') + (x.pick === null ? '<p class="hint">You left this blank.</p>' : '') + '<p class="why">' + esc(x.q.w) + '</p></div>';
          }).join('') + '</div>';
      on('#back', 'click', function () { go('home'); });
      top();
    }
    clearInterval(timer);
    if (ends) timer = setInterval(clock, 1000);
    draw(); top();
  }
  var leaving = null;
  window.addEventListener('beforeunload', function (e) { if (leaving && leaving()) { e.preventDefault(); e.returnValue = ''; } });

  function startSample(slug) {
    run({ slug: slug, title: nameOf(slug) + ' sample', questions: shuffle(S.samples[slug]), timed: true,
          onDone: function () { return paid() ? '' : '<div class="note">Premium papers run up to ' + FULL + ' questions, and save what you miss so you can drill it.</div>'; } });
  }

  /** Remember results, and keep every miss for review until it is right twice. */
  function saveMock(slug) {
    return function (qs, right) {
      var up = {}, missed = ((S.mine.missed || {})[slug]) || {}, seen = ((S.mine.seen || {})[slug]) || {};
      qs.forEach(function (x) {
        if (x.q.id) up['seen/' + slug + '/' + x.q.id] = (seen[x.q.id] || 0) + 1;
        if (x.pick !== 0) up['missed/' + slug + '/' + hash(x.q.q)] = { q: x.q.q, o: x.q.o, c: x.q.c, w: x.q.w || '', ok: 0 };
      });
      up['results/' + db(mine('results')).push().key] = { slug: slug, right: right, total: qs.length, ts: Date.now() };
      write(up);
      return right < qs.length ? '<div class="note">Your misses are saved in <strong>Mistakes</strong>. Get one right twice there and it drops off.</div>' : '';
    };
  }
  function write(up) {
    return db(mine()).update(up).then(loadMine).catch(function () {
      var el = document.getElementById('extra');
      if (el) el.innerHTML = '<div class="note">Couldn’t save this result. Check your connection.</div>';
    });
  }
  function loadMine() {
    if (!S.user) { S.mine = {}; return Promise.resolve(); }
    return db(mine()).get().then(function (s) { S.mine = s.val() || {}; }, function () {});
  }

  /* ── Screens ────────────────────────────────────────────────────── */

  function sampleCard() {
    var slugs = Object.keys(S.samples);
    if (!slugs.length) return '';
    return '<h2 id="sample">Try a sample exam</h2><p class="sub">Free, no account needed. Every question comes with an explanation.</p>'
      + '<div class="card row"><div class="fg" style="margin:0"><label class="lbl" for="s-ev">Event</label><select class="inp" id="s-ev">' + options(slugs, param('event')) + '</select></div>'
      + '<button class="btn" id="s-go">Start sample</button></div>';
  }
  function wireSample() {
    // The heading is drawn after the page loads, so the browser can't jump to it.
    if (location.hash === '#sample' && document.getElementById('sample')) document.getElementById('sample').scrollIntoView();
    on('#s-go', 'click', function () { startSample(document.getElementById('s-ev').value); });
  }

  function sales() {
    hero.style.display = '';
    var banked = Object.keys(S.index), n = banked.reduce(function (a, s) { return a + (+S.index[s] || 0); }, 0);
    var onSale = S.cfg && S.cfg.payments && n > 0;
    var h = '';
    if (param('cancelled')) h += '<div class="note">Checkout was cancelled. You weren’t charged.</div>';
    h += '<div class="grid">'
      + '<div class="card"><h3>Full mock exams</h3><p>Up to ' + FULL + ' questions against the clock, for all ' + Object.keys(EVENTS).length + ' events. Events with fewer than ' + FULL + ' terms get shorter papers. You see your weakest topics and why each answer is right.</p></div>'
      + (n ? '<div class="card"><h3>' + n + ' exam-style questions</h3><p>Written for ' + esc(banked.map(nameOf).join(', ')) + '. Other events use questions built from their term decks.</p></div>' : '')
      + '<div class="card"><h3>Mistakes</h3><p>Every question you miss is saved. Drill them until you get each one right twice.</p></div>'
      + '<div class="card"><h3>Competition plan</h3><p>Enter your event and date. You get a daily to-do list that adjusts as you master terms.</p></div></div>';
    if (S.cfg) {
      h += '<div class="card buy">' + (S.cfg.test ? '<div class="note" style="margin-top:0">Test mode: no real money is taken.</div>' : '')
        + '<div class="price">' + money(S.cfg.priceCents) + ' <small>once. No subscription.</small></div>'
        + '<p style="margin-top:12px">Access through ' + esc(S.cfg.untilLabel) + ', so it covers this season. Full refund within ' + S.cfg.refundDays + ' days if it isn’t for you.</p>'
        + (!onSale ? '<p><strong>Opening soon.</strong> Until then, nothing on the site is limited.</p>' : S.user
          ? '<label class="agree"><input type="checkbox" id="agree"><span>I agree to the <a href="legal.html#terms" target="_blank" rel="noopener">terms</a>, and I’m 18 or older or have a parent or guardian’s permission to pay.</span></label>'
            + '<button class="btn" id="buy" disabled>Get Premium</button><p class="hint">You’ll pay on Stripe’s secure page. Premium goes to ' + esc(S.user.email) + '.</p>'
          : '<button class="btn" id="signin">Sign in to get Premium</button><p class="hint">Premium is tied to your free account, so it works on any device.</p>')
        + '<div class="err" id="buy-err" role="alert"></div></div>';
    } else h += '<div class="note">Premium isn’t on sale yet. You can try the sample exams now.</div>';
    h += '<h2>Free and Premium</h2><table class="cmp"><thead><tr><th scope="col">What you get</th><th scope="col">Free</th><th scope="col">Premium</th></tr></thead><tbody>'
      + [['Flashcards, Learn and quizzes for all ' + Object.keys(EVENTS).length + ' events', 'Yes', 'Yes'],
         ['XP, streaks and the leaderboard', 'Yes', 'Yes'],
         ['Chapter tools: readiness report, printable exams, chat', 'Yes, with a chapter', 'Yes, with a chapter'],
         ['Timed tests', '3 a week', 'Unlimited'],
         ['Your own study sets', '3', 'Unlimited'],
         ['Cram mode and bookmark cheat sheets', 'No', 'Yes'],
         ['Full mock exams with explanations', 'Samples', 'All events'],
         ['Mistakes drill and competition plan', 'No', 'Yes']]
        .map(function (r) { return '<tr><th scope="row">' + r[0] + '</th><td>' + r[1] + '</td><td>' + r[2] + '</td></tr>'; }).join('')
      + '</tbody></table>' + sampleCard();
    app.innerHTML = h;
    wireSample();
    on('#agree', 'change', function () { document.getElementById('buy').disabled = !this.checked; });
    on('#signin', 'click', function () {
      try { sessionStorage.setItem('hosa-after-signin', '/premium.html'); } catch (e) {}
      location.href = 'index.html#signin';
    });
    on('#buy', 'click', buy);
  }

  function buy() {
    var b = document.getElementById('buy'), err = document.getElementById('buy-err');
    b.disabled = true; b.textContent = 'Opening checkout…'; err.textContent = '';
    try { gtag('event', 'begin_checkout', { value: S.cfg.priceCents / 100, currency: 'USD' }); } catch (e) {}
    S.user.getIdToken().then(function (t) {
      return fetch('/api/checkout', { method: 'POST', headers: { authorization: 'Bearer ' + t } });
    }).then(function (r) { return r.json(); }).then(function (r) {
      if (!r.url) throw new Error(r.error);
      location.href = r.url;
    }).catch(function (e) {
      b.disabled = false; b.textContent = 'Get Premium';
      err.textContent = (e && e.message && !/fetch|JSON/i.test(e.message) && e.message) || 'Couldn’t open checkout. Check your connection and try again.';
    });
  }

  function shell(body) {
    hero.style.display = 'none';
    var tabs = [['home', 'Mock exams'], ['mistakes', 'Mistakes'], ['plan', 'Plan']];
    app.innerHTML = '<div style="padding-top:26px"><div class="kicker">Premium</div><div class="nav" role="navigation" aria-label="Premium">'
      + tabs.map(function (t) { return '<button data-v="' + t[0] + '"' + (S.view === t[0] ? ' aria-current="page"' : '') + '>' + t[1] + '</button>'; }).join('') + '</div>' + body + '</div>';
    on('[data-v]', 'click', function () { go(this.getAttribute('data-v')); });
  }

  function home() {
    var res = Object.keys(S.mine.results || {}).map(function (k) { return S.mine.results[k]; }).sort(function (a, b) { return b.ts - a.ts; });
    var pick = param('event') || (res[0] && res[0].slug) || (S.mine.plan && S.mine.plan.slug) || Object.keys(S.index)[0];
    var until = new Date(S.until - 1).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Los_Angeles' });
    shell((param('paid') ? '<div class="note"><strong>You’re in.</strong> Premium is on through ' + esc(until) + '. Stripe emailed your receipt.</div>' : '')
      + '<h1 style="font-size:32px">Take a mock exam</h1><p class="sub">Up to ' + FULL + ' questions, about 72 seconds each. Check your event’s guidelines for its real length and time limit.</p>'
      + '<div class="card"><div class="fg"><label class="lbl" for="m-ev">Event</label><select class="inp" id="m-ev">' + options(Object.keys(EVENTS), pick) + '</select><p class="hint" id="m-hint"></p></div>'
      + '<button class="btn" id="m-go">Start mock exam</button><div class="err" id="m-err" role="alert"></div></div>'
      + (res.length ? '<h2>Your results</h2>' + res.slice(0, 12).map(function (r) {
          return '<div class="cat"><span>' + esc(nameOf(r.slug)) + '<br><small style="color:var(--ink-faint)">' + new Date(r.ts).toLocaleDateString() + '</small></span><div class="meter"><i style="width:' + (100 * r.right / r.total) + '%"></i></div><span>' + Math.round(100 * r.right / r.total) + '%</span></div>';
        }).join('') : ''));
    function hint() {
      var s = document.getElementById('m-ev').value;
      document.getElementById('m-hint').textContent = S.index[s] ? 'Mixes exam-style questions with key terms.' : 'Built from this event’s term deck. No exam-style questions for it yet.';
    }
    hint(); on('#m-ev', 'change', hint);
    on('#m-go', 'click', function () {
      var b = this, slug = document.getElementById('m-ev').value;
      b.disabled = true; b.textContent = 'Building your paper…';
      buildMock(slug).then(function (qs) {
        if (qs.length < 5) throw new Error('small');
        run({ slug: slug, title: nameOf(slug) + ' mock exam', questions: qs, timed: true, onDone: saveMock(slug) });
      }).catch(function (e) {
        b.disabled = false; b.textContent = 'Start mock exam';
        document.getElementById('m-err').textContent = e && e.message === 'small' ? 'This event has too few terms for a mock exam.' : 'Couldn’t load the questions. Check your connection and try again.';
      });
    });
  }

  function mistakes() {
    var all = S.mine.missed || {}, slugs = Object.keys(all);
    shell('<h1 style="font-size:32px">Mistakes</h1><p class="sub">Questions you missed in mock exams. Get one right twice and it drops off.</p>'
      + (slugs.length ? '<div class="grid">' + slugs.map(function (s) {
          var n = Object.keys(all[s]).length;
          return '<div class="card"><h3>' + esc(nameOf(s)) + '</h3><p>' + n + ' question' + (n === 1 ? '' : 's') + ' to fix</p><button class="btn small" data-drill="' + esc(s) + '">Drill ' + Math.min(n, 15) + '</button></div>';
        }).join('') + '</div>' : '<div class="note">Nothing here yet. Take a mock exam and anything you miss will show up.</div>'));
    on('[data-drill]', 'click', function () {
      var slug = this.getAttribute('data-drill'), set = all[slug];
      var qs = shuffle(Object.keys(set)).slice(0, 15).map(function (k) { return Object.assign({ key: k }, set[k]); });
      run({ slug: slug, title: nameOf(slug) + ' mistakes', questions: qs, onDone: function (done) {
        var up = {}, gone = 0;
        done.forEach(function (x) {
          var p = 'missed/' + slug + '/' + x.q.key;
          if (x.pick !== 0) up[p + '/ok'] = 0;
          else if ((x.q.ok || 0) >= 1) { up[p] = null; gone++; }
          else up[p + '/ok'] = 1;
        });
        write(up);
        return gone ? '<div class="note">' + gone + ' fixed for good.</div>' : '';
      } });
    });
  }

  /** What to do each day from today to the competition, given what is left. */
  function schedule(days, left) {
    var learn = Math.max(1, Math.floor(days * 0.7)), per = Math.ceil(left / learn), out = [];
    for (var i = 0; i <= days; i++) {
      var togo = days - i, t = [];
      if (!togo) { out.push(['Competition day. You’ve done the work.']); continue; }
      if (togo === 1 && days > 1) { out.push(['Light review of your mistakes', 'Pack your ID and pencils, then sleep']); continue; }
      if (left > 0) { var n = Math.min(per, left); t.push('Learn ' + n + ' new term' + (n === 1 ? '' : 's')); left -= n; }
      t.push('Review your due cards');
      if (togo <= 10 ? togo % 3 === 2 : i % 7 === 6) t.push('Take a mock exam');
      else if (i % 2) t.push('Drill your mistakes');
      out.push(t);
    }
    return out;
  }
  function plan() {
    var p = S.mine.plan, today = new Date(); today.setHours(0, 0, 0, 0);
    var form = '<div class="card"><div class="row" style="align-items:flex-end"><div class="fg"><label class="lbl" for="p-ev">Event</label><select class="inp" id="p-ev">' + options(Object.keys(EVENTS), (p && p.slug) || param('event') || Object.keys(S.index)[0]) + '</select></div>'
      + '<div class="fg"><label class="lbl" for="p-date">Competition date</label><input class="inp" type="date" id="p-date" min="' + dayKey(new Date(+today + DAY * 1.5)) + '" value="' + esc(p ? p.date : '') + '"></div></div>'
      + '<button class="btn" id="p-go">' + (p ? 'Update plan' : 'Make my plan') + '</button><div class="err" id="p-err" role="alert"></div></div>';
    function wire() {
      on('#p-go', 'click', function () {
        var d = document.getElementById('p-date').value, days = Math.round((new Date(d + 'T00:00:00') - today) / DAY);
        var err = document.getElementById('p-err');
        if (!d || !(days >= 1)) { err.textContent = 'Pick a date after today.'; return; }
        if (days > 400) { err.textContent = 'Pick a date within the next year.'; return; }
        db(mine('plan')).set({ slug: document.getElementById('p-ev').value, date: d }).then(loadMine).then(plan, function () { err.textContent = 'Couldn’t save your plan. Check your connection.'; });
      });
    }
    var days = p ? Math.round((new Date(p.date + 'T00:00:00') - today) / DAY) : -1;
    if (days < 0) {
      shell('<h1 style="font-size:32px">Competition plan</h1><p class="sub">' + (p ? 'Your competition has passed. Set the next one.' : 'Tell us what you’re competing in and when.') + '</p>' + form);
      wire(); return;
    }
    db('users/' + S.user.uid + '/progress/' + p.slug + '/mastered').get().then(function (s) { return s.val(); }, function () { return null; }).then(function (m) {
      if (S.view !== 'plan') return;
      var total = TOTAL[p.slug] || 0, have = Math.min(total, m ? Object.keys(m).length : 0);
      var list = schedule(days, total - have), key = dayKey(today), done = ((S.mine.done || {})[key]) || {};
      shell('<h1 style="font-size:32px">' + (days ? days + ' day' + (days === 1 ? '' : 's') + ' to go' : 'It’s today') + '</h1><p class="sub">' + esc(nameOf(p.slug)) + ': ' + have + ' of ' + total + ' terms mastered. The plan adjusts as you go.</p>'
        + '<div class="card buy" style="margin-top:0"><h3>Today</h3>' + list[0].map(function (t, i) {
            return '<label class="agree" style="margin:10px 0;font-size:16px;color:var(--ink)"><input type="checkbox" data-t="' + i + '"' + (done[i] ? ' checked' : '') + '><span>' + esc(t) + '</span></label>'; }).join('')
        + '<div class="row"><a class="btn small" style="text-decoration:none" href="' + esc(p.slug) + '.html">Study ' + esc(nameOf(p.slug)) + '</a></div></div>'
        + '<h2>Coming up</h2>' + list.slice(1, 15).map(function (t, i) {
            var d = new Date(today); d.setDate(d.getDate() + i + 1);
            return '<div class="day"><time>' + d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) + '</time><ul>' + t.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>'; }).join('')
        + '<h2>Change event or date</h2>' + form);
      on('[data-t]', 'change', function () { db(mine('done/' + key + '/' + this.getAttribute('data-t'))).set(this.checked || null).then(loadMine, function () {}); });
      wire();
    });
  }

  function go(v) { S.view = v; clearInterval(timer); render(); top(); }
  function render() {
    if (!S.loaded) return;
    if (!paid()) {
      if (S.user && param('paid')) {
        hero.style.display = 'none';
        app.innerHTML = '<div class="note" style="margin-top:40px">Payment received. Unlocking Premium…</div>';
        clearTimeout(S.wait);
        S.wait = setTimeout(function () {
          if (paid()) return;
          app.innerHTML = '<div class="note" style="margin-top:40px">This is taking longer than usual. Your payment is safe. Refresh in a few minutes, and if Premium still isn’t on, send us a note with the feedback button.</div>';
        }, 30000);
        return;
      }
      sales(); return;
    }
    ({ home: home, mistakes: mistakes, plan: plan })[S.view]();
  }

  /* ── Start ──────────────────────────────────────────────────────── */

  var basics = Promise.all([
    fetch('/api/config').then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }),
    fetch('premium-samples.json').then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }),
    db('bank-index').get().then(function (s) { return s.val() || {}; }).catch(function () { return {}; })
  ]).then(function (r) { S.cfg = r[0]; S.samples = r[1]; S.index = r[2]; });

  firebase.auth().onAuthStateChanged(function (u) {
    if (stopWatch) { stopWatch(); stopWatch = null; }
    S.user = u; S.until = 0; S.mine = {};
    if (!u) { basics.then(function () { S.loaded = true; render(); }); return; }
    var ref = db('premium/' + u.uid + '/until');
    // Live, so the page opens by itself the moment Stripe confirms.
    var h = ref.on('value', function (s) { var was = paid(); S.until = +s.val() || 0; settle(was); }, function () { S.until = 0; settle(false); });
    stopWatch = function () { ref.off('value', h); };
    function settle(was) {
      Promise.all([basics, loadMine()]).then(function () {
        if (S.user !== u) return;
        if (S.loaded && was === paid() && was) return;      // do not redraw over an exam
        S.loaded = true; render();
      });
    }
  });
})();
