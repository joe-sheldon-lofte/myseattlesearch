/* File: assets/js/hero-skyline.js */
/* Sets data-time on the home hero (dawn | day | golden | night) from Seattle sunrise and sunset.
   No network calls. Without JavaScript the hero stays on golden hour.
   Test any state with ?hero=dawn|day|golden|night on the page URL. */
(function () {
  var LAT = 47.6062;
  var LON = -122.3321;
  var TZ = 'America/Los_Angeles';
  var DEG = Math.PI / 180;

  function seattleDateParts(now) {
    var f = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    var p = f.split('-');
    return { y: +p[0], m: +p[1], d: +p[2] };
  }

  // NOAA-style sunrise/sunset. Returns UTC milliseconds.
  function sunTimes(y, m, d) {
    var n = Math.floor((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 0)) / 86400000);
    var g = (2 * Math.PI / 365) * (n - 1);
    var eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    var decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    var cosH = (Math.cos(90.833 * DEG) / (Math.cos(LAT * DEG) * Math.cos(decl))) - Math.tan(LAT * DEG) * Math.tan(decl);
    if (cosH > 1 || cosH < -1) { return null; }
    var ha = Math.acos(cosH) / DEG;
    var riseMin = 720 - 4 * (LON + ha) - eqTime;
    var setMin = 720 - 4 * (LON - ha) - eqTime;
    var midnight = Date.UTC(y, m - 1, d);
    return { rise: midnight + riseMin * 60000, set: midnight + setMin * 60000 };
  }

  function stateFor(now) {
    var dp = seattleDateParts(now);
    var t = sunTimes(dp.y, dp.m, dp.d);
    if (!t) { return 'golden'; }
    var MIN = 60000;
    var ts = now.getTime();
    if (ts >= t.rise - 45 * MIN && ts < t.rise + 60 * MIN) { return 'dawn'; }
    if (ts >= t.rise + 60 * MIN && ts < t.set - 75 * MIN) { return 'day'; }
    if (ts >= t.set - 75 * MIN && ts < t.set + 30 * MIN) { return 'golden'; }
    return 'night';
  }

  var VALID = { dawn: 1, day: 1, golden: 1, night: 1 };
  var override = new URLSearchParams(window.location.search).get('hero');
  var state = VALID[override] ? override : stateFor(new Date());
  var els = document.querySelectorAll('[data-hero-skyline]');
  for (var i = 0; i < els.length; i++) { els[i].setAttribute('data-time', state); }
})();
