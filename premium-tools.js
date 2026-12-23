/* Premium's two study tools that are not exams: Listen, which reads an
   event's terms aloud, and the printable study guide. premium.js draws the
   page around them and passes in what they need:
   { esc, on, deck, nameOf, picker, body, mastered, hush } */
(function (global) {
  'use strict';

  function topics(d) {
    var seen = [];
    d.terms.forEach(function (t) { if (seen.indexOf(t.category) === -1) seen.push(t.category); });
    return seen;
  }

  /* ── Listen ─────────────────────────────────────────────────────── */
  function listen(X, slug) {
    var synth = global.speechSynthesis, esc = X.esc;
    if (!synth || !global.SpeechSynthesisUtterance) {
      X.body('<div class="note">This browser can’t read aloud. Try Chrome, Safari or Edge.</div>');
      return;
    }
    X.body('<div class="note">Loading the terms…</div>');
    X.deck(slug).then(function (d) {
      var list = [], at = 0, playing = false, turn = 0, lock = null, wait = null;
      X.body('<div class="band player"><div class="hint" id="l-pos"></div><div class="now" id="l-term"></div><p class="mean" id="l-mean"></p>'
        + '<div class="row"><button class="btn glass small" id="l-back">Back</button><button class="btn gold" id="l-play">Play</button><button class="btn glass small" id="l-next">Next</button></div></div>'
        + '<div class="card" style="margin-top:16px"><div class="row"><div class="fg" style="margin:0"><label class="lbl" for="l-topic">Topic</label><select class="inp" id="l-topic"><option value="">All topics</option>'
        + topics(d).map(function (c) { return '<option value="' + esc(c) + '">' + esc(d.label(c)) + '</option>'; }).join('') + '</select></div>'
        + '<div class="fg" style="margin:0"><label class="lbl" for="l-rate">Speed</label><select class="inp" id="l-rate"><option value="0.8">Slow</option><option value="1" selected>Normal</option><option value="1.25">Fast</option></select></div>'
        + '<div class="fg" style="margin:0"><label class="lbl" for="l-gap">Time to answer</label><select class="inp" id="l-gap"><option value="1000">1 second</option><option value="3000" selected>3 seconds</option><option value="6000">6 seconds</option></select></div></div>'
        + '<p class="hint">You hear the term, get time to say the meaning, then hear the answer. Keep this page open, because most phones stop the audio when the screen locks.</p></div>');
      var $ = function (id) { return document.getElementById(id); };

      function fill() {
        var c = $('l-topic').value;
        list = d.terms.filter(function (t) { return !c || t.category === c; });
        for (var i = list.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = list[i]; list[i] = list[j]; list[j] = t; }
        at = 0;
      }
      function show(answer) {
        $('l-pos').textContent = (at + 1) + ' of ' + list.length;
        $('l-term').textContent = list[at].term;
        $('l-mean').textContent = answer ? list[at].meaning : playing ? 'Say it out loud…' : '';
        $('l-play').textContent = playing ? 'Pause' : 'Play';
      }
      function say(text, then) {
        var u = new SpeechSynthesisUtterance(text), mine = turn;
        u.lang = 'en-US'; u.rate = +$('l-rate').value;
        u.onend = function () { if (mine === turn && playing) then(); };
        synth.speak(u);
      }
      // Each step checks that it is still the current one, so Next, Pause and
      // leaving the page all cut in cleanly.
      function step() {
        turn++; clearTimeout(wait); synth.cancel();
        if (!playing) { show(true); return; }
        show(false);
        say(list[at].term, function () {
          wait = setTimeout(function () {
            show(true);
            say(list[at].meaning, function () { wait = setTimeout(function () { at = (at + 1) % list.length; step(); }, 900); });
          }, +$('l-gap').value);
        });
      }
      function play(on) {
        playing = on; step();
        if (on && navigator.wakeLock) navigator.wakeLock.request('screen').then(function (l) { if (playing) lock = l; else l.release(); }, function () {});
        else if (lock) { lock.release(); lock = null; }
      }
      X.hush(function () { playing = false; turn++; clearTimeout(wait); synth.cancel(); if (lock) lock.release(); });
      X.on('#l-play', 'click', function () { play(!playing); });
      X.on('#l-next', 'click', function () { at = (at + 1) % list.length; step(); });
      X.on('#l-back', 'click', function () { at = (at + list.length - 1) % list.length; step(); });
      X.on('#l-topic', 'change', function () { fill(); step(); });
      fill(); show(true); $('l-mean').textContent = 'Press Play, then study hands-free.';
    }).catch(function () { X.body('<div class="note">Couldn’t load the terms. Check your connection and try again.</div>'); });
  }

  /* ── Study guide ────────────────────────────────────────────────── */
  function guide(X, slug) {
    var esc = X.esc;
    X.body('<div class="note">Building your guide…</div>');
    Promise.all([X.deck(slug), X.mastered(slug)]).then(function (r) {
      var d = r[0], known = r[1];
      function draw(left) {
        var n = 0, html = topics(d).map(function (c) {
          var ts = d.terms.filter(function (t) { return t.category === c && !(left && known[t.term]); });
          n += ts.length;
          return ts.length ? '<section><h3>' + esc(d.label(c)) + '</h3>' + ts.map(function (t) {
            return '<div><strong>' + esc(t.term) + '</strong>: ' + esc(t.meaning) + '</div>'; }).join('') + '</section>' : '';
        }).join('');
        document.getElementById('g-n').textContent = n + ' terms';
        document.getElementById('g-sheet').innerHTML = html || '<p>You’ve mastered every term in this event.</p>';
      }
      X.body('<div class="card noprint row" style="margin-bottom:26px"><div class="seg" role="radiogroup" aria-label="Which terms">'
        + '<label><input type="radio" name="g" value="" checked><span>Every term</span></label><label><input type="radio" name="g" value="1"><span>Only what I haven’t mastered</span></label></div>'
        + '<button class="btn small" id="g-print" style="margin-left:auto">Print or save as PDF</button></div>'
        + '<h2 style="margin-top:0">' + esc(X.nameOf(slug)) + ' study guide</h2><p class="sub" id="g-n"></p><div class="sheet" id="g-sheet"></div>');
      draw(false);
      X.on('input[name=g]', 'change', function () { draw(!!this.value); });
      X.on('#g-print', 'click', function () { window.print(); });
    }).catch(function () { X.body('<div class="note">Couldn’t build the guide. Check your connection and try again.</div>'); });
  }

  global.HosaPremiumTools = { listen: listen, guide: guide };
})(window);
