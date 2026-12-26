/* ═════════════════════════════════════════════════════════════════
   The way to the mock exams page from the rest of the site: a card on the
   home page and under every event, how many exam-style questions an event
   has, and a line under a finished timed test.
   ═════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var SLUG = location.pathname.split('/').pop().replace(/\.html$/, ''), counts = {};

  function link(slug, view) { return 'practice.html?' + (slug ? 'event=' + slug + '&' : '') + 'v=' + view; }
  function tile(slug, view, title, text) {
    return '<a class="pm-tile" href="' + link(slug, view) + '"><b>' + title + '</b><span>' + text + '</span></a>';
  }
  function fill(card, slug, name) {
    var n = +counts[slug] || 0;
    card.innerHTML = '<div><div class="pm-tag">Mock exams, free</div><h2></h2>'
      + '<p>Flashcards teach you the terms. A mock exam shows which topics still cost you points, then you drill those until they stick.</p>'
      + '<div class="pm-acts"><a class="pm-btn" href="' + link(slug, 'exam') + '">Take a mock exam</a><a class="pm-btn alt" href="' + link(slug, 'home') + '">Open my dashboard</a></div></div>'
      + '<div class="pm-tiles">'
      + tile(slug, 'exam', 'Mock exam', n ? 'With ' + n + ' exam-style questions' : slug ? 'Timed, with a score by topic' : 'All 91 events, timed')
      + tile(slug, 'mistakes', 'Mistakes', 'Drill what you got wrong')
      + tile(slug, 'listen', 'Listen mode', 'Study without looking')
      + tile(slug, slug ? 'guide' : 'plan', slug ? 'Study guide' : 'Competition plan', slug ? 'Print it or save a PDF' : 'What to do each day') + '</div>';
    card.querySelector('h2').textContent = slug ? 'Would you pass ' + name + ' today?' : 'Would you pass today?';
    card.hidden = false;
  }

  function afterTest() {
    var box = document.getElementById('test-results');
    if (!box) return;
    var el = document.createElement('p'), n = +counts[SLUG] || 0;
    el.style.cssText = 'font-size:15px;line-height:1.55;color:var(--ink-soft);text-align:center;margin:22px auto 0;max-width:460px;';
    el.innerHTML = 'Want to know why you missed what you missed? Mock exams explain every answer' + (n ? ', with ' + n + ' extra exam-style questions for this event' : '')
      + '. <a href="' + link(SLUG, 'exam') + '" style="color:var(--accent);white-space:nowrap">Take a mock exam</a>';
    box.appendChild(el);
  }

  /** Mark the events that have exam-style questions. */
  function marks() {
    Object.keys(counts).forEach(function (slug) {
      var stats = document.querySelector('#tab-events a[href="' + slug + '.html"] .card-stats');
      if (!stats || stats.querySelector('.is-exam')) return;
      var d = document.createElement('div');
      d.className = 'card-stat is-exam';
      d.innerHTML = '<div class="stat-num">' + (+counts[slug] || 0) + '</div><div class="stat-label">Exam-style</div>';
      stats.appendChild(d);
    });
  }

  function start() {
    var home = document.getElementById('practice-card'), guide = document.getElementById('view-guide');
    if (home) { fill(home, ''); marks(); }
    if (!guide || !document.getElementById('tabs')) return;
    var card = document.createElement('section');
    card.id = 'ev-practice'; card.className = 'pm-card';
    card.setAttribute('aria-label', 'Mock exams');
    guide.parentNode.appendChild(card);
    fill(card, SLUG, document.title.split(/ [—–|-] /)[0].trim());
    afterTest();
  }

  // The counts are a bonus: without them everything still shows.
  fetch('questions/index.json').then(function (r) { return r.ok ? r.json() : {}; }).then(function (c) { counts = c; }, function () {}).then(start);
})();
