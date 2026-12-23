/**
 * NFL STATUS — which teams are eliminated or have clinched, for the
 * Playoff Pool in the app (data.nflStatus).
 *
 * How it runs: publishToGithub() calls readNflStatus_(ss) on every publish.
 * It pulls ESPN's standings, rewrites the NFL_Status tab, and returns the
 * tab's contents. If ESPN can't be reached it logs and uses the tab as it
 * was, so a publish never fails because of this.
 *
 * To check it by hand, run updateNflStatus() from the editor and look at
 * the NFL_Status tab.
 *
 * NFL_Status columns: Team | Conference | Division | Status | ESPN code | Override
 *   ESPN codes: e = eliminated, x/y = clinched a playoff spot,
 *               z = clinched the division, * = clinched the No. 1 seed.
 *   Override: type a code here (e.g. "e") to replace ESPN's for that team.
 *   Overrides are kept when the tab is rewritten. Clear it to go back to ESPN.
 *
 * ESPN's standings feed is unofficial. If it changes shape, the tab simply
 * stops updating and the overrides still work.
 */

const NFL_STATUS_SHEET = 'NFL_Status';
// Tried in order until one answers. ESPN refuses some requests from Google's
// servers (HTTP 403), so there are a few hosts and browser-like headers.
const NFL_STATUS_URLS = [
  'https://site.web.api.espn.com/apis/v2/sports/football/nfl/standings?level=3',
  'https://site.api.espn.com/apis/v2/sports/football/nfl/standings?level=3',
  'https://cdn.espn.com/core/nfl/standings?xhr=1',
];
const NFL_STATUS_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Referer': 'https://www.espn.com/nfl/standings',
};
const NFL_STATUS_LABELS = { e: 'Eliminated', x: 'Clinched playoffs', y: 'Clinched playoffs', z: 'Clinched division', '*': 'Clinched No. 1 seed' };

function updateNflStatus() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const status = readNflStatus_(ss);
  Logger.log(JSON.stringify(status, null, 2));
  return status;
}

// Called from buildDashboardJson_ in publish_to_github.gs.
function readNflStatus_(ss) {
  try {
    writeNflStatusSheet_(ss, fetchEspnStandings_());
  } catch (err) {
    Logger.log('NFL status: ESPN update skipped, using the NFL_Status tab as is. ' + err);
  }
  try {
    return readNflStatusSheet_(ss);
  } catch (err) {
    Logger.log('NFL status: could not read the NFL_Status tab. ' + err);
    return null;
  }
}

// Divisions are fixed here, so the script doesn't depend on how ESPN
// groups its standings (by conference, by division or one flat list).
const NFL_DIVISIONS = {
  'AFC East': ['Bills', 'Dolphins', 'Patriots', 'Jets'],
  'AFC North': ['Ravens', 'Bengals', 'Browns', 'Steelers'],
  'AFC South': ['Texans', 'Colts', 'Jaguars', 'Titans'],
  'AFC West': ['Broncos', 'Chiefs', 'Raiders', 'Chargers'],
  'NFC East': ['Cowboys', 'Giants', 'Eagles', 'Commanders'],
  'NFC North': ['Bears', 'Lions', 'Packers', 'Vikings'],
  'NFC South': ['Falcons', 'Panthers', 'Saints', 'Buccaneers'],
  'NFC West': ['Cardinals', 'Rams', '49ers', 'Seahawks'],
};

// [{ team, conf, div, code }] for all 32 teams.
function fetchEspnStandings_() {
  let json = null;
  const tried = [];
  for (const url of NFL_STATUS_URLS) {
    try {
      const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, headers: NFL_STATUS_HEADERS });
      tried.push(url.split('/')[2] + ' → ' + res.getResponseCode());
      if (res.getResponseCode() === 200) { json = JSON.parse(res.getContentText()); break; }
    } catch (err) {
      tried.push(url.split('/')[2] + ' → ' + err.message);
    }
  }
  if (!json) throw new Error('ESPN standings: ' + tried.join('; '));
  Logger.log('NFL status: ' + tried.join('; '));

  // Collect every standings entry anywhere in the response.
  const codeByTeam = {};
  let entries = 0;
  const walk = node => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    (Array.isArray(node.entries) ? node.entries.filter(e => e && e.team) : []).forEach(e => {
      entries++;
      const t = e.team || {};
      const names = [t.name, t.shortDisplayName, String(t.displayName || '').split(' ').pop()].filter(Boolean);
      const clinch = (e.stats || []).find(st => st && (st.name === 'clincher' || st.type === 'clincher' || st.abbreviation === 'CLINCH'));
      const code = clinch ? String(clinch.displayValue || '').trim().toLowerCase() : '';
      names.forEach(n => { if (!(n in codeByTeam) || code) codeByTeam[n] = code; });
    });
    Object.keys(node).forEach(k => { if (k !== 'entries' && k !== 'team' && k !== 'stats') walk(node[k]); });
  };
  walk(json);

  const out = [], missing = [];
  Object.keys(NFL_DIVISIONS).forEach(div => {
    NFL_DIVISIONS[div].forEach(team => {
      if (!(team in codeByTeam)) missing.push(team);
      out.push({ team: team, conf: div.slice(0, 3), div: div, code: codeByTeam[team] || '' });
    });
  });
  if (missing.length) {
    throw new Error('ESPN standings: ' + entries + ' entries, missing ' + missing.join(', ') +
      '. Top-level keys: ' + Object.keys(json).join(', '));
  }
  return out;
}

function writeNflStatusSheet_(ss, rows) {
  let sheet = ss.getSheetByName(NFL_STATUS_SHEET);
  const overrides = {};
  if (sheet && sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 6).getValues()
      .forEach(r => { if (r[0] && String(r[5]).trim()) overrides[r[0]] = String(r[5]).trim(); });
  }
  if (!sheet) sheet = ss.insertSheet(NFL_STATUS_SHEET);
  rows.sort((a, b) => a.div.localeCompare(b.div) || a.team.localeCompare(b.team));
  const values = rows.map(r => {
    const ov = overrides[r.team] || '';
    const code = (ov || r.code).toLowerCase();
    return [r.team, r.conf, r.div, NFL_STATUS_LABELS[code] || '', r.code, ov];
  });
  sheet.clearContents();
  sheet.getRange(1, 1, 1, 6).setValues([['Team', 'Conference', 'Division', 'Status', 'ESPN code', 'Override']]);
  sheet.getRange(2, 1, values.length, 6).setValues(values);
  sheet.getRange('H1').setValue('Updated ' + new Date().toISOString());
}

// { updated, teams: { "Bills": { conf, div, code } } }  (code = override, else ESPN)
function readNflStatusSheet_(ss) {
  const sheet = ss.getSheetByName(NFL_STATUS_SHEET);
  if (!sheet || sheet.getLastRow() < 2) return null;
  const teams = {};
  sheet.getRange(2, 1, sheet.getLastRow() - 1, 6).getValues().forEach(r => {
    if (!r[0]) return;
    teams[String(r[0])] = { conf: String(r[1]), div: String(r[2]), code: String(r[5] || r[4] || '').trim().toLowerCase() };
  });
  return { updated: String(sheet.getRange('H1').getValue() || '').replace('Updated ', ''), teams: teams };
}
