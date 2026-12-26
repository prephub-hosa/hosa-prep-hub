/* Google Analytics, on every page.

   Not loaded for visitors in Europe and the UK, where it needs a yes first,
   or for anyone whose browser asks not to be tracked. That is why the site
   has no cookie pop-up. gtag() always exists, so calls to it are safe.
   legal.html#cookies describes this; keep the two in step. */
window.dataLayer = window.dataLayer || [];
function gtag() { dataLayer.push(arguments); }
(function () {
  var zone = '';
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
  // No time zone means we can't tell, so treat it as Europe.
  var europe = !zone || /^(Europe|Arctic)\/|^Atlantic\/(Azores|Canary|Faeroe|Faroe|Madeira|Reykjavik|Jan_Mayen)$|^Asia\/(Nicosia|Famagusta)$|^Africa\/Ceuta$|^(CET|MET|EET|WET|GB|Eire|Iceland|Portugal|Poland)/.test(zone);
  var asked = navigator.globalPrivacyControl === true || navigator.doNotTrack === '1' || window.doNotTrack === '1';
  if (europe || asked) return;
  gtag('js', new Date());
  // Many visitors are teenagers: no ad features.
  gtag('config', 'G-S4BPXCT41X', { allow_google_signals: false, allow_ad_personalization_signals: false });
  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtag/js?id=G-S4BPXCT41X';
  document.head.appendChild(s);
})();
