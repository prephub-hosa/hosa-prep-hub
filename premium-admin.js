/* The admin page's Premium section: who has it, giving or removing it by
   hand, and uploading the paid questions. The questions are uploaded here
   because the repo is public: the database is their only home online. */
(function (global) {
  'use strict';
  var SEASON_END = Date.parse('2027-08-01T07:00:00Z');   // same as worker/premium.json
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function db(p) { return firebase.database().ref(p); }
  function val(p) { return db(p).get().then(function (s) { return s.val() || {}; }); }

  /** Problems with a question file, or [] when it is safe to publish. */
  function problems(pack) {
    if (!pack || pack.kind !== 'hosa-question-pack' || !pack.bank) return ['This is not a question file.'];
    var out = [];
    Object.keys(pack.bank).forEach(function (slug) {
      if (!/^[a-z0-9-]+$/.test(slug)) out.push('Bad event name: ' + slug);
      Object.keys(pack.bank[slug]).forEach(function (id) {
        var q = pack.bank[slug][id];
        if (!q.q || !q.c || !q.w || !Array.isArray(q.o) || q.o.length !== 4 || new Set(q.o).size !== 4) out.push(slug + ' / ' + id + ' is incomplete');
      });
    });
    return out;
  }

  function mount(host, countEl) {
    function load(msg) {
      return Promise.all([val('premium'), val('users'), val('bank-index')]).then(function (r) {
        var prem = r[0], users = r[1], index = r[2], now = Date.now();
        var ids = Object.keys(prem).sort(function (a, b) { return (prem[b].paidAt || 0) - (prem[a].paidAt || 0); });
        var sales = ids.filter(function (u) { return prem[u].source === 'stripe'; });
        var cents = sales.reduce(function (n, u) { return n + (prem[u].amount || 0); }, 0);
        if (countEl) countEl.textContent = ids.filter(function (u) { return prem[u].until > now; }).length;
        var label = { stripe: 'Paid', 'stripe-test': 'Test payment', admin: 'Given by you', refunded: 'Refunded', removed: 'Removed by you' };
        var h = '<p style="font-size:13px;color:#666">' + sales.length + ' paid, $' + (cents / 100).toFixed(2) + ' before Stripe fees. Refunds are made in Stripe, and Premium turns off by itself.</p>';
        h += ids.length ? '<div class="tbl-scroll"><table><thead><tr><th>Account</th><th>Status</th><th>Date</th><th></th></tr></thead><tbody>' + ids.map(function (u) {
          var p = prem[u], on = p.until > now, who = users[u] || {};
          return '<tr><td>' + esc(who.email || u) + '</td><td>' + esc(label[p.source] || p.source) + (on ? '' : ' (off)') + '</td><td>' + (p.paidAt ? new Date(p.paidAt).toLocaleDateString() : '—') + '</td><td>'
            + (on ? '<button type="button" class="row-btn" data-off="' + esc(u) + '">Remove</button>' : '') + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<p class="empty">Nobody has Premium yet.</p>';
        h += '<p style="margin-top:16px"><label for="pa-email">Give Premium to an account for free</label><br><input id="pa-email" type="email" placeholder="student@school.org" style="padding:7px;min-width:240px"> <button type="button" id="pa-give">Give Premium</button></p>';
        var ev = Object.keys(index);
        h += '<p style="margin-top:16px"><label for="pa-file">Upload premium questions</label><br><input id="pa-file" type="file" accept=".json,application/json"></p>'
          + '<p style="font-size:13px;color:#666">' + (ev.length ? 'Live now: ' + ev.map(function (s) { return esc(s) + ' (' + index[s] + ')'; }).join(', ') : 'No questions uploaded yet. Premium can’t be sold until there are.') + '</p>'
          + '<p id="pa-msg" role="status" style="font-size:14px;font-weight:600">' + esc(msg || '') + '</p>';
        host.innerHTML = h;
        var say = function (t) { host.querySelector('#pa-msg').textContent = t; };
        var fail = function (e) { say('Could not save: ' + (e && e.message)); };
        host.querySelectorAll('[data-off]').forEach(function (b) {
          b.addEventListener('click', function () {
            var u = b.getAttribute('data-off');
            if (!confirm('Turn off Premium for ' + ((users[u] || {}).email || u) + '? This does not refund them.')) return;
            db('premium/' + u).update({ until: 0, source: 'removed' }).then(function () { load('Premium removed.'); }, fail);
          });
        });
        host.querySelector('#pa-give').addEventListener('click', function () {
          var want = host.querySelector('#pa-email').value.trim().toLowerCase();
          var u = want && Object.keys(users).filter(function (k) { return String((users[k] || {}).email || '').toLowerCase() === want; })[0];
          if (!u) { say('No account with that email. They need to sign up first.'); return; }
          if (prem[u] && prem[u].until > now) { say('That account already has Premium.'); return; }
          db('premium/' + u).set({ until: SEASON_END, source: 'admin', paidAt: Date.now() }).then(function () { load('Premium given to ' + want + '.'); }, fail);
        });
        host.querySelector('#pa-file').addEventListener('change', function () {
          var f = this.files[0]; if (!f) return;
          f.text().then(function (t) {
            var pack; try { pack = JSON.parse(t); } catch (e) { say('That file is not readable.'); return; }
            var bad = problems(pack);
            if (bad.length) { say(bad.slice(0, 3).join('. ')); return; }
            var up = {}, n = 0;
            Object.keys(pack.bank).forEach(function (s) { var c = Object.keys(pack.bank[s]).length; up['bank/' + s] = pack.bank[s]; up['bank-index/' + s] = c; n += c; });
            if (!confirm('Publish ' + n + ' questions for ' + Object.keys(pack.bank).length + ' events? This replaces what those events have now.')) return;
            return firebase.database().ref().update(up).then(function () { load(n + ' questions published.'); });
          }).catch(fail);
        });
      }).catch(function () {
        host.innerHTML = '<p class="empty">Could not load Premium. Publish the latest firebase/database.rules.json first.</p>';
      });
    }
    load();
  }
  global.HosaPremiumAdmin = { mount: mount, problems: problems };
})(window);
