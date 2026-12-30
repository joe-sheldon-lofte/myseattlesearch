/* School map: campus pins + district boundaries (MapLibre, dark Protomaps basemap via assets/js/mss-map.js). */
(function () {
  var el = document.getElementById('school-map-canvas');
  if (!el) return;
  var onlyCode = el.getAttribute('data-district-code') || '';
  var COLORS = { excellent: '#4ADE80', proficient: '#7CC0EC', moderate: '#CBDAE4', attention: '#F4A261' };
  function tier(p) { p = parseFloat(p) || 0; return p < 40 ? 'attention' : p < 55 ? 'moderate' : p < 75 ? 'proficient' : 'excellent'; }
  function slug(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function fail(msg) { el.innerHTML = '<p class="school-map-note">' + msg + '</p>'; }
  function getJSON(url) { return fetch(url).then(function (r) { if (!r.ok) throw new Error(url); return r.json(); }); }

  function extend(b, coords) {
    if (typeof coords[0] === 'number') {
      b[0] = Math.min(b[0], coords[0]); b[1] = Math.min(b[1], coords[1]);
      b[2] = Math.max(b[2], coords[0]); b[3] = Math.max(b[3], coords[1]);
    } else { coords.forEach(function (c) { extend(b, c); }); }
  }

  var loadScript = document.createElement('script');
  loadScript.src = '/assets/js/mss-map.js';
  loadScript.onload = start;
  loadScript.onerror = function () { fail('The map library could not load.'); };
  document.head.appendChild(loadScript);

  function start() {
    Promise.all([getJSON('/data/ospi_school_data.json'), getJSON('/data/school_boundaries.json').catch(function () { return null; })]).then(function (res) {
      var ospi = res[0], bounds = res[1];
      var schools = (ospi.schools || []).filter(function (s) { return s.latitude != null && s.longitude != null && (!onlyCode || s.district_code === onlyCode); });
      var dist = {}; Object.keys(ospi.districts || {}).forEach(function (k) { var d = ospi.districts[k]; dist[d.district_code] = d; });

      var districtFeatures = [];
      var db = bounds && bounds.district_boundaries ? bounds.district_boundaries : {};
      Object.keys(db).forEach(function (code) {
        if (onlyCode && code !== onlyCode) return;
        var b = db[code]; if (!b || !b.geometry) return;
        var d = dist[code] || {};
        districtFeatures.push({ type: 'Feature', geometry: b.geometry, properties: {
          color: COLORS[tier(d.psai_score)], name: b.district_name || d.district_name || '', psai: d.psai_score || ''
        } });
      });
      var schoolFeatures = schools.map(function (s) {
        return { type: 'Feature', geometry: { type: 'Point', coordinates: [parseFloat(s.longitude), parseFloat(s.latitude)] }, properties: {
          color: COLORS[tier(s.psai_score)], name: s.school_name || '', district: s.district_name || '', psai: s.psai_score || '',
          url: '/region/schools/' + slug(s.district_name) + '/#school-' + slug(s.school_name)
        } };
      });

      el.innerHTML = '';
      window.MSSMap.create(el, { center: [-122.2, 47.6], zoom: 9, flavor: 'dark' }).then(function (map) {
        map.on('load', function () {
          map.addSource('districts', { type: 'geojson', data: { type: 'FeatureCollection', features: districtFeatures } });
          map.addSource('schools', { type: 'geojson', data: { type: 'FeatureCollection', features: schoolFeatures } });
          map.addLayer({ id: 'district-fill', type: 'fill', source: 'districts', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': onlyCode ? 0.06 : 0.1 } });
          map.addLayer({ id: 'district-line', type: 'line', source: 'districts', paint: { 'line-color': ['get', 'color'], 'line-width': onlyCode ? 2.5 : 1.25, 'line-opacity': 0.9 } });
          map.addLayer({ id: 'school-dots', type: 'circle', source: 'schools', paint: {
            'circle-radius': onlyCode ? 6 : 4, 'circle-color': ['get', 'color'], 'circle-opacity': 0.95,
            'circle-stroke-color': '#0A1F30', 'circle-stroke-width': 1
          } });

          var hover = new window.maplibregl.Popup({ closeButton: false, closeOnClick: false, className: 'school-map-tip', offset: 10 });
          map.on('mousemove', 'district-fill', function (e) {
            if (map.queryRenderedFeatures(e.point, { layers: ['school-dots'] }).length) { hover.remove(); return; }
            var p = e.features[0].properties;
            map.getCanvas().style.cursor = onlyCode ? '' : 'pointer';
            hover.setLngLat(e.lngLat).setHTML(esc(p.name) + (p.psai ? ' &middot; PSAI ' + esc(p.psai) : '')).addTo(map);
          });
          map.on('mouseleave', 'district-fill', function () { hover.remove(); map.getCanvas().style.cursor = ''; });
          if (!onlyCode) {
            map.on('click', 'district-fill', function (e) {
              if (map.queryRenderedFeatures(e.point, { layers: ['school-dots'] }).length) return;
              var name = e.features[0].properties.name;
              if (name) window.location.href = '/region/schools/' + slug(name) + '/';
            });
          }
          map.on('mouseenter', 'school-dots', function () { hover.remove(); map.getCanvas().style.cursor = 'pointer'; });
          map.on('mouseleave', 'school-dots', function () { map.getCanvas().style.cursor = ''; });
          map.on('click', 'school-dots', function (e) {
            var p = e.features[0].properties;
            new window.maplibregl.Popup({ className: 'school-map-pop', offset: 8 }).setLngLat(e.features[0].geometry.coordinates)
              .setHTML('<strong>' + esc(p.name) + '</strong><br>' + esc(p.district) + '<br>PSAI ' + (p.psai ? esc(p.psai) : 'n/a') +
                '<br><a href="' + esc(p.url) + '">' + (onlyCode ? 'Jump to campus' : 'View district') + ' &rarr;</a>')
              .addTo(map);
          });

          function fit() {
            map.resize();
            var b = [Infinity, Infinity, -Infinity, -Infinity];
            districtFeatures.forEach(function (f) { extend(b, f.geometry.coordinates); });
            schoolFeatures.forEach(function (f) { extend(b, f.geometry.coordinates); });
            if (isFinite(b[0])) map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 24, maxZoom: 13, duration: 0 });
          }
          fit();
          setTimeout(fit, 300);
        });
      }).catch(function () { fail('The map could not start in this browser.'); });
    }).catch(function () { fail('School data could not be loaded.'); });
  }
})();
