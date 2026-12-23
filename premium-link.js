/* ═════════════════════════════════════════════════════════════════
   Premium on the rest of the site: the links to it, and the limits on
   the free version.

   Free keeps every flashcard, quiz, Learn and review, plus 1 timed test
   a week and 1 study set. Premium lifts those two limits and adds cram
   mode and bookmark cheat sheets.

   Nothing is limited unless Premium can really be bought: live payments,
   on this host, with the paid questions uploaded. If anything here fails
   to load, the student gets the feature. These limits run in the browser,
   so they are a nudge, not a lock; the paid questions are what the
   database itself protects.
   ═════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var FREE_TESTS = 1, FREE_SETS = 1, WEEK = 7 * 86400000;
  var CFG = 'hosa-premium-cfg', TESTS = 'hosa-timed-tests';
  var bank = {}, PROMO = 'hosa-premium-promo-hidden';
  var cfg = null, limited = false, known = false, until = 0;

  function show() { document.querySelectorAll('[data-premium-link]').forEach(function (el) { el.hidden = false; }); }

  function fetchConfig() {
    try { var c = JSON.parse(sessionStorage.getItem(CFG)); if (c && c.at > Date.now() - 600000) return Promise.resolve(c); } catch (e) {}
    return fetch('/api/config').then(function (r) { return r.ok ? r.json() : null; }).then(function (c) {
      if (!c || typeof c.priceCents !== 'number') return null;
      c.at = Date.now();
      try { sessionStorage.setItem(CFG, JSON.stringify(c)); } catch (e) {}
      return c;
    }).catch(function () { return null; });
  }

  fetchConfig().then(function (c) {
    cfg = c;
    if (!c) return;
    show();
    if (!c.payments || c.test || !window.firebase || !firebase.auth || !firebase.database) return;
    firebase.database().ref('bank-index').get().then(function (s) {
      if (!s.exists()) return;
      limited = true; bank = s.val();
      firebase.auth().onAuthStateChanged(function (u) {
        known = !u; until = 0; note();
        if (!u) return;
        firebase.database().ref('premium/' + u.uid + '/until').on('value', function (s) {
          until = +s.val() || 0; known = true; note();
        }, function () {});
      });
    }).catch(function () {});
  });

  function price() { return '$' + (cfg.priceCents / 100).toFixed(2); }

  var SLUG = location.pathname.split('/').pop().replace(/\.html$/, '');
  function tile(slug, view, title, text) {
    return '<a class="pm-tile" href="premium.html?' + (slug ? 'event=' + slug + '&' : '') + 'v=' + view + '"><b>' + title + '</b><span>' + text + '</span></a>';
  }
  /** The pitch for students who can buy Premium, shortcuts for those who
      have it, nothing for anyone else. */
  function fill(card, slug, name) {
    var paid = limited && known && until > Date.now(), n = +bank[slug] || 0, total = 0, hid = 0;
    for (var k in bank) total += +bank[k] || 0;
    try { hid = +localStorage.getItem(PROMO) || 0; } catch (e) {}
    card.hidden = !paid && (!free() || (!slug && hid > Date.now() - 14 * 86400000));
    if (card.hidden) return;
    card.innerHTML = '<div><div class="pm-tag">Premium' + (paid ? '' : ', ' + price() + ' once, plus tax') + '</div><h2></h2><p></p><div class="pm-acts">'
      + (paid ? '<a class="pm-btn" href="premium.html' + (slug ? '?event=' + slug : '') + '">Open my dashboard</a>'
              : '<a class="pm-btn" href="premium.html' + (slug ? '?event=' + slug : '') + '">See everything in Premium</a><a class="pm-btn alt" href="premium.html' + (slug ? '?event=' + slug : '') + '#sample">Try a free sample</a>')
      + '</div></div><div class="pm-tiles">'
      + tile(slug, 'exam', 'Mock exam', n ? n + ' exam-style questions' : slug ? 'Timed, with a score by topic' : 'All 91 events, timed')
      + tile(slug, 'home', 'Weak spot drills', 'Built from your lowest topics')
      + tile(slug, 'listen', 'Listen mode', 'Study without looking')
      + tile(slug, slug ? 'guide' : 'plan', slug ? 'Study guide' : 'Competition plan', slug ? 'Print it or save a PDF' : 'What to do each day') + '</div>'
      + (paid || slug ? '' : '<button type="button" class="pm-x" id="pp-x" aria-label="Hide for two weeks">&times;</button>');
    card.querySelector('h2').textContent = paid ? (slug ? 'Test yourself on ' + name + '.' : 'Pick up your training.') : slug ? 'Would you pass ' + name + ' today?' : 'Would you pass today?';
    card.querySelector('p').textContent = paid ? 'Your exams, mistakes and plan are saved to your account.'
      : 'Flashcards teach you the terms. A mock exam shows which topics still cost you points, then Premium drills those with you.' + (!slug && total ? ' Includes ' + total + ' exam-style questions with every answer explained.' : '');
    var x = card.querySelector('.pm-x');
    if (x) x.onclick = function () {
      try { localStorage.setItem(PROMO, Date.now()); } catch (e) {}
      card.hidden = true;
    };
  }
  function promo() {
    var tag = document.getElementById('sb-price'), home = document.getElementById('premium-promo'), tabs = document.getElementById('tabs');
    if (tag) { tag.textContent = free() ? price() : limited && known && until > Date.now() ? 'On' : ''; tag.className = 'sb-price' + (tag.textContent === 'On' ? ' on' : ''); }
    if (home) { fill(home, ''); marks(); }
    if (!tabs || !document.getElementById('view-guide')) return;
    var card = document.getElementById('ev-premium');
    if (!card) {
      card = document.createElement('section');
      card.id = 'ev-premium'; card.className = 'pm-card'; card.hidden = true;
      card.setAttribute('aria-label', 'Premium');
      document.getElementById('view-guide').parentNode.appendChild(card);
    }
    fill(card, SLUG, document.title.split(/ [—–|-] /)[0].trim());
  }
  /** Mark the events that have exam-style questions. */
  function marks() {
    Object.keys(bank).forEach(function (slug) {
      var stats = document.querySelector('#tab-events a[href="' + slug + '.html"] .card-stats');
      if (!stats || stats.querySelector('.is-premium')) return;
      var d = document.createElement('div');
      d.className = 'card-stat is-premium';
      d.innerHTML = '<div class="stat-num">' + (+bank[slug] || 0) + '</div><div class="stat-label">Exam-style</div>';
      stats.appendChild(d);
    });
  }

  /** One line under a finished timed test. */
  function afterTest() {
    var box = document.getElementById('test-results'), el = document.getElementById('test-premium');
    if (!box) return;
    if (!free()) { if (el) el.remove(); return; }
    if (el) return;
    el = document.createElement('p');
    el.id = 'test-premium';
    el.style.cssText = 'font-size:15px;line-height:1.55;color:var(--ink-soft);text-align:center;margin:22px auto 0;max-width:460px;';
    var n = +bank[SLUG] || 0;
    el.innerHTML = 'Want to know why you missed what you missed? Premium mock exams explain every answer'
      + (n ? ', with ' + n + ' extra exam-style questions for this event' : '') + '. <a href="premium.html" style="color:var(--accent);white-space:nowrap">See Premium, ' + price() + ' once, plus tax</a>';
    box.appendChild(el);
  }

  function free() { return limited && known && until <= Date.now(); }
  function recent() {
    var t = [];
    try { t = JSON.parse(localStorage.getItem(TESTS)) || []; } catch (e) {}
    return Array.isArray(t) ? t.filter(function (x) { return x > Date.now() - WEEK; }) : [];
  }

  /** Say how many are left before they start, not after. */
  function note() {
    promo(); afterTest();
    var b = document.getElementById('test-begin'), el = document.getElementById('test-left');
    if (!b) return;
    if (!free()) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement('p');
      el.id = 'test-left';
      el.style.cssText = 'font-size:14px;color:var(--ink-soft);text-align:center;margin:12px 0 0;';
      b.insertAdjacentElement('afterend', el);
    }
    var n = Math.max(0, FREE_TESTS - recent().length);
    el.innerHTML = n + ' free timed test' + (n === 1 ? '' : 's') + ' left this week. <a href="premium.html" style="color:var(--accent)">Premium</a> is unlimited.';
  }

  function ask(title, text) {
    var d = document.createElement('dialog');
    d.setAttribute('aria-labelledby', 'pg-t');
    d.style.cssText = 'border:1px solid var(--rule);border-radius:14px;padding:26px;max-width:min(400px,calc(100vw - 32px));margin:auto;background:var(--bg-card,#fff);color:var(--ink,#111);font-family:"Source Serif 4",Georgia,serif;box-sizing:border-box;';
    var btn = 'font:inherit;font-size:15px;padding:11px 18px;border-radius:8px;cursor:pointer;text-decoration:none;min-height:44px;box-sizing:border-box;';
    d.innerHTML = '<h2 id="pg-t" style="font-family:Fraunces,Georgia,serif;font-weight:500;font-size:22px;margin:0 0 8px;"></h2><p style="font-size:15px;line-height:1.55;margin:0 0 18px;color:var(--ink-soft);"></p>'
      + '<div style="display:flex;gap:10px;flex-wrap:wrap;"><a href="premium.html" style="' + btn + 'background:var(--accent,#b91c1c);color:#fff;font-weight:600;">See Premium</a>'
      + '<button type="button" style="' + btn + 'background:transparent;color:inherit;border:1px solid var(--rule);">Not now</button></div>';
    d.querySelector('h2').textContent = title;
    d.querySelector('p').textContent = text + ' Premium is ' + price() + ' once, plus tax. No subscription.';
    d.querySelector('button').addEventListener('click', function () { d.close(); });
    d.addEventListener('close', function () { d.remove(); });
    document.body.appendChild(d);
    d.showModal();
  }

  // Capture phase, so this runs before the button's own handler.
  document.addEventListener('click', function (e) {
    if (!e.target.closest || !free()) return;
    var b = e.target.closest('#test-begin, #mfe-start, #cram-btn, #bmk-export, [data-act="new"], [data-act="from-event"]');
    if (!b) return;
    var title, text;
    if (b.id === 'test-begin' || b.id === 'mfe-start') {
      var t = recent();
      if (t.length < FREE_TESTS) {
        t.push(Date.now());
        try { localStorage.setItem(TESTS, JSON.stringify(t)); } catch (err) {}
        note();
        return;
      }
      var back = new Date(t.sort(function (a, b) { return b - a; })[FREE_TESTS - 1] + WEEK).toLocaleDateString([], { weekday: 'long' });
      title = 'That’s your free timed test this week';
      text = 'You get another on ' + back + '. Flashcards and quizzes are still unlimited, and Premium has mock exams that explain every answer.';
    } else if (b.id === 'cram-btn') {
      title = 'Cram mode is part of Premium';
      text = 'Your due cards still come up in your normal flashcards for free.';
    } else if (b.id === 'bmk-export') {
      title = 'Cheat sheets are part of Premium';
      text = 'Your bookmarks stay here and are still free to study.';
    } else {
      if (!window.HosaSets || HosaSets.index().length < FREE_SETS) return;
      title = 'You’ve used your free study set';
      text = 'Get unlimited sets, or delete one to make room. Any sets you already have are yours to keep.';
    }
    e.preventDefault(); e.stopImmediatePropagation();
    ask(title, text);
  }, true);
})();
