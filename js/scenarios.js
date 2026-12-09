import { escapeHtml, fmt } from "./format.js";
import { PILLARS } from "./state.js";

// ============================================================
// Path to the Title — "how it can still go" scenarios
// ============================================================
// Two sources feed this:
//
// 1. Schedule math, done right here (no sheet math): when each competition
//    ends, so What's Left is correct per section and a category locks on its
//    own once its last week is in the books.
//
// 2. data.scenarios, built by scenarios.gs (Apps Script) on every publish
//    and also written to the Scenarios tab for review. Everything below
//    hides itself if it's missing, so the app works without it.
//
//    {
//      "asOf": "Week 13",
//      "thisWeek": [                       // Home "This Week" card, 3 rows max
//        { "title": "Sleeper · Points", "tag": "FINAL WEEK",   // FINAL WEEK | CLINCH WATCH | SWING | any short tag
//          "lines": [{ "who": "Ben", "text": "needs to outscore Caleb by 10+ to steal the 4 pts." }] }
//      ],
//      "dogWatch": [{ "who": "Ben", "text": "is 1.5 behind Kyle..." }],
//      "categories": {                     // keyed like PILLARS category keys
//        "fdWins": { "status": "LIKELY",   // LOCKED | LIKELY | OPEN
//                    "lines": [{ "who": "Mason", "text": "clinches the 4 pts with 1 more win." }],
//                    "final": "optional one-liner shown once LOCKED" }
//      },
//      "odds": {                                    // % of sims
//        "title": { "Mason": 93 }, "last": { "Ben": 83 },
//        "places": { "Mason": [93, 6, 1, 0] },      // 1st, 2nd, 3rd, last; adds to 100
//        "totals": { "Mason": { "now": 24.5, "low": 23, "mid": 24.5, "high": 25.5 } }  // middle 80%
//      }
//    }

// Last NFL week of each category. Playoff Pool has no week: it ends when
// the Super Bowl winner is entered.
export const CATEGORY_END_WEEK = {
  fdWins: 18, fdTop5Total: 18, fdTop10Total: 18, fdSeasonTotal: 18,
  sleeperPts: 14,
  sleeperPlacement: 17,
  pickem: 18,
};
const SLEEPER_PLAYOFFS_START = 15;

// Number of the last completed week, from the "Week 13 Recap" style label.
// null when there's no number in it (Preseason, Keeper Review, ...).
export function completedWeek(data) {
  const m = /\d+/.exec((data && data.currentWeekLabel) || "");
  return m ? Number(m[0]) : null;
}

function superBowlDone_(data) {
  return !!(data && data.playoffActual && data.playoffActual.superBowlWinner);
}

// LOCKED | LIKELY | OPEN | null (no scenario data and not finished yet)
export function categoryStatus(data, key) {
  const done = completedWeek(data);
  const end = CATEGORY_END_WEEK[key];
  if (key === "playoffs" ? superBowlDone_(data) : (end != null && done != null && done >= end)) return "LOCKED";
  const s = scenarioFor_(data, key);
  return s && s.status ? String(s.status).toUpperCase() : null;
}

function scenarioFor_(data, key) {
  return (data && data.scenarios && data.scenarios.categories && data.scenarios.categories[key]) || null;
}

const LOCK_SVG = '<svg class="lock-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"></rect><path d="M8 11V7a4 4 0 0 1 8 0v4"></path></svg>';

export function statusPillHtml(status) {
  if (!status) return "";
  const cls = status === "LOCKED" ? "is-locked" : status === "LIKELY" ? "is-likely" : "is-open";
  return `<span class="status-pill ${cls}">${escapeHtml(status)}</span>`;
}

function linesHtml_(lines) {
  return (lines || []).filter(l => l && l.text).map(l => `
    <div class="scenario-line">
      <i aria-hidden="true"></i>
      <div><b>${escapeHtml(l.who || "")}</b> ${escapeHtml(l.text)}</div>
    </div>`).join("");
}

// Ranked rows ({ name, points }) → "Caleb 4 · Ben 3 · Kyle 2 · Mason 1"
export function finalPointsText(rows) {
  return [...rows].sort((a, b) => b.points - a.points).map(r => `${r.name} ${fmt(r.points)}`).join(" · ");
}

// The block that sits under a category's table on Scoring. rows are the
// category's ranked rows, used for the final line when nothing better is given.
export function scenarioBlockHtml(data, key, rows) {
  const status = categoryStatus(data, key);
  if (!status) return "";
  const s = scenarioFor_(data, key) || {};
  if (status === "LOCKED") {
    const text = s.final || (rows && rows.length ? `Final: ${finalPointsText(rows)}` : "Final");
    return `
      <div class="scenario-block">
        <div class="scenario-block__head"><span class="scenario-block__title">Final</span>${statusPillHtml(status)}</div>
        <div class="scenario-final">${LOCK_SVG}<span>${escapeHtml(text)}</span></div>
      </div>`;
  }
  const lines = linesHtml_(s.lines);
  if (!lines) return "";
  return `
    <div class="scenario-block">
      <div class="scenario-block__head"><span class="scenario-block__title">How it can still go</span>${statusPillHtml(status)}</div>
      ${lines}
    </div>`;
}

// Gold lock on a pillar tab: full lock when every category in it is final,
// lock + "1/2" when only some are.
export function pillarLockBadgeHtml(data, pillarKey) {
  const pillar = PILLARS.find(p => p.key === pillarKey);
  if (!pillar) return "";
  const keys = pillar.categories.map(c => c.key);
  const locked = keys.filter(k => categoryStatus(data, k) === "LOCKED").length;
  if (!locked) return "";
  if (locked === keys.length) return `<span class="tab-lock" title="Locked">${LOCK_SVG}</span>`;
  return `<span class="tab-lock" title="${locked} of ${keys.length} locked">${LOCK_SVG}${locked}/${keys.length}</span>`;
}

// One-line summary under the pillar tabs: "5 weeks left · ends after Wk 18" + counts.
export function pillarMetaHtml(data, pillarKey) {
  const pillar = PILLARS.find(p => p.key === pillarKey);
  if (!pillar) return "";
  const done = completedWeek(data);
  let left = "";
  if (pillarKey === "playoffs") {
    left = superBowlDone_(data) ? "Final" : "Ends with the Super Bowl";
  } else if (done != null) {
    const end = Math.max(...pillar.categories.map(c => CATEGORY_END_WEEK[c.key] || 0));
    const wl = Math.max(0, end - done);
    left = wl === 0 ? "Final" : `${wl} week${wl === 1 ? "" : "s"} left · ends after Wk ${end}`;
  }
  const counts = {};
  pillar.categories.forEach(c => {
    const st = categoryStatus(data, c.key);
    if (st) counts[st] = (counts[st] || 0) + 1;
  });
  const right = ["LOCKED", "LIKELY", "OPEN"].filter(s => counts[s])
    .map(s => `${s.charAt(0)}${s.slice(1).toLowerCase()} ${counts[s]}`).join(" · ");
  if (!left && !right) return "";
  return `<div class="pillar-meta"><span>${escapeHtml(left)}</span><span>${escapeHtml(right)}</span></div>`;
}

// ---------------- What's Left (Scoring, top) ----------------
function tile_(label, big, small, hot) {
  return `
    <div class="wl-tile ${hot ? "is-hot" : ""}">
      <div class="wl-tile__label">${escapeHtml(label)}</div>
      <div class="wl-tile__big">${escapeHtml(big)}</div>
      <div class="wl-tile__small">${escapeHtml(small)}</div>
    </div>`;
}

function weeksLeftText_(n) {
  return `${n} week${n === 1 ? "" : "s"} left`;
}

export function whatsLeftHtml(data) {
  const done = completedWeek(data);
  if (done == null) return "";
  const cur = done + 1;
  const tiles = [];

  // Sleeper total points: regular season, ends after Wk 14
  const sp = CATEGORY_END_WEEK.sleeperPts;
  if (done >= sp) tiles.push(tile_("Sleeper Points", "Final", `Locked after Wk ${sp}`, false));
  else if (cur === sp) tiles.push(tile_("Sleeper Points", "Final week", `Locks after Wk ${sp}`, true));
  else tiles.push(tile_("Sleeper Points", weeksLeftText_(sp - done), `Ends after Wk ${sp}`, false));

  // Sleeper playoffs: Wk 15–17, sets Final Placement
  const pe = CATEGORY_END_WEEK.sleeperPlacement;
  const range = `Wk ${SLEEPER_PLAYOFFS_START}–${pe}`;
  if (done >= pe) tiles.push(tile_("Sleeper Playoffs", "Final", `Done after Wk ${pe}`, false));
  else if (cur >= SLEEPER_PLAYOFFS_START) tiles.push(tile_("Sleeper Playoffs", range, cur === pe ? "Final week" : `${weeksLeftText_(pe - done)}`, true));
  else tiles.push(tile_("Sleeper Playoffs", range, cur === SLEEPER_PLAYOFFS_START - 1 ? "Starts next week" : `Starts Wk ${SLEEPER_PLAYOFFS_START}`, false));

  // FanDuel + Pick'em: through Wk 18
  const fe = CATEGORY_END_WEEK.fdWins;
  if (done >= fe) tiles.push(tile_("FanDuel · Pick'em", "Final", `Done after Wk ${fe}`, false));
  else tiles.push(tile_("FanDuel · Pick'em", cur === fe ? "Final week" : weeksLeftText_(fe - done), `Through Wk ${fe}`, cur === fe));

  // Playoff Pool: ends with the Super Bowl
  tiles.push(superBowlDone_(data)
    ? tile_("Playoff Pool", "Final", "Super Bowl is in", false)
    : tile_("Playoff Pool", "To Super Bowl", done >= fe ? "NFL playoffs underway" : "Starts after Wk 18", false));

  return `
    <div class="section-label">What's Left</div>
    <div class="whats-left-grid">${tiles.join("")}</div>`;
}

// ---------------- Home ----------------
export function thisWeekHtml(data) {
  const sc = data && data.scenarios;
  const rows = ((sc && sc.thisWeek) || []).filter(r => r && r.title).slice(0, 3);
  if (!rows.length) return "";
  const done = completedWeek(data);
  const label = done != null ? `This Week · Wk ${done + 1}` : "This Week";
  const lockedCount = Object.keys(CATEGORY_END_WEEK).concat("playoffs")
    .filter(k => categoryStatus(data, k) === "LOCKED").length;
  const note = lockedCount ? `${lockedCount} locked` : "Nothing locked yet";
  return `
    <div class="section-label this-week-label"><span>${escapeHtml(label)}</span><span>${escapeHtml(note)}</span></div>
    <div class="this-week-card">
      ${rows.map(r => `
        <div class="this-week-row">
          <div class="this-week-row__head">
            <div class="this-week-row__title">${escapeHtml(r.title)}</div>
            ${r.tag ? `<span class="status-pill ${/FINAL/i.test(r.tag) ? "is-locked" : /CLINCH/i.test(r.tag) ? "is-likely" : "is-open"}">${escapeHtml(r.tag)}</span>` : ""}
          </div>
          ${linesHtml_(r.lines)}
        </div>`).join("")}
      <button type="button" class="this-week-link" id="thisWeekToScoring">
        <span>All categories on Scoring</span>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"></path></svg>
      </button>
    </div>`;
}

export function dogWatchExtraHtml(data) {
  const lines = (data && data.scenarios && data.scenarios.dogWatch) || [];
  const html = lines.filter(l => l && l.text).map(l =>
    `<div><b>${escapeHtml(l.who || "")}</b> ${escapeHtml(l.text)}</div>`).join("");
  return html ? `<div class="dog-watch-extra">${html}</div>` : "";
}

export function ordinal(n) {
  const v = Number(n);
  if (!v) return "—";
  const s = ["th", "st", "nd", "rd"], m = v % 100;
  return v + (s[(m - 20) % 10] || s[m] || s[0]);
}

// ---------------- Home: finish odds (leader card back) ----------------
const PLACE_LABELS = ["1st", "2nd", "3rd", "last"];
// A sim count that rounds to 0 or 100 isn't a certainty, so don't print it as one.
const pctText = v => (v <= 0 ? "<1%" : v >= 100 ? ">99%" : `${v}%`);
const PLACE_CLASSES = ["is-1st", "is-2nd", "is-3rd", "is-last"];

export function finishOddsHtml(data) {
  const odds = data && data.scenarios && data.scenarios.odds;
  if (!odds || !odds.places || !odds.totals) return "";
  const names = Object.keys(odds.places).filter(n => Array.isArray(odds.places[n]) && odds.totals[n]);
  if (!names.length) return "";
  names.sort((a, b) => (odds.totals[b].now || 0) - (odds.totals[a].now || 0));
  const sims = Number(data.scenarios.sims) || 0;

  const rows = names.map(n => {
    const p = odds.places[n].slice(0, 4).map(v => Math.max(0, Number(v) || 0));
    const t = odds.totals[n];
    const best = p.indexOf(Math.max(...p));
    const segs = p.map((v, i) => v > 0
      ? `<i class="${PLACE_CLASSES[i]}" style="width:${v}%">${v >= 14 ? pctText(v) : ""}</i>` : "").join("");
    const range = t.low === t.high ? fmt(t.mid) : `${fmt(t.low)}–${fmt(t.high)}`;
    const label = p.map((v, i) => `${pctText(v)} ${PLACE_LABELS[i]}`).join(", ");
    return `
      <div class="odds-row">
        <span class="odds-row__name">${escapeHtml(n)}</span>
        <div class="odds-bar" role="img" aria-label="${escapeHtml(n)}: ${escapeHtml(label)}">${segs}</div>
        <span class="odds-row__label ${PLACE_CLASSES[best]}">${pctText(p[best])} ${PLACE_LABELS[best]}</span>
        <div class="odds-row__meta">Now ${fmt(t.now)} · likely ends ${range}</div>
      </div>`;
  }).join("");

  const legend = PLACE_LABELS.map((l, i) =>
    `<span><i class="${PLACE_CLASSES[i]}"></i>${l.charAt(0).toUpperCase() + l.slice(1)}</span>`).join("");
  return `
    <div class="odds-back__head">
      <div class="leader-card__eyebrow">Finish odds</div>
      ${sims ? `<span>${sims.toLocaleString("en-US")} simulated seasons</span>` : ""}
    </div>
    <div class="odds-rows">${rows}</div>
    <div class="odds-legend">${legend}</div>`;
}
