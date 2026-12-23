/* Home page: how much the site is really used.

   The totals come from /api/stats, which counts the site's own records and
   rounds down. Small numbers are left out, and with fewer than two worth
   showing the strip stays hidden, as it does if anything fails to load. */
(function () {
  'use strict';
  var box = document.getElementById('site-stats'), KEY = 'hosa-site-stats';
  if (!box) return;
  // key, smallest total worth showing, label
  var SHOW = [
    ['questions', 1000, 'practice questions answered'],
    ['visitors', 100, 'visitors'],
    ['accounts', 50, 'student accounts'],
    ['chapters', 5, 'HOSA chapters signed up'],
    ['views', 1000, 'page views']
  ];
  function render(s) {
    var tiles = SHOW.filter(function (x) { return typeof s[x[0]] === 'number' && s[x[0]] >= x[1]; }).slice(0, 4);
    if (tiles.length < 2) { box.hidden = true; return; }
    box.innerHTML = tiles.map(function (x) {
      return '<div class="ss-item"><b>' + s[x[0]].toLocaleString('en-US') + (s[x[0]] >= 100 ? '+' : '') + '</b><span>' + x[2] + '</span></div>';
    }).join('');
    box.hidden = false;
  }
  try { render(JSON.parse(localStorage.getItem(KEY)) || {}); } catch (e) {}
  fetch('/api/stats').then(function (r) { return r.ok ? r.json() : null; }).then(function (s) {
    if (!s) return;
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {}
    render(s);
  }).catch(function () {});
})();
