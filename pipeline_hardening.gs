/**
 * PIPELINE HARDENING — a NEW file. Paste it into the SAME Apps Script project
 * as sleeper_sync.gs and publish_to_github.gs. It does not replace anything;
 * every name here starts with ph / PH_ so it can't collide with existing code.
 *
 * What it adds:
 *   1. scheduledRun()      — one trigger that runs Sleeper sync, then publish,
 *                            under a lock, at a cadence that follows the NFL week.
 *   2. validatePayload_()  — refuses to publish if the sheet produced NaN or
 *                            #REF!/#N/A values, or the managers list looks wrong.
 *   3. commitIfChanged_()  — only commits data.json when something real changed
 *                            (plus a once-a-day heartbeat so "last updated" stays honest).
 *   4. Failure emails      — at most one per PH_ALERT_COOLDOWN_MIN.
 *   5. installSmartTriggers() — swaps the old hourly triggers for the new one.
 *
 * ONE-TIME SETUP: see the small edits listed in the chat reply, then run
 * installSmartTriggers() once.
 */

// ==== CONFIG ====
const PH_TZ = 'America/Chicago';
const PH_ACTIVE_MIN = 15;          // minutes between runs during game windows
const PH_QUIET_MIN = 360;          // minutes between runs on other in-season hours
const PH_OFFSEASON_MIN = 1440;     // minutes between runs when Sleeper says it's not the regular season
const PH_HEARTBEAT_HOURS = 24;     // commit at least this often even if nothing changed
const PH_ALERT_COOLDOWN_MIN = 360; // max one failure email per this many minutes
const PH_ALERT_EMAIL = '';         // blank = the script owner's address; set it explicitly if no email arrives
const PH_REQUIRED_ARRAYS = ['managers', 'bios', 'leagueHistory']; // top-level payload keys that must be arrays

// ============================================================
// Entry points
// ============================================================

/** Trigger target. Fires every 15 min but only does work when the cadence says it's time. */
function scheduledRun() {
  const props = PropertiesService.getScriptProperties();
  const intervalMin = phIntervalMinutes_(props);
  const last = Number(props.getProperty('PH_LAST_RUN_MS') || 0);
  if (Date.now() - last < (intervalMin - 2) * 60000) return; // 2 min slack for trigger jitter
  phRunPipeline_('scheduled', props, false);
}

/** Manual button: always syncs Sleeper and publishes, regardless of season/cadence. */
function runPipelineNow() {
  phRunPipeline_('manual', PropertiesService.getScriptProperties(), true);
}

/** Run once. Removes the old hourly sync/publish triggers and installs the smart one. */
function installSmartTriggers() {
  const replace = ['syncPprData', 'publishToGithub', 'scheduledRun'];
  ScriptApp.getProjectTriggers().forEach(t => {
    if (replace.indexOf(t.getHandlerFunction()) !== -1) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('scheduledRun').timeBased().everyMinutes(15).create();
  Logger.log('Installed scheduledRun (every 15 min; it self-throttles).');
}

// ============================================================
// Pipeline
// ============================================================
function phRunPipeline_(label, props, force) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    Logger.log('Another run is still in progress — skipping this one.');
    return;
  }
  const errors = [];
  try {
    props.setProperty('PH_LAST_RUN_MS', String(Date.now()));
    const seasonType = phFetchSeasonType_(props);

    if (force || seasonType === 'regular') {
      try { syncPprData(); } catch (e) { errors.push('Sleeper sync: ' + phErr_(e)); }
    } else {
      Logger.log('Season type is "' + seasonType + '" — skipping Sleeper sync, publishing sheet data only.');
    }

    // Publish even if the Sleeper sync failed, so manual sheet edits still go out.
    try { publishToGithub(); } catch (e) { errors.push('Publish: ' + phErr_(e)); }
  } finally {
    lock.releaseLock();
  }

  if (errors.length) {
    phNotifyFailure_(label, errors.join('\n\n'));
    throw new Error(errors.join(' | '));
  }
}

function phErr_(e) {
  return (e && e.message) ? e.message : String(e);
}

// ============================================================
// Cadence
// ============================================================
function phFetchSeasonType_(props) {
  try {
    const resp = UrlFetchApp.fetch('https://api.sleeper.app/v1/state/nfl', { muteHttpExceptions: true });
    if (resp.getResponseCode() === 200) {
      const type = JSON.parse(resp.getContentText()).season_type;
      if (type) {
        props.setProperty('PH_SEASON_TYPE', type);
        return type;
      }
    }
  } catch (e) {
    Logger.log('Could not read Sleeper NFL state: ' + phErr_(e));
  }
  return props.getProperty('PH_SEASON_TYPE') || 'regular'; // if unknown, behave as in-season
}

function phIntervalMinutes_(props) {
  const type = props.getProperty('PH_SEASON_TYPE') || 'regular';
  if (type !== 'regular') return PH_OFFSEASON_MIN;
  return phIsGameWindow_() ? PH_ACTIVE_MIN : PH_QUIET_MIN;
}

// Central-time windows when scores are moving. Holiday games on odd days are
// covered by the quiet cadence, or by Publish Now / runPipelineNow().
function phIsGameWindow_() {
  const now = new Date();
  const dow = Number(Utilities.formatDate(now, PH_TZ, 'u')); // 1 = Mon ... 7 = Sun
  const hour = Number(Utilities.formatDate(now, PH_TZ, 'H'));
  switch (dow) {
    case 4: return hour >= 11;  // Thu (includes Thanksgiving)
    case 6: return hour >= 11;  // Sat (late-season games)
    case 7: return hour >= 11;  // Sun
    case 1: return hour >= 17;  // Mon night
    case 2: return hour < 2;    // tail of Mon night
    default: return false;
  }
}

// ============================================================
// Validation
// ============================================================
function validatePayload_(payload) {
  const problems = [];

  PH_REQUIRED_ARRAYS.forEach(k => {
    if (!Array.isArray(payload[k])) problems.push('"' + k + '" is missing or not an array');
  });

  if (Array.isArray(payload.managers)) {
    if (payload.managers.length !== MANAGER_ORDER.length) {
      problems.push('Expected ' + MANAGER_ORDER.length + ' managers, got ' + payload.managers.length);
    }
    const got = payload.managers.map(m => m && m.name).sort().join(',');
    const want = MANAGER_ORDER.slice().sort().join(',');
    if (got !== want) problems.push('Manager names are [' + got + '], expected [' + want + ']');
  }

  phScan_(payload, 'payload', problems);

  if (problems.length) {
    throw new Error('Payload validation failed — NOT publishing:\n- ' + problems.slice(0, 15).join('\n- '));
  }
}

function phScan_(val, path, problems) {
  if (problems.length >= 15) return;
  if (typeof val === 'number') {
    if (!isFinite(val)) problems.push(path + ' is ' + val);
  } else if (typeof val === 'string') {
    if (/^#(N\/A|REF!|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!|ERROR!)/.test(val)) {
      problems.push(path + ' is a sheet error (' + val + ')');
    }
  } else if (Array.isArray(val)) {
    val.forEach((v, i) => phScan_(v, path + '[' + i + ']', problems));
  } else if (val && typeof val === 'object') {
    Object.keys(val).forEach(k => phScan_(val[k], path + '.' + k, problems));
  }
}

// ============================================================
// Commit only when something changed
// ============================================================
function commitIfChanged_(payload) {
  const token = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!token) throw new Error('GITHUB_TOKEN not set — add it in Project Settings > Script Properties.');

  const apiUrl = 'https://api.github.com/repos/' + GITHUB_OWNER + '/' + GITHUB_REPO + '/contents/' + DATA_FILE_PATH;
  const headers = { Authorization: 'token ' + token, Accept: 'application/vnd.github+json' };

  let sha = null;
  let existing = null;
  const getResp = UrlFetchApp.fetch(apiUrl + '?ref=' + GITHUB_BRANCH, { headers: headers, muteHttpExceptions: true });
  const getCode = getResp.getResponseCode();
  if (getCode === 200) {
    const meta = JSON.parse(getResp.getContentText());
    sha = meta.sha;
    if (meta.encoding === 'base64' && meta.content) {
      try {
        const bytes = Utilities.base64Decode(meta.content.replace(/\s/g, ''));
        existing = JSON.parse(Utilities.newBlob(bytes).getDataAsString('UTF-8'));
      } catch (e) {
        existing = null; // unreadable — fall through and commit
      }
    }
  } else if (getCode !== 404) {
    throw new Error('GitHub read failed (' + getCode + '): ' + getResp.getContentText());
  }

  if (existing) {
    const ageHours = existing.generatedAt
      ? (Date.now() - new Date(existing.generatedAt).getTime()) / 3600000
      : Infinity;
    if (phStable_(existing) === phStable_(payload) && ageHours < PH_HEARTBEAT_HOURS) {
      Logger.log('data.json unchanged (last commit ' + ageHours.toFixed(1) + 'h ago) — skipping commit.');
      return false;
    }
  }

  const body = {
    message: 'Update data.json — ' + new Date().toISOString(),
    content: Utilities.base64Encode(JSON.stringify(payload, null, 2), Utilities.Charset.UTF_8),
    branch: GITHUB_BRANCH,
  };
  if (sha) body.sha = sha;

  const putResp = UrlFetchApp.fetch(apiUrl, {
    method: 'put', headers: headers, contentType: 'application/json',
    payload: JSON.stringify(body), muteHttpExceptions: true,
  });
  const code = putResp.getResponseCode();
  if (code !== 200 && code !== 201) {
    throw new Error('GitHub publish failed (' + code + '): ' + putResp.getContentText());
  }
  Logger.log('Published data.json to GitHub.');
  return true;
}

// Payload minus the timestamp, so "same data, new generatedAt" counts as unchanged.
function phStable_(obj) {
  const copy = Object.assign({}, obj);
  delete copy.generatedAt;
  return JSON.stringify(copy);
}

// ============================================================
// Failure email
// ============================================================
function phNotifyFailure_(label, message) {
  try {
    const props = PropertiesService.getScriptProperties();
    const last = Number(props.getProperty('PH_LAST_ALERT_MS') || 0);
    if (Date.now() - last < PH_ALERT_COOLDOWN_MIN * 60000) return;
    props.setProperty('PH_LAST_ALERT_MS', String(Date.now()));

    const to = PH_ALERT_EMAIL || Session.getEffectiveUser().getEmail();
    MailApp.sendEmail(
      to,
      '[The League] ' + label + ' run failed',
      'The League pipeline hit an error at ' + new Date().toString() + '.\n\n' + message +
      '\n\nThe site keeps showing the last good data.json until this is fixed. ' +
      'More alerts are held back for ' + (PH_ALERT_COOLDOWN_MIN / 60) + ' hours.'
    );
  } catch (e) {
    Logger.log('Could not send failure email: ' + phErr_(e));
  }
}
