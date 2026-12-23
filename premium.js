/* ═════════════════════════════════════════════════════════════════
   Premium: dashboard, mock exams, weak spots, mistakes, plan. Listen and
   the study guide are in premium-tools.js.

   Whether someone has Premium is decided by the database, not here: the
   paid questions only come back for an account that has paid. Editing
   this file in a browser shows the screens, not the questions.

   The price comes from /api/config. Where that does not answer (the old
   host, or before payments are set up) nothing is offered for sale, and
   the free sample exams still work.

   Kept under users/<uid>/premium: results, missed, seen, plan, done, focus.
   ═════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var app = document.getElementById('app'), hero = document.getElementById('hero');
  var EVENTS = window.HOSA_EVENTS || {}, TOTAL = window.TOTAL_TERMS || {};
  var SECONDS_EACH = 72;                     // 50 questions in 60 minutes
  var FROM_BANK = { 10: 8, 25: 15, 50: 20 }; // exam-style questions in a mixed paper of each length
  var FULL = 50, DAY = 86400000;
  var S = { user: null, until: 0, cfg: null, index: {}, samples: {}, mine: {}, known: {}, view: 'home', loaded: false };
  var stopWatch = null, timer = null, hush = null, keys = null;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function db(p) { return firebase.database().ref(p); }
  function mine(p) { return 'users/' + S.user.uid + '/premium' + (p ? '/' + p : ''); }
  function paid() { return S.until > Date.now(); }
  function nameOf(slug) { return EVENTS[slug] || slug.replace(/-/g, ' '); }
  function param(k) { return new URLSearchParams(location.search).get(k); }
  function count(n, one) { return n + ' ' + one + (n === 1 ? '' : 's'); }
  function pct(r) { return Math.round(100 * r.right / r.total); }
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
  function top() { window.scrollTo({ top: 0, behavior: 'instant' }); }

  /* ── Questions ──────────────────────────────────────────────────── */
  // Everywhere: { q, o: [right answer first, three wrong], c: category, w: why, id? }

  /** An event's own term deck and topic names, read out of its page. */
  var decks = {};
  function deck(slug) {
    return decks[slug] || (decks[slug] = fetch(slug + '.html').then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); }).then(function (t) {
      function cut(from, to, keep) {   // from its opening bracket, plus `keep` characters of `to`
        var a = t.indexOf(from), b = t.indexOf(to, a);
        return a < 0 || b < 0 ? null : new Function('return ' + t.slice(a + from.length - 1, b + keep))();   // our own page, same origin
      }
      var names = cut('const categoryLabel = c => ({', '})[', 1) || {};
      return { terms: cut('const TERMS = [', '\n];', 2) || [], label: function (c) { return names[c] || (/^(.{1,3}|stemi)$/.test(c) ? c.toUpperCase() : c.charAt(0).toUpperCase() + c.slice(1).replace(/-/g, ' ')); } };
    }).catch(function (e) { delete decks[slug]; throw e; }));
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
  /** topic(term) names its topic; use(term) picks which ones may be asked. */
  function fromTerms(terms, n, topic, use) {
    var out = [];
    if (n < 1) return out;
    // Terms whose description needs a blank only fill up a paper.
    var clean = function (t) { return hideAnswer(t.term, t.meaning) === t.meaning ? 0 : 1; };
    shuffle(terms).sort(function (a, b) { return clean(a) - clean(b); }).some(function (t) {
      if (!t.term || !t.meaning || (use && !use(t))) return false;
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
      var w = t.example || (t.term + ': ' + t.meaning), all = [t].concat(wrong);
      // Some ask it the other way round, where the descriptions are short enough to compare.
      if (Math.random() < 0.35 && all.every(function (x) { return x.meaning.length < 130; })) {
        out.push({ q: 'Which description fits ' + t.term + '?', o: all.map(function (x) { return hideAnswer(t.term, x.meaning); }), c: topic(t), w: w });
        return out.length === n;
      }
      out.push({ q: 'Which term matches this description? ' + hideAnswer(t.term, t.meaning),
                 o: [t.term].concat(wrong.map(function (x) { return x.term; })),
                 c: topic(t), w: w });
      return out.length === n;
    });
    return out;
  }
  /** Exam-style topics and deck topics name the same thing differently
      ("Dosage", "Dosage Calculations"), so share one name where they meet. */
  function topicNamer(d, bank) {
    var known = {};
    Object.keys(bank).forEach(function (id) { known[bank[id].c] = 1; });
    var stems = function (x) { return String(x).toLowerCase().match(/[a-z0-9]{2,}/g).filter(function (w) { return !/^(and|of|the|core|medical|other)$/.test(w); }).map(function (w) { return w.slice(0, 5); }); };
    return function (t) {
      var name = d.label(t.category), mine = stems(name) || [];
      return Object.keys(known).filter(function (k) { return stems(k).some(function (w) { return mine.indexOf(w) !== -1; }); })[0] || name;
    };
  }
  /** kind: 'mix', 'bank' (exam-style only) or 'weak' (your lowest topics). */
  function buildMock(slug, n, kind) {
    var bank = S.index[slug] ? db('bank/' + slug).get().then(function (s) { return s.val() || {}; }) : Promise.resolve({});
    return Promise.all([bank, deck(slug)]).then(function (r) {
      var seen = ((S.mine.seen || {})[slug]) || {}, topic = topicNamer(r[1], r[0]);
      // Questions you have not had yet come first, so papers differ.
      var ids = shuffle(Object.keys(r[0])).sort(function (a, b) { return (seen[a] || 0) - (seen[b] || 0); });
      var full = function (id) { return Object.assign({ id: id }, r[0][id]); };
      if (kind !== 'weak') {
        var qs = ids.slice(0, kind === 'bank' ? n : FROM_BANK[n] || 0).map(full);
        return shuffle(kind === 'bank' ? qs : qs.concat(fromTerms(r[1].terms, n - qs.length, topic)));
      }
      var weak = topics(slug).slice(0, 3).map(function (t) { return t.name; }), isWeak = function (c) { return weak.indexOf(c) !== -1; };
      var missed = ((S.mine.missed || {})[slug]) || {}, have = {}, out = [];
      function add(q) { if (out.length < n && !have[q.q]) { have[q.q] = 1; out.push(q); } }
      // Half from what you got wrong, so there is something new in every drill.
      shuffle(Object.keys(missed)).filter(function (k) { return isWeak(missed[k].c); }).slice(0, Math.ceil(n / 2)).forEach(function (k) { var q = missed[k]; add({ q: q.q, o: q.o, c: q.c, w: q.w }); });
      ids.map(full).filter(function (q) { return isWeak(q.c); }).slice(0, Math.ceil(n / 3)).forEach(add);
      fromTerms(r[1].terms, n, topic, function (t) { return isWeak(topic(t)); }).forEach(add);
      return shuffle(out);
    });
  }

  /* ── What your results say ──────────────────────────────────────── */

  function results(slug) {
    var all = S.mine.results || {};
    return Object.keys(all).map(function (k) { return all[k]; }).filter(function (r) { return r && r.total && (!slug || r.slug === slug); }).sort(function (a, b) { return a.ts - b.ts; });
  }
  function exams(slug) { return results(slug).filter(function (r) { return r.kind !== 'weak'; }); }
  /** Topics from your last six papers, weakest first. */
  function topics(slug) {
    var t = {};
    results(slug).slice(-6).forEach(function (r) {
      (r.cats || []).forEach(function (c) { var x = t[c[0]] || (t[c[0]] = { name: c[0], right: 0, total: 0 }); x.right += c[1]; x.total += c[2]; });
    });
    return Object.keys(t).map(function (k) { return t[k]; }).sort(function (a, b) { return a.right / a.total - b.right / b.total || b.total - a.total; });
  }
  function missedCount(slug) { return Object.keys((S.mine.missed || {})[slug] || {}).length; }
  function mastered(slug) {
    if (S.known[slug]) return Promise.resolve(S.known[slug]);
    return db('users/' + S.user.uid + '/progress/' + slug + '/mastered').get().then(function (s) {
      // Saved as a list of terms.
      var v = s.val() || {}, known = {};
      Object.keys(v).forEach(function (k) { known[typeof v[k] === 'string' ? v[k] : k] = true; });
      return (S.known[slug] = known);
    }, function () { return {}; });
  }
  function share(slug, known) { var n = TOTAL[slug] || 0; return n ? Math.min(1, Object.keys(known).length / n) : 0; }
  function readiness(slug, known) {
    var last = exams(slug).slice(-3);
    if (!last.length) return null;
    var avg = last.reduce(function (n, r) { return n + pct(r); }, 0) / last.length;
    return Math.round(avg * 0.6 + share(slug, known) * 40);
  }
  function focus() {
    var last = results().pop();
    return [param('event'), S.mine.focus, S.mine.plan && S.mine.plan.slug, last && last.slug, Object.keys(S.index)[0], 'medical-terminology'].filter(function (s) { return s && EVENTS[s]; })[0];
  }
  function setFocus(slug) {
    S.mine.focus = slug;
    if (param('event')) history.replaceState(null, '', 'premium.html');
    db(mine('focus')).set(slug).catch(function () {});
  }

  /* ── Pieces ─────────────────────────────────────────────────────── */

  function ring(n) {
    return '<div class="ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="t" cx="50" cy="50" r="44"/>' + (n ? '<circle class="v" cx="50" cy="50" r="44" pathLength="100" stroke-dasharray="' + n + ' 100"/>' : '') + '</svg><b>' + (n === null ? '–' : n + '%') + '</b></div>';
  }
  function bars(list) {
    return list.map(function (t) {
      return '<div class="cat"><span>' + esc(t.name) + '</span><div class="meter"><i style="width:' + (100 * t.right / t.total) + '%"></i></div><span>' + Math.round(100 * t.right / t.total) + '%</span></div>'; }).join('');
  }
  function trend(rs) {
    rs = rs.slice(-10);
    var W = innerWidth < 600 ? 320 : 520, H = 190, x = function (i) { return rs.length < 2 ? W / 2 : 34 + i * (W - 60) / (rs.length - 1); }, y = function (v) { return 14 + (100 - v) * (H - 40) / 100; };
    return '<div class="chart"><svg viewBox="0 0 ' + W + ' ' + H + '" role="group" aria-label="Mock exam scores, oldest to newest">'
      + [0, 50, 100].map(function (v) { return '<line x1="30" x2="' + W + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="var(--rule)"/><text x="0" y="' + (y(v) + 4) + '">' + v + '</text>'; }).join('')
      + (rs.length > 1 ? '<polyline fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round" points="' + rs.map(function (r, i) { return x(i) + ',' + y(pct(r)); }).join(' ') + '"/>' : '')
      + rs.map(function (r, i) {
          return '<g class="pt" tabindex="0" role="img" aria-label="' + pct(r) + '% on ' + new Date(r.ts).toLocaleDateString() + '" data-i="' + i + '"><circle cx="' + x(i) + '" cy="' + y(pct(r)) + '" r="18" fill="transparent"/><circle cx="' + x(i) + '" cy="' + y(pct(r)) + '" r="5" fill="var(--accent)" stroke="var(--bg-card)" stroke-width="2"/></g>'; }).join('')
      + '<text x="34" y="' + (H - 2) + '">' + new Date(rs[0].ts).toLocaleDateString([], { month: 'short', day: 'numeric' }) + '</text>'
      + (rs.length > 1 ? '<text x="' + (W - 26) + '" y="' + (H - 2) + '" text-anchor="end">' + new Date(rs[rs.length - 1].ts).toLocaleDateString([], { month: 'short', day: 'numeric' }) + '</text>' : '')
      + '</svg><div class="tip" hidden></div></div>';
  }
  function wireTrend(rs) {
    rs = rs.slice(-10);
    app.querySelectorAll('.pt').forEach(function (g) {
      var tip = app.querySelector('.tip');
      function show() {
        var r = rs[+g.getAttribute('data-i')], c = g.lastChild.getBoundingClientRect(), box = tip.parentNode.getBoundingClientRect();
        tip.textContent = pct(r) + '%, ' + r.right + ' of ' + r.total + ' right';
        tip.hidden = false;
        var half = tip.offsetWidth / 2;
        tip.style.left = Math.min(box.width - half, Math.max(half, c.left + c.width / 2 - box.left)) + 'px'; tip.style.top = (c.top - box.top) + 'px';
      }
      function hide() { tip.hidden = true; }
      g.addEventListener('mouseenter', show); g.addEventListener('focus', show); g.addEventListener('mouseleave', hide); g.addEventListener('blur', hide);
    });
  }
  function clean() { document.body.classList.remove('in-exam'); clearInterval(timer); keys = null; if (hush) { hush(); hush = null; } }

  /* ── Taking a paper ─────────────────────────────────────────────── */

  function run(opts) {
    // opts: { slug, title, questions, timed, tell, last, onDone(qs, right, cats, secs) -> html }
    // tell: show the answer after each question. last: the score to compare with.
    var qs = opts.questions.map(function (q) { return { q: q, order: shuffle([0, 1, 2, 3]), pick: null, out: {}, flag: false, ms: 0 }; });
    var at = 0, begun = Date.now(), shown = begun, ends = opts.timed ? begun + qs.length * SECONDS_EACH * 1000 : 0, over = false;
    clean();
    hero.hidden = true;
    document.body.classList.add('in-exam');
    leaving = function () { return !over && qs.some(function (x) { return x.pick !== null; }); };
    function blank() { return qs.filter(function (y) { return y.pick === null; }).length; }
    function clock() {
      var el = document.getElementById('clock');
      if (!ends) return;
      var s = Math.max(0, Math.ceil((ends - Date.now()) / 1000));
      if (el) { el.textContent = Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2) + ' left'; el.className = s < 300 && s < qs.length * SECONDS_EACH / 4 ? 'low' : ''; }
      if (!s) finish();
    }
    function move(to) { var now = Date.now(); qs[at].ms += now - shown; shown = now; at = to; draw(true); }
    function note() {
      var n = blank();
      document.getElementById('left').textContent = n ? n + ' unanswered' : 'All answered';
      document.getElementById('fill').style.width = 100 * (qs.length - n) / qs.length + '%';
      var b = app.querySelector('.map [data-q="' + at + '"]');
      b.className = (qs[at].pick !== null ? 'a' : '') + (qs[at].flag ? ' f' : '');
    }
    function draw(focus) {
      var x = qs[at], told = opts.tell && x.pick !== null;
      app.innerHTML = '<div class="wrap"><div class="examtop"><div class="bar"><span>' + esc(opts.title) + '</span><span id="clock" role="timer" aria-live="off"></span></div>'
        + '<div class="meter"><i id="fill"></i></div></div>'
        + '<div class="exam"><div class="card"><div class="kick"><span>Question ' + (at + 1) + ' of ' + qs.length + '</span><button class="flag" id="flag" aria-pressed="' + x.flag + '">' + (x.flag ? 'Flagged' : 'Flag') + '</button></div>'
        + '<fieldset><legend class="q" id="qtext" tabindex="-1">' + esc(x.q.q) + '</legend>'
        + x.order.map(function (i) {
            var mark = !told ? '' : i === 0 ? '<b>Correct answer</b>' : x.pick === i ? '<b>Your answer</b>' : '';
            return '<div class="optrow' + (x.out[i] ? ' out' : '') + '"><label class="opt' + (!told ? '' : i === 0 ? ' right' : x.pick === i ? ' wrong' : '') + '"><input type="radio" name="a" value="' + i + '"' + (x.pick === i ? ' checked' : '') + (told ? ' disabled' : '') + '><span>' + esc(x.q.o[i]) + '</span>' + mark + '</label>'
              + (told ? '' : '<button class="cut" data-cut="' + i + '" aria-pressed="' + !!x.out[i] + '" aria-label="Rule out: ' + esc(x.q.o[i]) + '" title="Rule out">&times;</button>') + '</div>'; }).join('')
        + '</fieldset>' + (told ? '<div class="told" role="status"><strong>' + (x.pick === 0 ? 'Right.' : 'Not this time.') + '</strong><p class="why">' + esc(x.q.w) + '</p></div>' : '')
        + '<div class="row" style="margin-top:20px"><button class="btn ghost small" id="prev"' + (at ? '' : ' disabled') + '>Back</button>'
        + (at < qs.length - 1 ? '<button class="btn small" id="next">Next</button>' : '') + '</div></div>'
        + '<div class="card"><strong id="left"></strong><div class="map" aria-label="Questions">' + qs.map(function (y, i) {
            return '<button data-q="' + i + '" class="' + (y.pick !== null ? 'a' : '') + (y.flag ? ' f' : '') + '"' + (i === at ? ' aria-current="true"' : '') + ' aria-label="Question ' + (i + 1) + (y.pick !== null ? ', answered' : '') + (y.flag ? ', flagged' : '') + '">' + (i + 1) + '</button>'; }).join('')
        + '</div><button class="btn ' + (blank() ? 'ghost ' : '') + 'small" id="done" style="width:100%">Finish</button><p class="keys">Keys: 1 to 4 to answer, Enter for next, F to flag.</p></div></div></div>';
      clock(); note();
      on('input[name=a]', 'change', function () { x.pick = +this.value; if (opts.tell) { draw(); document.getElementById(at < qs.length - 1 ? 'next' : 'done').focus(); } else note(); });
      on('[data-cut]', 'click', function () { var i = this.getAttribute('data-cut'), was = x.out[i] = !x.out[i]; this.setAttribute('aria-pressed', was); this.parentNode.classList.toggle('out', was); });
      on('[data-q]', 'click', function () { move(+this.getAttribute('data-q')); });
      on('#flag', 'click', function () { x.flag = !x.flag; this.setAttribute('aria-pressed', x.flag); this.textContent = x.flag ? 'Flagged' : 'Flag'; note(); });
      on('#prev', 'click', function () { move(at - 1); });
      on('#next', 'click', function () { move(at + 1); });
      on('#done', 'click', function () {
        var n = blank();
        if (n && !confirm(count(n, 'unanswered question') + ' will be marked wrong. Finish anyway?')) return;
        finish();
      });
      if (focus) document.getElementById('qtext').focus({ preventScroll: true });
    }
    keys = function (e) {
      if (/^[1-4]$/.test(e.key)) { var i = app.querySelectorAll('input[name=a]')[e.key - 1]; if (i && !i.disabled) { i.focus(); i.click(); } }
      else if (e.key.toLowerCase() === 'f') document.getElementById('flag').click();
      else if (e.key === 'Enter' && !/^(BUTTON|A)$/.test(e.target.tagName) && at < qs.length - 1) move(at + 1);
      else return;
      e.preventDefault();
    };
    function finish() {
      if (over) return;
      over = true; clean(); leaving = null;
      qs[at].ms += Date.now() - shown;
      var right = qs.filter(function (x) { return x.pick === 0; }).length, cats = {};
      qs.forEach(function (x) { var c = cats[x.q.c] || (cats[x.q.c] = { name: x.q.c, right: 0, total: 0 }); c.total++; if (x.pick === 0) c.right++; });
      var list = Object.keys(cats).map(function (k) { return cats[k]; }).sort(function (a, b) { return a.right / a.total - b.right / b.total || b.total - a.total; });
      var secs = Math.round((Date.now() - begun) / 1000), score = Math.round(100 * right / qs.length), slow = qs.slice().sort(function (a, b) { return b.ms - a.ms; })[0];
      var extra = opts.onDone ? opts.onDone(qs, right, list, secs) : '', diff = score - opts.last;
      app.innerHTML = '<section class="band dash"><div class="wrap"><div class="score">' + ring(score) + '<div><p class="sub" style="margin:0 0 6px">' + esc(opts.title) + '</p><h1>' + right + ' of ' + qs.length + ' right.</h1><p class="sub">'
        + (typeof opts.last === 'number' ? (diff > 0 ? 'Up ' + count(diff, 'point') + ' on your last exam. ' : diff < 0 ? 'Down ' + count(-diff, 'point') + ' on your last exam. ' : 'Same score as your last exam. ') : '')
        + (right < qs.length && list.length > 1 ? 'Weakest topic: <strong style="color:#fff">' + esc(list[0].name) + '</strong>.' : '') + '</p></div></div>'
        + '<div class="minis"><div class="pane"><b>' + Math.round(secs / qs.length) + ' sec</b><p>average per question</p></div><div class="pane"><b>' + Math.round(slow.ms / 1000) + ' sec</b><p>slowest: question ' + (qs.indexOf(slow) + 1) + '</p></div><div class="pane"><b>' + (qs.length - right) + '</b><p>to review</p></div></div></div></section>'
        + '<div class="wrap" id="body"><div id="extra">' + extra + '</div>'
        + '<div class="row noprint" style="margin:22px 0"><button class="btn small" id="back">Back to Premium</button>'
        + (paid() && right < qs.length && !opts.drill ? '<button class="btn ghost small" id="again">Drill my mistakes</button>' : '') + '<button class="btn ghost small" id="print">Print this report</button></div>'
        + '<div class="card"><h3>By topic, weakest first</h3>' + bars(list) + '</div>'
        + '<h2>Every answer, explained</h2><div class="seg noprint" role="radiogroup" aria-label="Show">'
        + [['', 'All'], ['miss', 'Missed'], ['flag', 'Flagged']].map(function (f, i) { return '<label><input type="radio" name="rf" value="' + f[0] + '"' + (i ? '' : ' checked') + '><span>' + f[1] + '</span></label>'; }).join('') + '</div><p class="hint" id="none" hidden>Nothing here.</p><div style="margin-top:18px">'
        + qs.map(function (x, n) {
            return '<div class="rev" data-miss="' + (x.pick !== 0) + '" data-flag="' + x.flag + '"><p class="q">' + (n + 1) + '. ' + esc(x.q.q) + '</p>' + x.order.map(function (i) {
              var mark = i === 0 ? '<b>Correct answer</b>' : x.pick === i ? '<b>Your answer</b>' : '';
              return '<div class="opt' + (i === 0 ? ' right' : x.pick === i ? ' wrong' : '') + '"><span>' + esc(x.q.o[i]) + '</span>' + mark + '</div>';
            }).join('') + (x.pick === null ? '<p class="hint">You left this blank.</p>' : '') + '<p class="why">' + esc(x.q.w) + '</p></div>';
          }).join('') + '</div></div>';
      on('#back', 'click', function () { go('home'); });
      on('#again', 'click', function () { go('mistakes'); });
      on('#up', 'click', function (e) { e.preventDefault(); history.replaceState(null, '', '#buy-box'); render(); });
      on('#print', 'click', function () { window.print(); });
      on('input[name=rf]', 'change', function () {
        var f = this.value, n = 0;
        app.querySelectorAll('.rev').forEach(function (r) { r.hidden = !!f && r.getAttribute('data-' + f) !== 'true'; if (!r.hidden) n++; });
        document.getElementById('none').hidden = n > 0;
      });
      top();
    }
    if (ends) timer = setInterval(clock, 1000);
    draw(); top();
  }
  var leaving = null;
  window.addEventListener('beforeunload', function (e) { if (leaving && leaving()) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('keydown', function (e) {
    if (keys && !e.ctrlKey && !e.metaKey && !e.altKey && !/^(SELECT|TEXTAREA)$/.test(e.target.tagName) && !(e.target.tagName === 'INPUT' && e.target.type !== 'radio')) keys(e);
  });

  function startSample(slug) {
    run({ slug: slug, title: nameOf(slug) + ' sample', questions: shuffle(S.samples[slug]), timed: true,
          onDone: function (qs, right, list) {
            if (paid()) return '';
            return '<div class="note"><strong>' + (right < qs.length ? 'Your weakest topic here was ' + esc(list[0].name) + '.' : 'Perfect score.') + '</strong> Premium '
              + (S.index[slug] ? 'has ' + S.index[slug] + ' more questions like these for ' + esc(nameOf(slug)) + ', ' : 'runs exams of up to ' + FULL + ' questions, ')
              + 'remembers what you miss, and drills it with you. <a href="premium.html#buy-box" id="up">See Premium</a></div>';
          } });
  }

  /** Remember results, and keep every miss for review until it is right twice. */
  function saveMock(slug, kind) {
    return function (qs, right, list, secs) {
      var up = {}, seen = ((S.mine.seen || {})[slug]) || {};
      qs.forEach(function (x) {
        if (x.q.id) up['seen/' + slug + '/' + x.q.id] = (seen[x.q.id] || 0) + 1;
        if (x.pick !== 0) up['missed/' + slug + '/' + hash(x.q.q)] = { q: x.q.q, o: x.q.o, c: x.q.c, w: x.q.w || '', ok: 0 };
      });
      up['results/' + db(mine('results')).push().key] = { slug: slug, right: right, total: qs.length, ts: Date.now(), secs: secs, kind: kind, cats: list.map(function (c) { return [c.name, c.right, c.total]; }) };
      up.focus = slug;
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
    return '<h2 id="sample">Try a sample exam</h2><p class="sub">Free, no account needed. It’s the same exam screen and score report that Premium uses.</p>'
      + '<div class="card row" style="align-items:flex-end"><div class="fg" style="margin:0"><label class="lbl" for="s-ev">Event</label><select class="inp" id="s-ev">' + options(slugs, param('event')) + '</select></div>'
      + '<button class="btn" id="s-go">Start sample</button></div>';
  }
  function wireSample() {
    // The heading is drawn after the page loads, so the browser can't jump to it.
    var to = /^#(sample|buy-box)$/.test(location.hash) && document.querySelector(location.hash);
    if (to) to.scrollIntoView({ behavior: 'instant' });
    on('#s-go', 'click', function () { startSample(document.getElementById('s-ev').value); });
  }

  function tile(wide, show, title, text) { return '<div class="tile' + (wide ? ' wide' : '') + '"><div class="show" aria-hidden="true">' + show + '</div><h3>' + title + '</h3><p>' + text + '</p></div>'; }
  function sales() {
    hero.hidden = false;
    var banked = Object.keys(S.index), n = banked.reduce(function (a, s) { return a + (+S.index[s] || 0); }, 0), all = Object.keys(EVENTS).length;
    var onSale = S.cfg && S.cfg.payments && n > 0, map = '';
    document.getElementById('hero-buy').hidden = !S.cfg;
    document.querySelector('[data-price]').textContent = S.cfg ? ', ' + money(S.cfg.priceCents) : '';
    for (var i = 0; i < 20; i++) map += '<i class="' + (i < 11 ? 'd' : i === 13 ? 'f' : '') + '"></i>';
    var h = '<section class="facts"><div class="fact"><b>' + all + '</b><span>events with mock exams</span></div>'
      + (n ? '<div class="fact"><b>' + n + '</b><span>exam-style questions</span></div>' : '<div class="fact"><b>' + FULL + '</b><span>questions in a full exam</span></div>')
      + '<div class="fact"><b>100%</b><span>of answers explained</span></div><div class="fact"><b>' + (S.cfg ? money(S.cfg.priceCents) : 'Once') + '</b><span>' + (S.cfg ? 'once, plus tax' : 'not a subscription') + '</span></div></section><div class="wrap">';
    if (param('cancelled')) h += '<div class="note">Checkout was cancelled. You weren’t charged.</div>';
    h += '<h2>What you get</h2><p class="sub">Free is for learning the terms. Premium is for finding out if you’re ready, and fixing what isn’t.</p><div class="tiles">'
      + tile(1, '<div class="dots">' + map + '</div>', 'Mock exams for all ' + all + ' events', 'Up to ' + FULL + ' questions against the clock. Flag questions, rule out answers and jump around, then see your pace and your score by topic. Events with fewer terms get shorter exams.')
      + tile(1, '<div class="line"><span>Suffixes</span><b class="n">45%</b></div><div class="line"><span>Suffixes, after two drills</span><b>80%</b></div>', 'Weak spot drills', 'One tap builds a drill from your lowest topics and the questions you missed. This is an example.')
      + tile(0, '<div class="line"><span>Which suffix means softening?</span></div><div class="line"><span>-malacia</span><b>Correct</b></div>', n ? n + ' exam-style questions' : 'Exam-style questions', (n ? 'Written for ' + esc(banked.map(nameOf).join(', ')) + '. ' : '') + 'Every answer says why.')
      + tile(0, '<div class="line"><span>Missed</span><b class="n">Try again</b></div><div class="line"><span>Right twice</span><b>Fixed</b></div>', 'Mistakes list', 'Everything you get wrong is saved until you get it right twice.')
      + tile(0, '<div class="line"><span>Learn 6 new terms</span><b>Done</b></div><div class="line"><span>Take a mock exam</span></div>', 'Competition plan', 'Enter your date and get a daily to-do list that adjusts as you go.')
      + tile(0, '<div class="wave">' + [40, 75, 100, 55, 85, 35, 65, 95, 50, 80, 45, 70, 30, 60, 90, 40].map(function (v) { return '<i style="height:' + v + '%"></i>'; }).join('') + '</div>', 'Listen mode', 'Hear each term, say the answer, then hear if you were right. Good for the bus.')
      + tile(0, '<div class="line"><span>Study guide</span><b>PDF</b></div><div class="line"><span>Only what I haven’t mastered</span></div>', 'Printable study guides', 'Any event on paper, sorted by topic. Leave out what you already know.')
      + tile(0, '<div class="line"><span>Timed tests</span><b>Unlimited</b></div><div class="line"><span>Study sets</span><b>Unlimited</b></div>', 'No limits on the site', 'Unlimited timed tests and study sets, plus cram mode and bookmark cheat sheets.')
      + '</div>';
    if (S.cfg) {
      h += '<section class="band buybox" id="buy-box"><div><h2>Everything above, for one payment.</h2><ul class="ticks"><li>Works through ' + esc(S.cfg.untilLabel) + ', the whole season</li><li>Full refund within ' + S.cfg.refundDays + ' days if it isn’t for you</li><li>Works on any device you sign in on</li><li>It never renews</li></ul></div><div class="till">'
        + (S.cfg.test ? '<div class="note" style="margin-top:0">Test mode: no real money is taken.</div>' : '')
        + '<div class="price">' + money(S.cfg.priceCents) + ' <small>once, plus tax. No subscription.</small></div>'
        + (!onSale ? '<p><strong>Opening soon.</strong> Until then, nothing on the site is limited.</p>' : S.user
          ? '<label class="agree"><input type="checkbox" id="agree"><span>I agree to the <a href="legal.html#terms" target="_blank" rel="noopener">terms</a>, and I’m 18 or older or have a parent or guardian’s permission to pay.</span></label>'
            + '<button class="btn gold" id="buy" disabled>Get Premium</button><p>You’ll see any tax on Stripe’s secure page before you pay. It says “Sold through Link”, which is Stripe’s own checkout. Premium goes to ' + esc(S.user.email) + '.</p>'
          : '<button class="btn gold" id="signin" style="margin-top:20px">Sign in to get Premium</button><p>Premium is tied to your free account, so it works on any device.</p>')
        + '<div class="err" id="buy-err" role="alert"></div></div></section>';
    } else h += '<div class="note" id="buy-box">Premium isn’t on sale yet. You can try the sample exams now.</div>';
    h += '<h2>Free and Premium</h2><table class="cmp"><thead><tr><th scope="col">What you get</th><th scope="col">Free</th><th scope="col">Premium</th></tr></thead><tbody>'
      + [['Flashcards and quizzes for all ' + all + ' events', 'Yes', 'Yes'],
         ['XP, streaks, leaderboard and chapters', 'Yes', 'Yes'],
         ['Timed tests', '1 a week', 'Unlimited'],
         ['Your own study sets', '1', 'Unlimited'],
         ['Full mock exams, explained', 'Samples', 'All ' + all + ' events'],
         ['Score by topic, trend and readiness', 'No', 'Yes'],
         ['Weak spot drills and mistakes list', 'No', 'Yes'],
         ['Daily plan to your competition', 'No', 'Yes'],
         ['Listen mode and printable study guides', 'No', 'Yes'],
         ['Cram mode and bookmark cheat sheets', 'No', 'Yes']]
        .map(function (r) { return '<tr><th scope="row">' + r[0] + '</th><td>' + r[1] + '</td><td>' + r[2] + '</td></tr>'; }).join('')
      + '</tbody></table>' + sampleCard()
      + '<h2>Questions</h2>'
      + [['Are these real HOSA questions?', 'No. They’re original questions written to practice the same skills. We’re not affiliated with HOSA and can’t promise a score or a placement.'],
         ['My event isn’t in the exam-style list. Is it still worth it?', 'You still get everything else. Your mock exams are built from your event’s own terms, with short explanations. Try the exam-style sample first, then decide.'],
         ['Will I be charged again?', 'No. It’s one payment and there’s nothing to cancel.'],
         ['Can I share my account?', 'Please don’t. Your readiness, mistakes and plan are built from your own answers, so sharing mixes them up.']]
        .map(function (q) { return '<details class="qa"><summary>' + q[0] + '</summary><p>' + q[1] + '</p></details>'; }).join('') + '</div>';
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

  var TABS = [['home', 'Dashboard'], ['exam', 'Mock exams'], ['mistakes', 'Mistakes'], ['plan', 'Plan'], ['listen', 'Listen'], ['guide', 'Study guide']];
  /** head goes in the dark band, under the tabs. body goes below it. */
  function shell(head, body) {
    hero.hidden = true;
    app.innerHTML = '<section class="band dash"><div class="wrap"><div class="nav" role="navigation" aria-label="Premium">'
      + TABS.map(function (t) { return '<button data-v="' + t[0] + '"' + (S.view === t[0] ? ' aria-current="page"' : '') + '>' + t[1] + '</button>'; }).join('') + '</div>' + head + '</div></section><div class="wrap" id="body">' + (body || '') + '</div>';
    on('[data-v]', 'click', function () { go(this.getAttribute('data-v')); });
  }
  function picker(slug) { return '<label class="ev" style="margin-top:16px"><span class="hint" style="margin:0">Your event</span><select id="f-ev">' + options(Object.keys(EVENTS), slug) + '</select></label>'; }
  function wirePicker(then) { on('#f-ev', 'change', function () { setFocus(this.value); if (hush) { hush(); hush = null; } then(); }); }
  function icon(d) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; }

  function home() {
    var slug = focus(), taken = exams(slug), weak = topics(slug), miss = missedCount(slug), p = S.mine.plan;
    var until = new Date(S.until - 1).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Los_Angeles' });
    var today = new Date(); today.setHours(0, 0, 0, 0);
    var days = p && p.slug === slug ? Math.round((new Date(p.date + 'T00:00:00') - today) / DAY) : -1;
    mastered(slug).then(function (known) {
      if (S.view !== 'home' || !paid()) return;
      var ready = readiness(slug, known), low = weak[0] && weak[0].right / weak[0].total < 0.75 ? weak[0] : null;
      var next = !taken.length ? ['Take your first mock exam', 'It sets your starting point and finds your weakest topics.', 'exam', 'Start']
        : low ? ['Drill ' + esc(low.name), 'Your lowest topic, at ' + Math.round(100 * low.right / low.total) + '%. Ten questions, answers as you go.', 'weak', 'Start the drill']
        : miss >= 5 ? ['Clear your mistakes', count(miss, 'question') + ' waiting. Get each one right twice.', 'mistakes', 'Open mistakes']
        : ['Take another mock exam', 'No topic is under 75%. See if it holds against the clock.', 'exam', 'Set one up'];
      shell((param('paid') ? '<div class="note" style="margin-top:0"><strong>You’re in.</strong> Premium is on through ' + esc(until) + '. Your receipt is in your email, from Link, Stripe’s checkout.</div>' : '')
        + '<h1>' + esc(nameOf(slug)) + '</h1>' + picker(slug)
        + '<div class="top3"><div class="pane"><div class="score" style="gap:20px;flex-wrap:nowrap">' + ring(ready) + '<div><strong style="font-size:18px">Readiness</strong><p style="margin-top:4px">' + (ready === null ? 'Take a mock exam to get your score.' : '60% your last ' + (Math.min(3, taken.length) === 1 ? 'mock exam' : Math.min(3, taken.length) + ' mock exams') + ', 40% terms mastered. A guide, not a prediction.') + '</p></div></div></div>'
        + '<div class="pane">' + (days >= 0 ? '<span class="lbl">Competition</span><div class="huge">' + (days || 'Today') + '</div><p>' + (days ? 'day' + (days === 1 ? '' : 's') + ' to go' : 'You’ve done the work.') + '</p>' : '<span class="lbl">Competition</span><p style="margin-bottom:14px">Set your date to get a countdown and a daily plan.</p><button class="btn glass small" data-v="plan">Set my date</button>') + '</div>'
        + '<div class="pane go"><span class="lbl">Do this next</span><strong>' + next[0] + '</strong><p>' + next[1] + '</p><button class="btn gold small" id="next-up">' + next[3] + '</button></div></div>',
        (taken.length ? '<div class="two"><div class="card"><h3>Mock exam scores</h3>' + trend(taken) + '</div><div class="card"><h3>Topics, weakest first</h3>' + (weak.length ? bars(weak.slice(0, 6)) + '<button class="btn small" data-weak style="margin-top:12px">Drill my weak spots</button>' : '<p>Your next exam will show your score by topic.</p>') + '</div></div>' : '')
        + '<h2' + (taken.length ? '' : ' style="margin-top:0"') + '>Study tools</h2><div class="tools">'
        + [['exam', '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h3"/>', 'Mock exam', 'Timed, up to ' + FULL + ' questions'],
           ['mistakes', '<path d="M4 12a8 8 0 1 0 2.5-5.8L4 8.5"/><path d="M4 4v4.5h4.5"/>', 'Mistakes', miss ? count(miss, 'question') + ' to fix' : 'Nothing to fix yet'],
           ['listen', '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/>', 'Listen', 'Hands-free review'],
           ['guide', '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>', 'Study guide', 'Print or save as PDF']]
          .map(function (t) { return '<button class="tool" data-v="' + t[0] + '">' + icon(t[1]) + '<b>' + t[2] + '</b><span>' + t[3] + '</span></button>'; }).join('') + '</div>'
        + (taken.length ? '<h2>Your results</h2>' + results(slug).reverse().slice(0, 12).map(function (r) {
            return '<div class="cat"><span>' + (r.kind === 'weak' ? 'Weak spot drill' : 'Mock exam') + '<br><small>' + new Date(r.ts).toLocaleDateString() + '</small></span><div class="meter"><i style="width:' + pct(r) + '%"></i></div><span>' + pct(r) + '%</span></div>';
          }).join('') : ''));
      wirePicker(home); wireTrend(taken);
      on('#next-up', 'click', function () { if (next[2] === 'weak') weakDrill(slug, this); else go(next[2]); });
      on('[data-weak]', 'click', function () { weakDrill(slug, this); });
    });
  }

  function begin(slug, n, kind, tell, b, fail) {
    var was = b.textContent;
    b.disabled = true; b.textContent = 'Building…';
    buildMock(slug, n, kind).then(function (qs) {
      if (qs.length < (kind === 'mix' ? 5 : 1)) throw new Error('small');
      var prev = kind === 'weak' ? null : exams(slug).pop();
      run({ slug: slug, title: nameOf(slug) + (kind === 'weak' ? ' weak spots' : ' mock exam'), questions: qs, timed: !tell, tell: tell, last: prev ? pct(prev) : undefined, onDone: saveMock(slug, kind) });
    }).catch(function (e) {
      b.disabled = false; b.textContent = was;
      fail(e && e.message === 'small' ? 'There aren’t enough questions for that. Try a full mix.' : 'Couldn’t load the questions. Check your connection and try again.');
    });
  }
  function weakDrill(slug, b) { begin(slug, 10, 'weak', true, b, function (t) { alert(t); }); }

  function radios(name, list) {
    return '<div class="seg" role="radiogroup" aria-label="' + name[1] + '">' + list.map(function (o, i) { return '<label><input type="radio" name="' + name[0] + '" value="' + o[0] + '"' + (i ? '' : ' checked') + '><span>' + o[1] + '</span></label>'; }).join('') + '</div>';
  }
  function exam() {
    shell('<h1>Set up a mock exam</h1><p class="sub">About 72 seconds a question. Check your event’s guidelines for its real length and time limit.</p>',
      '<div class="card"><div class="fg"><label class="lbl" for="m-ev">Event</label><select class="inp" id="m-ev">' + options(Object.keys(EVENTS), focus()) + '</select></div>'
      + '<div class="fg"><span class="lbl">Questions</span>' + radios(['m-n', 'Questions'], [[50, '50, full exam'], [25, '25'], [10, '10, quick check']]) + '</div>'
      + '<div class="fg"><span class="lbl">What’s in it</span>' + radios(['m-k', 'What’s in it'], [['mix', 'Full mix'], ['bank', 'Exam-style only'], ['weak', 'My weak spots']]) + '<p class="hint" id="m-hint"></p></div>'
      + '<div class="fg"><span class="lbl">How</span>' + radios(['m-t', 'How'], [['', 'Timed, answers at the end'], ['1', 'No timer, answers as I go']]) + '</div>'
      + '<button class="btn" id="m-go">Start mock exam</button><div class="err" id="m-err" role="alert"></div></div>');
    var val = function (n) { return app.querySelector('input[name=' + n + ']:checked').value; };
    function hint() {
      var s = document.getElementById('m-ev').value, bank = app.querySelector('[value=bank]'), weak = app.querySelector('[value=weak]'), t = topics(s);
      bank.disabled = !S.index[s]; weak.disabled = !t.length;
      if (app.querySelector('input[name=m-k]:checked').disabled) app.querySelector('[value=mix]').checked = true;
      var k = val('m-k');
      document.getElementById('m-hint').textContent = k === 'weak' ? 'From your lowest topics: ' + t.slice(0, 3).map(function (x) { return x.name; }).join(', ') + '.'
        : k === 'bank' ? 'Up to ' + S.index[s] + ' exam-style questions for this event. New ones come first.'
        : (S.index[s] ? 'Mixes exam-style questions with key terms.' : 'Built from this event’s own terms. No exam-style questions for it yet.') + (t.length ? '' : ' Weak spots opens after your first exam.');
    }
    hint(); on('#m-ev', 'change', hint); on('input[name=m-k]', 'change', hint);
    on('#m-go', 'click', function () {
      begin(document.getElementById('m-ev').value, +val('m-n'), val('m-k'), !!val('m-t'), this, function (t) { document.getElementById('m-err').textContent = t; });
    });
  }

  function listen() {
    var slug = focus();
    shell('<h1>Listen</h1><p class="sub">Study on the bus, on a walk or with your eyes closed.</p>' + picker(slug)); wirePicker(listen);
    HosaPremiumTools.listen(kit('listen'), slug);
  }
  function guide() {
    var slug = focus();
    shell('<div class="noprint"><h1>Study guide</h1><p class="sub">Your event on paper, sorted by topic.</p>' + picker(slug) + '</div>'); wirePicker(guide);
    HosaPremiumTools.guide(kit('guide'), slug);
  }
  /** What premium-tools.js needs. A slow load must not draw over a newer screen. */
  function kit(view) {
    var spot = document.getElementById('body');
    return { esc: esc, on: on, deck: deck, nameOf: nameOf, mastered: mastered,
      body: function (h) { if (S.view !== view || !spot.isConnected) throw new Error('left'); spot.innerHTML = h; },
      hush: function (fn) { hush = fn; } };
  }

  function mistakes() {
    var all = S.mine.missed || {}, slugs = Object.keys(all);
    shell('<h1>Mistakes</h1><p class="sub">Questions you missed in mock exams. Get one right twice and it drops off.</p>',
      slugs.length ? '<div class="grid">' + slugs.map(function (s) {
          var n = Object.keys(all[s]).length, half = Object.keys(all[s]).filter(function (k) { return all[s][k].ok; }).length;
          return '<div class="card"><h3>' + esc(nameOf(s)) + '</h3><p>' + count(n, 'question') + ' to fix' + (half ? ', ' + half + ' halfway there' : '') + '</p><button class="btn small" data-drill="' + esc(s) + '">Drill ' + Math.min(n, 15) + '</button></div>';
        }).join('') + '</div>' : '<div class="note" style="margin-top:0">Nothing here yet. Take a mock exam and anything you miss will show up.</div>');
    on('[data-drill]', 'click', function () {
      var slug = this.getAttribute('data-drill'), set = all[slug];
      var qs = shuffle(Object.keys(set)).slice(0, 15).map(function (k) { return Object.assign({ key: k }, set[k]); });
      run({ slug: slug, title: nameOf(slug) + ' mistakes', questions: qs, tell: true, drill: true, onDone: function (done) {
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
    var form = '<div class="card"><div class="row" style="align-items:flex-end"><div class="fg"><label class="lbl" for="p-ev">Event</label><select class="inp" id="p-ev">' + options(Object.keys(EVENTS), (p && p.slug) || focus()) + '</select></div>'
      + '<div class="fg"><label class="lbl" for="p-date">Competition date</label><input class="inp" type="date" id="p-date" min="' + dayKey(new Date(+today + DAY * 1.5)) + '" value="' + esc(p ? p.date : '') + '"></div></div>'
      + '<button class="btn" id="p-go">' + (p ? 'Update plan' : 'Make my plan') + '</button><div class="err" id="p-err" role="alert"></div></div>';
    function wire() {
      on('#p-go', 'click', function () {
        var d = document.getElementById('p-date').value, days = Math.round((new Date(d + 'T00:00:00') - today) / DAY);
        var err = document.getElementById('p-err');
        if (!d || !(days >= 1)) { err.textContent = 'Pick a date after today.'; return; }
        if (days > 400) { err.textContent = 'Pick a date within the next year.'; return; }
        db(mine('plan')).set({ slug: document.getElementById('p-ev').value, date: d }).then(function () { S.mine.focus = document.getElementById('p-ev').value; return db(mine('focus')).set(S.mine.focus); }).then(loadMine).then(plan, function () { err.textContent = 'Couldn’t save your plan. Check your connection.'; });
      });
    }
    var days = p ? Math.round((new Date(p.date + 'T00:00:00') - today) / DAY) : -1;
    if (days < 0) {
      shell('<h1>Competition plan</h1><p class="sub">' + (p ? 'Your competition has passed. Set the next one.' : 'Tell us what you’re competing in and when.') + '</p>', form);
      wire(); return;
    }
    mastered(p.slug).then(function (m) {
      if (S.view !== 'plan') return;
      var total = TOTAL[p.slug] || 0, have = Math.min(total, Object.keys(m).length);
      var list = schedule(days, total - have), key = dayKey(today), done = ((S.mine.done || {})[key]) || {};
      shell('<h1>' + (days ? count(days, 'day') + ' to go' : 'It’s today') + '</h1><p class="sub">' + esc(nameOf(p.slug)) + ': ' + have + ' of ' + total + ' terms mastered. The plan adjusts as you go.</p>',
        '<div class="card"><h3>Today</h3>' + list[0].map(function (t, i) {
            return '<label class="agree" style="margin:10px 0;font-size:16px;color:var(--ink)"><input type="checkbox" data-t="' + i + '"' + (done[i] ? ' checked' : '') + '><span>' + esc(t) + '</span></label>'; }).join('')
        + '<div class="row"><a class="btn small" href="' + esc(p.slug) + '.html">Study ' + esc(nameOf(p.slug)) + '</a></div></div>'
        + '<h2>Coming up</h2>' + list.slice(1, 15).map(function (t, i) {
            var d = new Date(today); d.setDate(d.getDate() + i + 1);
            return '<div class="day"><time>' + d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) + '</time><ul>' + t.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>'; }).join('')
        + '<h2>Change event or date</h2>' + form);
      on('[data-t]', 'change', function () { db(mine('done/' + key + '/' + this.getAttribute('data-t'))).set(this.checked || null).then(loadMine, function () {}); });
      wire();
    });
  }

  function go(v) { S.view = v; clean(); render(); top(); }
  function render() {
    if (!S.loaded) return;
    if (!paid()) {
      if (S.user && param('paid')) {
        hero.hidden = true;
        app.innerHTML = '<div class="wrap"><div class="note" style="margin-top:40px">Payment received. Unlocking Premium…</div></div>';
        clearTimeout(S.wait);
        S.wait = setTimeout(function () {
          if (paid()) return;
          app.innerHTML = '<div class="wrap"><div class="note" style="margin-top:40px">This is taking longer than usual. Your payment is safe. Refresh in a few minutes, and if Premium still isn’t on, send us a note with the feedback button.</div></div>';
        }, 30000);
        return;
      }
      sales(); return;
    }
    ({ home: home, exam: exam, mistakes: mistakes, plan: plan, listen: listen, guide: guide })[S.view]();
  }

  // premium.html?event=pharmacology&v=exam, from the event pages.
  if (TABS.some(function (t) { return t[0] === param('v'); })) S.view = param('v');

  /* ── Start ──────────────────────────────────────────────────────── */

  var basics = Promise.all([
    fetch('/api/config').then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }),
    fetch('premium-samples.json').then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }),
    db('bank-index').get().then(function (s) { return s.val() || {}; }).catch(function () { return {}; })
  ]).then(function (r) { S.cfg = r[0]; S.samples = r[1]; S.index = r[2]; });

  firebase.auth().onAuthStateChanged(function (u) {
    if (stopWatch) { stopWatch(); stopWatch = null; }
    S.user = u; S.until = 0; S.mine = {}; S.known = {};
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
