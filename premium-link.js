/* Shows any [data-premium-link] element, but only on a host where Premium
   can actually be bought. Elsewhere (/api/config missing) they stay hidden,
   so the site looks exactly as it did before. */
(function () {
  'use strict';
  var KEY = 'hosa-premium-live';
  function show() { document.querySelectorAll('[data-premium-link]').forEach(function (el) { el.hidden = false; }); }
  window.hosaPremiumLinks = function () {
    var known = null;
    try { known = sessionStorage.getItem(KEY); } catch (e) {}
    if (known) { if (known === '1') show(); return; }
    fetch('/api/config').then(function (r) { return r.ok ? r.json() : null; }).then(function (c) {
      var live = !!(c && c.payments);
      try { sessionStorage.setItem(KEY, live ? '1' : '0'); } catch (e) {}
      if (live) show();
    }).catch(function () {});
  };
  window.hosaPremiumLinks();
})();
