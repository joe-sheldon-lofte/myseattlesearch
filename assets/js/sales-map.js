/* File: assets/js/sales-map.js
   Track-record map (Sales page + Sell with Joe page): active, pending and sold pins on the dark Protomaps basemap.
   Data: inline JSON in #sales-map-data when the build provides it, otherwise /data/sales.json. */
(function () {
  var el = document.getElementById('sales-spatial-map');
  if (!el || !window.MSSMap) return;
  var COLORS = { active: '#4FB58A', pending: '#F4A261', sold: '#E26D6D' };

  function esc(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function slugify(s) { return String(s || '').toLowerCase().trim().replace(/[^a-z0-9\s_-]/g, '').replace(/[\s_-]+/g, '-').replace(/^-+|-+$/g, ''); }

  function readData() {
    var tag = document.getElementById('sales-map-data');
    if (tag) { try { return Promise.resolve(JSON.parse(tag.textContent)); } catch (e) { /* fall through to fetch */ } }
    return fetch('/data/sales.json').then(function (r) { return r.ok ? r.json() : []; }).catch(function () { return []; });
  }

  function toFeature(p) {
    var lat = parseFloat(p.Latitude || p.latitude), lng = parseFloat(p.Longitude || p.longitude);
    if (isNaN(lat) || isNaN(lng)) return null;
    var status = String(p.Status || p.status || '').trim().toLowerCase();
    var kind = status.indexOf('active') !== -1 ? 'active' : status.indexOf('pending') !== -1 ? 'pending' : 'sold';
    var label = kind === 'active' ? 'Active' : kind === 'pending' ? 'Pending' : 'Sold / Closed';
    var raw = status.indexOf('sold') !== -1
      ? (p['Selling Price'] || p.sellingPrice || p['Listing Price'] || p.listingPrice || 0)
      : (p['Listing Price'] || p.listingPrice || p['Selling Price'] || p.sellingPrice || 0);
    var price = Number(String(raw).replace(/[^0-9.]/g, ''));
    var address = p.Address || p.address || 'Puget Sound Residence';
    var mls = slugify(String(p['MLS Number'] || p.mlsNumber || '').trim());
    return { type: 'Feature', geometry: { type: 'Point', coordinates: [lng, lat] }, properties: {
      color: COLORS[kind], label: label, address: address, city: p.City || p.city || 'Washington',
      price: !isNaN(price) && price > 0 ? '$' + price.toLocaleString('en-US') : 'Price Undisclosed',
      url: mls ? '/realestate/sales/' + slugify(address) + '-' + mls + '/' : ''
    } };
  }

  readData().then(function (data) {
    var features = (Array.isArray(data) ? data : []).map(toFeature).filter(Boolean);
    if (!features.length) return;
    return window.MSSMap.create(el, { center: [-122.28, 47.75], zoom: 9, flavor: 'dark' }).then(function (map) {
      map.on('load', function () {
        map.addSource('sales', { type: 'geojson', data: { type: 'FeatureCollection', features: features } });
        map.addLayer({ id: 'sales-dots', type: 'circle', source: 'sales', paint: {
          'circle-radius': 6, 'circle-color': ['get', 'color'], 'circle-opacity': 0.9,
          'circle-stroke-color': '#0A1F30', 'circle-stroke-width': 1.5
        } });
        map.on('mouseenter', 'sales-dots', function () { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', 'sales-dots', function () { map.getCanvas().style.cursor = ''; });
        map.on('click', 'sales-dots', function (e) {
          var f = e.features[0], p = f.properties;
          new window.maplibregl.Popup({ offset: 8, maxWidth: '260px' }).setLngLat(f.geometry.coordinates).setHTML(
            '<div class="map-popup-bubble">' +
              '<strong class="map-popup-address">' + esc(p.address) + '</strong>' +
              '<span class="map-popup-sub">' + esc(p.city) + ', WA &bull; ' + esc(p.label) + '</span>' +
              '<div class="map-popup-footer"><span class="map-popup-price">' + esc(p.price) + '</span>' +
              (p.url ? '<a href="' + esc(p.url) + '" class="map-popup-link">Details &rarr;</a>' : '') + '</div>' +
            '</div>').addTo(map);
        });
        setTimeout(function () { map.resize(); }, 250);
      });
    });
  }).catch(function () { el.innerHTML = '<p class="school-map-note">The map could not start in this browser.</p>'; });
})();
