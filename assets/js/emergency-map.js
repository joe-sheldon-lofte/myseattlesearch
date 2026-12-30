/* File: assets/js/emergency-map.js
   Hazard & outage radar for the neighborhood and region emergency-safety pages.
   MapLibre + PMTiles (dark) via assets/js/mss-map.js, which must load first.
   Reads #emergencyAlertsPayload (neighborhood) or #regionalEmergencyPayload (region),
   plus optional #boundaryPayload (city outline). Config comes from data attributes on #emergencyMapNode:
   data-lat, data-lng, data-zoom, data-fit-max, data-fit-pad, data-frame-always. */
(function () {
  'use strict';

  var STYLE = {
    school:  { color: '#D97706', fill: '#F59E0B', opacity: 0.16 },
    weather: { color: '#7C3AED', fill: '#7C3AED', opacity: 0.15 },
    power:   { color: '#0284C7', fill: '#0284C7', opacity: 0.22 }
  };
  var KEYS = ['school', 'weather', 'power', 'earthquake', 'wildfire'];
  var ICONS = {
    school: '<svg width="16" height="16" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M4 14 L16 8 L28 14 Z"/><rect x="6" y="14" width="20" height="14" rx="1"/></svg>',
    power: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></svg>',
    earthquake: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M2 12h5l2-5 3 10 3-10 2 5h5"/></svg>',
    wildfire: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2c-.5 2.5-3 5-3 8 0 3.3 2.7 6 6 6s6-2.7 6-6c0-2-1-3.5-2-4.5.5 1.5 0 3.5-1.5 4.5-.5-2-2-3.5-2.5-5.5-.5 1-1 2-1 3-1.5-1-2-3.5-2-5.5z"/></svg>'
  };

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function readJson(id) {
    var el = document.getElementById(id);
    if (!el) return null;
    try { return JSON.parse(el.textContent); } catch (e) { return null; }
  }
  function num(v, d) { var n = parseFloat(v); return isNaN(n) ? d : n; }

  /* Flatten a Geometry, Feature or FeatureCollection into a list of plain geometries. */
  function geometries(g) {
    if (!g) return [];
    if (g.type === 'Feature') return geometries(g.geometry);
    if (g.type === 'FeatureCollection') return [].concat.apply([], (g.features || []).map(geometries));
    if (g.type === 'GeometryCollection') return [].concat.apply([], (g.geometries || []).map(geometries));
    return g.coordinates ? [g] : [];
  }
  function walk(coords, fn) {
    if (typeof coords[0] === 'number') { fn(coords); return; }
    coords.forEach(function (c) { walk(c, fn); });
  }

  /* PulsePoint refresh buttons (neighborhood page) */
  function wirePulsePoint() {
    document.querySelectorAll('[data-pulsepoint-reset]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var frame = document.getElementById(btn.getAttribute('data-pulsepoint-reset'));
        if (!frame) return;
        var src = frame.src;
        frame.src = 'about:blank';
        setTimeout(function () { frame.src = src; }, 60);
      });
    });
  }

  function init() {
    wirePulsePoint();
    var mapEl = document.getElementById('emergencyMapNode');
    if (!mapEl || !window.MSSMap) return;

    var lat = num(mapEl.getAttribute('data-lat'), 47.6062);
    var lng = num(mapEl.getAttribute('data-lng'), -122.3321);
    var zoom = num(mapEl.getAttribute('data-zoom'), 11);
    var fitMax = num(mapEl.getAttribute('data-fit-max'), 12);
    var fitPad = num(mapEl.getAttribute('data-fit-pad'), 28);

    var alerts = readJson('emergencyAlertsPayload') || readJson('regionalEmergencyPayload') || {};
    var boundary = readJson('boundaryPayload');
    function list(k) { return Array.isArray(alerts[k]) ? alerts[k] : []; }

    window.MSSMap.create(mapEl, { center: [lng, lat], zoom: zoom, flavor: 'dark' }).then(function (map) {
      map.on('load', function () { build(map); });
    });

    function build(map) {
      var gl = window.maplibregl;
      var bounds = new gl.LngLatBounds();
      var framed = false;
      function extendPoint(lo, la) { bounds.extend([lo, la]); framed = true; }
      function extendGeom(g) { walk(g.coordinates, function (c) { extendPoint(c[0], c[1]); }); }

      /* Neighborhood page: always frame the city center and its outline */
      if (mapEl.hasAttribute('data-frame-always')) extendPoint(lng, lat);

      /* City outline (neighborhood page only) */
      if (boundary) {
        var bf = geometries(boundary).map(function (g) { return { type: 'Feature', properties: {}, geometry: g }; });
        if (bf.length) {
          map.addSource('city-boundary', { type: 'geojson', data: { type: 'FeatureCollection', features: bf } });
          map.addLayer({ id: 'city-boundary-fill', type: 'fill', source: 'city-boundary', paint: { 'fill-color': '#7CC0EC', 'fill-opacity': 0.06 } });
          map.addLayer({ id: 'city-boundary-line', type: 'line', source: 'city-boundary', paint: { 'line-color': '#7CC0EC', 'line-width': 2.5 } });
          bf.forEach(function (f) { walk(f.geometry.coordinates, function (c) { bounds.extend([c[0], c[1]]); }); });
        }
      }

      var polys = { school: [], weather: [], power: [] };
      var markers = { school: [], power: [], earthquake: [], wildfire: [] };

      function addPoly(key, geom, html) {
        geometries(geom).forEach(function (g) {
          polys[key].push({ type: 'Feature', properties: { html: html }, geometry: g });
          extendGeom(g);
        });
      }
      function addPin(key, lo, la, html) {
        var el = document.createElement('div');
        el.className = 'emergency-marker-divicon';
        el.innerHTML = '<div class="emergency-map-pin pin-' + key + '">' + ICONS[key] + '</div>';
        var m = new gl.Marker({ element: el }).setLngLat([lo, la]).setPopup(new gl.Popup({ offset: 18 }).setHTML(html));
        markers[key].push(m);
        extendPoint(lo, la);
      }

      /* School closures */
      var schools = list('school_reports');
      schools.forEach(function (r) {
        var html = '<strong>' + esc(r.school_name || r.org_name) + '</strong><br>' + esc(r.detail);
        if (r.scope === 'school' && r.latitude && r.longitude) addPin('school', +r.longitude, +r.latitude, html);
        else if (r.geometry) addPoly('school', r.geometry, '<strong>' + esc(r.org_name) + '</strong><br>' + esc(r.detail));
      });

      /* Severe weather */
      var weather = list('weather_alerts');
      weather.forEach(function (w) {
        if (w.geometry) addPoly('weather', w.geometry, '<strong>' + esc(w.event) + '</strong><br>' + esc(w.headline));
      });

      /* Power outages: pin under 10 customers, polygon at 10 or more */
      var power = list('power_incidents');
      power.forEach(function (p) {
        var cust = Number(p.customers_affected || 0);
        var html = '<strong>' + esc(p.provider) + ' (' + esc(cust) + ' Customers)</strong><br>Cause: ' + esc(p.cause || 'Investigating');
        if (cust >= 10 && p.geometry) addPoly('power', p.geometry, html);
        else if (p.latitude && p.longitude) addPin('power', +p.longitude, +p.latitude, html);
      });

      /* Earthquakes */
      var quakes = list('earthquakes');
      quakes.forEach(function (q) {
        if (!q.latitude || !q.longitude) return;
        addPin('earthquake', +q.longitude, +q.latitude,
          '<strong>M' + esc(q.magnitude) + ' Earthquake</strong><br>' + esc(q.place) + '<br>' + esc(q.distance_miles) + ' mi away');
      });

      /* Wildfires */
      var fires = list('wildfires');
      fires.forEach(function (f) {
        if (!f.latitude || !f.longitude) return;
        addPin('wildfire', +f.longitude, +f.latitude,
          '<strong>' + esc(f.name) + '</strong><br>' + esc(f.acres) + ' acres &bull; ' + esc(f.distance_miles) + ' mi away');
      });

      /* Polygon layers */
      var popup = new gl.Popup({ closeButton: true, maxWidth: '260px' });
      Object.keys(polys).forEach(function (key) {
        var s = STYLE[key];
        map.addSource('hz-' + key, { type: 'geojson', data: { type: 'FeatureCollection', features: polys[key] } });
        map.addLayer({ id: 'hz-' + key + '-fill', type: 'fill', source: 'hz-' + key, paint: { 'fill-color': s.fill, 'fill-opacity': s.opacity } });
        map.addLayer({ id: 'hz-' + key + '-line', type: 'line', source: 'hz-' + key, paint: { 'line-color': s.color, 'line-width': 2 } });
        map.on('click', 'hz-' + key + '-fill', function (e) {
          popup.setLngLat(e.lngLat).setHTML(e.features[0].properties.html).addTo(map);
        });
        map.on('mouseenter', 'hz-' + key + '-fill', function () { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', 'hz-' + key + '-fill', function () { map.getCanvas().style.cursor = ''; });
      });

      /* Toggles: only layers with active alerts start on */
      var active = {
        school: schools.length > 0, weather: weather.length > 0, power: power.length > 0,
        earthquake: quakes.length > 0, wildfire: fires.length > 0
      };
      function apply(key) {
        if (polys[key]) {
          ['fill', 'line'].forEach(function (part) {
            map.setLayoutProperty('hz-' + key + '-' + part, 'visibility', active[key] ? 'visible' : 'none');
          });
        }
        (markers[key] || []).forEach(function (m) { if (active[key]) m.addTo(map); else m.remove(); });
      }
      KEYS.forEach(apply);

      document.querySelectorAll('[data-hazard-toggle]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var key = btn.getAttribute('data-hazard-toggle');
          if (!(key in active)) return;
          active[key] = !active[key];
          btn.classList.toggle('is-active', active[key]);
          btn.setAttribute('aria-pressed', active[key] ? 'true' : 'false');
          apply(key);
        });
      });

      /* Frame the city plus any alerts outside it */
      if (framed && !bounds.isEmpty()) {
        map.fitBounds(bounds, { padding: fitPad, maxZoom: fitMax, duration: 0 });
      }
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
