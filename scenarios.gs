/**
 * SCENARIOS — "Path to the Title"
 * Works out how each manager can still win or lose every category and the
 * whole contest, and hands it to publish_to_github.gs as data.scenarios.
 *
 * How it runs: publishToGithub() calls readScenarios_(ss), which rebuilds
 * everything from the live sheet each publish. Nothing to trigger by hand.
 * To preview without publishing, run updateScenarios() from the editor; it
 * writes the result to the Scenarios tab (JSON in A1, a readable table below).
 *
 * Inputs (read-only):
 *   Home_Content!A5          week label, e.g. "Week 13 Recap"
 *   Standings!A2:S5          raw scores + tier points per category
 *   FanDuel_Data!B3:E20      weekly FanDuel scores (Ben, Caleb, Kyle, Mason)
 *   Sleeper_Pickems_Data!B3:E20  weekly correct picks
 *
 * The future is simulated SC_SIMS times from each manager's own weekly
 * average and spread. The random seed comes from the data, so the same
 * sheet always gives the same text and no-op publishes stay no-ops.
 */

// ==== CONFIG ====
const SC_MANAGERS = ['Ben', 'Caleb', 'Kyle', 'Mason'];
const SC_END = { sleeperPts: 14, sleeperPlacement: 17, fanduel: 18, pickem: 18 };
const SC_SIMS = 4000;
const SC_SLEEPER_WEEKLY_SD = 28;   // no weekly Sleeper matrix in the sheet, so a typical spread
const SC_LIKELY = 0.8;             // leader keeps 1st in 80%+ of sims → LIKELY

// Category keys match PILLARS in js/state.js
const SC_CATS = {
  fdWins:          { title: 'FanDuel · Wins',   raw: 11, tier: 12 },
  fdTop5Total:     { title: 'FanDuel · Top 5',  raw: 7,  tier: 8, topN: 5 },
  fdTop10Total:    { title: 'FanDuel · Top 10', raw: 9,  tier: 10, topN: 10 },
  fdSeasonTotal:   { title: 'FanDuel · Total',  raw: 5,  tier: 6 },
  sleeperPts:      { title: 'Sleeper · Points', raw: 1,  tier: 2 },
  sleeperPlacement:{ title: 'Sleeper · Final Placement', raw: 13, tier: 14 },
  pickem:          { title: "Pick'em",          raw: 3,  tier: 4 },
  playoffs:        { title: 'Playoff Pool',     raw: 15, tier: 16 },
};
const SC_SIMULATED = ['fdWins', 'fdTop5Total', 'fdTop10Total', 'fdSeasonTotal', 'sleeperPts', 'pickem'];

// ============================================================
// Entry points
// ============================================================
function updateScenarios() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sc = buildScenarios_(ss);
  writeScenariosSheet_(ss, sc);
  Logger.log(JSON.stringify(sc, null, 2));
  return sc;
}

// Called from buildDashboardJson_ in publish_to_github.gs. Never blocks a
// publish: if anything goes wrong it logs and the app hides the scenarios.
function readScenarios_(ss) {
  try {
    const sc = buildScenarios_(ss);
    if (sc) writeScenariosSheet_(ss, sc);
    return sc;
  } catch (e) {
    Logger.log('Scenario engine failed, publishing without scenarios: ' + (e && e.stack || e));
    return null;
  }
}

// ============================================================
// Build
// ============================================================
function buildScenarios_(ss) {
  const label = String(ss.getSheetByName('Home_Content').getRange('A5').getValue() || '');
  const m = /\d+/.exec(label);
  if (!m) return null;                       // preseason / keeper review: nothing to say yet
  const done = Number(m[0]);

  const st = readStandings_(ss);
  const fdWeeks = readWeekly_(ss, 'FanDuel_Data', done);
  const pkWeeks = readWeekly_(ss, 'Sleeper_Pickems_Data', done);

  const left = {
    fanduel: Math.max(0, SC_END.fanduel - done),
    sleeperPts: Math.max(0, SC_END.sleeperPts - done),
    pickem: Math.max(0, SC_END.pickem - done),
  };
  const weeksLeft = key => key.indexOf('fd') === 0 ? left.fanduel : key === 'sleeperPts' ? left.sleeperPts : left.pickem;

  // per-manager weekly model
  const model = {};
  SC_MANAGERS.forEach(name => {
    const fd = fdWeeks[name].filter(v => v > 0);
    const pk = pkWeeks[name];
    const sleeperWeeks = Math.max(1, Math.min(done, SC_END.sleeperPts));
    model[name] = {
      fdMean: scMean_(fd, 120), fdSd: Math.max(12, scSd_(fd, 25)),
      pkMean: scMean_(pk, 8), pkSd: Math.max(1, scSd_(pk, 2)),
      slMean: st.raw.sleeperPts[name] / sleeperWeeks, slSd: SC_SLEEPER_WEEKLY_SD,
    };
  });

  const rng = scRng_(scSeed_(done, st, fdWeeks, pkWeeks));
  const simOnce = horizon => simulate_(st, fdWeeks, model, rng, horizon, left);

  // ---- full-season sims ----
  const holds = {}, gain = {}, titleCount = {}, lastCount = {};
  SC_SIMULATED.forEach(k => { holds[k] = 0; gain[k] = {}; SC_MANAGERS.forEach(n => { gain[k][n] = 0; }); });
  const placeCount = {}, totalsSeen = {};
  SC_MANAGERS.forEach(n => { titleCount[n] = 0; lastCount[n] = 0; placeCount[n] = [0, 0, 0, 0]; totalsSeen[n] = []; });
  const leaderNow = {};
  SC_SIMULATED.forEach(k => { leaderNow[k] = scLeader_(st.raw[k]); });

  for (let s = 0; s < SC_SIMS; s++) {
    const out = simOnce(null);
    const totals = {};
    SC_MANAGERS.forEach(n => { totals[n] = st.fixedPts[n]; });
    SC_SIMULATED.forEach(k => {
      const pts = scRankPoints_(out[k], true);
      if (pts[leaderNow[k]] === 4) holds[k]++;
      SC_MANAGERS.forEach(n => { totals[n] += pts[n]; gain[k][n] += pts[n] - st.tier[k][n]; });
    });
    scShare_(totals, true, titleCount);
    scShare_(totals, false, lastCount);
    scPlaces_(totals, placeCount);
    SC_MANAGERS.forEach(n => totalsSeen[n].push(totals[n]));
  }
  const pct = (c) => Math.round(100 * c / SC_SIMS);

  // ---- one-week sims: how likely each adjacent pair flips next week ----
  const flips = {};
  SC_SIMULATED.forEach(k => { flips[k] = {}; });
  const ONE_WEEK = 1500;
  for (let s = 0; s < ONE_WEEK; s++) {
    const out = simOnce(1);
    SC_SIMULATED.forEach(k => {
      if (weeksLeft(k) === 0) return;
      const order = scOrder_(st.raw[k]);
      for (let i = 0; i < order.length - 1; i++) {
        const a = order[i], b = order[i + 1];
        if (st.raw[k][a] === st.raw[k][b]) continue;
        const id = a + '>' + b;
        if (out[k][b] > out[k][a]) flips[k][id] = (flips[k][id] || 0) + 1;
      }
    });
  }

  // ---- per-category status + lines ----
  const categories = {};
  SC_SIMULATED.forEach(k => {
    const W = weeksLeft(k);
    if (W === 0) { categories[k] = { status: 'LOCKED', lines: [], final: scFinalText_(st.tier[k]) }; return; }
    const holdPct = holds[k] / SC_SIMS;
    const status = holdPct >= SC_LIKELY ? 'LIKELY' : 'OPEN';
    const lines = k === 'fdWins' ? winsLines_(st.raw[k], W)
      : linesForTotals_(k, st.raw[k], W, model, pct(holds[k]));
    categories[k] = { status: status, lines: lines };
  });

  // Sleeper placement: set by the Sleeper playoff bracket, not simulated
  const placeDone = done >= SC_END.sleeperPlacement;
  categories.sleeperPlacement = placeDone
    ? { status: 'LOCKED', lines: [], final: scFinalText_(st.tier.sleeperPlacement) }
    : { status: 'OPEN', lines: placementLines_(st.raw.sleeperPlacement) };

  // Playoff pool: the app locks it itself once the Super Bowl winner is in
  categories.playoffs = { status: 'OPEN', lines: poolLines_(st.raw.playoffs) };

  const thisWeek = thisWeekRows_(st, categories, flips, ONE_WEEK, weeksLeft);
  const dogWatch = dogWatchLines_(st, lastCount, gain, pct);

  // finish-place odds (1st..4th, % of sims) and the middle 80% of final totals
  const odds = { title: {}, last: {}, places: {}, totals: {} };
  SC_MANAGERS.forEach(n => {
    odds.places[n] = scRoundTo100_(placeCount[n].map(c => 100 * c / SC_SIMS));
    odds.title[n] = odds.places[n][0];
    odds.last[n] = odds.places[n][3];
    const t = totalsSeen[n].slice().sort((a, b) => a - b);
    const q = f => Math.round(t[Math.min(t.length - 1, Math.floor(f * t.length))] * 2) / 2;
    odds.totals[n] = { now: st.total[n], low: q(0.1), mid: q(0.5), high: q(0.9) };
  });

  return {
    asOf: label,
    sims: SC_SIMS,
    thisWeek: thisWeek,
    dogWatch: dogWatch,
    categories: categories,
    odds: odds,
  };
}

// ============================================================
// Simulation
// ============================================================
// horizon: null = rest of each competition, or a number of weeks (capped).
function simulate_(st, fdWeeks, model, rng, horizon, left) {
  const cap = w => horizon == null ? w : Math.min(w, horizon);
  const Wfd = cap(left.fanduel), Wsl = cap(left.sleeperPts), Wpk = cap(left.pickem);
  const out = { fdWins: {}, fdTop5Total: {}, fdTop10Total: {}, fdSeasonTotal: {}, sleeperPts: {}, pickem: {} };

  const future = {};
  SC_MANAGERS.forEach(n => {
    future[n] = [];
    for (let w = 0; w < Wfd; w++) future[n].push(Math.max(40, model[n].fdMean + model[n].fdSd * scNorm_(rng)));
  });
  SC_MANAGERS.forEach(n => {
    const all = fdWeeks[n].filter(v => v > 0).concat(future[n]);
    const sorted = all.slice().sort((a, b) => b - a);
    out.fdSeasonTotal[n] = st.raw.fdSeasonTotal[n] + future[n].reduce((s, v) => s + v, 0);
    out.fdTop5Total[n] = sorted.slice(0, 5).reduce((s, v) => s + v, 0);
    out.fdTop10Total[n] = sorted.slice(0, 10).reduce((s, v) => s + v, 0);
    out.fdWins[n] = st.raw.fdWins[n];

    let sl = st.raw.sleeperPts[n];
    for (let w = 0; w < Wsl; w++) sl += model[n].slMean + model[n].slSd * scNorm_(rng);
    out.sleeperPts[n] = sl;

    let pk = st.raw.pickem[n];
    for (let w = 0; w < Wpk; w++) pk += Math.max(0, Math.round(model[n].pkMean + model[n].pkSd * scNorm_(rng)));
    out.pickem[n] = pk;
  });
  for (let w = 0; w < Wfd; w++) {                 // weekly high score wins; ties all get one
    const best = Math.max.apply(null, SC_MANAGERS.map(n => future[n][w]));
    SC_MANAGERS.forEach(n => { if (future[n][w] === best) out.fdWins[n]++; });
  }
  return out;
}

// ============================================================
// Text
// ============================================================
function linesForTotals_(key, raw, W, model, holdPct) {
  const o = scOrder_(raw);
  const isPicks = key === 'pickem';
  const verb = isPicks ? 'out-pick' : 'outscore';
  const g = (a, b) => raw[a] - raw[b];
  const lines = [];
  const cfg = SC_CATS[key];

  // 1) the race for 1st
  const gap1 = g(o[0], o[1]);
  if (gap1 === 0) {
    lines.push({ who: o[0] + ' and ' + o[1], text: 'are tied for 1st.' });
  } else if (cfg.topN) {
    lines.push({ who: o[1], text: 'is ' + scNum_(gap1) + ' back of ' + o[0] + '. Only weeks better than his ' +
      cfg.topN + 'th-best score count, and ' + o[0] + ' holds 1st in ' + holdPct + '% of sims.' });
  } else if (W === 1) {
    lines.push({ who: o[1], text: 'needs to ' + verb + ' ' + o[0] + ' by ' + scNeed_(gap1, isPicks) + ' this week to take 1st.' });
  } else if (isPicks) {
    lines.push({ who: o[1], text: 'needs ' + scPicks_(gap1) + ' more correct picks than ' + o[0] + ' over the last ' + W +
      ' weeks to take 1st. ' + o[0] + ' holds on in ' + holdPct + '% of sims.' });
  } else {
    lines.push({ who: o[1], text: 'needs ~' + scPerWeek_(gap1 / W, isPicks) + ' a week on ' + o[0] +
      ' to take 1st. ' + o[0] + ' holds on in ' + holdPct + '% of sims.' });
  }

  // 2) whichever lower battle is closer: 2nd vs 3rd, or getting out of last
  const sdOf = n => key === 'sleeperPts' ? model[n].slSd : isPicks ? model[n].pkSd : model[n].fdSd;
  const z = (a, b) => Math.abs(g(a, b)) / Math.sqrt(sdOf(a) * sdOf(a) + sdOf(b) * sdOf(b));
  const mid = z(o[1], o[2]), bottom = z(o[2], o[3]);
  if (mid <= bottom) {
    const gap = g(o[1], o[2]);
    lines.push(gap === 0
      ? { who: o[1] + ' and ' + o[2], text: 'are tied, splitting 2.5 pts each.' }
      : { who: o[1] + ' vs ' + o[2], text: scNum_(gap) + ' apart for 3 pts vs 2.' + (W === 1 ? ' Final week.' : '') });
  } else {
    const gap = g(o[2], o[3]);
    if (gap === 0) lines.push({ who: o[2] + ' and ' + o[3], text: 'are tied at the bottom.' });
    else if (W === 1) lines.push({ who: o[3], text: 'needs to ' + verb + ' ' + o[2] + ' by ' + scNeed_(gap, isPicks) + ' this week to get out of last here.' });
    else if (cfg.topN) lines.push({ who: o[3], text: 'is ' + scNum_(gap) + ' back of ' + o[2] + ' for 2 pts vs 1.' });
    else if (isPicks) lines.push({ who: o[3], text: 'needs ' + scPicks_(gap) + ' more correct picks than ' + o[2] + ' over the last ' + W + ' weeks to get off the bottom.' });
    else lines.push({ who: o[3], text: 'needs ~' + scPerWeek_(gap / W, isPicks) + ' a week on ' + o[2] + ' to get off the bottom.' });
  }
  return lines;
}

function winsLines_(raw, W) {
  const o = scOrder_(raw);
  const L = o[0], lead = raw[o[0]], second = raw[o[1]];
  const lines = [];
  if (lead > second + W) {
    lines.push({ who: L, text: 'has clinched 1st (4 pts).' });
  } else {
    // L wins x of W; the next-best can win at most W - x
    const x = Math.max(1, Math.floor((second + W - lead) / 2) + 1);
    if (x <= W) lines.push({ who: L, text: 'clinches the 4 pts with ' + x + ' more win' + (x === 1 ? '' : 's') + '.' });
    else lines.push({ who: o[0] + ' vs ' + o[1], text: (lead - second) + ' wins apart with ' + W + ' weeks left.' });
  }
  const last = o[3], third = o[2];
  const k = raw[third] - raw[last] + 1;
  const passWho = raw[o[1]] === raw[third] && o[1] !== L ? o[1] + ' and ' + third : third;
  const cantCatch = raw[last] + W < lead ? "can't catch " + L + ' (max ' + (raw[last] + W) + ')' : '';
  let text;
  if (k <= W) text = (cantCatch ? cantCatch + ', but ' : '') + 'needs ' + k + ' win' + (k === 1 ? '' : 's') + ' to pass ' + passWho + '.';
  else text = cantCatch ? cantCatch + ' or climb out of last here.' : "can't climb out of last here.";
  lines.push({ who: last, text: text });
  return lines;
}

function placementLines_(raw) {
  const o = SC_MANAGERS.slice().sort((a, b) => (raw[a] || 99) - (raw[b] || 99));
  if (!raw[o[0]]) return [];
  return [
    { who: o[0], text: 'holds 1st for now. Places are final after Wk ' + SC_END.sleeperPlacement + '.' },
    { who: o[3], text: 'is in 4th. Each spot he climbs is worth +1.' },
  ];
}

function poolLines_(raw) {
  const o = scOrder_(raw);
  const gap = raw[o[0]] - raw[o[1]];
  if (raw[o[0]] === raw[o[3]]) {
    return [{ who: 'All four', text: 'are tied at ' + scNum_(raw[o[0]]) + '. Points come in as division winners and playoff games are decided.' }];
  }
  return [{ who: o[0], text: gap === 0 ? 'is tied with ' + o[1] + ' for 1st.' : 'leads by ' + scNum_(gap) + '.' }];
}

function thisWeekRows_(st, categories, flips, nSims, weeksLeft) {
  const rows = [];
  const used = {};
  // 1) anything in its final week
  SC_SIMULATED.forEach(k => {
    if (rows.length < 3 && weeksLeft(k) === 1 && categories[k].lines.length) {
      rows.push({ title: SC_CATS[k].title, tag: 'FINAL WEEK', lines: [categories[k].lines[0]] });
      used[k] = true;
    }
  });
  // 2) FanDuel Wins one or two wins from clinching
  const w = categories.fdWins;
  if (rows.length < 3 && !used.fdWins && w && w.status !== 'LOCKED' && w.lines.length &&
      /clinches the 4 pts with [12] more win/.test(w.lines[0].text)) {
    rows.push({ title: SC_CATS.fdWins.title, tag: 'CLINCH WATCH', lines: [w.lines[0]] });
    used.fdWins = true;
  }
  // 3) the closest flips next week
  const cands = [];
  SC_SIMULATED.forEach(k => {
    if (used[k] || weeksLeft(k) === 0) return;
    Object.keys(flips[k]).forEach(id => {
      const ab = id.split('>');
      cands.push({ k: k, a: ab[0], b: ab[1], p: flips[k][id] / nSims });
    });
  });
  cands.sort((x, y) => y.p - x.p);
  cands.forEach(c => {
    if (rows.length >= 3 || used[c.k] || c.p < 0.15) return;
    const gap = st.raw[c.k][c.a] - st.raw[c.k][c.b];
    const hi = st.tier[c.k][c.a], lo = st.tier[c.k][c.b];
    rows.push({ title: SC_CATS[c.k].title, tag: 'SWING', lines: [{ who: c.a + ' vs ' + c.b,
      text: scNum_(gap) + ' apart for ' + scNum_(hi) + ' pts vs ' + scNum_(lo) + '. ' +
        c.b + ' flips it ' + Math.round(c.p * 100) + '% of the time this week.' }] });
    used[c.k] = true;
  });
  return rows;
}

function dogWatchLines_(st, lastCount, gain, pct) {
  const o = SC_MANAGERS.slice().sort((a, b) => st.total[a] - st.total[b]);
  const last = o[0], next = o[1];
  const lines = [];
  const gap = st.total[next] - st.total[last];
  lines.push({ who: last, text: (gap === 0 ? 'is tied with ' + next + ' at the bottom' : 'is ' + scNum_(gap) + ' behind ' + next) +
    ' and ends up last in ' + pct(lastCount[last]) + '% of sims.' });

  // the category where he gains the most points on average
  let best = null;
  SC_SIMULATED.forEach(k => {
    const avg = gain[k][last] / SC_SIMS;
    if (avg > 0.05 && (!best || avg > best.avg)) best = { k: k, avg: avg };
  });
  if (best) {
    const raw = st.raw[best.k];
    const ahead = SC_MANAGERS.filter(n => raw[n] > raw[last]).sort((a, b) => raw[a] - raw[b])[0];
    if (ahead) lines.push({ who: 'Best way out:', text: SC_CATS[best.k].title + ', where he’s ' + scNum_(raw[ahead] - raw[last]) + ' back of ' + ahead + '.' });
  }
  lines.push({ who: next, text: 'is next man down (' + pct(lastCount[next]) + '% to finish last).' });
  return lines;
}

function scFinalText_(tierMap) {
  return 'Final: ' + SC_MANAGERS.slice().sort((a, b) => tierMap[b] - tierMap[a])
    .map(n => n + ' ' + scNum_(tierMap[n])).join(' · ');
}

// ============================================================
// Sheet I/O
// ============================================================
function readStandings_(ss) {
  const rows = ss.getSheetByName('Standings').getRange(2, 1, 4, 19).getValues();
  const raw = {}, tier = {};
  Object.keys(SC_CATS).forEach(k => { raw[k] = {}; tier[k] = {}; });
  const total = {}, fixedPts = {};
  rows.forEach(r => {
    const n = String(r[0]).trim();
    if (SC_MANAGERS.indexOf(n) < 0) return;
    Object.keys(SC_CATS).forEach(k => {
      raw[k][n] = Number(r[SC_CATS[k].raw]) || 0;
      tier[k][n] = Number(r[SC_CATS[k].tier]) || 0;
    });
    total[n] = Number(r[18]) || 0;
    // points the sims don't touch: placement, playoff pool, MVP bonus
    fixedPts[n] = tier.sleeperPlacement[n] + tier.playoffs[n] + (Number(r[17]) || 0);
  });
  SC_MANAGERS.forEach(n => { if (!(n in total)) throw new Error('Standings is missing ' + n); });
  return { raw: raw, tier: tier, total: total, fixedPts: fixedPts };
}

function readWeekly_(ss, sheetName, done) {
  const out = {};
  SC_MANAGERS.forEach(n => { out[n] = []; });
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return out;
  const rows = sheet.getRange(3, 2, Math.max(1, Math.min(done, 18)), 4).getValues();
  rows.forEach(r => SC_MANAGERS.forEach((n, i) => out[n].push(Number(r[i]) || 0)));
  return out;
}

function writeScenariosSheet_(ss, sc) {
  let sheet = ss.getSheetByName('Scenarios');
  if (!sheet) sheet = ss.insertSheet('Scenarios');
  sheet.clear();
  sheet.getRange('A1').setValue(JSON.stringify(sc));
  sheet.getRange('A2').setValue('Written by scenarios.gs on every publish (' + sc.asOf + '). Don’t edit; it gets overwritten.');
  const table = [['Category', 'Status', 'What it says']];
  sc.thisWeek.forEach(r => table.push(['This Week · ' + r.title, r.tag, r.lines.map(l => l.who + ' ' + l.text).join('\n')]));
  table.push(['Dog Watch', '', sc.dogWatch.map(l => l.who + ' ' + l.text).join('\n')]);
  Object.keys(sc.categories).forEach(k => {
    const c = sc.categories[k];
    table.push([SC_CATS[k].title, c.status, c.final || c.lines.map(l => l.who + ' ' + l.text).join('\n')]);
  });
  table.push(['Title odds', '', SC_MANAGERS.map(n => n + ' ' + sc.odds.title[n] + '%').join(' · ')]);
  table.push(['Last-place odds', '', SC_MANAGERS.map(n => n + ' ' + sc.odds.last[n] + '%').join(' · ')]);
  sheet.getRange(4, 1, table.length, 3).setValues(table);
  sheet.getRange(4, 1, 1, 3).setFontWeight('bold');
  sheet.getRange('A1').setWrap(false);
  sheet.setColumnWidth(1, 220); sheet.setColumnWidth(3, 560);
  sheet.getRange(5, 3, table.length - 1, 1).setWrap(true);
}

// ============================================================
// Helpers
// ============================================================
function scMean_(arr, fallback) {
  return arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : fallback;
}
function scSd_(arr, fallback) {
  if (arr.length < 2) return fallback;
  const m = scMean_(arr, 0);
  return Math.sqrt(arr.reduce((s, v) => s + (v - m) * (v - m), 0) / (arr.length - 1));
}
// tie-aware 4/3/2/1, same as js/ranking.js
function scRankPoints_(vals, higherBetter) {
  const names = SC_MANAGERS.slice().sort((a, b) => higherBetter ? vals[b] - vals[a] : vals[a] - vals[b]);
  const out = {};
  let i = 0;
  while (i < names.length) {
    let j = i;
    while (j + 1 < names.length && vals[names[j + 1]] === vals[names[i]]) j++;
    let sum = 0;
    for (let k = i; k <= j; k++) sum += names.length - k;
    for (let k = i; k <= j; k++) out[names[k]] = sum / (j - i + 1);
    i = j + 1;
  }
  return out;
}
function scOrder_(vals) {
  return SC_MANAGERS.slice().sort((a, b) => vals[b] - vals[a] || a.localeCompare(b));
}
function scLeader_(vals) { return scOrder_(vals)[0]; }
// adds 1 (split on ties) to the best (or worst) total
function scShare_(totals, best, counter) {
  const vals = SC_MANAGERS.map(n => totals[n]);
  const target = best ? Math.max.apply(null, vals) : Math.min.apply(null, vals);
  const hit = SC_MANAGERS.filter(n => Math.abs(totals[n] - target) < 1e-9);
  hit.forEach(n => { counter[n] += 1 / hit.length; });
}
// 1st..4th with ties split, same idea as scShare_
function scPlaces_(totals, counter) {
  const names = SC_MANAGERS.slice().sort((a, b) => totals[b] - totals[a]);
  let i = 0;
  while (i < names.length) {
    let j = i;
    while (j + 1 < names.length && Math.abs(totals[names[j + 1]] - totals[names[i]]) < 1e-9) j++;
    const share = 1 / (j - i + 1);
    for (let k = i; k <= j; k++) for (let p = i; p <= j; p++) counter[names[k]][p] += share;
    i = j + 1;
  }
}
// rounds a list of percentages so it still adds to 100
function scRoundTo100_(vals) {
  const floors = vals.map(Math.floor);
  let left = 100 - floors.reduce((s, v) => s + v, 0);
  vals.map((v, i) => ({ i: i, r: v - floors[i] })).sort((a, b) => b.r - a.r)
    .forEach(o => { if (left > 0) { floors[o.i]++; left--; } });
  return floors;
}
function scNum_(v) {
  const r = Math.round(v * 10) / 10;
  return String(r % 1 === 0 ? r : r.toFixed(1));
}
function scPerWeek_(v) {
  return v >= 5 ? String(Math.round(v)) : scNum_(v);
}
function scPicks_(gap) { return Math.floor(gap) + 1; }
function scNeed_(gap, isPicks) {
  return isPicks ? (Math.floor(gap) + 1) + (Math.floor(gap) + 1 === 1 ? ' pick' : ' picks') : String(Math.ceil(gap + 0.01)) + '+';
}
function scSeed_(done, st, fd, pk) {
  let h = 2166136261 ^ done;
  const feed = v => { h = Math.imul(h ^ Math.round(v * 100), 16777619); };
  SC_MANAGERS.forEach(n => {
    Object.keys(st.raw).forEach(k => feed(st.raw[k][n]));
    fd[n].forEach(feed); pk[n].forEach(feed);
  });
  return h >>> 0;
}
function scRng_(seed) {                 // mulberry32
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function scNorm_(rng) {
  let u = 0;
  while (u === 0) u = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}
