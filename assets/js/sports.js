/* File: assets/js/sports.js
   Sports home + team pages. Reads /data/hourly_sports.json in the browser so scores
   stay fresh between builds. Team index is embedded by the templates (#sp-index). */
(function () {
  'use strict';
  var TZ = 'America/Los_Angeles';
  var OVERRIDES = { 'seattle-university-redhawks': ['seattle redhawks', 'seattle u redhawks'] };

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function norm(s) { return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim(); }

  function parseDate(s) {
    if (!s) return null;
    var d = new Date(String(s).replace(/ -0000$/, ' +0000'));
    return isNaN(d.getTime()) ? null : d;
  }
  var fmtDay = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' });
  var fmtTime = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
  var fmtKey = new Intl.DateTimeFormat('en-CA', { timeZone: TZ });
  function when(d) { return d ? fmtDay.format(d) + ', ' + fmtTime.format(d) : ''; }
  function dayOnly(d) { return d ? fmtDay.format(d) : ''; }

  function readJSON(id) {
    var el = document.getElementById(id);
    if (!el) return null;
    try { return JSON.parse(el.textContent); } catch (e) { return null; }
  }

  var index = readJSON('sp-index') || [];
  var byName = {};
  index.forEach(function (t) {
    var names = [t.name].concat(String(t.alt || '').split('/'), OVERRIDES[t.slug] || []);
    names.forEach(function (n) { n = norm(n); if (n) (byName[n] = byName[n] || []).push(t); });
  });

  function leaguesFor(t) {
    if (t.level === 'Professional') {
      if (t.sport === 'Football') return ['NFL'];
      if (t.sport === 'Basketball') return ['WNBA'];
      if (t.sport === 'Hockey') return ['NHL'];
      if (t.sport === 'Soccer') return t.gender === 'Women' ? ['NWSL'] : ['MLS'];
      return [];
    }
    if (t.level === 'Collegiate' && t.sport === 'Multi-Sport') return ['NCAAB', 'NCAAF'];
    return [];
  }
  function matchSide(name, league) {
    var list = byName[norm(name)];
    if (!list) return null;
    for (var i = 0; i < list.length; i++) {
      var L = leaguesFor(list[i]);
      if (L.indexOf(league) !== -1) return list[i];
    }
    return null;
  }

  function norm_game(g) {
    var st = String(g.status || '').toLowerCase();
    var kind = 'upcoming';
    if (st === 'live' || st === 'in_progress') kind = 'live';
    else if (st === 'final') kind = 'final';
    else if (st === 'postponed') kind = 'postponed';
    var d = parseDate(g.game_date);
    return {
      raw: g, kind: kind, date: d, league: g.league,
      home: g.home_team, away: g.away_team,
      hs: g.home_score, as: g.away_score,
      homeT: matchSide(g.home_team, g.league), awayT: matchSide(g.away_team, g.league)
    };
  }

  function sideRow(name, score, team, lose, showScore) {
    var label = team ? '<a href="/sports/' + esc(team.slug) + '/">' + esc(name) + '</a>' : esc(name);
    return '<div class="sp-side' + (lose ? ' is-lose' : '') + '"><span class="sp-side-name">' + label + '</span>' +
      (showScore ? '<span class="sp-side-score">' + esc(score == null ? '–' : score) + '</span>' : '') + '</div>';
  }
  function statusPill(g) {
    if (g.kind === 'live') {
      var bits = [];
      if (g.raw.period != null && g.raw.period !== '') bits.push('P' + g.raw.period);
      if (g.raw.clock) bits.push(g.raw.clock);
      return '<span class="sp-status is-live">Live' + (bits.length ? ' · ' + esc(bits.join(' ')) : '') + '</span>';
    }
    if (g.kind === 'final') return '<span class="sp-status">Final</span>';
    if (g.kind === 'postponed') return '<span class="sp-status is-warn">Postponed</span>';
    return '<span class="sp-status">' + esc(when(g.date)) + '</span>';
  }
  function gameCard(g, tag) {
    var scored = g.kind === 'live' || g.kind === 'final';
    var hl = scored && g.kind === 'final' && Number(g.hs) < Number(g.as);
    var al = scored && g.kind === 'final' && Number(g.as) < Number(g.hs);
    var foot = [];
    if (g.raw.broadcast) foot.push(esc(g.raw.broadcast));
    if (g.raw.ticket_link && g.kind === 'upcoming') foot.push('<a href="' + esc(g.raw.ticket_link) + '" rel="noopener" target="_blank">Tickets</a>');
    return '<' + tag + ' class="surface pad sp-game"><div class="sp-game-top"><span class="sp-league">' + esc(g.league) + '</span>' + statusPill(g) + '</div>' +
      sideRow(g.away, g.as, g.awayT, al, scored) + sideRow(g.home, g.hs, g.homeT, hl, scored) +
      (foot.length ? '<div class="sp-game-foot">' + foot.join(' · ') + '</div>' : '') + '</' + tag + '>';
  }

  function load() {
    return fetch('/data/hourly_sports.json', { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then(function (j) {
      var all = [].concat(j.live_games || [], j.upcoming_games || [], j.recent_finals || []).map(norm_game);
      var seen = {};
      return all.filter(function (g) { var k = g.raw.game_id || (g.league + g.home + g.away + g.raw.game_date); if (seen[k]) return false; seen[k] = 1; return true; })
        .map(function (g) { return g; });
    });
  }
  function forTeam(games, slug) {
    return games.filter(function (g) { return (g.homeT && g.homeT.slug === slug) || (g.awayT && g.awayT.slug === slug); });
  }
  function byDate(a, b) { return (a.date ? a.date.getTime() : 0) - (b.date ? b.date.getTime() : 0); }

  /* ---------- hub ---------- */
  function hubLive(games) {
    var box = $('#sp-live'); if (!box) return;
    var m = games.filter(function (g) { return g.homeT || g.awayT; });
    var live = m.filter(function (g) { return g.kind === 'live'; });
    var title = 'Live now', list = live;
    if (!list.length) {
      var today = fmtKey.format(new Date());
      list = m.filter(function (g) { return g.kind === 'upcoming' && g.date && fmtKey.format(g.date) === today; }).sort(byDate);
      title = 'Today';
    }
    if (!list.length) {
      list = m.filter(function (g) { return g.kind === 'final'; }).sort(function (a, b) { return byDate(b, a); });
      title = 'Latest finals';
    }
    list = list.slice(0, 6);
    if (!list.length) return;
    $('#sp-live-title').textContent = title;
    $('#sp-live-rail').innerHTML = list.map(function (g) { return gameCard(g, 'div'); }).join('');
    box.hidden = false;
  }
  function hubCards(games) {
    $$('.sp-team[data-slug]').forEach(function (card) {
      var slug = card.getAttribute('data-slug');
      var line = $('.sp-team-line', card); if (!line) return;
      var mine = forTeam(games, slug);
      var live = mine.filter(function (g) { return g.kind === 'live'; })[0];
      var next = mine.filter(function (g) { return g.kind === 'upcoming' && g.date && g.date > new Date(); }).sort(byDate)[0];
      var last = mine.filter(function (g) { return g.kind === 'final'; }).sort(function (a, b) { return byDate(b, a); })[0];
      function opp(g) { return g.homeT && g.homeT.slug === slug ? g.away : g.home; }
      function mineHome(g) { return g.homeT && g.homeT.slug === slug; }
      if (live) {
        line.innerHTML = '<span class="sp-pill-in">Live</span> · ' + esc(live.away) + ' ' + esc(live.as) + ', ' + esc(live.home) + ' ' + esc(live.hs);
      } else if (next) {
        line.textContent = 'Next: ' + (mineHome(next) ? 'vs ' : 'at ') + opp(next) + ' · ' + when(next.date);
      } else if (last) {
        var my = mineHome(last) ? last.hs : last.as, th = mineHome(last) ? last.as : last.hs;
        line.textContent = 'Final: ' + (Number(my) > Number(th) ? 'W' : Number(my) < Number(th) ? 'L' : 'T') + ' ' + my + '–' + th + ' ' + (mineHome(last) ? 'vs ' : 'at ') + opp(last);
      }
    });
  }
  function hubFilters() {
    var chipsL = $$('[data-level-chip]'), chipsS = $$('[data-sport-chip]');
    if (!chipsL.length) return;
    var state = { level: 'all', sport: 'all' };
    function apply() {
      var any = {};
      $$('.sp-team[data-slug]').forEach(function (c) {
        var ok = (state.level === 'all' || c.getAttribute('data-level') === state.level) &&
                 (state.sport === 'all' || c.getAttribute('data-sport') === state.sport);
        c.hidden = !ok;
        if (ok) any[c.getAttribute('data-block')] = 1;
      });
      $$('.sp-block-teams').forEach(function (b) {
        var has = !!any[b.getAttribute('data-block')];
        b.hidden = !has;
        if (b.tagName === 'DETAILS' && (state.level !== 'all' || state.sport !== 'all') && has) b.open = true;
      });
      var empty = $('#sp-empty'); if (empty) empty.hidden = Object.keys(any).length > 0;
    }
    function wire(chips, key, attr) {
      chips.forEach(function (ch) {
        ch.addEventListener('click', function () {
          state[key] = ch.getAttribute(attr);
          chips.forEach(function (o) { o.classList.toggle('is-on', o === ch); o.setAttribute('aria-pressed', o === ch ? 'true' : 'false'); });
          apply();
        });
      });
    }
    wire(chipsL, 'level', 'data-level-chip');
    wire(chipsS, 'sport', 'data-sport-chip');
  }
  function hubMap() {
    var el = document.getElementById('sp-map');
    if (!el || !window.MSSMap || !index.length) return;
    var colors = { Professional: '#F4A261', 'Minor League': '#7CC0EC', Collegiate: '#B39BFF' };
    var rank = { Professional: 0, 'Minor League': 1, Collegiate: 2 };
    var venues = {};
    index.forEach(function (t) {
      if (t.lat == null || t.lng == null) return;
      var k = t.lat.toFixed(3) + ',' + t.lng.toFixed(3);
      (venues[k] = venues[k] || { lat: t.lat, lng: t.lng, name: t.facility, teams: [] }).teams.push(t);
    });
    var features = [], b = [Infinity, Infinity, -Infinity, -Infinity];
    Object.keys(venues).forEach(function (k) {
      var v = venues[k];
      v.teams.sort(function (a, c) { return rank[a.level] - rank[c.level]; });
      var html = '<strong>' + esc(v.name) + '</strong><br>' + v.teams.map(function (t) { return '<a href="/sports/' + esc(t.slug) + '/">' + esc(t.name) + '</a>'; }).join('<br>');
      features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [v.lng, v.lat] }, properties: { color: colors[v.teams[0].level], html: html } });
      b[0] = Math.min(b[0], v.lng); b[1] = Math.min(b[1], v.lat); b[2] = Math.max(b[2], v.lng); b[3] = Math.max(b[3], v.lat);
    });
    if (!features.length) return;
    window.MSSMap.create(el, { center: [-121.5, 47.4], zoom: 6, flavor: 'dark' }).then(function (map) {
      map.on('load', function () {
        map.addSource('venues', { type: 'geojson', data: { type: 'FeatureCollection', features: features } });
        map.addLayer({ id: 'venue-dots', type: 'circle', source: 'venues', paint: {
          'circle-radius': 8, 'circle-color': ['get', 'color'], 'circle-opacity': 1, 'circle-stroke-color': '#0A1F30', 'circle-stroke-width': 2
        } });
        map.on('mouseenter', 'venue-dots', function () { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', 'venue-dots', function () { map.getCanvas().style.cursor = ''; });
        map.on('click', 'venue-dots', function (e) {
          var f = e.features[0];
          new window.maplibregl.Popup({ offset: 10, maxWidth: '260px' }).setLngLat(f.geometry.coordinates).setHTML(f.properties.html).addTo(map);
        });
        map.resize();
        map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 32, maxZoom: 8, duration: 0 });
      });
    });
  }

  /* ---------- team page ---------- */
  function teamPage(games) {
    var root = document.getElementById('sp-team-root'); if (!root) return;
    var slug = root.getAttribute('data-slug');
    var mine = forTeam(games, slug);
    var live = mine.filter(function (g) { return g.kind === 'live'; });
    var next = live.concat(mine.filter(function (g) { return g.kind === 'upcoming' && g.date && g.date > new Date(); }).sort(byDate)).slice(0, 5);
    var done = mine.filter(function (g) { return g.kind === 'final'; }).sort(function (a, b) { return byDate(b, a); }).slice(0, 5);
    var s = $('#sp-sched'), r = $('#sp-results');
    if (s && next.length) { s.innerHTML = '<div class="sp-live-rail">' + next.map(function (g) { return gameCard(g, 'div'); }).join('') + '</div>'; }
    if (r && done.length) { r.innerHTML = '<div class="sp-live-rail">' + done.map(function (g) { return gameCard(g, 'div'); }).join('') + '</div>'; }
    var blk = $('#sp-games-block'); if (blk && (next.length || done.length)) blk.hidden = false;
  }

  function staticTimes() {
    $$('time[data-ts]').forEach(function (t) {
      var d = parseDate(t.getAttribute('data-ts'));
      if (d) t.textContent = t.hasAttribute('data-day') ? dayOnly(d) : when(d);
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    staticTimes();
    hubFilters();
    hubMap();
    load().then(function (games) { hubLive(games); hubCards(games); teamPage(games); }).catch(function () { /* static content stays */ });
  });
})();
