// Token Launch Radar — board rendering. Data comes from ../data.js
// (window.RADAR), written by main.ts from the sealed snapshot. No network.
(function () {
  'use strict';
  var R = window.RADAR;
  if (!R) { document.body.textContent = 'Radar data failed to load.'; return; }
  var rows = R.rows;
  var meta = R.meta;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function money(x) {
    if (x == null) return '—';
    if (Math.abs(x) >= 1000000) return '$' + (x / 1000000).toFixed(2) + 'M';
    if (Math.abs(x) >= 1000) return '$' + Math.round(x).toLocaleString('en-US');
    return '$' + x;
  }
  function moneyFull(x) {
    if (x == null) return '—';
    return '$' + Math.round(x).toLocaleString('en-US');
  }
  function pct(x) {
    if (x == null) return '—';
    return (x * 100).toFixed(1) + '%';
  }
  function fmtAge(a) { return a == null ? '—' : a + 'd'; }
  function fmtRange(lo, hi) { return money(lo) + '–' + money(hi); }

  // ---- header ----
  $('metaLine').textContent =
    'Snapshot ' + meta.asOf + ' · ' + meta.comps + ' traded-token comps · ' +
    meta.watchlistCount + ' watchlist protocols · floor $' +
    meta.floorUsd.toLocaleString('en-US');
  $('kpis').innerHTML =
    '<div class="kpi"><b>' + rows.length + '</b><span>protocols ranked</span></div>' +
    '<div class="kpi"><b>' + money(meta.totalImpliedUsd) + '</b><span>total implied value</span></div>' +
    '<div class="kpi"><b>' + meta.verdictCounts.FARM + '</b><span>FARM · ' +
    meta.verdictCounts.THIN + ' THIN · ' + meta.verdictCounts.SKIP + ' SKIP</span></div>' +
    '<div class="kpi"><b>' + meta.bestDollarsPerHour.value + ' $/h</b><span>best farm: ' +
    esc(meta.bestDollarsPerHour.name) + '</span></div>';

  // ---- validation ----
  var v = meta.validation;
  $('valStats').innerHTML =
    '<div class="stat"><b>' + v.walkForwardModel.toFixed(3) + '</b><span>walk-forward R² (flat-median baseline ' +
    v.walkForwardBase.toFixed(3) + ')</span></div>' +
    '<div class="stat"><b>' + v.looModel.toFixed(3) + ' log units</b><span>leave-one-out RMSE (baseline ' +
    v.looBase.toFixed(3) + ', ' + Math.round((1 - v.looModel / v.looBase) * 100) + '% better)</span></div>' +
    '<div class="stat"><b>' + v.inSampleR2.toFixed(3) + '</b><span>in-sample R² over ' + v.n + ' comps</span></div>' +
    '<div class="stat"><b>200 refits</b><span>seeded bootstrap: value interval + rank range per row</span></div>';
  $('termTable').querySelector('tbody').innerHTML = meta.terms.map(function (t) {
    return '<tr><td>' + esc(t.label) + '</td><td class="num">' + t.walkForward.toFixed(3) +
      '</td><td class="num">' + t.loo.toFixed(3) + '</td><td>' + (t.kept ? 'Kept' : 'Dropped') +
      '</td><td>' + esc(t.note) + '</td></tr>';
  }).join('');
  $('formulaLine').innerHTML =
    'log(market cap) = <strong>' + meta.beta[0].toFixed(4) + ' + ' + meta.beta[1].toFixed(4) +
    ' · log(TVL) ' + meta.beta[2].toFixed(4) + ' · growth</strong>, fitted on ' + meta.comps +
    ' comps (growth = 7-day TVL change as a fraction, clamped to −50%…+100%).';
  $('catTable').querySelector('tbody').innerHTML = meta.categories.map(function (c) {
    return '<tr><td>' + esc(c.category) + '</td><td class="num">' + c.comps +
      '</td><td class="num">' + c.medianRatio.toFixed(4) + '×</td></tr>';
  }).join('');

  // ---- board ----
  var state = { q: '', verdict: '', watchOnly: false, sort: 'implied', dir: -1, active: null };
  var SORTS = {
    rank: function (a, b) { return a.rank - b.rank; },
    name: function (a, b) { return a.name.localeCompare(b.name); },
    category: function (a, b) { return (a.category || '').localeCompare(b.category || ''); },
    tvl: function (a, b) { return a.tvl_usd - b.tvl_usd; },
    growth: function (a, b) { return (a.growth_frac || 0) - (b.growth_frac || 0); },
    age: function (a, b) { return (a.age_days == null ? -1 : a.age_days) - (b.age_days == null ? -1 : b.age_days); },
    implied: function (a, b) { return a.implied_value_usd - b.implied_value_usd; },
    ev: function (a, b) { return a.expected_value_usd - b.expected_value_usd; },
    cash: function (a, b) { return a.cash_cost_usd - b.cash_cost_usd; },
    be: function (a, b) { return a.break_even_deposit_usd - b.break_even_deposit_usd; },
    dph: function (a, b) { return a.dollars_per_hour - b.dollars_per_hour; },
    deposit: function (a, b) { return a.deposit_usd - b.deposit_usd; },
    verdict: function (a, b) { return a.verdict.localeCompare(b.verdict); }
  };

  function filtered() {
    var q = state.q.trim().toLowerCase();
    var list = rows.filter(function (r) {
      if (state.verdict && r.verdict !== state.verdict) return false;
      if (state.watchOnly && !r.watchlist) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      return true;
    });
    var fn = SORTS[state.sort] || SORTS.implied;
    list.sort(function (a, b) { return fn(a, b) * state.dir; });
    return list;
  }

  function renderBoard() {
    var list = filtered();
    $('rowCount').textContent = list.length + ' of ' + rows.length + ' rows';
    $('board').querySelector('tbody').innerHTML = list.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '"' + (state.active === r.slug ? ' class="active"' : '') + '>' +
        '<td>' + r.rank + '</td>' +
        '<td><strong>' + esc(r.name) + '</strong>' + (r.watchlist ? '<span class="tag">watchlist</span>' : '') +
        '<br><span class="fine">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + pct(r.growth_frac) + '</td>' +
        '<td class="num">' + fmtAge(r.age_days) + '</td>' +
        '<td class="num"><strong>' + moneyFull(r.implied_value_usd) + '</strong></td>' +
        '<td class="num">' + fmtRange(r.implied_lo_usd, r.implied_hi_usd) + '</td>' +
        '<td class="num">' + r.rank_lo + '–' + r.rank_hi + '</td>' +
        '<td class="num">' + moneyFull(r.expected_value_usd) + '</td>' +
        '<td class="num">' + moneyFull(r.cash_cost_usd) + '</td>' +
        '<td class="num">' + moneyFull(r.break_even_deposit_usd) + '</td>' +
        '<td class="num">' + r.dollars_per_hour.toFixed(2) + '</td>' +
        '<td class="num">' + moneyFull(r.deposit_usd) + '</td>' +
        '<td><span class="pill ' + r.verdict + '">' + r.verdict + '</span></td></tr>';
    }).join('');
  }

  function showDetail(slug) {
    var r = null;
    for (var i = 0; i < rows.length; i++) if (rows[i].slug === slug) { r = rows[i]; break; }
    var panel = $('detail');
    if (!r) { panel.classList.add('hidden'); document.body.classList.remove('detail-mode'); state.active = null; return; }
    state.active = slug;
    document.body.classList.add('detail-mode');
    $('detailTitle').textContent = '#' + r.rank + ' — ' + r.name + '  ·  ' + r.verdict;
    $('detailBody').innerHTML =
      '<button class="back" id="backBtn">← Back to the board</button>' +
      '<div class="kv">' +
      '<div><span>Implied value</span><b>' + moneyFull(r.implied_value_usd) + '</b></div>' +
      '<div><span>Value interval (P10–P90, 200 refits)</span><b>' + moneyFull(r.implied_lo_usd) + ' – ' + moneyFull(r.implied_hi_usd) + '</b></div>' +
      '<div><span>Rank range across refits</span><b>#' + r.rank_lo + ' – #' + r.rank_hi + '</b></div>' +
      '<div><span>TVL</span><b>' + moneyFull(r.tvl_usd) + '</b></div>' +
      '<div><span>7-day growth</span><b>' + pct(r.growth_frac) + '</b></div>' +
      '<div><span>Age with no token recorded</span><b>' + fmtAge(r.age_days) + '</b></div>' +
      '<div><span>Fitted log value</span><b>' + r.fitted_log_value.toFixed(3) + '</b></div>' +
      '<div><span>Deposit / expected value</span><b>' + moneyFull(r.deposit_usd) + ' / ' + moneyFull(r.expected_value_usd) + '</b></div>' +
      '<div><span>Cash cost / break-even</span><b>' + moneyFull(r.cash_cost_usd) + ' / ' + moneyFull(r.break_even_deposit_usd) + '</b></div>' +
      '<div><span>Net / $ per hour</span><b>' + moneyFull(r.net_value_usd) + ' / ' + r.dollars_per_hour.toFixed(2) + ' $/h</b></div>' +
      '<div><span>Hold</span><b>' + r.hold_days + ' days, ' + r.start_date + ' → ' + r.end_date + ' (' + r.hours_total.toFixed(1) + ' h)</b></div>' +
      '<div><span>Chains</span><b>' + esc(r.chains.join(', ')) + '</b></div>' +
      '</div>' +
      '<h3>Farm plan — what it costs and how long it takes</h3>' +
      '<ol class="steps">' + r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
    panel.classList.remove('hidden');
    $('backBtn').addEventListener('click', function () {
      location.hash = '';
      panel.classList.add('hidden');
      document.body.classList.remove('detail-mode');
      state.active = null;
      renderBoard();
    });
    renderBoard();
  }

  // ---- events ----
  $('search').addEventListener('input', function (e) { state.q = e.target.value; renderBoard(); });
  $('verdictFilter').addEventListener('change', function (e) { state.verdict = e.target.value; renderBoard(); });
  $('watchOnly').addEventListener('change', function (e) { state.watchOnly = e.target.checked; renderBoard(); });
  $('sortBy').addEventListener('change', function (e) { state.sort = e.target.value; state.dir = -1; renderBoard(); });
  $('board').querySelector('thead').addEventListener('click', function (e) {
    var th = e.target.closest('th[data-k]');
    if (!th) return;
    var k = th.getAttribute('data-k');
    if (state.sort === k) state.dir = -state.dir;
    else { state.sort = k; state.dir = (k === 'name' || k === 'category' || k === 'verdict') ? 1 : -1; }
    renderBoard();
  });
  $('board').querySelector('tbody').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (tr) { location.hash = 'detail=' + tr.getAttribute('data-slug'); }
  });
  window.addEventListener('hashchange', route);

  function route() {
    var h = location.hash.replace(/^#/, '');
    var m = h.match(/detail=([a-z0-9-]+)/);
    if (m) { showDetail(m[1]); return; }
    document.body.classList.remove('detail-mode');
    var v = h.match(/verdict=(FARM|THIN|SKIP)/);
    if (v) {
      state.verdict = v[1];
      $('verdictFilter').value = v[1];
      document.body.classList.add('filter-mode');
    } else {
      document.body.classList.remove('filter-mode');
    }
    $('detail').classList.add('hidden');
    state.active = null;
    renderBoard();
  }

  route();
})();
