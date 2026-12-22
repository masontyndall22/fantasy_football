import { $, $$ } from "../dom.js";
import { fmt, escapeHtml } from "../format.js";
import { state, GROUP_ORDER } from "../state.js";
import { teamLogoImg } from "../team-logos.js";
import { rankCategory } from "../ranking.js";

// Rendered from inside the Scoring tab's Playoff Pool pillar (scoring.js),
// not a standalone nav tab anymore — merged in per your call. Kept in its own
// file purely for organization; nothing else imports this.

// The whole bracket is one flip card: front = the selected manager's picks
// for every round, back = everyone's picks side by side.
const FLIP_ID = "playoffFlip";

function conferenceOf_(label) {
  const m = label.match(/^(AFC|NFC)\b/);
  return m ? m[1] : null;
}

function conferenceThenNumberSort_(a, b) {
  const parse = c => {
    const m = c.label.match(/^(AFC|NFC)\b.*?(\d+)?$/);
    return { conf: m ? m[1] : "", num: m && m[2] ? Number(m[2]) : 0 };
  };
  const pa = parse(a), pb = parse(b);
  if (pa.conf !== pb.conf) return pa.conf.localeCompare(pb.conf);
  return pa.num - pb.num;
}

function pickIcon_(state3) {
  if (state3 === "correct") return `<div class="pick-row__icon is-correct"><svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4 10-10"></path></svg></div>`;
  if (state3 === "correct-division") return `<div class="pick-row__icon is-correct-division"><svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4 10-10"></path></svg></div>`;
  if (state3 === "partial") return `<div class="pick-row__icon is-partial"><svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4 10-10"></path></svg></div>`;
  if (state3 === "wrong") return `<div class="pick-row__icon is-wrong"><svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6 6 18"></path></svg></div>`;
  return `<div class="pick-row__icon is-pending"><svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 12h12"></path></svg></div>`;
}

// Pool scores come in quarter points (1.25, 1.75), which fmt() would round
// to one decimal.
function fmtPoolPts_(n) {
  return String(Math.round(Number(n || 0) * 100) / 100);
}

// Per-round completeness info (used to decide when a "did this team make
// the field" pick can be scored yet) — depends only on `actual`, not on any
// one manager's picks, so it's computed once per group and shared across
// every manager's row instead of being recomputed per manager.
const SET_MATCH_WEIGHTS = [1.25, 1.5];
const DIVISION_WINNER_WEIGHT = 2;
const WILDCARD_TIER_WEIGHT = 1;

function computeGroupCompleteness_(groupCats, actual) {
  const setCatsByConf = { AFC: [], NFC: [] };
  const fullFieldCatsByConf = { AFC: [], NFC: [] };
  groupCats.forEach(c => {
    const conf = conferenceOf_(c.label);
    if (conf) fullFieldCatsByConf[conf].push(c);
    if (SET_MATCH_WEIGHTS.includes(c.weight) && conf) setCatsByConf[conf].push(c);
  });
  const setActualByConf = {}, setCompleteByConf = {};
  const fullFieldActualByConf = {}, fullFieldCompleteByConf = {};
  ["AFC", "NFC"].forEach(conf => {
    const actuals = setCatsByConf[conf].map(c => actual[c.key]).filter(Boolean);
    setActualByConf[conf] = actuals;
    setCompleteByConf[conf] = setCatsByConf[conf].length > 0 && actuals.length === setCatsByConf[conf].length;
    const fullActuals = fullFieldCatsByConf[conf].map(c => actual[c.key]).filter(Boolean);
    fullFieldActualByConf[conf] = fullActuals;
    fullFieldCompleteByConf[conf] = fullFieldCatsByConf[conf].length > 0 && fullActuals.length === fullFieldCatsByConf[conf].length;
  });
  return { setActualByConf, setCompleteByConf, fullFieldActualByConf, fullFieldCompleteByConf };
}

// Which teams can no longer score. Until the first playoff result is
// entered, the field in the sheet is only "if the season ended today", so
// the only teams ruled out are the ones NFL_Status (ESPN standings, via
// data.nflStatus) marks as eliminated. After that a team is out once it
// misses the field or isn't among the winners of a finished round.
//
// closedByConf marks rounds that are over even if a slot was left blank
// (e.g. WC Game 4, the bye team), because a later round is already in.
const FIELD_GROUP = GROUP_ORDER[0];
function nflHelper_(nflStatus) {
  const teams = (nflStatus && nflStatus.teams) || {};
  const code = t => String((teams[t] && teams[t].code) || "");
  return {
    has: Object.keys(teams).length > 0,
    eliminated: t => code(t) === "e",
    // Team that has clinched this division ("AFC East"), or undefined.
    divClinchedBy: div => Object.keys(teams).find(t => teams[t].div === div && /[z*]/.test(code(t))),
  };
}

function computeBracketStatus_(cats, actual, nflStatus) {
  const nfl = nflHelper_(nflStatus);
  const started = cats.some(c => c.group !== FIELD_GROUP && actual[c.key]);
  const field = {}, survivors = {}, closedByConf = {};
  const champ = cats.filter(c => c.group === "Super Bowl").map(c => actual[c.key]).find(Boolean);
  ["AFC", "NFC"].forEach(conf => {
    closedByConf[conf] = {};
    let later = !!champ;
    [...GROUP_ORDER].reverse().forEach(group => {
      const groupCats = cats.filter(c => c.group === group && conferenceOf_(c.label) === conf);
      if (!groupCats.length) return;
      const teams = groupCats.map(c => actual[c.key]).filter(Boolean);
      const complete = teams.length === groupCats.length;
      closedByConf[conf][group] = later || complete;
      if (complete && !survivors[conf]) survivors[conf] = teams;
      if (group === FIELD_GROUP && complete) field[conf] = teams;
      later = later || complete;
    });
  });
  const isOut = team => {
    if (!team) return false;
    if (nfl.eliminated(team)) return true;
    if (!started) return false;
    if (champ) return team !== champ;
    const conf = ["AFC", "NFC"].find(c => field[c] && field[c].includes(team));
    if (!conf) return !!(field.AFC && field.NFC);
    return !survivors[conf].includes(team);
  };
  return { isOut, closedByConf, started, nfl };
}

// One pick's result — shared by both the single-manager detail rows and
// the everyone-compares-at-once grid, so the two views can never disagree
// about whether a given pick was right.
//
// Key rule: a pick can be confirmed CORRECT (or, for division picks,
// confirmed NOT the division winner) as soon as the specific actual value
// it depends on is revealed — it doesn't need to wait on the rest of the
// conference's field. Only a final "wrong" (zero points, no shot at
// partial credit) has to wait for full completeness, since a pick that
// isn't a division/wildcard winner yet could still land partial credit
// once the rest of the field is known.
//
// Wild card picks: worth 1 point if the team makes the playoffs at all, so
// one that wins its division still counts. They check the conference's full
// field (division winners + wild cards), matching Playoff_Scoring_Detail.
//
// Before the playoffs start (with NFL_Status data), a "Make the Playoffs"
// pick on a team that's outside today's field but not eliminated stays
// pending rather than wrong.
//
// "max" is the most the pick can still be worth, for points possible.
function pickRowState_(c, pickVal, actualVal, conf, completeness, bracket) {
  let rowState, pts = 0;
  const holdOpen = !bracket.started && bracket.nfl.has;
  if (c.weight === WILDCARD_TIER_WEIGHT && conf) {
    if (!pickVal) rowState = "pending";
    else if (completeness.fullFieldActualByConf[conf].includes(pickVal)) { rowState = "correct"; pts = c.weight; }
    else if (completeness.fullFieldCompleteByConf[conf] && !holdOpen) rowState = "wrong";
    else rowState = "pending";
  } else if (SET_MATCH_WEIGHTS.includes(c.weight)) {
    const complete = conf && completeness.setCompleteByConf[conf];
    const actualSet = conf ? completeness.setActualByConf[conf] : [];
    if (!pickVal) rowState = "pending";
    else if (actualSet.includes(pickVal)) { rowState = "correct"; pts = c.weight; }
    else if (complete) rowState = "wrong";
    else rowState = "pending";
  } else if (c.weight === DIVISION_WINNER_WEIGHT && conf) {
    const fullFieldActuals = completeness.fullFieldActualByConf[conf];
    if (!pickVal) {
      rowState = "pending";
    } else if (actualVal && pickVal === actualVal) {
      rowState = "correct-division"; pts = c.weight;
    } else if (fullFieldActuals.includes(pickVal)) {
      rowState = "partial"; pts = WILDCARD_TIER_WEIGHT;
    } else if (actualVal && !holdOpen) {
      // We already know who actually won the division and it isn't this
      // pick. They could still turn up as a wildcard team once more of the
      // conference's results land (which would flip this to "partial"
      // above) — but there's no evidence of that yet, so call it wrong.
      rowState = "wrong";
    } else {
      rowState = "pending";
    }
  } else {
    rowState = !pickVal || !actualVal ? "pending" : pickVal === actualVal ? "correct" : "wrong";
    if (rowState === "correct") pts = c.weight;
  }
  // Later rounds: a pending pick on a team that's already out, or in a round
  // that's already over, can't score anymore.
  if (rowState === "pending" && pickVal && (bracket.isOut(pickVal) ||
      (c.group !== FIELD_GROUP && conf && bracket.closedByConf[conf][c.group]))) rowState = "wrong";

  let max = rowState === "pending" ? c.weight : pts;
  // A division pick that's not the leader yet: still worth 2 unless another
  // team has clinched the division, then only the 1 for making the field.
  if (holdOpen && c.weight === DIVISION_WINNER_WEIGHT && conf && (rowState === "partial" || rowState === "pending")) {
    const clincher = bracket.nfl.divClinchedBy(c.label);
    max = clincher && clincher !== pickVal ? WILDCARD_TIER_WEIGHT : c.weight;
  }
  return { rowState, pts, max };
}

// Maps a pick's result to the CSS class used for its logo tile in the
// compare grid — correct/partial both read as a green glow (matches the
// green "success" icon they already get in the single-manager view),
// correct-division gets the gold glow, wrong is greyed out, pending is
// left neutral since nothing's been decided yet.
function compareCellClass_(rowState) {
  if (rowState === "correct-division") return "is-gold";
  if (rowState === "correct" || rowState === "partial") return "is-correct";
  if (rowState === "wrong") return "is-wrong";
  return "is-pending";
}

// Small check/X badge shown in the corner of a compare-grid logo — "" for
// pending picks (nothing to call out yet) or when there's no pick at all.
function compareBadgeHtml_(rowState) {
  if (rowState === "correct" || rowState === "correct-division" || rowState === "partial") {
    return `<span class="compare-grid__badge"><svg viewBox="0 0 24 24" fill="none" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4 10-10"></path></svg></span>`;
  }
  if (rowState === "wrong") {
    return `<span class="compare-grid__badge"><svg viewBox="0 0 24 24" fill="none" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6 6 18"></path></svg></span>`;
  }
  return "";
}

// The round heading already names the round, so the narrow compare rows
// drop it: "AFC Divisional Game 1" -> "AFC G1".
const shortLabel_ = label => label.replace(/ (WC|Divisional) Game /, " G").replace(/ Championship$/, "").replace("Super Bowl Winner", "Winner");

// One round of the back face: one row per pick, one column per manager,
// each cell that manager's team logo tinted by whether it was right. The
// manager names repeat per round so they're never far off screen. Excludes
// MVP (a player name rather than a team logo).
function renderCompareGridHtml_(groupCats, picks, actual, bracket) {
  const completeness = computeGroupCompleteness_(groupCats, actual);
  const headHtml = `
    <div class="compare-grid__row compare-grid__row--head">
      <div class="compare-grid__label"></div>
      ${picks.map(p => `<div class="compare-grid__col-head">${escapeHtml(p.manager)}</div>`).join("")}
    </div>`;
  const rowsHtml = groupCats.map(c => {
    const conf = conferenceOf_(c.label);
    const cellsHtml = picks.map(p => {
      const pickVal = (p.picks || {})[c.key];
      const { rowState } = pickRowState_(c, pickVal, actual[c.key], conf, completeness, bracket);
      const logo = teamLogoImg(pickVal);
      const cellInner = logo
        ? `<span class="compare-grid__logo-wrap">${logo}${compareBadgeHtml_(rowState)}</span>`
        : `<span class="compare-grid__dash">—</span>`;
      return `<div class="compare-grid__cell ${compareCellClass_(rowState)}">${cellInner}</div>`;
    }).join("");
    return `
      <div class="compare-grid__row">
        <div class="compare-grid__label">${escapeHtml(shortLabel_(c.label))}</div>
        ${cellsHtml}
      </div>`;
  }).join("");
  return `<div class="compare-grid" style="--compare-cols:${picks.length}">${headHtml}${rowsHtml}</div>`;
}

const groupCatsFor_ = (cats, group) => cats.filter(c => c.group === group).sort(conferenceThenNumberSort_);

// Computes one manager's full playoff result (MVP + group HTML + raw score)
// in one pass — factored out so it can be run once per manager (feeding the
// score card below) without duplicating this logic.
//
// "score" here is the RAW weighted total (sum of pick weights) — NOT the
// tie-aware "Tier Pts" shown on the score card. See renderPlayoffPoolSection
// below, which re-ranks these raw scores the same way ranking.js's
// pointsFor() does for every other category, so this card's Pts column
// always matches the Scoring tab's breakdown table.
//
// "possible" is the most the manager can still finish with: the sum of each
// pick's max (see pickRowState_) — what it's earned, or what it could still
// earn if it's open. MVP is left out of both (it's a separate standings
// bonus).
function computePlayoffResultsForManager_(current, data, cats, actual, bracket) {
  let score = 0, possible = 0;
  const mvpPick = current.mvp;
  const actualMvp = data.actualMvp;
  const mvpState = !mvpPick || !actualMvp ? "pending" : mvpPick === actualMvp ? "correct" : "wrong";
  const mvpHtml = `
    <div class="playoff-group-label">MVP Pick</div>
    <div class="playoff-card">
      <div class="pick-row">
        <div class="pick-row__label">NFL MVP</div>
        <div class="pick-row__right">
          <div class="pick-row__value">${escapeHtml(mvpPick || "—")}</div>
          ${pickIcon_(mvpState)}
        </div>
      </div>
    </div>`;

  const groupsHtml = GROUP_ORDER.map(group => {
    const groupCats = groupCatsFor_(cats, group);
    const completeness = computeGroupCompleteness_(groupCats, actual);

    const rowsHtml = groupCats.map(c => {
      const pickVal = current.picks[c.key];
      const actualVal = actual[c.key];
      const conf = conferenceOf_(c.label);
      const { rowState, pts, max } = pickRowState_(c, pickVal, actualVal, conf, completeness, bracket);
      score += pts || 0;
      if (pickVal) possible += max;
      const ptsBadge = pts ? `<span class="pick-row__pts-badge ${rowState === "correct-division" ? "is-gold" : "is-green"}">+${fmtPoolPts_(pts)}</span>` : "";
      return `
        <div class="pick-row">
          <div class="pick-row__label">${escapeHtml(c.label)}</div>
          <div class="pick-row__right">
            ${teamLogoImg(pickVal)}
            <div class="pick-row__value">${escapeHtml(pickVal || "—")}</div>
            ${ptsBadge}
            ${pickIcon_(rowState)}
          </div>
        </div>`;
    }).join("");

    return `<div class="playoff-group-label">${escapeHtml(group)}</div>${rowsHtml}`;
  }).join("");

  return { mvpHtml: mvpHtml, groupsHtml: groupsHtml, score: score, possible: possible };
}

const COMPARE_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="8" height="16" rx="2"></rect><rect x="13" y="4" width="8" height="16" rx="2"></rect></svg>`;
const compareBtnLabel_ = () => (state.playoffFlipped ? "Back to picks" : "Compare all");

export function renderPlayoffPoolSection(slot, data) {
  const picks = data.playoffPicks || [];
  if (!state.playoffMgr && picks.length) state.playoffMgr = picks[0].manager;

  const cats = data.playoffCategories || [];
  const actual = data.playoffActual || {};
  const bracket = computeBracketStatus_(cats, actual, data.nflStatus);

  // Computed once per manager here — feeds both the all-managers score
  // card and the selected manager's detail view below, so the same
  // scoring pass never runs twice.
  const resultsByManager = {};
  picks.forEach(p => {
    const hasPicks = !!(cats.length && p.picks && Object.keys(p.picks).length);
    resultsByManager[p.manager] = hasPicks
      ? { ...computePlayoffResultsForManager_(p, data, cats, actual, bracket), hasPicks: true }
      : { mvpHtml: "", groupsHtml: "", score: 0, possible: 0, hasPicks: false };
  });

  // Re-rank each manager's raw score tie-aware (same 4/3/2/1, avg-if-tied
  // logic as ranking.js's pointsFor()) so this card's "Pts" always matches
  // the Scoring tab's "Playoff Bracket Pool — Tier Pts" column, rather than
  // showing the raw weighted total.
  const tierPtsByManager = {};
  if (picks.length) {
    const managersForRank = picks.map(p => ({ name: p.manager, rawScore: resultsByManager[p.manager].score }));
    const tierRows = rankCategory(managersForRank, m => m.rawScore);
    tierRows.forEach(r => { tierPtsByManager[r.name] = r.points; });
  }

  const scoreCardHtml = picks.length ? `
    <div class="table-card">
      <table class="data-table">
        <thead><tr><th>Manager</th><th>Score</th><th>Possible</th><th>Pts</th></tr></thead>
        <tbody>${[...picks].sort((a, b) => resultsByManager[b.manager].score - resultsByManager[a.manager].score).map(p => `
          <tr><td>${escapeHtml(p.manager)}</td><td>${fmtPoolPts_(resultsByManager[p.manager].score)}</td><td class="possible">${fmtPoolPts_(resultsByManager[p.manager].possible)}</td><td class="pts">${fmt(tierPtsByManager[p.manager])}</td></tr>`).join("")}</tbody>
      </table>
    </div>` : "";

  const tabsHtml = picks.map(p =>
    `<button class="pillar-tab ${p.manager === state.playoffMgr ? "is-active" : ""}" data-mgr="${escapeHtml(p.manager)}">${escapeHtml(p.manager)}</button>`
  ).join("");

  const selected = resultsByManager[state.playoffMgr];
  const contentHtml = selected && selected.hasPicks
    ? selected.mvpHtml + `
      <div class="playoff-group-head">
        <div class="playoff-group-label">Bracket</div>
        <button class="compare-toggle-btn" id="playoffCompareBtn">${COMPARE_SVG}<span>${compareBtnLabel_()}</span></button>
      </div>
      <div class="playoff-flip-wrapper">
        <div class="playoff-flip-inner ${state.playoffFlipped ? "is-flipped" : ""}" id="${FLIP_ID}-inner">
          <div class="playoff-card playoff-card--front" id="${FLIP_ID}-front">${selected.groupsHtml}</div>
          <div class="playoff-card playoff-card--back" id="${FLIP_ID}-back">${GROUP_ORDER.map(group =>
            `<div class="playoff-group-label">${escapeHtml(group)}</div>${renderCompareGridHtml_(groupCatsFor_(cats, group), picks, actual, bracket)}`).join("")}</div>
        </div>
      </div>`
    : `<div class="empty-state"><div class="empty-state__title">No picks yet</div><div class="empty-state__body">Once picks are entered in the sheet, they'll show up here.</div></div>`;

  slot.innerHTML = `
    ${scoreCardHtml}
    <div class="pillar-tabs" id="playoffManagerTabs">${tabsHtml}</div>
    <div id="playoffContent">${contentHtml}</div>
    <div class="legend">
      <span class="legend__item"><svg viewBox="0 0 24 24" fill="none" stroke="#e0b24a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4 10-10"></path></svg>Division Winner</span>
      <span class="legend__item"><svg viewBox="0 0 24 24" fill="none" stroke="#4ade80" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4 10-10"></path></svg>Correct</span>
      <span class="legend__item"><svg viewBox="0 0 24 24" fill="none" stroke="#75798c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6 6 18"></path></svg>Incorrect</span>
      <span class="legend__item"><svg viewBox="0 0 24 24" fill="none" stroke="#595d6c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 12h12"></path></svg>Pending</span>
    </div>`;

  $$(".pillar-tab", $("#playoffManagerTabs")).forEach(btn => {
    btn.addEventListener("click", () => {
      state.playoffMgr = btn.dataset.mgr;
      state.playoffFlipped = false; // picking a manager always shows their picks
      renderPlayoffPoolSection(slot, data);
    });
  });

  remeasurePlayoffFlipCards();

  // Toggle the class on the existing card (no re-render, so the flip
  // animates) and size it to the face now showing.
  const compareBtn = $("#playoffCompareBtn", slot);
  if (compareBtn) compareBtn.addEventListener("click", () => {
    state.playoffFlipped = !state.playoffFlipped;
    const inner = $(`#${FLIP_ID}-inner`, slot);
    inner.classList.toggle("is-flipped", state.playoffFlipped);
    $("span", compareBtn).textContent = compareBtnLabel_();
    inner.style.height = $(`#${FLIP_ID}-${state.playoffFlipped ? "back" : "front"}`, slot).offsetHeight + "px";
  });
}

// Sizes the flip card to its active face. Also called on tab switch, because
// offsetHeight reports 0 while the Scoring tab is display:none — mirrors
// remeasureScoringFlipCards() in scoring.js.
export function remeasurePlayoffFlipCards() {
  const inner = $(`#${FLIP_ID}-inner`);
  if (!inner) return;
  const activeEl = $(`#${FLIP_ID}-${inner.classList.contains("is-flipped") ? "back" : "front"}`);
  const prevTransition = inner.style.transition;
  inner.style.transition = "none";
  inner.style.height = activeEl.offsetHeight + "px";
  inner.offsetHeight; // force a reflow so "none" takes effect before we restore it
  inner.style.transition = prevTransition;
}
