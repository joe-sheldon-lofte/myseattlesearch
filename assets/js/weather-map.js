/* File: assets/js/weather-map.js
   Live weather map for the neighborhood weather page.
   MapLibre + PMTiles (dark) via assets/js/mss-map.js, which must load first.
   Layers: NOAA radar loop (10 frames), GOES cloud cover, 1-hour rainfall, surface wind, NWS alerts.
   Config comes from data attributes on #weatherMapNode: data-lat, data-lng, data-city. */
(function () {
  'use strict';

  var IEM = 'https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/';
  var RADAR = 'https://nowcoast.noaa.gov/geoserver/observations/weather_radar/ows';
  var WIND_URL = 'https://services9.arcgis.com/RHVPKKiFTONKtxq3/arcgis/rest/services/NOAA_METAR_current_wind_speed_direction_v1/FeatureServer/0/query?where=WIND_SPEED+IS+NOT+NULL&geometry=-123.5,46.8,-121.0,48.6&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=STATION_NAME,WIND_SPEED,WIND_DIRECT,WIND_GUST,TEMP&f=geojson';

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function radarTiles(iso) {
    return RADAR + '?service=WMS&version=1.3.0&request=GetMap&layers=conus_base_reflectivity_mosaic&styles=&format=image%2Fpng&transparent=true' +
      '&crs=EPSG:3857&width=256&height=256&bbox={bbox-epsg-3857}&time=' + encodeURIComponent(iso);
  }

  function init() {
    var mapEl = document.getElementById('weatherMapNode');
    if (!mapEl || !window.MSSMap) return;

    var lat = parseFloat(mapEl.getAttribute('data-lat')) || 47.6062;
    var lng = parseFloat(mapEl.getAttribute('data-lng')) || -122.3321;
    var cityName = mapEl.getAttribute('data-city') || 'Seattle';

    window.MSSMap.create(mapEl, { center: [lng, lat], zoom: 9, flavor: 'dark' }).then(function (map) {
      map.on('load', function () { build(map); });
    });

    function build(map) {
      var gl = window.maplibregl;

      /* Keep place names and road labels above the weather rasters */
      var firstSymbol = null;
      map.getStyle().layers.some(function (l) { if (l.type === 'symbol') { firstSymbol = l.id; return true; } return false; });

      /* City anchor pin */
      var pin = document.createElement('div');
      pin.className = 'city-anchor-pin';
      var dot = document.createElement('span'); dot.className = 'city-anchor-dot';
      var name = document.createElement('span'); name.textContent = cityName;
      pin.appendChild(dot); pin.appendChild(name);
      new gl.Marker({ element: pin }).setLngLat([lng, lat]).addTo(map);

      /* Radar loop: ten 5-minute frames, only the current one is visible */
      var latestAnchor = new Date(Math.floor((Date.now() - 5 * 60000) / (5 * 60000)) * (5 * 60000));
      var frameLabels = [];
      var radarIds = [];
      for (var i = 9; i >= 0; i--) {
        var frameDate = new Date(latestAnchor.getTime() - i * 5 * 60000);
        var iso = frameDate.toISOString().slice(0, 16) + ':00Z';
        frameLabels.push(i === 0 ? 'LIVE' : frameDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
        var id = 'radar-' + radarIds.length;
        map.addSource(id, { type: 'raster', tiles: [radarTiles(iso)], tileSize: 256, maxzoom: 10 });
        map.addLayer({ id: id, type: 'raster', source: id, paint: { 'raster-opacity': 0, 'raster-fade-duration': 0 } }, firstSymbol);
        radarIds.push(id);
      }

      /* Cloud cover and 1-hour rainfall (Iowa Environmental Mesonet tile cache) */
      map.addSource('clouds', { type: 'raster', tiles: [IEM + 'goes-ir-4km-900913/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 12 });
      map.addLayer({ id: 'clouds', type: 'raster', source: 'clouds', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.48 } }, firstSymbol);
      map.addSource('precip', { type: 'raster', tiles: [IEM + 'q2-n1p-900913/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 14 });
      map.addLayer({ id: 'precip', type: 'raster', source: 'precip', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.62 } }, firstSymbol);

      /* NWS alerts */
      map.addSource('nws-alerts', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      var sevColor = ['match', ['get', 'severity'], 'Severe', '#D9232A', 'Extreme', '#D9232A', 'Moderate', '#D97706', '#7CC0EC'];
      map.addLayer({ id: 'nws-alerts-fill', type: 'fill', source: 'nws-alerts', layout: { visibility: 'none' }, paint: { 'fill-color': sevColor, 'fill-opacity': 0.16 } });
      map.addLayer({ id: 'nws-alerts-line', type: 'line', source: 'nws-alerts', layout: { visibility: 'none' }, paint: { 'line-color': sevColor, 'line-width': 2 } });
      var alertPopup = new gl.Popup({ maxWidth: '280px' });
      map.on('click', 'nws-alerts-fill', function (e) {
        var p = e.features[0].properties || {};
        alertPopup.setLngLat(e.lngLat).setHTML('<strong>' + esc(p.event || 'Weather Advisory') + '</strong><br>' + esc(p.headline || '')).addTo(map);
      });

      var layerState = { radar: true, clouds: false, precip: false, wind: false, alerts: false };
      var currentFrame = 9;
      var isPlaying = false;
      var loopTimer = null;

      var windMarkers = [];
      var windLoaded = false;
      var alertsChecked = false;
      var hasLocalAlerts = false;
      var alertsEmptyPill = document.getElementById('weatherAlertsEmptyPill');

      var ticks = document.querySelectorAll('#weatherTimelineTrack .timeline-tick');
      var badge = document.getElementById('weatherTimestampBadge');
      var playBtn = document.getElementById('weatherLoopBtn');
      var timelineTrack = document.getElementById('weatherTimelineTrack');

      function renderFrame(idx) {
        currentFrame = idx;
        radarIds.forEach(function (id, k) {
          map.setPaintProperty(id, 'raster-opacity', layerState.radar && k === idx ? 0.72 : 0);
        });
        ticks.forEach(function (t, k) { t.classList.toggle('is-active', k === idx); });
        if (timelineTrack) timelineTrack.setAttribute('aria-valuenow', String(idx));
        if (badge && frameLabels[idx]) badge.textContent = frameLabels[idx];
      }

      function setVisible(ids, on) {
        [].concat(ids).forEach(function (id) { map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); });
      }

      function showWind(on) {
        windMarkers.forEach(function (m) { if (on) m.addTo(map); else m.remove(); });
      }

      function loadSurfaceWindOnce() {
        if (windLoaded) return;
        windLoaded = true;
        fetch(WIND_URL)
          .then(function (res) { return res.json(); })
          .then(function (data) {
            if (!data || !Array.isArray(data.features)) return;
            data.features.forEach(function (feat) {
              if (!feat.geometry || !feat.geometry.coordinates) return;
              var c = feat.geometry.coordinates;
              var p = feat.properties || {};
              var spd = Math.round(Number(p.WIND_SPEED) || 0);
              var flowRot = ((Number(p.WIND_DIRECT) || 0) + 180) % 360;
              var el = document.createElement('div');
              el.className = 'wind-station-marker';
              el.innerHTML = '<svg class="wind-arrow-svg" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><g transform="rotate(' + flowRot + ' 8 8)"><path d="M8 2 L12 8 H9.5 V14 H6.5 V8 H4 Z" fill="currentColor"/></g></svg><span>' + spd + ' mph</span>';
              var gust = p.WIND_GUST ? ' (Gusts ' + Math.round(p.WIND_GUST) + ' mph)' : '';
              var popup = new gl.Popup({ offset: 14 }).setHTML('<strong>' + esc(p.STATION_NAME || 'Weather Station') + '</strong><br>Wind: ' + spd + ' mph' + esc(gust));
              windMarkers.push(new gl.Marker({ element: el }).setLngLat([c[0], c[1]]).setPopup(popup));
            });
            if (layerState.wind) showWind(true);
          })
          .catch(function () {});
      }

      function syncAlertsBadge() {
        if (!alertsEmptyPill) return;
        alertsEmptyPill.classList.toggle('is-hidden', !(layerState.alerts && alertsChecked && !hasLocalAlerts));
      }

      function loadPointAlertsOnce() {
        if (alertsChecked) { syncAlertsBadge(); return; }
        fetch('https://api.weather.gov/alerts/active?point=' + lat.toFixed(4) + ',' + lng.toFixed(4))
          .then(function (res) { return res.json(); })
          .then(function (data) {
            alertsChecked = true;
            var feats = (data && Array.isArray(data.features)) ? data.features : [];
            hasLocalAlerts = feats.length > 0;
            map.getSource('nws-alerts').setData({ type: 'FeatureCollection', features: feats.filter(function (f) { return f.geometry; }) });
            syncAlertsBadge();
          })
          .catch(function () {
            alertsChecked = true;
            hasLocalAlerts = false;
            syncAlertsBadge();
          });
      }

      document.querySelectorAll('[data-weather-layer]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var key = btn.getAttribute('data-weather-layer');
          if (!(key in layerState)) return;
          layerState[key] = !layerState[key];
          btn.classList.toggle('is-active', layerState[key]);
          btn.setAttribute('aria-pressed', layerState[key] ? 'true' : 'false');

          if (key === 'radar') renderFrame(currentFrame);
          if (key === 'clouds') setVisible('clouds', layerState.clouds);
          if (key === 'precip') setVisible('precip', layerState.precip);
          if (key === 'wind') {
            if (layerState.wind) loadSurfaceWindOnce();
            showWind(layerState.wind);
          }
          if (key === 'alerts') {
            setVisible(['nws-alerts-fill', 'nws-alerts-line'], layerState.alerts);
            if (layerState.alerts) loadPointAlertsOnce(); else syncAlertsBadge();
          }
        });
      });

      ticks.forEach(function (tick) {
        tick.addEventListener('click', function () {
          renderFrame(Math.min(parseInt(tick.getAttribute('data-frame'), 10), radarIds.length - 1));
        });
      });

      if (playBtn) {
        playBtn.addEventListener('click', function () {
          isPlaying = !isPlaying;
          playBtn.setAttribute('aria-pressed', isPlaying ? 'true' : 'false');
          playBtn.innerHTML = isPlaying
            ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>'
            : '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>';
          if (isPlaying) {
            loopTimer = setInterval(function () { renderFrame((currentFrame + 1) % radarIds.length); }, 700);
          } else {
            clearInterval(loopTimer);
          }
        });
      }

      renderFrame(9);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
