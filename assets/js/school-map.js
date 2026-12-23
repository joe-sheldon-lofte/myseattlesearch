/* School map: campus pins + district boundaries (Leaflet, dark basemap). */
(function () {
  var el = document.getElementById('school-map-canvas');
  if (!el) return;
  var onlyCode = el.getAttribute('data-district-code') || '';
  var COLORS = { excellent: '#4ADE80', proficient: '#7CC0EC', moderate: '#CBDAE4', attention: '#F4A261' };
  function tier(p) { p = parseFloat(p) || 0; return p < 40 ? 'attention' : p < 55 ? 'moderate' : p < 75 ? 'proficient' : 'excellent'; }
  function slug(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function fail(msg) { el.innerHTML = '<p class="school-map-note">' + msg + '</p>'; }

  function loadLeaflet(cb) {
    if (window.L) return cb();
    if (!document.querySelector('link[href*="leaflet.css"]')) {
      var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(l);
    }
    var s = document.createElement('script'); s.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    s.onload = cb; s.onerror = function () { fail('The map library could not load.'); };
    document.head.appendChild(s);
  }
  function getJSON(url) { return fetch(url).then(function (r) { if (!r.ok) throw new Error(url); return r.json(); }); }

  loadLeaflet(function () {
    Promise.all([getJSON('/data/ospi_school_data.json'), getJSON('/data/school_boundaries.json').catch(function () { return null; })]).then(function (res) {
      var ospi = res[0], bounds = res[1];
      var schools = (ospi.schools || []).filter(function (s) { return s.latitude != null && s.longitude != null && (!onlyCode || s.district_code === onlyCode); });
      el.innerHTML = '';
      var map = L.map(el, { scrollWheelZoom: false, preferCanvas: true }).setView([47.6, -122.2], 9);
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', { attribution: 'Tiles &copy; Esri', maxZoom: 16 }).addTo(map);
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16 }).addTo(map);

      var group = L.featureGroup().addTo(map);
      var dist = {}; (Object.keys(ospi.districts || {})).forEach(function (k) { var d = ospi.districts[k]; dist[d.district_code] = d; });

      var db = bounds && bounds.district_boundaries ? bounds.district_boundaries : {};
      Object.keys(db).forEach(function (code) {
        if (onlyCode && code !== onlyCode) return;
        var b = db[code]; if (!b || !b.geometry) return;
        var d = dist[code] || {}; var c = COLORS[tier(d.psai_score)];
        var layer = L.geoJSON({ type: 'Feature', geometry: b.geometry, properties: {} }, { style: { color: c, weight: onlyCode ? 2.5 : 1.25, opacity: 0.9, fillColor: c, fillOpacity: onlyCode ? 0.06 : 0.1 } }).addTo(group);
        var name = b.district_name || d.district_name || '';
        layer.bindTooltip(esc(name) + (d.psai_score ? ' &middot; PSAI ' + esc(d.psai_score) : ''), { sticky: true });
        if (!onlyCode && name) layer.on('click', function () { window.location.href = '/region/schools/' + slug(name) + '/'; });
      });

      schools.forEach(function (s) {
        var c = COLORS[tier(s.psai_score)];
        var url = '/region/schools/' + slug(s.district_name) + '/#school-' + slug(s.school_name);
        var m = L.circleMarker([s.latitude, s.longitude], { radius: onlyCode ? 6 : 4, color: '#0A1F30', weight: 1, fillColor: c, fillOpacity: 0.95 });
        m.bindPopup('<strong>' + esc(s.school_name) + '</strong><br>' + esc(s.district_name) + '<br>PSAI ' + (s.psai_score ? esc(s.psai_score) : 'n/a') + '<br><a href="' + url + '">' + (onlyCode ? 'Jump to campus' : 'View district') + ' &rarr;</a>');
        m.addTo(group);
      });

      function fit() { map.invalidateSize(); var gb = group.getBounds(); if (gb.isValid()) map.fitBounds(gb, { padding: [24, 24], maxZoom: 13 }); }
      fit();
      setTimeout(fit, 300);
    }).catch(function () { fail('School data could not be loaded.'); });
  });
})();
