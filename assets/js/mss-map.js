/* File: assets/js/mss-map.js
   Shared map loader for MySeattleSearch (MapLibre + PMTiles on R2).
   Usage: MSSMap.create(element, { center: [lng, lat], zoom: 9, flavor: 'dark' }).then(function (map) { ... });
   Tiles live in the myseattlesearch-assets bucket under /pmtiles/. */
(function () {
  var TILE_BASE = 'https://assets.myseattlesearch.com/pmtiles/';
  var LIB = {
    css: 'https://unpkg.com/maplibre-gl@5.24.2/dist/maplibre-gl.css',
    maplibre: 'https://unpkg.com/maplibre-gl@5.24.2/dist/maplibre-gl.js',
    pmtiles: 'https://unpkg.com/pmtiles@4.5.0/dist/pmtiles.js',
    basemaps: 'https://unpkg.com/@protomaps/basemaps@5.7.2/dist/basemaps.js'
  };
  var GLYPHS = 'https://assets.myseattlesearch.com/map-assets/fonts/{fontstack}/{range}.pbf';
  var SPRITE = 'https://assets.myseattlesearch.com/map-assets/sprites/v4/';
  var HANDOFF_ZOOM = 7; /* world overview below this zoom, Washington tiles at and above it */
  var libsPromise = null;

  function script(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = function () { reject(new Error(src)); };
      document.head.appendChild(s);
    });
  }
  function loadLibs() {
    if (libsPromise) return libsPromise;
    if (!document.querySelector('link[href*="maplibre-gl"]')) {
      var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = LIB.css; document.head.appendChild(l);
    }
    libsPromise = script(LIB.maplibre).then(function () { return Promise.all([script(LIB.pmtiles), script(LIB.basemaps)]); }).then(function () {
      var protocol = new window.pmtiles.Protocol();
      window.maplibregl.addProtocol('pmtiles', protocol.tile);
    });
    return libsPromise;
  }

  function band(layers, prefix, minZoom, maxZoom) {
    var out = [];
    layers.forEach(function (layer) {
      var copy = JSON.parse(JSON.stringify(layer));
      copy.id = prefix + copy.id;
      var lo = Math.max(copy.minzoom || 0, minZoom == null ? 0 : minZoom);
      var hi = Math.min(copy.maxzoom == null ? 24 : copy.maxzoom, maxZoom == null ? 24 : maxZoom);
      if (lo >= hi) return;
      if (lo > 0) copy.minzoom = lo;
      if (hi < 24) copy.maxzoom = hi;
      out.push(copy);
    });
    return out;
  }

  function buildStyle(flavorName) {
    var flavor = window.basemaps.namedFlavor(flavorName);
    var attribution = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> &middot; <a href="https://protomaps.com" target="_blank" rel="noopener">Protomaps</a>';
    var world = window.basemaps.layers('world', flavor, { lang: 'en' });
    var wa = window.basemaps.layers('wa', flavor, { lang: 'en' });
    return {
      version: 8,
      glyphs: GLYPHS,
      sprite: SPRITE + flavorName,
      sources: {
        world: { type: 'vector', url: 'pmtiles://' + TILE_BASE + 'world-overview.pmtiles', attribution: attribution },
        wa: { type: 'vector', url: 'pmtiles://' + TILE_BASE + 'washington.pmtiles', attribution: attribution }
      },
      layers: band(world, 'w-', 0, HANDOFF_ZOOM).concat(band(wa, 'wa-', HANDOFF_ZOOM, 24))
    };
  }

  function create(el, opts) {
    opts = opts || {};
    return loadLibs().then(function () {
      var map = new window.maplibregl.Map({
        container: el,
        style: buildStyle(opts.flavor || 'dark'),
        center: opts.center || [-122.3, 47.6],
        zoom: opts.zoom == null ? 9 : opts.zoom,
        maxZoom: opts.maxZoom || 17,
        scrollZoom: opts.scrollZoom === true,
        attributionControl: { compact: true }
      });
      map.addControl(new window.maplibregl.NavigationControl({ showCompass: false }), 'top-left');
      return map;
    });
  }

  window.MSSMap = { create: create };
})();