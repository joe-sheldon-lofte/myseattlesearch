/* File: assets/js/marker-layer.js
   Small helper for the transit maps: a toggleable group of HTML markers on a MapLibre map.
   Usage: var layer = MSSMarkerLayer.create(map, startVisible);
          layer.add(lat, lon, badgeHtml, popupHtml); layer.clear(); layer.show(); layer.hide(); */
(function () {
  'use strict';
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function create(map, startVisible) {
    var gl = window.maplibregl;
    var items = [];
    var visible = !!startVisible;
    return {
      add: function (lat, lon, badgeHtml, popupHtml) {
        var el = document.createElement('div');
        el.className = 'transit-vehicle-divicon';
        el.innerHTML = badgeHtml;
        var marker = new gl.Marker({ element: el }).setLngLat([lon, lat]);
        if (popupHtml) marker.setPopup(new gl.Popup({ offset: 16 }).setHTML(popupHtml));
        items.push(marker);
        if (visible) marker.addTo(map);
      },
      clear: function () { items.forEach(function (m) { m.remove(); }); items.length = 0; },
      show: function () { visible = true; items.forEach(function (m) { m.addTo(map); }); },
      hide: function () { visible = false; items.forEach(function (m) { m.remove(); }); }
    };
  }
  window.MSSMarkerLayer = { create: create, esc: esc };
})();
