/* Home page: how much the site is really used, updating while you watch.

   Exact totals from /api/stats. Never from the browser's own saved copy, which
   once left people looking at old rounded numbers. Small totals are left out,
   and with fewer than two worth showing the section stays hidden. */
(function () {
  'use strict';
  var box = document.getElementById('site-stats'), section = document.getElementById('live-stats');
  if (!box || !section) return;
  var EVERY = 15000;
  // key, smallest total worth showing, label
  var SHOW = [
    ['questions', 1000, 'practice questions answered'],
    ['visitors', 100, 'visitors'],
    ['accounts', 50, 'student accounts'],
    ['chapters', 5, 'HOSA chapters signed up']
  ];
  function render(s) {
    var tiles = SHOW.filter(function (x) { return typeof s[x[0]] === 'number' && s[x[0]] >= x[1]; });
    section.hidden = tiles.length < 2;
    box.innerHTML = tiles.map(function (x) {
      return '<div class="ss-item"><b>' + s[x[0]].toLocaleString('en-US') + '</b><span>' + x[2] + '</span></div>';
    }).join('');
  }
  function load() {
    fetch('/api/stats', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (s) { if (s) render(s); }).catch(function () {});
  }
  // Only while the home tab is really on screen.
  function watching() { return !document.hidden && !!section.offsetParent; }
  try { localStorage.removeItem('hosa-site-stats'); } catch (e) {}
  load();
  setInterval(function () { if (watching()) load(); }, EVERY);
  document.addEventListener('visibilitychange', function () { if (watching()) load(); });
})();
