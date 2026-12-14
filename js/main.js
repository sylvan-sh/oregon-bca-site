/* Page logic for the calculator: loads JSON data, binds the form, renders results. */
(function () {
  'use strict';

  var data, last; // data = data/calculator.json; last = latest results (redrawn on resize)
  var MODES = ['Automobile', 'Transit', 'Walking', 'Cycling'];
  var QUINTILES = ['Lowest Quintile (0-20%)', 'Second Quintile (20%-40%)', 'Third Quintile (40%-60%)',
    'Fourth Quintile (60%-80%)', 'Highest Quintile (80%-100%)'];

  // ---------- formatting ----------
  function money(x, opts) {
    if (x === null || x === undefined) return '&ndash;';
    if (!isFinite(x)) return 'n/a';
    var abs = Math.abs(x);
    var dp = opts && opts.dp !== undefined ? opts.dp : (abs >= 10 ? 0 : 2);
    var s = '$' + abs.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
    return x < 0 ? '<span class="neg">&minus;' + s + '</span>' : s;
  }
  function plain(x, dp) {
    if (x === null || x === undefined) return '&ndash;';
    if (!isFinite(x)) return 'n/a';
    var s = Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
    return x < 0 ? '&minus;' + s : s;
  }
  function pct(x) { return x === null || x === undefined ? '&ndash;' : String(+(x * 100).toFixed(2)) + '%'; }
  function ratioTxt(x) { return x === null ? '&ndash;' : (isFinite(x) ? plain(x, 2) : 'n/a'); }

  // ---------- form ----------
  function fillSelect(id, options) {
    var el = document.getElementById(id);
    el.innerHTML = options.map(function (o) { return '<option>' + o + '</option>'; }).join('');
  }

  function buildDynamicRows() {
    document.getElementById('timeRows').innerHTML = MODES.map(function (m, i) {
      return '<tr><td>' + m + '</td><td><select class="form-control form-control-sm" data-list="timeBasis" data-i="' + i + '">' +
        BCA.OPTIONS.timeBasis.map(function (o) { return '<option>' + o + '</option>'; }).join('') +
        '</select></td><td><input type="number" step="any" class="form-control form-control-sm" data-list="timeInput" data-i="' + i + '"></td></tr>';
    }).join('');
    document.getElementById('quintileRows').innerHTML = QUINTILES.map(function (q, i) {
      return '<tr><td>' + q + '</td><td><input type="number" step="any" min="0" class="form-control form-control-sm" data-list="customIncome" data-i="' + i +
        '"></td><td class="text-center"><input type="checkbox" data-list="selectedQuintiles" data-i="' + i + '"></td></tr>';
    }).join('');
  }

  function writeForm(inp) {
    $('[data-key]').each(function () {
      var k = this.getAttribute('data-key'), scale = +this.getAttribute('data-scale') || 1, v = inp[k];
      this.value = typeof v === 'number' ? +(v * scale).toPrecision(12) : v;
    });
    $('[data-list]').each(function () {
      var k = this.getAttribute('data-list'), i = +this.getAttribute('data-i'), v = inp[k][i];
      if (this.type === 'checkbox') this.checked = !!v; else this.value = v;
    });
  }

  function readForm() {
    var inp = JSON.parse(JSON.stringify(data.inputs));
    $('[data-key]').each(function () {
      var k = this.getAttribute('data-key'), scale = +this.getAttribute('data-scale') || 1;
      if (this.tagName === 'SELECT') inp[k] = this.value;
      else inp[k] = this.value.trim() === '' ? NaN : parseFloat(this.value) / scale;
    });
    $('[data-list]').each(function () {
      var k = this.getAttribute('data-list'), i = +this.getAttribute('data-i');
      if (this.type === 'checkbox') inp[k][i] = this.checked;
      else if (this.tagName === 'SELECT') inp[k][i] = this.value;
      else inp[k][i] = this.value.trim() === '' ? 0 : parseFloat(this.value);
    });
    // Treat a blank mileage or cost box as 0, like an empty cell in the workbook.
    ['autoVMT', 'transitPMT', 'walkPMT', 'bikePMT', 'pvCost', 'growth'].forEach(function (k) {
      if (isNaN(inp[k]) && $('#' + k).val().trim() === '') inp[k] = 0;
    });
    return inp;
  }

  // ---------- rendering ----------
  function render(r) {
    var inp = r.inputs, t = r.totals;
    $('.dollar-year').text(inp.dollarYear);
    var s = 'Over <span class="result-value">' + inp.analysisPeriod + ' years</span>, this scenario produces <span class="result-value">' +
      money(t.pv) + '</span> in present-value benefits, including <span class="result-value">' + money(t.firstYear) +
      '</span> in its first operating year (' + inp.openingYear + ').';
    if (t.bcr === null) s += ' With no cost entered, the net present value equals the benefits; enter a present-value net cost to see the benefit-cost ratio.';
    else s += ' Against <span class="result-value">' + money(t.pvCost) + '</span> in costs, the net present value is <span class="result-value">' +
      money(t.npv) + '</span> and the benefit-cost ratio is <span class="result-value">' + ratioTxt(t.bcr) + '</span>.';
    $('#resSentence').html(s);
    $('#resAssumptions').html('Assumes a ' + inp.analysisPeriod + '-year analysis period (' + inp.startYear + '&ndash;' + r.timeline.end +
      '), benefits starting in ' + inp.openingYear + ', and a ' + String(+(inp.discountRate * 100).toFixed(2)) +
      '% real discount rate at the Oregon ' + inp.geography + ' geography level. PV benefit per affected person-mile: ' +
      (r.totals.pvPerMile === null ? '&ndash;' : money(r.totals.pvPerMile, { dp: 3 })) + '.');

    // categories
    var maxAbs = Math.max.apply(null, BCA.CATEGORIES.map(function (c) { return Math.abs(r.categories[c.key].pv); })) || 1;
    var rows = BCA.CATEGORIES.map(function (c) {
      var x = r.categories[c.key], w = Math.abs(x.pv) / maxAbs * 50;
      var bar = '<div class="bar-track"><div class="bar-axis" style="left:50%"></div><div class="bar' + (x.pv < 0 ? ' bar-neg' : '') +
        '" style="' + (x.pv < 0 ? 'right:50%' : 'left:50%') + ';width:' + w.toFixed(2) + '%"></div></div>';
      return '<tr><td>' + c.label + '</td><td class="num">' + money(x.steady) + '</td><td class="num">' + money(x.firstYear) +
        '</td><td class="num">' + money(x.pv) + '</td><td class="bar-cell">' + bar + '</td></tr>';
    });
    rows.push('<tr class="total"><td>Total benefits</td><td class="num">' + money(t.steady) + '</td><td class="num">' + money(t.firstYear) +
      '</td><td class="num">' + money(t.pv) + '</td><td></td></tr>');
    $('#catRows').html(rows.join(''));

    $('#mileRows').html([
      ['Gross affected person-miles (annual)', r.miles.gross],
      ['Net affected person-miles (annual)', r.miles.net],
      ['First operating-year affected person-miles', r.miles.firstYear],
      ['Total affected person-miles over the analysis period', r.miles.total]
    ].map(function (m) { return '<tr><td>' + m[0] + '</td><td class="num">' + plain(m[1], 0) + '</td></tr>'; }).join('') +
      '<tr><td class="note" colspan="2">Automobile vehicle-miles are converted to person-miles with the vehicle occupancy for the selected geography (' +
      plain(r.detail.tts.occupancy, 3) + ').</td></tr>');

    // equity
    var e = r.equity;
    $('#resEqPV').html(money(e.pv));
    $('#resEqNPV').html(money(e.npv));
    $('#resEqBCR').html(ratioTxt(e.bcr));
    var QSHORT = ['Lowest (0&ndash;20%)', 'Second (20&ndash;40%)', 'Third (40&ndash;60%)', 'Fourth (60&ndash;80%)', 'Highest (80&ndash;100%)'];
    $('#eqRows').html(QSHORT.map(function (q, i) {
      return '<tr><td>' + q + '</td><td class="num">' + money(e.incomes[i], { dp: 0 }) + '</td><td class="num">' + pct(e.shares[i]) +
        '</td><td class="num">' + plain(e.weights[i], 3) + '</td><td class="num">' + money(e.unweighted[i]) + '</td><td class="num">' + money(e.weighted[i]) + '</td></tr>';
    }).join('') + '<tr class="total"><td>Total</td><td></td><td class="num">' + pct(e.shares.reduce(function (a, b) { return a + b; }, 0)) +
      '</td><td></td><td class="num">' + money(t.pv) + '</td><td class="num">' + money(e.pv) + '</td></tr>');
    $('#elastRows').html(e.elasticityRows.map(function (x) {
      return '<tr><td>' + x.label + '</td><td class="num">' + plain(x.elasticity, 2) + '</td><td class="num">' + money(x.pv) + '</td><td class="num">' +
        money(x.cost) + '</td><td class="num">' + money(x.npv) + '</td><td class="num">' + ratioTxt(x.bcr) + '</td></tr>';
    }).join(''));
    var notes = [];
    if (e.average === null) notes.push('Equity weights need an income for all five quintiles; enter all five project-specific incomes or switch Income basis back to Calculator default.');
    if (inp.equityRequired === 'No') notes.push('Equity analysis is off, so every welfare weight is 1.');
    notes.push('Welfare weight = (average income across quintiles / quintile income) ^ elasticity.');
    $('#eqNote').html(notes.join(' '));

    // sensitivity
    var base = '<tr class="font-weight-bold"><td>Base results</td><td class="num">&ndash;</td><td class="num">&ndash;</td><td class="num">' + money(t.pv) +
      '</td><td class="num">' + money(t.npv) + '</td><td class="num">' + ratioTxt(t.bcr) + '</td><td class="num">&ndash;</td></tr>';
    var fmtVal = function (s, v) { return s.key === 'period' ? v + ' yrs' : pct(v); };
    $('#sensRows').html(base + r.sensitivity.map(function (s) {
      var off = s.include !== 'Yes';
      return '<tr' + (off ? ' class="text-muted"' : '') + '><td>' + s.label + (off ? ' <small>(not included)</small>' : '') + '</td><td class="num">' + fmtVal(s, s.base) +
        '</td><td class="num">' + fmtVal(s, s.test) + '</td><td class="num">' + money(s.pv) + '</td><td class="num">' + money(s.npv) +
        '</td><td class="num">' + ratioTxt(s.bcr) + '</td><td class="num">' + (off ? '&ndash;' : money(s.npvChange)) + '</td></tr>';
    }).join(''));

    // annual stream
    $('#streamHead').html('<tr><th>Year</th>' + BCA.CATEGORIES.map(function (c) { return '<th class="num">' + c.label + '</th>'; }).join('') +
      '<th class="num">Total</th><th class="num">Discount factor</th><th class="num">PV</th></tr>');
    $('#streamRows').html(r.timeline.rows.filter(function (row) { return row.operating; }).map(function (row) {
      var i = row.t;
      return '<tr><td>' + row.year + '</td>' + BCA.CATEGORIES.map(function (c) { return '<td class="num">' + money(r.categories[c.key].annual[i]) + '</td>'; }).join('') +
        '<td class="num">' + money(r.annualTotal[i]) + '</td><td class="num">' + plain(row.discount, 4) + '</td><td class="num">' + money(r.annualTotal[i] * row.discount) + '</td></tr>';
    }).join(''));
  }


  // ---------- cumulative benefits chart (inline SVG) ----------
  function niceStep(range, target) {
    var raw = range / target, mag = Math.pow(10, Math.floor(Math.log10(raw))), n = raw / mag;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  }
  function shortMoney(v) {
    var a = Math.abs(v), s;
    if (a >= 1e9) s = '$' + +(a / 1e9).toFixed(1) + 'B';
    else if (a >= 1e6) s = '$' + +(a / 1e6).toFixed(1) + 'M';
    else if (a >= 1e3) s = '$' + +(a / 1e3).toFixed(1) + 'K';
    else s = '$' + +a.toFixed(a >= 10 ? 0 : 1);
    return v < 0 ? '−' + s : s;
  }
  function svgEl(tag, attrs, parent) {
    var el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    if (parent) parent.appendChild(el);
    return el;
  }
  function renderChart(r) {
    var box = document.getElementById('cumChart');
    box.innerHTML = '';
    var pts = [], run = 0;
    r.timeline.rows.forEach(function (row) {
      if (!row.operating) return;
      var annual = r.annualTotal[row.t], v = annual * row.discount;
      run += v;
      pts.push({ year: row.year, annual: v, cum: run });
    });
    var cost = r.totals.pvCost;
    $('#chartNote').text('Running total of each year\u2019s benefits discounted to ' + r.inputs.startYear +
      (cost ? '; the dashed line is the present-value cost, so the line crossing it is the discounted payback year.' : '.'));
    if (!pts.length) return;
    var W = box.clientWidth || 600, H = box.clientHeight || 260;
    var m = { top: 14, right: 70, bottom: 26, left: 58 };
    var iw = W - m.left - m.right, ih = H - m.top - m.bottom;
    var vals = pts.map(function (p) { return p.cum; }).concat([0]);
    if (cost) vals.push(cost);
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    if (lo === hi) hi = lo + 1;
    var step = niceStep(hi - lo, 4);
    lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    var x0 = pts[0].year, x1 = pts[pts.length - 1].year;
    var x = function (yr) { return m.left + (x1 === x0 ? iw / 2 : (yr - x0) / (x1 - x0) * iw); };
    var y = function (v) { return m.top + (hi - v) / (hi - lo) * ih; };
    var svg = svgEl('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H }, box);
    for (var t = lo; t <= hi + step / 2; t += step) {
      svgEl('line', { x1: m.left, x2: m.left + iw, y1: y(t), y2: y(t), 'class': Math.abs(t) < step / 1e6 ? 'zero' : 'grid' }, svg);
      var tl = svgEl('text', { x: m.left - 6, y: y(t) + 4, 'text-anchor': 'end', 'class': 'axis-text' }, svg);
      tl.textContent = shortMoney(Math.abs(t) < step / 1e6 ? 0 : t);
    }
    var span = x1 - x0, ys = span <= 10 ? 1 : span <= 25 ? 5 : 10;
    for (var yr = Math.ceil(x0 / ys) * ys; yr <= x1; yr += ys) {
      var xl = svgEl('text', { x: x(yr), y: m.top + ih + 18, 'text-anchor': 'middle', 'class': 'axis-text' }, svg);
      xl.textContent = yr;
    }
    var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + x(p.year).toFixed(1) + ' ' + y(p.cum).toFixed(1); }).join(' ');
    svgEl('path', { d: d + ' L' + x(x1).toFixed(1) + ' ' + y(0).toFixed(1) + ' L' + x(x0).toFixed(1) + ' ' + y(0).toFixed(1) + ' Z', 'class': 'area' }, svg);
    if (cost) {
      svgEl('line', { x1: m.left, x2: m.left + iw, y1: y(cost), y2: y(cost), 'class': 'cost-line' }, svg);
      var cl = svgEl('text', { x: m.left + 4, y: y(cost) - 5, 'class': 'cost-label' }, svg);
      cl.textContent = 'PV costs ' + shortMoney(cost);
    }
    svgEl('path', { d: d, 'class': 'series' }, svg);
    var last = pts[pts.length - 1];
    var el = svgEl('text', { x: x(last.year) + 6, y: y(last.cum) + 4, 'class': 'end-label' }, svg);
    el.textContent = shortMoney(last.cum);
    // hover layer
    var cross = svgEl('line', { y1: m.top, y2: m.top + ih, 'class': 'crosshair', visibility: 'hidden' }, svg);
    var dot = svgEl('circle', { r: 4, 'class': 'hover-dot', visibility: 'hidden' }, svg);
    var tip = document.createElement('div'); tip.className = 'chart-tip'; box.appendChild(tip);
    var hit = svgEl('rect', { x: m.left, y: m.top, width: iw, height: ih, fill: 'transparent', tabindex: 0 }, svg);
    var idx = pts.length - 1;
    function show(i) {
      idx = Math.max(0, Math.min(pts.length - 1, i));
      var p = pts[idx], px = x(p.year), py = y(p.cum);
      cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible');
      dot.setAttribute('cx', px); dot.setAttribute('cy', py); dot.setAttribute('visibility', 'visible');
      tip.innerHTML = '';
      var v = document.createElement('div'); v.className = 'tip-value'; v.textContent = shortMoney(p.cum); tip.appendChild(v);
      var l1 = document.createElement('div'); l1.className = 'tip-label'; l1.textContent = 'Cumulative through ' + p.year; tip.appendChild(l1);
      var l2 = document.createElement('div'); l2.className = 'tip-label'; l2.textContent = p.year + ' benefit: ' + shortMoney(p.annual); tip.appendChild(l2);
      tip.style.display = 'block';
      var tx = px + 12; if (tx + tip.offsetWidth > W) tx = px - 12 - tip.offsetWidth;
      tip.style.left = tx + 'px'; tip.style.top = Math.max(0, Math.min(H - tip.offsetHeight, py - tip.offsetHeight / 2)) + 'px';
    }
    function hide() { cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); tip.style.display = 'none'; }
    hit.addEventListener('pointermove', function (ev) {
      var rect = svg.getBoundingClientRect(), mx = ev.clientX - rect.left;
      var yrAt = x0 + (mx - m.left) / iw * (x1 - x0);
      show(Math.round(yrAt - x0));
    });
    hit.addEventListener('pointerleave', hide);
    hit.addEventListener('focus', function () { show(idx); });
    hit.addEventListener('blur', hide);
    hit.addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowLeft') { show(idx - 1); ev.preventDefault(); }
      if (ev.key === 'ArrowRight') { show(idx + 1); ev.preventDefault(); }
    });
  }

  function recalc() {
    var inp = readForm();
    var errs = BCA.validate(inp);
    Object.keys(inp).forEach(function (k) {
      if (typeof inp[k] === 'number' && !isFinite(inp[k]) && errs.indexOf(k) < 0) errs.push(k);
    });
    if (errs.length) {
      var names = errs.map(function (k) {
        var el = document.querySelector('[data-key="' + k + '"]'), lab = el && document.querySelector('label[for="' + el.id + '"]');
        return lab ? lab.textContent.trim() : k;
      });
      $('#errorBox').html('Check these inputs: <strong>' + names.join(', ') + '</strong>. Numbers are required; the analysis period and sensitivity period must be whole numbers from 1 to ' + BCA.YEARS +
        ', and the opening year cannot be before the analysis start year.').prop('hidden', false);
      $('#results').css('opacity', 0.4);
      openBoxesFor(errs);
      return;
    }
    try {
      last = BCA.calculate(inp, data);
    } catch (ex) {
      $('#errorBox').text(ex.message).prop('hidden', false);
      return;
    }
    $('#errorBox').prop('hidden', true);
    $('#results').css('opacity', 1);
    render(last);
    renderChart(last);
  }

  // Open the collapsed input sections that hold the given input keys.
  function openBoxesFor(keys) {
    keys.forEach(function (k) {
      var el = document.querySelector('[data-key="' + k + '"]') || document.querySelector('[data-list="' + k + '"]');
      var box = el && $(el).closest('.collapse');
      if (box && box.length && !box.hasClass('show')) box.collapse('show');
    });
  }

  // ---------- init ----------
  function init(d) {
    data = d;
    fillSelect('geography', BCA.OPTIONS.geography);
    fillSelect('travelScope', BCA.OPTIONS.travelScope);
    fillSelect('travelPurpose', BCA.OPTIONS.travelPurpose);
    fillSelect('facilityType', BCA.OPTIONS.facilityType);
    fillSelect('vocVehicle', BCA.OPTIONS.vocVehicle);
    fillSelect('noiseVehicle', BCA.OPTIONS.noiseVehicle);
    fillSelect('sccCase', BCA.OPTIONS.sccCase);
    buildDynamicRows();
    writeForm(data.inputs);
    $('#bcaForm').on('input change', recalc);
    $('#resetBtn').on('click', function () { writeForm(data.inputs); recalc(); });
    var rz; $(window).on('resize', function () { clearTimeout(rz); rz = setTimeout(function () { if (last) renderChart(last); }, 150); });
    recalc();
  }

  $(function () {
    window.BCA_DATA.then(init, function () { // fetch started in index.html <head>
      $('#errorBox').html('Could not load the calculator data. If you opened this file directly from disk, serve the folder over HTTP instead (for example <code>python3 -m http.server</code>).').prop('hidden', false);
    });
  });
})();
