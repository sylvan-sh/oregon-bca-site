/*
 * Oregon Mode-Based BCA Calculator: calculation chain.
 *
 * A line-by-line port of the workbook "OR Transportation BCA - Mode-Based BCA Calculator v1.6.xlsx".
 * Comments name the sheet and cells each step reproduces. Parameters are looked up by their
 * Parameter Library row, exactly as the workbook formulas do (see scripts/export_workbook.py).
 *
 * Usage: BCA.calculate(inputs, data) where data = data/calculator.json (parameters by category, scc) and inputs follows data.inputs.
 * Works in the browser (window.BCA) and in Node (module.exports).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BCA = factory();
})(this, function () {
  'use strict';

  var YEARS = 51; // every benefit tab uses a fixed 51-row year stream (Baseline!A31:A81)
  var GEOS = ['Statewide', 'Urban', 'Rural'];
  var SCOPES = ['Local', 'Intercity'];
  var PURPOSES = ['Personal', 'Business', 'All purposes'];
  var FACILITIES = ['Interstate', 'Other State Highway', 'Off System'];
  var VOC_VEHICLES = ['Passenger vehicle', 'Motorcycle', 'Truck'];
  var NOISE_VEHICLES = ['Automobile', 'Pickups and Vans'];
  var SCC_CASES = ['2.5% case', 'Reference 2.0%', '1.5% case'];
  var TIME_BASES = ['Mileage-derived', 'Mileage + additional', 'Direct total time change'];
  var CATEGORIES = [
    { key: 'tts', label: 'Travel Time Savings' },
    { key: 'safety', label: 'Safety' },
    { key: 'voc', label: 'Vehicle Operating Costs' },
    { key: 'emissions', label: 'Emissions' },
    { key: 'health', label: 'Health' },
    { key: 'noise', label: 'Noise' }
  ];

  function idx(list, value, name) {
    var i = list.indexOf(value);
    if (i < 0) throw new Error('Unknown ' + name + ': ' + value);
    return i; // 0-based; the workbook's MATCH() is this + 1
  }

  function sum(a) { return a.reduce(function (s, x) { return s + x; }, 0); }
  function num(x) { return typeof x === 'number' && isFinite(x); }
  function ratio(b, c) { return c === 0 ? null : b / c; } // workbook shows "" when cost is 0

  function makeLookup(data) {
    var byRow = {};
    Object.keys(data.parameters).forEach(function (category) { // { category: [{ row, name, value, unit }] }
      data.parameters[category].forEach(function (p) { byRow[p.row] = p.value; });
    });
    var P = function (row) {
      if (!(row in byRow)) throw new Error('Parameter Library row ' + row + ' missing');
      return byRow[row];
    };
    // Parameter Library!N232:Q288 lookup; IFERROR(...,0) when the year is outside the table
    var scc = function (year, caseIdx) {
      var r = data.scc.byYear[String(year)];
      return r ? r[caseIdx] : 0;
    };
    return { P: P, scc: scc };
  }

  // Baseline!A31:F81 master timeline
  function timeline(inp, period, rate) {
    var end = inp.startYear + period - 1; // Baseline!B13
    var rows = [];
    for (var i = 0; i < YEARS; i++) {
      var year = inp.startYear + i;
      var operating = year >= inp.openingYear && year <= end ? 1 : 0;
      var realization = operating === 0 ? 0 :
        year === inp.openingYear ? inp.realization1 :
        year === inp.openingYear + 1 ? inp.realization2 : inp.realizationFull;
      var growth = operating === 1 ? Math.pow(1 + inp.growth, year - inp.openingYear) : 0;
      var discount = i < period ? 1 / Math.pow(1 + rate, i) : 0;
      rows.push({ year: year, t: i, operating: operating, realization: realization, growth: growth, discount: discount });
    }
    return { end: end, rows: rows };
  }

  // Common block on each benefit tab: F = steady * realization * growth, H = F * discount
  function stream(steady, tl, openingYear, yearlyFn) {
    var annual = tl.rows.map(function (r) {
      return yearlyFn ? yearlyFn(r) : steady * r.realization * r.growth;
    });
    var pv = sum(annual.map(function (v, i) { return v * tl.rows[i].discount; }));
    var open = 0;
    tl.rows.forEach(function (r, i) { if (r.year === openingYear) open = annual[i]; });
    return { steady: steady, firstYear: open, pv: pv, annual: annual };
  }

  function calculate(inp, data) {
    var L = makeLookup(data), P = L.P;
    var g = idx(GEOS, inp.geography, 'geography');
    var tl = timeline(inp, inp.analysisPeriod, inp.discountRate);
    var out = { inputs: inp, timeline: tl, categories: {}, detail: {} };

    // ---------- Travel Time Savings ----------
    var scope = idx(SCOPES, inp.travelScope, 'travel scope');
    var purpose = idx(PURPOSES, inp.travelPurpose, 'travel purpose');
    var vottTable = [ // E19:J21 (rows = geography; cols = local P/B/All, intercity P/B/All)
      [126, 127, 128, 129, 130, 131],
      [132, 134, 136, 138, 140, 142],
      [133, 135, 137, 139, 141, 143]
    ];
    var vott = P(vottTable[g][purpose + (scope === 1 ? 3 : 0)]);  // B23
    var vottActive = P([149, 150, 151][g]);                     // B24
    var occupancy = P([99, 100, 101][g]);                       // B25
    var autoPM = inp.autoVMT * occupancy;                       // B33
    var hoursDerived = [                                        // E11:E14
      -autoPM * P(88) / (60 * P(85)),
      -inp.transitPMT / P(23),
      -inp.walkPMT * P(89) / (60 * P(86)),
      -inp.bikePMT * P(90) / (60 * P(87))
    ];
    var hours = hoursDerived.map(function (e, i) {             // G11:G14
      var basis = inp.timeBasis[i], f = inp.timeInput[i] || 0;
      idx(TIME_BASES, basis, 'time basis');
      return basis === 'Mileage-derived' ? e : basis === 'Mileage + additional' ? e + f : f;
    });
    var ttsValues = [vott, vott, vottActive, vottActive];       // H11:H14
    var ttsRows = hours.map(function (h, i) { return h * ttsValues[i]; }); // I11:I14
    out.categories.tts = stream(sum(ttsRows), tl, inp.openingYear);
    out.detail.tts = { vott: vott, vottActive: vottActive, occupancy: occupancy, autoPersonMiles: autoPM,
      hoursDerived: hoursDerived, hours: hours, values: ttsRows };

    // ---------- Safety ----------
    var fac = idx(FACILITIES, inp.facilityType, 'facility type');
    var rates = [[162, 163, 164], [165, 166, 167], [168, 169, 170]][g].map(P); // B21:B23
    var crashValues = [
      P([[175, 176, 177], [181, 182, 183], [187, 188, 189]][g][fac]),          // B24
      P([[172, 173, 174], [178, 179, 180], [184, 185, 186]][g][fac]),          // B25
      P(171)                                                                     // B26
    ];
    var crashes = rates.map(function (r) { return -inp.autoVMT * r / 1e6; });   // D11:D13
    var safetyRows = crashes.map(function (c, i) { return c * crashValues[i]; }); // F11:F13
    out.categories.safety = stream(sum(safetyRows), tl, inp.openingYear);
    out.detail.safety = { rates: rates, values: crashValues, crashes: crashes, benefits: safetyRows };

    // ---------- Vehicle Operating Costs ----------
    var veh = idx(VOC_VEHICLES, inp.vocVehicle, 'VOC vehicle type');
    var shares = [[113, 114, 115], [116, 117, 118], [119, 120, 121]][g].map(P); // B23:B25
    var mpgRow = 209 + 6 * g + 2 * veh;                                          // F25:G33
    var mpgGas = P(mpgRow), mpgDiesel = P(mpgRow + 1);
    var costPerMile = [P(203) / mpgGas, P(204) / mpgDiesel, P(205)];            // E11:E13
    var vmtByFuel = shares.map(function (s) { return inp.autoVMT * s; });        // C11:C13
    var fuelCost = vmtByFuel.map(function (m, i) { return m * costPerMile[i]; }); // F11:F13
    var nonFuel = shares[0] * P(206) + shares[1] * P(207) + shares[2] * P(208);  // B31
    var nonFuelChange = inp.autoVMT * nonFuel;                                   // B32 / F14
    var transitCost = inp.transitPMT * P(227);                                   // F15
    var vocSteady = -(sum(fuelCost) + nonFuelChange + transitCost);              // B4
    out.categories.voc = stream(vocSteady, tl, inp.openingYear);
    out.detail.voc = { shares: shares, mpg: [mpgGas, mpgDiesel], costPerMile: costPerMile,
      fuelCost: fuelCost, nonFuelPerMile: nonFuel, nonFuelChange: nonFuelChange, transitCost: transitCost };

    // ---------- Emissions ----------
    var sccIdx = idx(SCC_CASES, inp.sccCase, 'SCC case');
    var emRates = [0, 1, 2, 3, 4].map(function (k) { return P(247 + 5 * g + k); }); // B11:B15
    var emCosts = [0, 1, 2, 3, 4].map(function (k) { return P(264 + k); });         // E11:E15
    var tons = emRates.map(function (r) { return inp.autoVMT * r / 1e6; });         // D11:D15
    var pollutantBenefits = tons.map(function (t, k) { return -t * emCosts[k]; });  // F11:F15
    var criteria = sum(pollutantBenefits);                                          // B22
    var co2 = inp.includeCO2 === 'Yes' ? inp.autoVMT * P(262) / 1e6 : 0;            // B24
    var sccOpen = L.scc(inp.openingYear, sccIdx);                                   // B26
    var emSteady = criteria - co2 * sccOpen;                                        // B27 / B4
    out.categories.emissions = stream(emSteady, tl, inp.openingYear, function (r) {
      var crit = criteria * r.realization * r.growth;                               // I
      var co2y = co2 * r.realization * r.growth;                                    // J
      var sccY = r.operating === 0 ? 0 : L.scc(r.year, sccIdx);                     // K
      return crit - co2y * sccY;                                                    // F = I + L
    });
    out.detail.emissions = { rates: emRates, costs: emCosts, tons: tons, pollutantBenefits: pollutantBenefits,
      criteria: criteria, co2Tons: co2, sccOpeningYear: sccOpen };

    // ---------- Health ----------
    var dailyWage = P([42, 43, 44][g]) * P(24);                                    // B21
    var health = [
      { pm: inp.walkPMT, atl: P(86), elig: P(20), mort: P(277), commute: P(91), trips: P(93) },
      { pm: inp.bikePMT, atl: P(87), elig: P(21), mort: P(278), commute: P(92), trips: P(94) }
    ].map(function (m) {
      var newTrips = m.pm / m.atl;                                  // D
      var shifted = newTrips * m.elig * P(273);                     // E
      var mortality = shifted * m.mort;                             // F
      var commuteTrips = newTrips * m.commute;                      // G
      var workers = commuteTrips / m.trips;                         // H
      var absenteeism = workers * dailyWage * P(279);               // I
      return { trips: newTrips, shiftedTrips: shifted, mortality: mortality, workers: workers,
        absenteeism: absenteeism, total: mortality + absenteeism };
    });
    out.categories.health = stream(health[0].total + health[1].total, tl, inp.openingYear);
    out.detail.health = { dailyWage: dailyWage, walk: health[0], bike: health[1] };

    // ---------- Noise ----------
    var nv = idx(NOISE_VEHICLES, inp.noiseVehicle, 'noise vehicle type');
    var noiseRate = P([[288, 289], [293, 294], [298, 299]][g][nv]);  // B21 (cents/mile)
    out.categories.noise = stream(-inp.autoVMT * noiseRate / 100, tl, inp.openingYear);
    out.detail.noise = { centsPerMile: noiseRate };

    // ---------- Output Summary: core results ----------
    var keys = CATEGORIES.map(function (c) { return c.key; });
    var pick = function (f) { return sum(keys.map(function (k) { return out.categories[k][f]; })); };
    var pvB = pick('pv');
    var realizationSum = sum(tl.rows.map(function (r) { return r.realization; }));
    var gross = Math.abs(autoPM) + Math.abs(inp.transitPMT) + Math.abs(inp.walkPMT) + Math.abs(inp.bikePMT);
    out.totals = {
      steady: pick('steady'), firstYear: pick('firstYear'), pv: pvB,
      pvCost: inp.pvCost, npv: pvB - inp.pvCost, bcr: ratio(pvB, inp.pvCost)
    };
    out.miles = {
      gross: gross,                                                          // B26
      net: autoPM + inp.transitPMT + inp.walkPMT + inp.bikePMT,              // B27
      firstYear: gross * inp.realization1,                                   // B28
      total: gross * realizationSum                                          // B29
    };
    out.totals.pvPerMile = out.miles.total === 0 ? null : pvB / out.miles.total; // E19

    // ---------- Equity Welfare ----------
    var incomes = [0, 1, 2, 3, 4].map(function (q) {                       // Scenario Inputs B42:B46
      if (inp.incomeBasis === 'Calculator default') return P(50 + 5 * g + q);
      var c = inp.customIncome[q];
      return num(c) && c > 0 ? c : null;
    });
    var complete = incomes.every(function (x) { return x !== null && x > 0; });
    var avg = complete ? sum(incomes) / 5 : null;                             // C14:C18
    var weight = function (e) {                                               // D/E/F 14:18
      return incomes.map(function (inc) {
        if (inc === null || avg === null) return null;
        return inp.equityRequired === 'Yes' ? Math.pow(avg / inc, e) : 1;
      });
    };
    var wPrimary = weight(inp.elasticity), wLow = weight(inp.elasticityLow), wHigh = weight(inp.elasticityHigh);
    var nSel = inp.selectedQuintiles.filter(Boolean).length;                  // B23
    var shareQ = inp.selectedQuintiles.map(function (sel) {                   // B28:B32
      if (inp.distribution === 'Equal') return 0.2;
      if (nSel === 0) return 0;
      return sel ? 1 / nSel : 0;
    });
    var unweighted = shareQ.map(function (s) { return pvB * s; });            // C28:C32
    var weighted = unweighted.map(function (u, q) {                           // E28:E32
      return wPrimary[q] === null ? NaN : u * wPrimary[q];                    // Excel gives #VALUE!
    });
    var sumproduct = function (w) {                                           // SUMPRODUCT treats "" as 0
      return sum(unweighted.map(function (u, q) { return w[q] === null ? 0 : u * w[q]; }));
    };
    var eqPV = sum(weighted);                                                 // B9
    out.equity = {
      incomes: incomes, average: avg, shares: shareQ, weights: wPrimary,
      unweighted: unweighted, weighted: weighted,
      pv: eqPV, npv: eqPV - inp.pvCost, bcr: ratio(eqPV, inp.pvCost),
      elasticityRows: [
        { label: 'No weighting', elasticity: 0, pv: pvB },
        { label: 'Lower elasticity', elasticity: inp.elasticityLow, pv: sumproduct(wLow) },
        { label: 'Primary elasticity', elasticity: inp.elasticity, pv: sumproduct(wPrimary) },
        { label: 'Higher elasticity', elasticity: inp.elasticityHigh, pv: sumproduct(wHigh) }
      ].map(function (r) {
        r.cost = inp.pvCost; r.npv = r.pv - inp.pvCost; r.bcr = ratio(r.pv, inp.pvCost); return r;
      })
    };
    out.totals.weightedPvPerMile = out.miles.total === 0 ? null : eqPV / out.miles.total; // E20

    // ---------- Sensitivity ----------
    var annualTotal = tl.rows.map(function (r, i) {                           // I18:I68
      return sum(keys.map(function (k) { return out.categories[k].annual[i]; }));
    });
    var testRate = inp.sensDiscountRate, testPeriod = inp.sensPeriodYears;
    var pvRate = sum(annualTotal.map(function (v, i) { return v / Math.pow(1 + testRate, i); })); // D11
    var steadyNoEm = out.categories.tts.steady + out.categories.safety.steady + out.categories.voc.steady +
      out.categories.health.steady + out.categories.noise.steady;
    var pvPeriod = sum(tl.rows.map(function (r) {                            // D12 = SUM(L18:L68)
      var on = r.year >= inp.openingYear && r.t < testPeriod ? 1 : 0;        // M
      if (!on) return 0;
      var real = r.year === inp.openingYear ? inp.realization1 :
        r.year === inp.openingYear + 1 ? inp.realization2 : inp.realizationFull;   // N
      var gr = Math.pow(1 + inp.growth, r.year - inp.openingYear);                 // O
      var p = (steadyNoEm + criteria - co2 * L.scc(r.year, sccIdx)) * real * gr;   // P
      var q = r.t < testPeriod ? 1 / Math.pow(1 + inp.discountRate, r.t) : 0;      // Q
      return p * q;
    }));
    var pvAgg = pvB * inp.sensAggregateFactor;                                     // D13
    var baseBcr = ratio(pvB, inp.pvCost);
    out.sensitivity = [
      { key: 'discount', label: 'Discount rate', include: inp.sensDiscount, base: inp.discountRate, test: testRate, pv: pvRate },
      { key: 'period', label: 'Analysis period', include: inp.sensPeriod, base: inp.analysisPeriod, test: testPeriod, pv: pvPeriod },
      { key: 'aggregate', label: 'Aggregate benefits', include: inp.sensAggregate, base: 1, test: inp.sensAggregateFactor, pv: pvAgg }
    ].map(function (s) {
      s.cost = inp.pvCost; s.npv = s.pv - inp.pvCost; s.bcr = ratio(s.pv, inp.pvCost);
      s.npvChange = s.include === 'Yes' ? s.npv - out.totals.npv : null;           // H11:H13
      s.bcrChange = s.include === 'Yes' && s.bcr !== null && baseBcr !== null ? s.bcr - baseBcr : null; // I
      return s;
    });
    out.annualTotal = annualTotal;
    return out;
  }

  function validate(inp) {
    var errs = [];
    ['autoVMT', 'transitPMT', 'walkPMT', 'bikePMT', 'pvCost'].forEach(function (k) {
      if (!num(inp[k])) errs.push(k);
    });
    if (!(inp.analysisPeriod >= 1 && inp.analysisPeriod <= YEARS && Math.round(inp.analysisPeriod) === inp.analysisPeriod))
      errs.push('analysisPeriod');
    if (!(inp.sensPeriodYears >= 1 && inp.sensPeriodYears <= YEARS)) errs.push('sensPeriodYears');
    if (!num(inp.discountRate) || inp.discountRate <= -1) errs.push('discountRate');
    if (!(inp.openingYear >= inp.startYear)) errs.push('openingYear');
    return errs;
  }

  return {
    calculate: calculate, validate: validate, CATEGORIES: CATEGORIES, YEARS: YEARS,
    OPTIONS: { geography: GEOS, travelScope: SCOPES, travelPurpose: PURPOSES, facilityType: FACILITIES,
      vocVehicle: VOC_VEHICLES, noiseVehicle: NOISE_VEHICLES, sccCase: SCC_CASES, timeBasis: TIME_BASES }
  };
});
