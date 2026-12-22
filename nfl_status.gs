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
const NFL_STATUS_URL = 'https://site.api.espn.com/apis/v2/sports/football/nfl/standings?level=3';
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

// [{ team, conf, div, code }] for all 32 teams.
function fetchEspnStandings_() {
  const res = UrlFetchApp.fetch(NFL_STATUS_URL, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('ESPN standings → HTTP ' + res.getResponseCode());
  const json = JSON.parse(res.getContentText());
  const out = [];
  // Walk conference → division groups; entries sit under standings.entries.
  const walk = (node, conf, div) => {
    if (!node) return;
    const name = String(node.abbreviation || node.name || '');
    const confHere = /^(AFC|NFC)$/.test(name) ? name : (/^(AFC|NFC)\b/.exec(node.name || '') || [])[1] || conf;
    const divHere = /^(AFC|NFC) (East|North|South|West)$/.test(node.name || '') ? node.name : div;
    ((node.standings && node.standings.entries) || []).forEach(e => {
      const t = e.team || {};
      const clinch = (e.stats || []).find(s => s && (s.name === 'clincher' || s.type === 'clincher' || s.abbreviation === 'CLINCH'));
      out.push({
        team: t.name || t.shortDisplayName || t.displayName,
        conf: confHere || '',
        div: divHere || '',
        code: clinch ? String(clinch.displayValue || '').trim().toLowerCase() : '',
      });
    });
    (node.children || []).forEach(ch => walk(ch, confHere, divHere));
  };
  walk(json, '', '');
  if (out.length !== 32) throw new Error('ESPN standings: expected 32 teams, got ' + out.length);
  if (out.some(r => !r.team || !r.div)) throw new Error('ESPN standings: missing team or division names');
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
