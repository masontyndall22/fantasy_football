// ---- config: group preference for the last-place callout tone ----
// one of: "neutral" | "dry" | "trash"
export const COPY_TONE = "neutral";
export const TONE = {
  neutral: { title: "On Dog Watch", body: n => n + " is currently in last place." },
  dry: { title: "Sweating it", body: n => n + " is keeping the basement warm right now." },
  trash: { title: "Choking already", body: n => n + " is getting cooked and everyone knows it." },
};

export const PILLARS = [
  { key: "fanduel", label: "FanDuel", categories: [
    { key: "fdWins", label: "Wins", unit: "Wins", valueFn: m => m.fdWins },
    { key: "fdTop5Total", label: "Top 5", unit: "Pts", valueFn: m => m.fdTop5Total },
    { key: "fdTop10Total", label: "Top 10", unit: "Pts", valueFn: m => m.fdTop10Total },
    { key: "fdSeasonTotal", label: "Total", unit: "Pts", valueFn: m => m.fdSeasonTotal },
  ] },
  { key: "sleeper", label: "Sleeper", categories: [
    { key: "sleeperPts", label: "Points", unit: "Pts", valueFn: m => m.sleeperPprSeasonPoints },
    { key: "sleeperPlacement", label: "Final Placement", unit: "Place", valueFn: m => m.sleeperFinalPlacement, higherBetter: false },
  ] },
  { key: "pickem", label: "Pick'em", categories: [
    { key: "pickem", label: "Correct", unit: "Correct", valueFn: m => m.pickemTotalCorrect },
  ] },
  { key: "playoffs", label: "Playoff Pool", categories: [
    { key: "playoffs", label: "Score", unit: "Score", valueFn: m => m.playoffBracketScore },
  ] },
];
export const ALL_CATEGORIES = PILLARS.flatMap(p => p.categories.map(c => ({ ...c, pillar: p.label })));
export const GROUP_ORDER = ["Make the Playoffs", "Wild Card Round", "Divisional Round", "Conference Championship", "Super Bowl"];

// Shared, mutable UI state — page modules read/write properties on this
// same object directly (e.g. `state.pillar = "sleeper"`), rather than each
// keeping their own local copy, so tab selections persist correctly as you
// move between screens.
export const state = {
  leaderFlipped: false,      // Home leader card showing finish odds
  screen: "home",
  pillar: "fanduel",
  subCategory: "fdWins",
  scoringFlipped: false,
  fanduelCardFlipped: {}, // per-category-key flip state, e.g. { fdWins: true }
  sleeperFlipped: false,
  pickemFlipped: false,
  scoringRosterManager: null,
  scoringRosterFlipped: false,
  playoffMgr: null,
  playoffFlipped: {}, // group label -> bool, whether that round's compare-everyone card is flipped
  summaryOpen: false,
  flippedBios: {},
  expandedRival: {},
  recordsOpen: true,
  fantasyHistoryOpen: true,
  leagueHistoryOpen: true,
  yearReviewOpen: null, // "{manager}|{season}" string, or null when closed
  rosterTab: "drafted", // "drafted" | "final" — which face of the flip card is showing
};

// Holds the most recently loaded data.json payload. Page modules that need
// to re-render after something other than a full data reload (e.g. a
// pillar-tab click) read from here instead of re-fetching.
export const store = { data: null };