/* File: assets/js/city-search.js
   Home page neighborhood autofill. Reads the embedded #city-search-data list, so it
   needs no network request and no search index. Falls through to the site search modal. */
(function () {
  'use strict';
  var root = document.getElementById('city-search');
  var dataEl = document.getElementById('city-search-data');
  if (!root || !dataEl) return;
  var data;
  try { data = JSON.parse(dataEl.textContent) || []; } catch (e) { return; }

  var input = document.getElementById('city-search-input');
  var list = document.getElementById('city-search-list');
  var clear = root.querySelector('.city-search-clear');
  var POPULAR = ['Seattle', 'Bellevue', 'Kirkland', 'Redmond', 'Edmonds', 'Everett'];
  var active = -1, opts = [];

  function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim(); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  data.forEach(function (d) { d.k = norm(d.n); });

  function rank(d, q) {
    if (d.k.indexOf(q) === 0) return 0;
    if (d.k.indexOf(' ' + q) !== -1) return 1;
    if (d.k.indexOf(q) !== -1) return 2;
    return -1;
  }
  function mark(name, q) {
    var i = name.toLowerCase().indexOf(q);
    if (i < 0) return esc(name);
    return esc(name.slice(0, i)) + '<mark>' + esc(name.slice(i, i + q.length)) + '</mark>' + esc(name.slice(i + q.length));
  }
  function row(d, q, idx) {
    return '<li role="presentation"><a role="option" id="cs-opt-' + idx + '" class="city-search-opt" href="/neighborhood/' + esc(d.s) + '/">' +
      '<span><span class="city-search-name">' + (q ? mark(d.n, q) : esc(d.n)) + '</span><span class="city-search-sub">' + esc(d.c) + ' County</span></span>' +
      (d.t != null ? '<span class="city-search-temp">' + esc(d.t) + '&deg;</span>' : '') + '</a></li>';
  }

  function render() {
    var raw = input.value.trim(), q = norm(raw), html = '', shown = [];
    clear.hidden = !raw;
    if (!q) {
      POPULAR.forEach(function (p) { data.forEach(function (d) { if (d.n === p) shown.push(d); }); });
      html = '<li class="city-search-group" role="presentation">Popular</li>';
    } else {
      shown = data.map(function (d) { return { d: d, r: rank(d, q) }; })
        .filter(function (x) { return x.r >= 0; })
        .sort(function (a, b) { return a.r - b.r || a.d.n.localeCompare(b.d.n); })
        .slice(0, 7).map(function (x) { return x.d; });
    }
    shown.forEach(function (d, i) { html += row(d, q, i); });
    if (q && !shown.length) html += '<li class="city-search-empty" role="presentation">No neighborhood matches &ldquo;' + esc(raw) + '&rdquo;.</li>';
    if (q) html += '<li role="presentation"><a role="option" id="cs-opt-site" class="city-search-opt city-search-site" href="#" data-site="1">Search the whole site for &ldquo;' + esc(raw) + '&rdquo; &rarr;</a></li>';
    list.innerHTML = html;
    opts = Array.prototype.slice.call(list.querySelectorAll('[role="option"]'));
    active = -1;
    list.hidden = !(html);
    input.setAttribute('aria-expanded', html ? 'true' : 'false');
    input.removeAttribute('aria-activedescendant');
  }
  function setActive(i) {
    if (!opts.length) return;
    active = (i + opts.length) % opts.length;
    opts.forEach(function (o, n) { o.classList.toggle('is-active', n === active); });
    input.setAttribute('aria-activedescendant', opts[active].id);
    opts[active].scrollIntoView({ block: 'nearest' });
  }
  function close() { list.hidden = true; input.setAttribute('aria-expanded', 'false'); active = -1; }
  function go(o) {
    if (!o) return;
    if (o.getAttribute('data-site')) { close(); if (window.openSearchModal) window.openSearchModal(input.value); return; }
    window.location.href = o.getAttribute('href');
  }

  input.addEventListener('focus', render);
  input.addEventListener('input', render);
  input.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (list.hidden) render(); setActive(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); go(opts[active >= 0 ? active : 0]); }
    else if (e.key === 'Escape') { close(); }
  });
  list.addEventListener('mousedown', function (e) {
    var o = e.target.closest('[role="option"]');
    if (o && o.getAttribute('data-site')) { e.preventDefault(); go(o); }
  });
  clear.addEventListener('click', function () { input.value = ''; render(); input.focus(); });
  document.addEventListener('click', function (e) { if (!root.contains(e.target)) close(); });
})();
