import { $ } from "../dom.js";
import { fmt, escapeHtml } from "../format.js";

const TAG_COLORS = {
  dropped: { bg: "rgba(243,139,168,0.14)", fg: "#f38ba8" },
  traded: { bg: "rgba(125,211,252,0.14)", fg: "#7dd3fc" },
  trade: { bg: "rgba(125,211,252,0.14)", fg: "#7dd3fc" },
  waiver: { bg: "rgba(210,206,253,0.14)", fg: "#d2cefd" },
};

function tagPillHtml_(tagKey, week) {
  const color = TAG_COLORS[tagKey];
  if (!color) return "";
  const label = week != null ? `Wk ${escapeHtml(String(week))}` : "";
  return `<span class="tag-pill" style="background:${color.bg};color:${color.fg}">${label}</span>`;
}

export function renderDraftedRows(drafted) {
  if (!drafted || !drafted.length) {
    return `<div class="empty-state__body">No draft data for this season yet.</div>`;
  }
  return drafted.map(d => `
    <div class="roster-row">
      <div class="roster-row__round">${escapeHtml(String(d.round))}</div>
      <span class="pos-pill">${escapeHtml(d.position || "")}</span>
      <div class="roster-row__name ${d.exitTag ? "is-exited" : ""}">${escapeHtml(d.name)}${d.isKeeper ? " 🔒" : ""}</div>
      ${d.exitTag ? tagPillHtml_(d.exitTag, d.exitWeek) : ""}
    </div>`).join("");
}

export function renderFinalRows(review) {
  const final = review.final || [];
  if (!final.length) {
    return `<div class="empty-state__body">No final roster data for this season yet.</div>`;
  }
  let benchLabelShown = false;
  const rowsHtml = final.map(f => {
    let benchDivider = "";
    if (review.hasBenchSplit && !f.isStarter && !benchLabelShown) {
      benchLabelShown = true;
      benchDivider = `<div class="roster-bench-label">Bench</div>`;
    }
    const hasPoints = f.points != null;
    const hasDelta = hasPoints && f.projectedPoints != null;
    const delta = hasDelta ? f.points - f.projectedPoints : null;
    const deltaClass = hasDelta && delta >= 0 ? "is-positive" : "is-negative";
    return `
      ${benchDivider}
      <div class="roster-row roster-row--final">
        <div class="roster-row__left">
          <span class="pos-pill">${escapeHtml(f.position || "")}</span>
          <div class="roster-row__name">${escapeHtml(f.name)}</div>
          ${f.tag !== "kept" ? tagPillHtml_(f.tag, f.tagWeek) : ""}
        </div>
        <div class="roster-row__right">
          <span class="roster-row__points">${hasPoints ? fmt(f.points) : "NA"}</span>
          ${hasDelta ? `<span class="delta-pill ${deltaClass}">${delta >= 0 ? "+" : ""}${fmt(delta)}</span>` : ""}
        </div>
      </div>`;
  }).join("");

  return `
    <div class="roster-final-header"><span>Player</span><span>Points</span></div>
    ${rowsHtml}`;
}

function renderDots_(orderedManagers, activeManager) {
  return orderedManagers.map(m =>
    `<span class="year-review-dot ${m === activeManager ? "is-active" : ""}"></span>`
  ).join("");
}

// Desktop stand-ins for the swipe: a ‹ › button on each side of the dots.
// They're always in the DOM but display:none unless the device has a real
// hover-capable mouse (see desktop.css), so phones render exactly as before.
function renderStepButton_(dir, disabled) {
  const label = dir < 0 ? "Previous manager" : "Next manager";
  const path = dir < 0 ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6";
  return `<button type="button" class="roster-step-btn" data-dir="${dir}" aria-label="${label}" ${disabled ? "disabled" : ""}>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"></path></svg>
  </button>`;
}

// ←/→ keys: one document listener for every roster card on the page. Each
// card registers its step function here; the key goes to whichever visible
// card is on top (Year Review overlay first, then the Scoring card).
const keyTargets_ = new Map();
let keyListenerBound_ = false;
function bindArrowKeys_(zone, step) {
  keyTargets_.set(zone, step);
  if (keyListenerBound_) return;
  keyListenerBound_ = true;
  document.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
    const visible = [...keyTargets_].filter(([z]) => z.isConnected && z.getClientRects().length > 0);
    if (!visible.length) return;
    const [, fn] = visible.find(([z]) => z.closest(".year-review-overlay")) || visible[0];
    e.preventDefault();
    fn(e.key === "ArrowLeft" ? -1 : 1);
  });
}


// The one shared flip-card component: dots + the drafted/final flip card +
// legend, plus all its flip-tap and swipe-to-change-manager wiring.
//
// State ownership stays with the CALLER — this only reads isFlipped/
// currentManager and calls back via onToggleFlip/onSwipeManager rather
// than owning any state itself, so two independent call sites (the Year
// Review overlay and the Scoring tab's embedded card) never share or
// clobber each other's flip/manager-selection state.
//
// `swipeZone` defaults to `renderTarget` but callers needing a larger
// swipeable area (e.g. Year Review wants the whole full-screen overlay
// swipeable, not just the roster card portion of it) can pass a
// different element.
export function renderRosterFlipCard({
  renderTarget,
  swipeZone,
  review,
  orderedManagers,
  currentManager,
  isFlipped,
  onToggleFlip,
  onSwipeManager,
}) {
  const zone = swipeZone || renderTarget;
  const draftedHtml = review ? renderDraftedRows(review.drafted) : `<div class="empty-state__body">No data for this manager/season yet.</div>`;
  const finalHtml = review ? renderFinalRows(review) : `<div class="empty-state__body">No data for this manager/season yet.</div>`;

  renderTarget.innerHTML = `
    <div class="roster-flip-wrapper">
      <div class="roster-flip-inner ${isFlipped ? "is-flipped" : ""}" id="rosterFlipInner">
        <div class="roster-face" id="rosterFrontFace">
          <div class="roster-face__title">Drafted</div>
          <div class="roster-list">${draftedHtml}</div>
          <div class="roster-caption">Tap to see final lineup</div>
        </div>
        <div class="roster-face" id="rosterBackFace">
          <div class="roster-face__title">Final Lineup</div>
          <div class="roster-list">${finalHtml}</div>
          <div class="roster-caption">Tap to see draft day</div>
        </div>
      </div>
    </div>
    <div class="year-review-dots">
      ${renderStepButton_(-1, orderedManagers.indexOf(currentManager) <= 0)}
      ${renderDots_(orderedManagers, currentManager)}
      ${renderStepButton_(1, orderedManagers.indexOf(currentManager) >= orderedManagers.length - 1)}
    </div>
    <div class="roster-legend">
      <span class="legend-dot" style="background:#f38ba8"></span><span>Dropped</span>
      <span class="legend-dot" style="background:#7dd3fc"></span><span>Trade</span>
      <span class="legend-dot" style="background:#d2cefd"></span><span>Waiver</span>
      <span>🔒 Keeper</span>
    </div>`;

  const inner = $("#rosterFlipInner", renderTarget);
  const front = $("#rosterFrontFace", renderTarget);
  const back = $("#rosterBackFace", renderTarget);

  // Toggle the class directly rather than re-rendering — a full rebuild
  // would create the flipped card already in its final rotated state with
  // no "before" frame to animate from, so it'd snap instead of flipping.
  const toggle = () => {
    onToggleFlip();
    if (inner) inner.classList.toggle("is-flipped");
  };
  if (front) front.onclick = toggle;
  if (back) back.onclick = toggle;

  // Swipe to switch managers — clamped, no wraparound. Direction is
  // determined early in the gesture (first ~10px of movement) so a
  // horizontal swipe can block the browser's default touch handling
  // (needed so it doesn't fight with our own manager-switch logic)
  // while a vertical scroll is left completely alone — this zone can be
  // the entire Year Review overlay, which still needs to scroll normally.
  // (A blanket preventDefault on every touchmove, regardless of
  // direction, was an actual regression here: it blocked vertical
  // scrolling for the whole overlay, not just horizontal swipes.)
  // One clamped step (-1 / +1), shared by touch swipe, buttons and keys.
  const step = (dir) => {
    const idx = orderedManagers.indexOf(currentManager);
    const nextIdx = Math.max(0, Math.min(orderedManagers.length - 1, idx + dir));
    if (nextIdx === idx) return;
    requestAnimationFrame(() => onSwipeManager(orderedManagers[nextIdx]));
  };

  let touchStartX = null, touchStartY = null, swipeDirection = null;
  zone.ontouchstart = (e) => {
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
    swipeDirection = null;
  };
  zone.ontouchmove = (e) => {
    if (touchStartX == null) return;
    const dx = e.touches[0].clientX - touchStartX;
    const dy = e.touches[0].clientY - touchStartY;
    if (swipeDirection === null && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
      swipeDirection = Math.abs(dx) > Math.abs(dy) ? "horizontal" : "vertical";
    }
    if (swipeDirection === "horizontal") e.preventDefault();
  };
  zone.ontouchend = (e) => {
    if (touchStartX == null) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    touchStartX = null;
    touchStartY = null;
    swipeDirection = null;
    if (Math.abs(dx) < 40) return;
    step(dx < 0 ? 1 : -1);
  };

  // Desktop: the ‹ › buttons and arrow keys take the same clamped step.
  renderTarget.querySelectorAll(".roster-step-btn").forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation(); // don't also flip the card
      step(Number(btn.dataset.dir));
    };
  });
  bindArrowKeys_(zone, step);
}