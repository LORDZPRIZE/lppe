import {paperNBAReady,paperNBARecord,paperNBARetryDue,runPaperWorker} from "./fanduel-nba-paper-auto.js";
import {checkPriorExports,readFanDuelEntries,fillFanDuelEntries,selectForEmptyFanDuelEntries,readFanDuelExportHistory,saveFanDuelExport,matchFanDuelExportReview} from "./fanduel-entry-export.js";
import {initializeContestResultsHistory} from "./fanduel-results-history.js";
import {makeCfbSnapshot,saveCfbSnapshot,readStoredCfbSnapshots} from "./fanduel-cfb-snapshot.js";
import {makeNflSnapshot,saveNflSnapshot,readStoredNflSnapshots} from "./fanduel-nfl-snapshot.js";
import {enteredNBAIds,reconcileNBAEntries,reviewPlayerCeilings,ownershipReview,comparePairedNBAResults,pairHeldOut,readNBAArchive,summarizeTop3Pairs} from "./fanduel-nba-review.js";
import { addRotations, nbaRoleProjections } from "./fanduel-nba-tournament.js";
import { fieldSignals, replaySubsets, batchSensitivity, AVAILABILITY_SYNC_MAX_AGE_MS, availabilityHold, playerHeld, blockedPlayerIds, availabilityHoldIds, availabilityLeagueForSport, availabilitySyncFreshness, automaticSlateChoice, cfbMatchupIssue, matchName, nameVariant, nbaReportHoldIds, samePlayerName, teamCode, applyPlayerProjections, importPlayers, inspectSalaryCSV, parseCSV, profiles, combineNBAHistory, matchupForecasts, NBA_MODEL_SOURCE, NBA_ROTATION_SOURCE, projectionCoverageStatus, useCurrentNBAProjection, scoreSavedBuilds, reviewContest, summarizeReviewExport, reviewCSV, unavailable } from "./fanduel-optimizer.js";

const byId = id => document.getElementById(id);
const percent = new Intl.NumberFormat("en-US",{style:"percent",maximumFractionDigits:1});
const targetLabel = target => ({firstAndTop10:"first-place and all-lineup top-10",allTop10:"all-lineup top-10",top1:"top-1%",top3:"top-3%",top20:"top-20",first:"first-place"})[target] ?? "first-place";
const dollars = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0});
const importForm = byId("fdImport");
const autoLoad = byId("fdAutoLoad");
const liveSlate = byId("fdLiveSlate");
const liveProjections = byId("fdLiveProjections");
const restoreLiveProjections = byId("fdUseLiveProjections");
const liveProjectionStatus = byId("fdLiveProjectionStatus");
const refreshSlates = byId("fdRefreshSlates");
const loadSavedMain = byId("fdLoadSavedMain");
const sport = byId("fdSport");
const salaries = byId("fdSalaries");
const projections = byId("fdProjections");
const importedSlate = byId("fdImportedSlate");
const search = byId("fdSearch");
const positionFilter = byId("fdPositionFilter");
const selectionFilter = byId("fdSelectionFilter");
const playerSort = byId("fdPlayerSort");
const previousPlayers = byId("fdPreviousPlayers");
const nextPlayers = byId("fdNextPlayers");
const playersPerPage = 50;
let playerPage = 0;
const sortPlayers = {
  projection:(a,b) => (b.points ?? -Infinity) - (a.points ?? -Infinity),
  value:(a,b) => ((b.points ?? -Infinity) / b.salary) - ((a.points ?? -Infinity) / a.salary),
  ceiling:(a,b) => (Number.isFinite(b.ceiling) ? b.ceiling : -Infinity) -
    (Number.isFinite(a.ceiling) ? a.ceiling : -Infinity),
  salary:(a,b) => a.salary - b.salary
};
const count = byId("fdCount");
const difference = byId("fdDifference");
const exposure = byId("fdExposure");
const stack = byId("fdStack");
const depth = byId("fdSearchDepth");
const refine = byId("fdRefine");
const avoidQuestionable = byId("fdAvoidQuestionable");
const objective = byId("fdObjective");
const mode = byId("fdMode");
const build = byId("fdBuild");
const exportButton = byId("fdExport");
const bulkPanel = byId("fdBulkExport");
const bulkFile = byId("fdEntriesTemplate");
const bulkContest = byId("fdExportContest");
const bulkButton = byId("fdBulkDownload");
const bulkStatus = byId("fdBulkExportStatus");
const bulkSelectEmpty = byId("fdSelectEmpty");
const bulkClear = byId("fdClearChecked");
const bulkUpcoming = byId("fdFanDuelUpcoming");
const checkedLineups = new Set();
const lineupCheckboxes = new Map();
let bulkTemplate;
let bulkBusy = false;
let players = [];
let lineups = [];
let optimizer;
let buildProgress;
let autoRequest;
const automatic = byId("fdAutomatic");
try { automatic.checked = localStorage.getItem("fd-automatic") !== "off"; } catch {}
const sessionKey = () => "lppe-fd-session-v1/"+sport.value;
const sessionMemory = new Map();
let listedSlates = [];
function readSession() {
  const key = sessionKey();
  try { return JSON.parse(localStorage.getItem(key)) || sessionMemory.get(key); }
  catch { return sessionMemory.get(key); }
}
function writeSession(value) {
  const key = sessionKey();
  sessionMemory.set(key,value);
  try { localStorage.setItem(key,JSON.stringify(value)); } catch {}
}
function startAutomaticSession() {
  if (!automatic.checked || document.hidden || autoRequest || optimizer || importedSlateName || sport.disabled) return;
  const now = Date.now();
  if (loadedLiveSlate && slateLockAt > now) return;
  const saved = readSession();
  if (saved?.data?.lockAt > now && saved.data.players?.length) {
    listedSlates = saved.slates || [];
    liveSlate.replaceChildren(...listedSlates.filter(slate => !slate.lockAt || slate.lockAt > now)
      .map(slate => new Option(slate.label,slate.id)));
    if (![...liveSlate.options].some(option => option.value === saved.id)) {
      liveSlate.add(new Option(saved.data.label,saved.id));
    }
    liveSlate.value = saved.id;
    liveSlate.disabled = false;
    const needsCount = sport.value === "NBA" && saved.data.poolType === "salary feed" &&
      saved.data.listedPlayerCount !== saved.data.players.length;
    if (needsCount) {
      if (saved.retryCountAfter > now) {
        byId("fdStatus").textContent = "Saved NBA pool size is unverified. Tap Load slate and build to refresh, or import the contest player list.";
        autoLoad.disabled = false;
        return;
      }
      writeSession({...saved,retryCountAfter:now+30*60000});
    }
    loadPublicPool(false,needsCount ? null : saved.data);
    return;
  }
  if (saved?.resumeAt > now) {
    byId("fdStatus").textContent = saved.message || ("Live requests paused until "+new Date(saved.resumeAt).toLocaleString()+". Refresh slates to start sooner.");
    return;
  }
  writeSession({resumeAt:now+4*3600000});
  loadPublicPool(true,null,sport.value==="NBA" ? "prefer" : "");
}
let slateLockAt = null;
let loadedLiveSlate;
let loadedSalaryFile;
let loadedSlateKey;
let inspectedFile;
let inspectedSalary;
let importedSlateName;
const nflSnapshotDownload=byId("fdNflSnapshotDownload");
const nflSnapshotStatus=byId("fdNflSnapshotStatus");
const savedSlateKey = "lppe-fanduel-import-v1";
const savedSlateLifetime = 48 * 60 * 60 * 1000;
const tournamentTargets = {NBA:"top20",NFL:"first",CFB:"allTop10"};
const jointTargets = ["allTop10","firstAndTop10"];
const tournamentSports = ["NBA","NFL","CFB"];
const slateSettings = [byId("fdRate"),byId("fdTarget"),mode,objective,count,difference,exposure,stack,depth,byId("fdFieldSize")];

function readSavedSlate() {
  try {
    const saved = JSON.parse(localStorage.getItem(savedSlateKey));
    if (!saved) return null;
    if (Object.hasOwn(profiles,saved.sport) && Array.isArray(saved.players) && saved.players.length &&
        saved.settings && saved.savedAt + savedSlateLifetime > Date.now()) return saved;
    localStorage.removeItem(savedSlateKey);
  } catch {}
  return null;
}

function showSavedSlate() {
  const saved = readSavedSlate();
  byId("fdSavedSlate").hidden = !saved;
  byId("fdSavedSlateInfo").textContent = saved ?
    profiles[saved.sport].name+" · "+saved.name+" · saved "+new Date(saved.savedAt).toLocaleString() : "";
}

byId("fdSaveSlate").addEventListener("click",() => {
  if (!importedSlateName || !players.length) return;
  try {
    const settings = Object.fromEntries(slateSettings.map(control => [control.id,control.value]));
    const saved = {name:importedSlateName,sport:sport.value,players,settings,skipQuestionable:avoidQuestionable.checked,savedAt:Date.now()};
    localStorage.setItem(savedSlateKey,JSON.stringify(saved));
    byId("fdSaveStatus").textContent = "Saved for up to 48 hours on this device.";
    showSavedSlate();
  } catch {
    byId("fdSaveStatus").textContent = "This browser could not save the slate. Keep your CSV for later.";
  }
});

byId("fdForgetSlate").addEventListener("click",() => {
  try {
    localStorage.removeItem(savedSlateKey);
    byId("fdSaveStatus").textContent = "";
    showSavedSlate();
  } catch {
    byId("fdSavedSlateInfo").textContent = "This browser could not clear the saved slate.";
  }
});

byId("fdResumeSlate").addEventListener("click",() => {
  const saved = readSavedSlate();
  if (!saved) {
    showSavedSlate();
    return;
  }
  autoRequest?.abort();
  autoRequest = undefined;
  autoLoad.disabled = !liveSlate.value;
  clearRemoval();
  clearLineups();
  resetImport();
  search.value = selectionFilter.value = "";
  playerPage = 0;
  sport.value = saved.sport;
  applySport();
  for (const control of slateSettings) {
    if (Object.hasOwn(saved.settings,control.id)) control.value = control.id==="fdTarget" && saved.settings.fdTarget==="top100" ? "top20" : saved.settings[control.id];
  }
  customCap=Object.hasOwn(saved.settings,"fdExposure");
  slateLockAt = null;
  loadedLiveSlate = undefined;
  avoidQuestionable.checked = saved.skipQuestionable === true;
  importedSlateName = saved.name;
  players = saved.players;
  applyMode();
  byId("fdPool").hidden = false;
  byId("fdStatus").textContent = "Resumed "+saved.name+" from "+new Date(saved.savedAt).toLocaleString()+
    ". Confirm the contest and current player availability before using these lineups.";
  byId("fdSaveStatus").textContent = "";
  renderPlayers();
  buildCurrentLineups();
  showBuildResults();
});
let lastRemoval;

function clearRemoval() {
  lastRemoval = undefined;
  byId("fdRemoval").hidden = true;
  byId("fdRemovalStatus").textContent = "";
}

function removePlayer(id, lineup = lineups[0]) {
  const player = players.find(candidate => candidate.id === id);
  if (!player || player.selection === "exclude") return;
  lastRemoval = {
    player,previousSelection:player.selection,previousObjective:objective.value,previousLineup:lineup
  };
  player.selection = "exclude";
  objective.value = "projection";
  byId("fdRemoval").hidden = false;
  byId("fdRemovalStatus").textContent = player.name+" excluded from the build.";
  rebuildAfterRemoval();
}

function rebuildAfterRemoval() {
  clearLineups();
  renderPlayers();
  buildCurrentLineups();
  showBuildResults();
}

byId("fdUndoRemoval").addEventListener("click",() => {
  if (!lastRemoval) return;
  const {player,previousSelection,previousObjective} = lastRemoval;
  player.selection = previousSelection;
  if (objective.value === "projection" && [...objective.options].some(option =>
    option.value === previousObjective && !option.disabled)) {
    objective.value = previousObjective;
  }
  clearRemoval();
  rebuildAfterRemoval();
});

function clearLineups() {
  optimizer?.terminate();
  optimizer = undefined;
  clearInterval(buildProgress?.clock);
  clearTimeout(buildProgress?.deadline);
  buildProgress = undefined;
  byId("fdBuildElapsed").hidden = true;
  byId("fdCancel").hidden = true;
  refine.hidden = true;
  build.disabled = false;
  lineups = [];
  checkedLineups.clear();
  lineupCheckboxes.clear();
  bulkPanel.hidden=true;
  updateBulkExport();
  exportButton.disabled = true;
  byId("fdEntryCheck").textContent="";
  byId("fdExportCheck").replaceChildren();
  byId("fdResults").replaceChildren();
  byId("fdResultsPanel").hidden = true;
}

let availabilityHolds = new Set();
let nbaReportHolds = new Set();
let nbaReportPool;
let nbaReportCheckedAt = 0;
function heldByAvailability(player) {
  return playerHeld(player) || availabilityHolds.has(player.id) ||
    (nbaReportPool===players && nbaReportHolds.has(player.id));
}
function poolForBuild() {
  const now = Date.now();
  const useProjection = sport.value === "NBA" && loadedLiveSlate?.salaryFeed;
  const blocked=blockedPlayerIds(players);
  const pool=players.map(player => {
    if (blocked.has(player.id) || heldByAvailability(player)) return {...player,selection:"exclude"};
    return useProjection ? useCurrentNBAProjection(player,now) : player;
  });
  return useProjection ? matchupForecasts(pool,loadedLiveSlate.dfsContext,now) : pool;
}
function availabilityLabel(player) {
  if (availabilityHolds.has(player.id)) return "Held by PropLine availability report";
  if (nbaReportPool===players && nbaReportHolds.has(player.id)) return "Held by public NBA injury report";
  const status = String(player.status ?? "").trim();
  if (playerHeld(player) && !availabilityHold(status)) return "Held by roster or injury status";
  if (heldByAvailability(player)) return player.injurySource ? status+" ("+player.injurySource+")" : status;
  if (player.confirmedStarter === true) return "Confirmed starter";
  const checked = player.newsAt ?? Date.parse(loadedLiveSlate?.updatedAt);
  const age = Date.now() - checked;
  if (/^(active|available|healthy|playing|probable)$/i.test(status)) {
    if (!Number.isFinite(age)) return status+" · time unverified";
    if (age < -120000 || age > 3600000) return status+" · stale status";
    return status;
  }
  return status ? status+" · availability unverified" : "Availability unverified";
}
async function verifyCurrentAvailability(selectedSport=sport.value) {
  const leagueKey = availabilityLeagueForSport[selectedSport];
  if (!leagueKey) return;
  const pool = players;
  const nbaReport = selectedSport==="NBA" ? fetch("/api/nba/model?availability=1",{
    cache:"no-store",signal:AbortSignal.timeout(7500)
  }).then(response=>response.ok ? response.json() : null).catch(()=>null) : null;
  const [response,report] = await Promise.all([
    fetch("https://lppe-api.lord-joseph.workers.dev/api/availability?league="+encodeURIComponent(leagueKey),
      {cache:"no-store",signal:AbortSignal.timeout(12000)}),nbaReport
  ]);
  if (!response.ok) throw new Error("Saved "+selectedSport+" availability reports are unavailable.");
  const data = await response.json();
  const latest = data.syncRuns?.find(run => run.leagueKey === leagueKey);
  const freshness = availabilitySyncFreshness(latest);
  const observedAt = freshness.observedAt;
  if (!freshness.fresh ||
      data.truncated === true || !Array.isArray(data.records)) throw new Error(selectedSport+" availability report is stale or could not be verified.");
  if (pool!==players || sport.value!==selectedSport) throw new Error("Player pool changed; retry.");
  availabilityHolds = availabilityHoldIds(pool,data.records,selectedSport);
  const additional = selectedSport==="NBA" ? nbaReportHoldIds(pool,report,{slateDate:loadedLiveSlate?.date}) : null;
  const checkedAt = Date.parse(report?.checkedAt);
  if (additional && (nbaReportPool!==pool || checkedAt>=nbaReportCheckedAt)) {
    nbaReportPool=pool;
    nbaReportHolds=additional;
    nbaReportCheckedAt=checkedAt;
  }
  renderPlayers();
  byId("fdNewsStatus").textContent="PropLine "+selectedSport+" report updated "+new Date(observedAt).toLocaleString()+
    " · "+availabilityHolds.size+" matching unavailable players held out. Sync must be within "+
    Math.round(AVAILABILITY_SYNC_MAX_AGE_MS/60000)+" minutes of lineup build."+
    (selectedSport!=="NBA" ? "" : additional ? " Public NBA injury report checked · "+
      [...nbaReportHolds].filter(id=>!availabilityHolds.has(id)).length+" additional matched players held." :
      " Public NBA injury update unavailable · prior holds for this pool retained.");
}
function injuryBlocked(error) {
  clearLineups();
  byId("fdResultsPanel").hidden=false;
  byId("fdBuildStatus").textContent="Build/export blocked: "+error.message;
}

function removeIneligibleLineups() {
  const eligible = new Set(poolForBuild().filter(player=>player.selection!=="exclude").map(player=>player.id));
  const valid = lineups.filter(lineup=>lineup.picks.every(({player})=>eligible.has(player.id)));
  const removed = lineups.length-valid.length;
  if (!removed) return false;
  const highCeiling = valid.some(lineup=>Number.isFinite(lineup.ceiling));
  byId("fdResults").replaceChildren();
  renderLineups({lineups:valid},valid.length,highCeiling);
  byId("fdBuildStatus").textContent = "Availability changed. Removed "+removed+" affected lineups and kept "+
    valid.length+" eligible lineups. Rebuild to replace the removed lineups.";
  return true;
}

function checkSlate(pool, profile, selectedSport) {
  const eligible = pool.filter(player => player.selection !== "exclude" && Number.isFinite(player.points));
  const games = [...new Set(pool.map(player => player.game).filter(Boolean))].sort();
  const warnings = [];
  if (eligible.length < profile.roster.length) warnings.push("Too few eligible players to fill the roster.");
  const teams = new Map();
  for (const player of eligible) teams.set(player.team,(teams.get(player.team) || 0)+1);
  if (teams.size < 3) warnings.push("Fewer than three teams have eligible players.");
  const teamCapacity = [...teams.values()].reduce((sum,size) => sum + Math.min(size,profile.maxTeam),0);
  if (eligible.length >= profile.roster.length && teamCapacity < profile.roster.length) {
    warnings.push("Team limits leave too few eligible players to fill the roster.");
  }
  const pools = profile.roster.map(([,positions]) =>
    eligible.filter(player => player.positions.some(position => positions.includes(position))));
  const missing = new Set(profile.roster.filter((_,index) => !pools[index].length).map(([slot]) => slot));
  if (missing.size) warnings.push("No eligible players for " + [...missing].join(", ") + ".");
  if (!missing.size && eligible.length >= profile.roster.length) {
    // Reassign players across eligible slots to account for repeated positions and FLEX.
    const assigned = new Map();
    function assign(index,visited) {
      for (const player of pools[index]) {
        if (visited.has(player.id)) continue;
        visited.add(player.id);
        if (!assigned.has(player.id) || assign(assigned.get(player.id),visited)) {
          assigned.set(player.id,index);
          return true;
        }
      }
      return false;
    }
    const unfilled = profile.roster.filter((_,index) => !assign(index,new Set())).map(([label]) => label);
    if (unfilled.length) {
      warnings.push("Too few distinct players to fill every slot. Unfilled slots: "+unfilled.join(", ")+".");
    }
    const cheapestSlots = pools.reduce((sum,slotPool) => sum + slotPool.reduce((lowest,player) =>
      Math.min(lowest,player.salary),Infinity),0);
    const cheapestDistinct = eligible.map(player => player.salary).sort((a,b) => a-b)
      .slice(0,profile.roster.length).reduce((sum,salary) => sum+salary,0);
    if (Math.max(cheapestSlots,cheapestDistinct) > profile.salaryCap) {
      warnings.push("This pool cannot fill a roster under the "+dollars.format(profile.salaryCap)+" salary cap.");
    }
  }
  if (selectedSport === "CFB" && eligible.length && eligible.every(player => player.game) &&
      new Set(eligible.map(player => player.game)).size === 1) {
    warnings.push("The college football roster requires at least two games.");
  }
  return {eligible:eligible.length,games,warnings};
}

function renderSlateCheck() {
  const profile = profiles[sport.value];
  const pool=poolForBuild();
  const {eligible,games,warnings} = checkSlate(pool,profile,sport.value);
  byId("fdQuestionableHint").hidden = !avoidQuestionable.checked;
  const slateName = loadedLiveSlate?.name || importedSlateName;
  byId("fdSlateCheck").textContent = (slateName ? slateName+" · " : "") +
    players.length + " players · " + eligible + " eligible · " +
    (games.length ? games.length + " listed games" : "game details unavailable") + " · " +
    dollars.format(profile.salaryCap) + " cap · " + profile.roster.length + " roster slots. " +
    (warnings.join(" ") || "Confirm these games match your FanDuel contest.");
  if (sport.value==="NBA" && loadedLiveSlate?.salaryFeed) {
    const coverage=projectionCoverageStatus(pool);
    const rotations=pool.filter(p=>p.selection!=="exclude" && p.source===NBA_ROTATION_SOURCE).length;
    byId("fdSlateCheck").textContent+=" Fresh pool coverage including experimental forecasts: "+
      coverage.projected+"/"+coverage.eligible+" ("+(100*coverage.ratio).toFixed(1)+"%). Includes "+rotations+" rotation estimates for limited minutes or coach decisions.";
  }
  byId("fdGames").hidden = !games.length;
  byId("fdGameList").replaceChildren(...games.map(game => {
    const item = document.createElement("li");
    item.textContent = game;
    return item;
  }));
  if (!optimizer) build.disabled = Boolean(warnings.length);
}

function renderPlayers() {
  byId("fdLiveOverrides").hidden = !loadedLiveSlate;
  restoreLiveProjections.hidden = !loadedLiveSlate?.projectionText;
  renderSlateCheck();
  byId("fdSaveControls").hidden = !importedSlateName;
  renderPlayerRows();
}

function renderPlayerRows() {
  const body = byId("fdPlayers");
  body.replaceChildren();
  const query = search.value.trim().toLowerCase();
  const estimates=new Map(poolForBuild().map(p=>[p.id,p]));
  const visible = players.filter(player =>
    (player.name+" "+player.team).toLowerCase().includes(query) &&
    (!positionFilter.value || player.positions.includes(positionFilter.value)) &&
    (!selectionFilter.value || player.selection === selectionFilter.value));
  visible.sort((a,b) => sortPlayers[playerSort.value](estimates.get(a.id),estimates.get(b.id)) || a.name.localeCompare(b.name));
  const lastPage = Math.max(0,Math.ceil(visible.length/playersPerPage)-1);
  playerPage = Math.min(playerPage,lastPage);
  const first = playerPage*playersPerPage;
  const page = visible.slice(first,first+playersPerPage);
  previousPlayers.disabled = playerPage === 0;
  nextPlayers.disabled = playerPage === lastPage;
  byId("fdPlayerPages").hidden = lastPage === 0;
  byId("fdVisiblePlayers").textContent = page.length ?
    "Showing "+(first+1)+"–"+(first+page.length)+" of "+visible.length+" matching players" :
    "No players match these filters.";
  for (const player of page) {
    const row = body.insertRow();
    const nameCell = row.insertCell();
    nameCell.textContent = player.name;
    const meta = document.createElement("small");
    meta.className = "player-mobile-meta";
    const injury = availabilityLabel(player);
    const estimate=estimates.get(player.id);
    const projectionAt = Date.parse(estimate.projectionUpdatedAt);
    const projectionAge = Date.now() - projectionAt;
    const projectionSource = estimate.source ? estimate.source + (Number.isFinite(projectionAt) ?
      " · "+new Date(projectionAt).toLocaleString()+(projectionAge > 7200000 ? " · stale" : "") :
      estimate.source === "FanDuel FPPG" ? " · historical average" : " · update time unknown") : "Missing projection";
    meta.textContent = [player.positions.join("/"),player.team,injury,projectionSource]
      .filter(Boolean).join(" · ");
    nameCell.append(meta);
    for (const [value,desktopOnly] of [
      [player.positions.join("/"),true],[player.team,true],[dollars.format(player.salary),false],
      [Number.isFinite(estimate.points) ? estimate.points.toFixed(1) : "—",false],
      [projectionSource,true],[injury,true]
    ]) {
      const cell = row.insertCell();
      cell.textContent = value;
      if (desktopOnly) cell.className = "player-detail";
    }
    const playerControls = document.createElement("div");
    playerControls.className = "player-controls";
    row.insertCell().append(playerControls);
    const selection = document.createElement("select");
    selection.setAttribute("aria-label",player.name+" selection");
    for (const [value,label] of [["available","Available"],["lock","Lock"],["exclude","Exclude"]]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      const blockedByStatus = heldByAvailability(player);
      option.disabled = (value !== "exclude" && blockedByStatus) ||
        (value === "lock" && !Number.isFinite(player.points));
      selection.append(option);
    }
    selection.value = heldByAvailability(player) ? "exclude" : player.selection;
    selection.addEventListener("change",() => {
      if (selection.value === "exclude") {
        removePlayer(player.id);
        byId("fdUndoRemoval").focus();
        return;
      }
      player.selection = selection.value;
      if (lastRemoval?.player === player) clearRemoval();
      if (lastRemoval && selection.value === "lock") {
        objective.value = "projection";
        rebuildAfterRemoval();
        return;
      }
      clearLineups();
      if (selectionFilter.value) renderPlayers();
      else renderSlateCheck();
    });
    playerControls.append(selection);
    if (mode.value === "gpp") {
      const cap = document.createElement("input");
      cap.type = "number";
      cap.min = "0";
      cap.max = "100";
      cap.required = true;
      cap.value = player.maxExposure ?? 100;
      cap.setAttribute("aria-label",player.name+" maximum exposure percent");
      cap.addEventListener("change",() => {
        if (!cap.reportValidity()) {
          cap.value = player.maxExposure ?? 100;
          return;
        }
        player.maxExposure = cap.valueAsNumber;
        clearLineups();
        renderSlateCheck();
      });
      const capLabel = document.createElement("label");
      capLabel.className = "player-exposure";
      capLabel.append("Max %",cap);
      playerControls.append(capLabel);
    }
  }
}

function resetImport() {
  importForm.reset();
  byId("fdSalaryOnly").hidden = true;
  byId("fdSlateChoice").hidden = true;
  importedSlate.replaceChildren();
  loadedSalaryFile = inspectedFile = undefined;
  loadedSlateKey = inspectedSalary = undefined;
}

importedSlate.addEventListener("change",() => {
  if (importedSlate.value) importForm.requestSubmit();
});

for (const input of [salaries,projections]) {
  input.addEventListener("change",() => {
    if (salaries.files.length && !salaries.disabled) importForm.requestSubmit();
  });
}

importForm.addEventListener("submit",async event => {
  event.preventDefault();
  if (!salaries.files.length || salaries.disabled) return;
  autoRequest?.abort();
  autoRequest = undefined;
  byId("fdSalaryOnly").hidden = !projections.files.length;
  autoLoad.disabled = true;
  sport.disabled = true;
  salaries.disabled = projections.disabled = importedSlate.disabled = true;
  importForm.querySelector("button").disabled = true;
  byId("fdSalaryOnly").disabled = true;
  byId("fdResumeSlate").disabled = true;
  try {
    const salaryFile = salaries.files[0];
    const projectionFile = projections.files[0];
    if (salaryFile.size > 5_000_000 || projectionFile?.size > 5_000_000) throw new Error("Use CSV files under 5 MB.");
    if (salaryFile !== inspectedFile) {
      byId("fdSlateChoice").hidden = true;
      importedSlate.replaceChildren();
      const inspection = inspectSalaryCSV(await salaryFile.text());
      inspectedSalary = inspection;
      inspectedFile = salaryFile;
      if (inspection.slates.length > 1) {
        importedSlate.append(new Option("Choose a slate",""),...inspection.slates.map(slate =>
          new Option([slate.name,slate.date,slate.entries+" entries"].filter(Boolean).join(" · "),slate.key)));
        byId("fdSlateChoice").hidden = false;
      }
    }
    const {slates} = inspectedSalary;
    const chosen = slates.length === 1 ? slates[0] : slates.find(slate => slate.key === importedSlate.value);
    if (slates.length > 1 && !chosen) {
      byId("fdStatus").textContent = "Choose the contest slate in your cheatsheet to build lineups." +
        (players.length ? " Your previous slate is still loaded." : "");
      byId("fdManualImport").open = true;
      return;
    }
    const projectionText = await projectionFile?.text();
    if (projectionFile && !projectionText.trim()) throw new Error("The projections file is empty. Choose another file or use the salary file alone.");
    const result = importPlayers("",projectionText,sport.value,{inspection:inspectedSalary,slateKey:chosen?.key});
    if (salaryFile === loadedSalaryFile && chosen?.key === loadedSlateKey) {
      const previous = new Map(players.map(player => [player.id,player]));
      for (const player of result.players) {
        const prior = previous.get(player.id);
        if (!prior) continue;
        player.selection = prior.selection === "lock" && !Number.isFinite(player.points) ?
          "available" : prior.selection;
        player.maxExposure = prior.maxExposure;
      }
    } else {
      search.value = positionFilter.value = selectionFilter.value = "";
      playerPage = 0;
    }
    loadedSalaryFile = salaryFile;
    loadedSlateKey = chosen?.key;
    importedSlateName = [salaryFile.name,chosen?.name,chosen?.date].filter(Boolean).join(" · ");
    byId("fdSaveStatus").textContent = "";
    slateLockAt = null;
    loadedLiveSlate = undefined;
    clearRemoval();
    clearLineups();
    players = result.players;
    const missing = players.filter(player => !Number.isFinite(player.points)).length;
    const averages = players.filter(player => player.source === "FanDuel FPPG").length;
    const excluded = players.filter(player => player.selection === "exclude").length;
    byId("fdStatus").textContent = players.length+" players loaded. "+averages+" use historical FPPG, "+
      missing+" have no projection, and "+excluded+" are excluded."+
      (result.skipped ? " Skipped "+result.skipped+" rows without usable player data." : "");
    if (projectionFile) byId("fdStatus").textContent += " Custom projections matched "+result.matched+" of "+players.length+" players.";
    if (result.preview) byId("fdStatus").textContent += " " +
      (chosen ? [chosen.name,chosen.date].filter(Boolean).join(" · ")+" cheatsheet loaded." : "Cheatsheet loaded.") +
      " Review exports use local IDs for players without FanDuel IDs.";
    byId("fdPool").hidden = false;
    renderPlayers();
    buildCurrentLineups();
  } catch (error) {
    byId("fdStatus").textContent = (error.message || "Could not read the player pool.") +
      (players.length ? " Your previous slate is still loaded." : "");
    byId("fdManualImport").open = true;
  } finally {
    salaries.disabled = projections.disabled = importedSlate.disabled = false;
    importForm.querySelector("button").disabled = false;
    byId("fdSalaryOnly").disabled = false;
    byId("fdResumeSlate").disabled = false;
    autoLoad.disabled = !liveSlate.value;
    sport.disabled = false;
  }
});

byId("fdSalaryOnly").addEventListener("click",() => {
  projections.value = "";
  importForm.requestSubmit();
});

function removalSummary(player,previous,rebuilt) {
  const removed = player.name + " excluded.";
  if (!rebuilt) return removed + " No valid replacement lineup found. You can undo the removal.";
  if (!previous?.ids.has(player.id)) return removed + " Lineups rebuilt.";
  const additions = rebuilt.picks.filter(pick => !previous.ids.has(pick.player.id)).map(pick => pick.player.name);
  const delta = rebuilt.points - previous.points;
  const change = Math.abs(delta) < .005 ? "unchanged" :
    (delta > 0 ? "+" : "−") + Math.abs(delta).toFixed(2) + " FPTS";
  return removed + " New top lineup adds " + additions.join(", ") + ". Projected total " +
    previous.points.toFixed(2) + " → " + rebuilt.points.toFixed(2) + " FPTS (" + change + ").";
}

function compareLineups(highCeiling,simulation) {
  const comparison = document.createElement("details");
  comparison.className = "lineup-comparison";
  const summary = document.createElement("summary");
  summary.textContent = "Compare "+lineups.length+" lineups";
  const table = document.createElement("table");
  const headings = ["Lineup","Projected FPTS","FPTS vs. Lineup 1","Salary left","Players changed"];
  if (highCeiling) headings.push("Ceiling FPTS");
  if (simulation) {
    headings.push("Modeled win share",sport.value==="CFB" ? "Modeled top-1% share" : "Modeled top-3% share");
    if (!jointTargets.includes(simulation.target)) headings.push("Added "+targetLabel(simulation.target)+" coverage");
  }
  const header = table.createTHead().insertRow();
  for (const label of headings) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = label;
    header.append(cell);
  }
  const body = table.createTBody();
  const top = lineups[0];
  const signed = new Intl.NumberFormat("en-US",{signDisplay:"exceptZero",minimumFractionDigits:2,maximumFractionDigits:2});
  for (const [index,lineup] of lineups.entries()) {
    const row = body.insertRow();
    const link = document.createElement("a");
    const id = "fdLineup"+(index+1);
    link.href = "#"+id;
    link.textContent = "Lineup "+(index+1);
    link.addEventListener("click",event => {
      const details = byId(id);
      details.open = true;
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      details.querySelector("summary").focus({preventScroll:true});
      details.scrollIntoView({block:"start"});
    });
    row.insertCell().append(link);
    const changed = [...lineup.ids].filter(player => !top.ids.has(player)).length;
    const values = [lineup.points.toFixed(2),signed.format(lineup.points-top.points),
      dollars.format(profiles[sport.value].salaryCap-lineup.salary),changed];
    if (highCeiling) values.push(lineup.ceiling.toFixed(2));
    if (simulation) {
      values.push(percent.format(lineup.tournament.win),percent.format(sport.value==="CFB" ? lineup.tournament.top1 : lineup.tournament.top3));
      if (!jointTargets.includes(simulation.target)) values.push(percent.format(lineup.tournament.addedWinCoverage));
    }
    for (const value of values) row.insertCell().textContent = value;
  }
  const wrapper = document.createElement("div");
  wrapper.className = "tablewrap";
  wrapper.append(table);
  comparison.append(summary,wrapper);
  return comparison;
}

function renderLineups(result,requested,highCeiling) {
  const status = byId("fdBuildStatus");
  const eligibleIds = new Set(poolForBuild().filter(p=>p.selection!=="exclude").map(p=>p.id));
  if (result.lineups.some(l=>l.picks.some(({player})=>!eligibleIds.has(player.id)))) { injuryBlocked(new Error("Lineup failed eligibility validation. Rebuild.")); return; }
  lineups = result.simulation ? result.lineups : [...result.lineups].sort((a,b) => highCeiling ? b.ceiling - a.ceiling : b.points - a.points);
  const heading = byId("fdResultsHeading");
  const slateName = loadedLiveSlate?.name || importedSlateName;
  heading.textContent = slateName ? "Lineups · "+slateName : "Lineups";
  status.textContent = lineups.length ? "Built "+lineups.length+" of "+requested+" requested lineups. Ranked by "+(highCeiling ? "total ceiling estimates." : "total projected points.") :
    "No valid lineup found. Check projections, locks, exclusions, and roster eligibility.";
  if (result.simulation) {
    const {scenarios,opponents,ownershipPlayers,fieldPlayers} = result.simulation;
    status.textContent = "Built "+lineups.length+" of "+requested+(" lineups. Selected for "+targetLabel(result.simulation.target)+" coverage across ")+
      scenarios+" scenarios against "+opponents+" simulated opponents. "+
      (ownershipPlayers ? "Projected ownership influenced the field for "+ownershipPlayers+" of "+fieldPlayers+" eligible players." :
        "The field used projections and random variation. Import projected ownership to factor in expected popularity.");
  }
  if (result.simulation && (["NBA","CFB"].includes(sport.value) || result.simulation.target==="top3")) {
    status.textContent += " Experimental model. Shares describe simulated outcomes only.";
  }
  if (sport.value==="CFB" && result.simulation && result.simulation.opponents<result.simulation.requestedOpponents) {
    status.textContent += " The model filled "+result.simulation.opponents+" of "+result.simulation.requestedOpponents+" requested opponents.";
  }
  if (result.simulation?.allTop10Coverage != null) {
    const sim=result.simulation;
    status.textContent += " All lineups finished in the top 10 in "+percent.format(sim.allTop10Coverage)+
      " of modeled contests; at least one lineup tied or reached first in "+percent.format(sim.firstPointsCoverage)+
      "; both happened in "+percent.format(sim.firstAndAllTop10Coverage)+".";
  }
  if (result.simulation?.top1Coverage != null) {
    status.textContent += " At least one lineup reached the top 1% in "+percent.format(result.simulation.top1Coverage)+
      " of selection scenarios (rank "+result.simulation.top1Places+" or better, ties included).";
  }
  if (result.simulation?.top3Coverage != null) {
    status.textContent += " At least one lineup reached the top 3% in "+percent.format(result.simulation.top3Coverage)+
      " of selection scenarios (rank "+result.simulation.top3Places+" or better, ties included).";
  }
  if (result.simulation?.coverage != null && result.simulation.target!=="top3") status.textContent += " At least one lineup reached the top 20 in "+percent.format(result.simulation.coverage)+" of selection scenarios.";
  if (Number.isInteger(result.simulation?.balancedTeams)) {
    status.textContent += " Teams with enough rotation data for shared minutes: "+result.simulation.balancedTeams+".";
  }
  const comparison=result.simulation?.comparison;
  if (result.restriction) status.textContent += " " + result.restriction;
  if (result.exactFirst) status.textContent += " Top lineup maximizes projected points under your current rules.";
  refine.hidden = !result.limited || depth.value === "deep" || mode.value !== "gpp";
  if (result.limited) status.textContent += result.exactFirst ? " Additional lineup searches reached their limit." :
    " The search reached its limit. A better lineup or additional alternatives may exist.";
  if (lastRemoval) {
    const {player,previousLineup} = lastRemoval;
    const summary = removalSummary(player,previousLineup,lineups[0]);
    byId("fdRemovalStatus").textContent = summary;
    status.textContent += " " + summary;
  }
  const output = byId("fdResults");
  if (comparison) {
    const panel=document.createElement("section");
    const heading=document.createElement("h3");
    heading.textContent="Tournament vs. projected points";
    const table=document.createElement("table");
    table.createCaption().textContent="Best finish per portfolio across "+comparison.scenarios+" separate simulated contests. Ties count.";
    const headers=table.createTHead().insertRow();
    for (const label of ["Portfolio","First","Top 20","Top 3%"]) {
      const cell=document.createElement("th");
      cell.scope="col";
      cell.textContent=label;
      headers.append(cell);
    }
    const body=table.createTBody();
    for (const [label,firsts,hits,top3] of [
      ["Tournament",comparison.tournamentFirsts,comparison.tournamentHits,comparison.tournamentTop3],
      ["Projected points",comparison.projectionFirsts,comparison.projectionHits,comparison.projectionTop3]
    ]) {
      const row=body.insertRow();
      const name=document.createElement("th");
      name.scope="row";
      name.textContent=label;
      row.append(name);
      row.insertCell().textContent=firsts??"Unavailable";
      row.insertCell().textContent=hits;
      row.insertCell().textContent=top3??"Unavailable";
    }
    panel.append(heading,table);
    if (comparison.batches?.length) {
      const batches=comparison.batches;
      const top3=result.simulation.target==="top3";
      const counts=batch=>top3 ? [batch.tournamentTop3,batch.projectionTop3] : [batch.tournamentHits,batch.projectionHits];
      const pairs=batches.map(counts);
      const ahead=pairs.filter(([a,b])=>a>b).length;
      const tied=pairs.filter(([a,b])=>a===b).length;
      const summary=document.createElement("p");
      summary.textContent=(top3 ? "Top-3%" : "Top-20")+" comparison across "+batches.length+" batches of "+batches[0].scenarios+
        " simulated slates against the same field: tournament ahead in "+ahead+", tied in "+tied+
        ", behind in "+(batches.length-ahead-tied)+".";
      const sensitivity=batchSensitivity(pairs.map((pair,i)=>[...pair,batches[i].scenarios]));
      if(sensitivity) {
        const {low,high}=sensitivity;
        summary.textContent+=" Dropping one batch at a time, the simulated tournament advantage ranged from "+
          (100*low).toFixed(1)+" to "+(100*high).toFixed(1)+" percentage points."+
          (low<=0&&high>=0?" The lead is sensitive to the simulation sample.":"");
      }
      panel.append(summary);
    }
    output.append(panel);
  }
  if (result.highestProjected) {
    const best = result.highestProjected;
    const panel = document.createElement("details");
    const title = document.createElement("summary");
    title.textContent = "Highest projected lineup · "+best.points.toFixed(2)+" FPTS · "+dollars.format(best.salary);
    const list = document.createElement("ul");
    for (const {slot,player} of [...best.picks].sort((a,b)=>a.slot-b.slot)) {
      const item = document.createElement("li");
      item.textContent = profiles.NBA.roster[slot][0]+" · "+player.name+" · "+player.points.toFixed(2)+" FPTS";
      list.append(item);
    }
    panel.append(title,list);
    output.append(panel);
  }
  bulkPanel.hidden=!lineups.length;
  lineupCheckboxes.clear();
  const currentLineups=new Set(lineups);
  for (const checked of checkedLineups) if (!currentLineups.has(checked)) checkedLineups.delete(checked);
  updateBulkExport();
  if (sport.value==="NBA" && lineups.length) {
    const slots=lineups.flatMap(l=>l.picks.map(p=>p.player));
    const fresh=projectionCoverageStatus(slots).projected;
    const historical=slots.filter(p=>p.source==="FanDuel FPPG").length;
    const rotation=slots.filter(p=>p.source===NBA_ROTATION_SOURCE).length;
    const modeled=slots.filter(p=>p.source===NBA_MODEL_SOURCE).length;
    const fuel=slots.filter(p=>p.source==="Daily Fantasy Fuel").length;
    status.textContent+=" Fresh projections in "+fresh+"/"+slots.length+" slots ("+(100*fresh/slots.length).toFixed(1)+"%). "+
      fuel+" Daily Fantasy Fuel, "+modeled+" experimental LPPE matchup estimates, "+rotation+" experimental rotation estimates. Historical FPPG in "+historical+
      " slots."+(fresh<slots.length*0.9 ? " Below 90% coverage. Review projections before entry." : "");
  }
  if (lineups.length > 1) output.append(compareLineups(highCeiling,result.simulation));
  for (const [index,lineup] of lineups.entries()) {
    const details = document.createElement("details");
    details.className = "lineup-card";
    details.id = "fdLineup"+(index+1);
    details.open = index === 0;
    const summary = document.createElement("summary");
    const total = lineup.points.toFixed(2);
    const projected = document.createElement("strong");
    projected.textContent = total;
    const label = document.createElement("span");
    label.className = "lineup-name";
    label.textContent = "Lineup "+(index+1);
    const value = document.createElement("span");
    value.className = "lineup-value";
    const units = document.createElement("small");
    units.textContent = "Projected FPTS";
    value.append(projected,units);
    const meta = document.createElement("span");
    meta.className = "lineup-meta";
    meta.textContent = dollars.format(lineup.salary)+" used · "+dollars.format(profiles[sport.value].salaryCap-lineup.salary)+" remaining";
    const historical = lineup.picks.filter(({player}) => player.source === "FanDuel FPPG").length;
    const uncertain = lineup.picks.filter(({player}) => /unverified|stale status/i.test(availabilityLabel(player)));
    if (historical) meta.append(" · "+historical+" using historical FPPG");
    if (uncertain.length) meta.append(" · Status to check: "+uncertain.map(({player}) => player.name).join(", "));
    if (highCeiling) meta.append(" · "+lineup.ceiling.toFixed(2)+" summed ceiling FPTS");
    if (lineup.tournament?.top20 != null) meta.append(" · "+percent.format(lineup.tournament.top20)+" modeled top 20");
    if (lineup.tournament) {
      const {top,top3,win,ceiling,duplicates} = lineup.tournament;
      const signals=fieldSignals(lineup,result.ownershipForecast,result.simulation?.opponents);
      if(signals) meta.append(" · Mean modeled ownership "+percent.format(signals.average)+
        " (imported shares weighted as 50 entries where available) · simulated duplicate rate "+percent.format(signals.rate)+
        " · sample range "+signals.range.map(x=>(x*100).toFixed(2)+"%").join("–"));
      if (sport.value==="CFB" && lineup.tournament.top1 != null) {
        meta.append(" · "+percent.format(lineup.tournament.top1)+" modeled top-1% share");
      }
      if (top3 != null) meta.append(" · "+percent.format(top3)+" modeled top-3% share");
      meta.append(" · "+percent.format(win)+" modeled win · "+percent.format(top)+" modeled top-10% · "+ceiling.toFixed(1)+" simulated 90th percentile · "+duplicates+" field duplicates");
    }
    summary.append(label,value,meta);
    const wrapper = document.createElement("div");
    wrapper.className = "tablewrap";
    const table = document.createElement("table");
    const headings = table.createTHead().insertRow();
    for (const label of ["Slot","Player","Team","Salary","Projected FPTS"]) {
      const heading = document.createElement("th");
      heading.scope = "col";
      heading.textContent = label;
      headings.append(heading);
    }
    const body = table.createTBody();
    for (const {slot,player} of lineup.picks) {
      const row = body.insertRow();
      for (const value of [profiles[sport.value].roster[slot][0],player.name,player.team,dollars.format(player.salary),player.points.toFixed(2)]) {
        row.insertCell().textContent = value;
      }
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "remove-player";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label","Remove "+player.name+" and rebuild for projected points");
      remove.addEventListener("click",() => {
        removePlayer(player.id,lineup);
        byId("fdUndoRemoval").focus();
      });
      row.cells[1].append(remove);
    }
    const totals = table.createTFoot().insertRow();
    const totalLabel = document.createElement("th");
    totalLabel.scope = "row";
    totalLabel.colSpan = 3;
    totalLabel.textContent = "Lineup total";
    totals.append(totalLabel);
    totals.insertCell().textContent = dollars.format(lineup.salary);
    totals.insertCell().textContent = total;
    wrapper.append(table);
    details.append(summary,wrapper);
    const card=document.createElement("div");
    card.className="lineup-export-row";
    const picker=document.createElement("label");
    picker.className="lineup-export-check";
    const checkbox=document.createElement("input");
    checkbox.type="checkbox";
    checkbox.checked=checkedLineups.has(lineup);
    lineupCheckboxes.set(lineup,checkbox);
    checkbox.setAttribute("aria-label","Select lineup "+(index+1)+" for FanDuel export");
    checkbox.addEventListener("change",()=>{
      if (checkbox.checked) checkedLineups.add(lineup);
      else checkedLineups.delete(lineup);
      if (checkedLineups.size) bulkPanel.open=true;
      updateBulkExport();
    });
    picker.append(checkbox);
    card.append(picker,details);
    output.append(card);
  }
  if (lineups.length > 1) {
    const exposureByPlayer = new Map();
    for (const lineup of lineups) {
      for (const {player} of lineup.picks) {
        const entry = exposureByPlayer.get(player.id) ?? {player,count:0};
        entry.count++;
        exposureByPlayer.set(player.id,entry);
      }
    }
    const portfolio = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Portfolio exposure and ownership · "+lineups.length+" lineups";
    const list = document.createElement("ul");
    const entries = [...exposureByPlayer.values()].sort((a,b) => b.count-a.count || a.player.name.localeCompare(b.player.name));
    const percentage = new Intl.NumberFormat("en-US",{style:"percent",maximumFractionDigits:1});
    for (const {player,count} of entries) {
      const item = document.createElement("li");
      const exposure = count/lineups.length;
      const leverage = (exposure-player.ownership)*100;
      const ownership = Number.isFinite(player.ownership) ?
        " · Field " + percentage.format(player.ownership) + " · " +
        (leverage > 0 ? "+" : "") + leverage.toFixed(1) + " pp vs. field" : " · Field ownership unavailable";
      item.textContent = player.name+" ("+player.team+") · Exposure "+percentage.format(exposure)+
        " ("+count+"/"+lineups.length+")"+ownership;
      list.append(item);
    }
    const overlap = document.createElement("p");
    let sharedTotal = 0;
    let mostShared = 0;
    let comparisons = 0;
    for (const [index,lineup] of lineups.entries()) {
      for (const previous of lineups.slice(0,index)) {
        const shared = [...lineup.ids].filter(id => previous.ids.has(id)).length;
        sharedTotal += shared;
        mostShared = Math.max(mostShared,shared);
        comparisons++;
      }
    }
    if (comparisons) overlap.textContent = "Lineup overlap: " + (sharedTotal/comparisons).toFixed(1) +
      " shared players on average · highest " + mostShared + ".";
    portfolio.append(summary,overlap,list);
    output.append(portfolio);
  }
  const preflight=byId("fdExportCheck");
  preflight.replaceChildren();
  if (lineups.length) {
    const audit=summarizeReviewExport(lineups);
    const duplicates=lineups.length-audit.distinct;
    const heading=document.createElement("strong");
    heading.textContent="Review CSV · "+audit.distinct+" distinct rosters across "+lineups.length+" lineups";
    const details=document.createElement("p");
    details.textContent=(duplicates ? duplicates+" repeated "+(duplicates===1?"entry. ":"entries. ") : "")+
      "Inputs for "+audit.players+" distinct players:";
    const sources=document.createElement("ul");
    for (const [source,count] of audit.sources) {
      const item=document.createElement("li");
      const dates=audit.datedBySource.get(source) || [];
      const oldest=dates.length ? Math.min(...dates) : null;
      const freshness=dates.length ? "oldest update "+new Date(oldest).toLocaleString()+
        (dates.length<count ? " · "+(count-dates.length)+" update times unknown" : "") :
        source==="FanDuel FPPG" ? "historical average; as-of time unknown" : "update time unknown";
      item.textContent=source+" · "+count+" · "+freshness;
      sources.append(item);
    }
    preflight.append(heading,details,sources);
    if ([...audit.sources].some(([source,count])=>source==="Projection CSV" && (audit.datedBySource.get(source)?.length || 0)<count)) {
      const hint=document.createElement("p");
      hint.textContent="To track freshness, include Projection Updated At in your projection CSV with an ISO timestamp such as 2026-11-25T08:00:00-08:00.";
      preflight.append(hint);
    }
  }
  exportButton.disabled = !lineups.length;
  showEntryCheck();
}

async function buildCurrentLineups(news=null,{automaticBuild=false}={}) {
  if (availabilityLeagueForSport[sport.value]) {
    clearLineups();
    build.disabled=true;
    byId("fdResultsPanel").hidden=false;
    byId("fdBuildStatus").textContent="Checking current "+sport.value+" player availability…";
    try { await verifyCurrentAvailability(); }
    catch(error) { injuryBlocked(error); return; }
    finally { build.disabled=false; }
  }
  let projectionNotice = "";
  if (sport.value === "NBA" && loadedLiveSlate?.salaryFeed) {
    const coverage = projectionCoverageStatus(poolForBuild());
    if (!coverage.sufficient) {
      const coverageText = "Fresh projections cover "+coverage.projected+" of "+coverage.eligible+" eligible players.";
      if (automaticBuild) {
        byId("fdBuildStatus").textContent = "Automatic build paused. "+coverageText+
          " Use Load slate and build or Build GPP lineups to generate a provisional portfolio.";
        return;
      }
      projectionNotice = "Provisional build. "+coverageText+" ";
    }
  }
  return buildVerifiedLineups(news,projectionNotice);
}
function limitHistoricalExposure(player) {
  if (!["FanDuel FPPG",NBA_MODEL_SOURCE,NBA_ROTATION_SOURCE].includes(player.source) || player.selection==="lock") return player;
  return {...player,maxExposure:Math.min(25,player.maxExposure??100)};
}
function buildVerifiedLineups(news=null,projectionNotice="") {
  news=news?.original ? news : null;
  if (slateLockAt && slateLockAt <= Date.now()) {
    clearLineups();
    byId("fdStatus").textContent = "The automatically loaded slate has reached its first game start. Load another available pool or import a different contest.";
    return;
  }
  const gpp = mode.value === "gpp";
  const preBuildPool = poolForBuild();
  const candidates = preBuildPool.filter(p=>p.selection!=="exclude");
  const {warnings} = checkSlate(candidates,profiles[sport.value],sport.value);
  if (warnings.length) {
    clearLineups();
    byId("fdResultsPanel").hidden = false;
    byId("fdBuildStatus").textContent = warnings.join(" ");
    return;
  }
  if (gpp && (!count.reportValidity() || !difference.reportValidity() || !exposure.reportValidity())) return;
  clearLineups();
  byId("fdResultsPanel").hidden = false;
  byId("fdBuildStatus").textContent = "Building lineups…";
  build.disabled = true;
  const requested = gpp ? count.valueAsNumber : 1;
  if (!customCap) exposure.value=sport.value==="NBA" && requested>=5?"60":"100";
  const finish = () => {
    optimizer?.terminate();
    optimizer = undefined;
    clearInterval(buildProgress?.clock);
    clearTimeout(buildProgress?.deadline);
    byId("fdCancel").hidden = true;
    build.disabled = false;
  };
  const highCeiling = objective.value === "ceiling";
  const tournament = gpp && tournamentSports.includes(sport.value) && objective.value === "tournament";
  if (tournament && sport.value==="NBA" && !byId("fdFieldSize").reportValidity()) return finish();
  if (tournament && sport.value==="CFB") {
    if (jointTargets.includes(byId("fdTarget").value) && requested>10) {
      byId("fdBuildStatus").textContent="Choose up to 10 lineups for the all-top-10 target.";
      return finish();
    }
    const issues=cfbMatchupIssue(candidates.filter(p=>Number.isFinite(p.points) && !unavailable(p.status)));
    if (issues) {
      byId("fdBuildStatus").textContent = issues;
      return finish();
    }
  }
  if (tournament) byId("fdBuildStatus").textContent = "Building lineup candidates and simulating tournament outcomes…";
  if (highCeiling && !players.some(player => player.selection !== "exclude" && Number.isFinite(player.ceiling))) {
    byId("fdBuildStatus").textContent = "High Ceiling needs a numeric Ceiling column matched to players in this slate.";
    return finish();
  }
  const options = {recentRate:byId("fdRate").value==="recent",target:byId("fdTarget").value,fieldSize:Number(byId("fdFieldSize").value),exactFirst:objective.value === "projection",
    exposure:gpp ? exposure.valueAsNumber : 100,stack:byId("fdFootballStack").hidden ? 0 : Number(stack.value)};
  if (news && tournament && sport.value==="NBA") options.originalIds=news.original.lineups.map(roster=>roster.map(p=>p.id));
  const pool = !gpp ? candidates.map(player => ({...player,maxExposure:100})) :
    sport.value==="NBA" && requested>=5 ? candidates.map(limitHistoricalExposure) : candidates;
  const payload={players:pool,highCeiling,tournament,count:requested,difference:gpp ? difference.valueAsNumber : 1,
    sport:sport.value,deep:gpp && depth.value === "deep",options};
  const nflCapture=payload.sport==="NFL" && loadedLiveSlate && Number.isFinite(slateLockAt) && Date.now()<slateLockAt ? {
    capturedAt:Date.now(),lockAt:slateLockAt,slateId:String(loadedLiveSlate.id),name:loadedLiveSlate.name
  } : null;
  const nflSnapshotRequest=nflCapture ? {...payload,players:preBuildPool} : null;
  const cfbCapture=tournament && payload.sport==="CFB" && loadedLiveSlate && Number.isFinite(slateLockAt) ? {
    startedAt:Date.now(),lockAt:slateLockAt,slateId:String(loadedLiveSlate.id),slate:loadedLiveSlate.name,
    excluded:poolForBuild().filter(player=>player.selection==="exclude")
  } : null;
  const started = performance.now();
  const elapsed = byId("fdBuildElapsed");
  const status = byId("fdBuildStatus");
  function startSearch(search, fallback = "") {
    const isSimulation = search.tournament;
    const searchSeconds = (isSimulation ? 45 : search.deep ? 30 : 15)*(requested>20?2:1);
    const remaining = slateLockAt ? Math.min(searchSeconds * 1000, slateLockAt - Date.now()) : searchSeconds * 1000;
    if (remaining <= 0) {
      status.textContent = "The slate reached its first game start during the search.";
      return;
    }
    const prefix = projectionNotice+(fallback ? "Projected points fallback · " : "");
    const progress = {lineups:[],limited:false,requested,highCeiling,tournament:isSimulation,fallback};
    buildProgress = progress;
    build.disabled = true;
    byId("fdCancel").hidden = false;
    elapsed.hidden = false;
    const updateElapsed = () => {
      elapsed.textContent = Math.floor((performance.now() - started) / 1000) + " seconds elapsed";
    };
    updateElapsed();
    progress.clock = setInterval(updateElapsed, 1000);
    status.textContent = prefix + (isSimulation ? "Building candidates for tournament simulation…" : "Searching for valid lineups…");

    function finishSearch(message, data) {
      if (buildProgress !== progress) return;
      updateElapsed();
      finish();
      buildProgress = undefined;
      if (slateLockAt && slateLockAt <= Date.now()) {
        status.textContent = "The slate reached its first game start during the search.";
        return;
      }
      if (isSimulation && !data?.simulation) {
        startSearch({...search,tournament:false,deep:false,options:{...options,exactFirst:false,roleAdjusted:true}},
          message || "Tournament simulation produced no ranked lineups.");
        return;
      }
      if (message && !data?.lineups.length) {
        status.textContent = prefix + [fallback,message].filter(Boolean).join(" ");
        return;
      }
      renderLineups(data,requested,highCeiling);
      status.textContent = prefix + [fallback,message,status.textContent].filter(Boolean).join(" ");
      if (loadedLiveSlate && lineups.length && slateLockAt > Date.now()) saveBuildHistory(data.baseline,data.ownershipForecast,data.simulation?.comparison,news,data.simulation?.newsComparison);
      if (cfbCapture && data.simulation && lineups.length===requested && data.lineups.length===requested && data.baseline?.length===requested) {
        try {
          const snapshot=makeCfbSnapshot(cfbCapture,payload,data,Date.now());
          saveCfbSnapshot(localStorage,snapshot);
          byId("fdHistoryStatus").textContent="Paired pre-lock CFB snapshot saved on this device.";
          byId("fdCfbSnapshotDownload").hidden=false;
        } catch {
          byId("fdHistoryStatus").textContent="The paired CFB snapshot could not be saved on this device.";
        }
      }
      if (nflCapture && lineups.length) {
        try {
          const snapshot=makeNflSnapshot(nflCapture,nflSnapshotRequest,data,Date.now());
          saveNflSnapshot(localStorage,snapshot);
          nflSnapshotStatus.textContent="Pre-lock NFL projections and the LPPE build were saved on this device.";
          nflSnapshotDownload.hidden=false;
        } catch {
          nflSnapshotStatus.textContent="The pre-lock NFL snapshot could not be saved on this device.";
        }
      }
      if (news) showNewsComparison(news,data.simulation?.newsComparison);
    }

    let activeWorker;
    try {
      activeWorker = new Worker("/fanduel-worker.js",{type:"module"});
    } catch {
      finishSearch("The lineup builder could not start.");
      return;
    }
    optimizer = activeWorker;
    progress.deadline = setTimeout(() => {
      finishSearch(isSimulation ? "Tournament simulation reached its time limit." : "The build reached its time limit.",
        progress.lineups.length ? {...progress,limited:true} : undefined);
    }, remaining);
    activeWorker.addEventListener("message",({data}) => {
      if (optimizer !== activeWorker) return;
      if (data.phase) {
        status.textContent = data.phase;
      } else if (data.progress) {
        progress.lineups.push(data.progress);
        progress.limited = data.limited;
        status.textContent = prefix + "Building lineups… " + progress.lineups.length + " of " + requested + " complete.";
      } else {
        finishSearch(data.error,data.error ? undefined : data);
      }
    });
    activeWorker.addEventListener("error",() => {
      finishSearch("The lineup builder could not complete.");
    });
    activeWorker.postMessage(search);
  }
  startSearch(payload);
}
refine.addEventListener("click",() => {
  depth.value = "deep";
  byId("fdDepthHint").hidden = false;
  buildCurrentLineups();
});
byId("fdCancel").addEventListener("click",() => {
  const completed = buildProgress;
  clearLineups();
  byId("fdResultsPanel").hidden = false;
  const status = byId("fdBuildStatus");
  if (completed?.lineups.length && !(slateLockAt && slateLockAt <= Date.now())) {
    renderLineups(completed,completed.requested,completed.highCeiling);
    status.textContent = "Build canceled. "+(completed.fallback ? "Projected points fallback. "+completed.fallback+" " : "")+status.textContent;
    exportButton.focus();
  } else {
    status.textContent = "Build canceled. Your slate and player selections are ready for another build.";
    build.focus();
  }
});

function showBuildResults() {
  const panel = byId("fdResultsPanel");
  if (!panel.hidden) panel.scrollIntoView({block:"start"});
}

build.addEventListener("click",event => {
  buildCurrentLineups();
  if (event.isTrusted) showBuildResults();
});

function updateLiveProjections(text) {
  const slate = loadedLiveSlate;
  const baseline = players.map(player => {
    const {points,ceiling,ownership,source,projectionUpdatedAt} = slate.baseline.get(player.id);
    return {...player,points,ceiling,ownership,source,projectionUpdatedAt};
  });
  const result = applyPlayerProjections(baseline,text,sport.value,{date:slate.date});
  players = result.players;
  for (const player of players) {
    if (player.selection === "lock" && !Number.isFinite(player.points)) player.selection = "available";
  }
  slate.projectionText = text;
  clearRemoval();
  clearLineups();
  renderPlayers();
  buildCurrentLineups(null,{automaticBuild:true});
  return result.matched;
}

liveProjections.addEventListener("change",async () => {
  const current = loadedLiveSlate;
  const file = liveProjections.files[0];
  if (!current || !file) return;
  try {
    if (file.size > 5_000_000) throw new Error("Use a CSV under 5 MB.");
    const text = await file.text();
    if (loadedLiveSlate !== current || liveProjections.files[0] !== file) return;
    if (!text.trim()) throw new Error("The projections CSV is empty.");
    const matched = updateLiveProjections(text);
    liveProjectionStatus.textContent = "Custom projections matched "+matched+" of "+players.length+" players.";
  } catch (error) {
    if (loadedLiveSlate === current) liveProjectionStatus.textContent = error.message;
  }
});

restoreLiveProjections.addEventListener("click",() => {
  liveProjections.value = "";
  updateLiveProjections("");
  liveProjectionStatus.textContent = "Live slate projections restored.";
});

async function refreshSavedProjections(saved,id,signal,now=Date.now()) {
  const stamp=pool=>Date.parse(pool.projectionCoverage?.updatedAt);
  const fresh=pool=>now-stamp(pool)>=-120000 && now-stamp(pool)<=7200000;
  if (saved.poolType!=="salary feed" || saved.lockAt<=now || fresh(saved) || !/^\d+$/.test(id)) return saved;
  try {
    const response=await fetch("/api/nba/fanduel?"+new URLSearchParams({sport:"NBA",slate:id}),{
      cache:"no-store",signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])
    });
    if (!response.ok) return saved;
    const live=await response.json();
    if (live.poolType!==saved.poolType || live.date!==saved.date || live.lockAt!==saved.lockAt ||
        live.label!==saved.label || !fresh(live) || !(live.projectionCoverage.matched>0) ||
        !Array.isArray(live.players) || live.players.length!==live.listedPlayerCount ||
        live.players.length<9 || !live.players.every(p=>String(p.id).startsWith(id+"-")) ||
        new Set(live.players.map(p=>p.id)).size!==live.players.length) return saved;
    return live;
  } catch { return saved; }
}
async function loadPublicPool(listOnly = false,savedPool = null,savedMain = "",{requestedBuild=false}={}) {
  const previousId = liveSlate.value;
  if (!listOnly && !previousId) return;
  if (listOnly) {
    liveSlate.disabled = true;
    liveSlate.replaceChildren(new Option("Looking for slates…",""));
  }
  autoRequest?.abort();
  const request = new AbortController();
  autoRequest = request;
  autoLoad.disabled = true;
  byId("fdStatus").textContent = listOnly ? "Looking for upcoming FanDuel slates…" : "Loading the selected FanDuel slate…";
  // The salary service can spend 12 seconds on each page of up to 200 players.
  // College football supports 12 pages plus two possible slate-list reads.
  const collegeFootball = sport.value === "CFB";
  const timeoutMs = listOnly ? (collegeFootball ? 30_000 : 20_000) :
    (collegeFootball ? 180_000 : 75_000);
  const timeout = setTimeout(()=>request.abort(),timeoutMs);
  const slowNotice = listOnly ? null : setTimeout(()=>{
    if (autoRequest === request && !request.signal.aborted) {
      byId("fdStatus").textContent = "Still loading the player pool. Large slates can take longer. You can also import the FanDuel contest CSV.";
    }
  },15_000);
  try {
    if (savedMain) {
      byId("fdStatus").textContent = "Checking for a saved NBA Main slate…";
      const date = new Date().toLocaleDateString("en-CA",{timeZone:"America/New_York"});
      let snapshot;
      try {
        const response = await fetch("/api/nba/saved-main?date="+date,{
          signal:AbortSignal.any([request.signal,AbortSignal.timeout(4500)])
        });
        if (response.ok) snapshot = await response.json();
      } catch {}
      if (autoRequest !== request) return;
      if (snapshot?.providerSlateId && snapshot.date === date && snapshot.lockAt > Date.now() &&
          Array.isArray(snapshot.players) && snapshot.players.length >= profiles.NBA.roster.length &&
          snapshot.listedPlayerCount === snapshot.players.length) {
        const id = String(snapshot.providerSlateId);
        listedSlates = [{id,label:snapshot.label,lockAt:snapshot.lockAt,games:snapshot.gameCount}];
        liveSlate.replaceChildren(new Option(snapshot.label+" · "+date+" (saved)",id));
        liveSlate.disabled = false;
        writeSession({id,data:snapshot,slates:listedSlates});
        return loadPublicPool(false,snapshot,"",{requestedBuild});
      }
      if (savedMain === "only") throw new Error("A saved NBA Main slate is unavailable. Refresh slates or import your FanDuel player-list CSV.");
      byId("fdStatus").textContent = "Looking for upcoming FanDuel slates…";
    }
    const query = new URLSearchParams({sport:sport.value});
    if (listOnly) query.set("list","1");
    else query.set("slate",previousId);
    let data = savedPool;
    if (savedPool && sport.value==="NBA" && !requestedBuild) {
      data=await refreshSavedProjections(savedPool,previousId,request.signal);
      if (data!==savedPool) savedPool=null;
    }
    if (!data) {
      const response = await fetch("/api/nba/fanduel?"+query,{signal:request.signal});
      data = await response.json();
      if (!response.ok) throw new Error(data.error || "No public FanDuel player pool is available.");
    }
    if (autoRequest !== request) return;
    if (request.signal.aborted) throw new Error("Slate request timed out.");
    clearTimeout(timeout);
    clearTimeout(slowNotice);
    if (listOnly) {
      if (!data.slates?.length) throw new Error("No upcoming Classic slates are available. You can import a FanDuel contest CSV.");
      listedSlates = data.slates;
      liveSlate.replaceChildren(new Option("Choose a slate",""),...data.slates.map(slate => new Option(
        [slate.label,slate.lockAt && new Date(slate.lockAt).toLocaleString(),
          slate.games && slate.games+" games"].filter(Boolean).join(" · "),slate.id)));
      if (data.slates.some(slate => slate.id === previousId)) liveSlate.value = previousId;
      liveSlate.disabled = false;
      if (automatic.checked && !importedSlateName) {
        const choice = automaticSlateChoice(data.slates,sport.value,previousId);
        if (choice.slate) {
          liveSlate.value = String(choice.slate.id);
          return loadPublicPool();
        }
        if (choice.message) {
          liveSlate.value = "";
          const resumeAt = Date.now()+30*60000;
          const message = choice.message+" Automatic recheck after "+new Date(resumeAt).toLocaleTimeString()+".";
          if (!loadedLiveSlate) writeSession({resumeAt,message});
          byId("fdStatus").textContent = loadedLiveSlate ? choice.message : message;
          return;
        }
      }
      byId("fdStatus").textContent = "Choose the slate that matches your FanDuel contest, then build.";
      return;
    }
    if (!Array.isArray(data.players) || !(data.lockAt > Date.now())) throw new Error("The public pool has expired.");
    if (!savedPool) {
      const nextDay = new Date(data.lockAt);
      nextDay.setHours(24,0,0,0);
      writeSession({id:previousId,data,slates:listedSlates,resumeAt:nextDay.getTime()});
    }
    const sameSlate = loadedLiveSlate?.id === previousId;
    const priorSelections = new Map(sameSlate ? players.map(player => [player.id,player]) : []);
    const publishedAt=data.projectionCoverage?.updatedAt ?? (data.poolType==="public preview" ? data.updatedAt : null);
    let selectedPlayers=data.players.map(player=>({...player,projectionUpdatedAt:
      player.source==="Daily Fantasy Fuel" && Number.isFinite(Date.parse(publishedAt)) ? new Date(publishedAt).toISOString() : null}));
    const baseline=new Map(selectedPlayers.map(player=>[player.id,{...player}]));
    let projectionText = sameSlate ? loadedLiveSlate.projectionText : "";
    liveProjectionStatus.textContent = "";
    if (projectionText) {
      try {
        const result = applyPlayerProjections(selectedPlayers,projectionText,sport.value,{date:data.date});
        selectedPlayers = result.players;
        liveProjectionStatus.textContent = "Custom projections matched "+result.matched+" of "+selectedPlayers.length+" players.";
      } catch {
        projectionText = "";
        liveProjectionStatus.textContent = "Custom projections did not match this refresh. Live slate estimates are in use.";
      }
    }
    if (!projectionText) liveProjections.value = "";
    const removedLocks = [];
    for (const player of selectedPlayers) {
      const previous = priorSelections.get(player.id);
      if (!previous) continue;
      player.maxExposure = previous.maxExposure;
      if (previous.selection === "lock" && (player.selection === "exclude" || !Number.isFinite(player.points))) {
        removedLocks.push(player.name);
      } else if (player.selection !== "exclude" && !unavailable(previous.status)) {
        player.selection = previous.selection;
      }
    }
    clearLineups();
    clearRemoval();
    slateLockAt = data.lockAt;
    loadedLiveSlate = {id:previousId,updatedAt:data.updatedAt,date:data.date,name:data.label+" · "+data.date,label:data.label,
      salaryFeed:data.poolType==="salary feed",
      completeSalaryPool:data.poolType==="salary feed" && data.listedPlayerCount===data.players.length,baseline,projectionText};
    loadedSalaryFile = loadedSlateKey = undefined;
    importedSlateName = undefined;
    players = selectedPlayers;
    playerPage = 0;
    const updated = data.updatedAt ? " · updated "+new Date(data.updatedAt).toLocaleString() : "";
    const coverage = data.projectionCoverage;
    const injuries = data.injuryCoverage;
    const countSummary = sport.value === "NBA" && data.poolType === "salary feed" &&
      Number.isInteger(data.listedPlayerCount) ? " Player IDs matched the provider count ("+
        players.length+"/"+data.listedPlayerCount+")." : "";
    const estimateSummary = coverage ?
      " Daily Fantasy Fuel projections matched "+coverage.matched+" of "+coverage.eligible+
      " available players (updated "+new Date(coverage.updatedAt).toLocaleTimeString()+"). Remaining players use experimental LPPE matchup estimates when supported, then historical FPPG." :
      data.poolType === "salary feed" ? (sport.value==="NBA" ? " Checking experimental matchup coverage." : " Uses historical FPPG.") : " Uses the public preview, which may omit players.";
    byId("fdStatus").textContent = data.label+" · "+data.date+" · "+players.length+" players across "+data.gameCount+
      " games · "+data.provider+updated+". First listed game: "+new Date(data.lockAt).toLocaleString()+"."+countSummary+estimateSummary+
      (injuries ? " authorized injury reports excluded "+injuries.excluded+" additional players." : "")+
      (removedLocks.length ? " Unlocked after refresh: "+removedLocks.join(", ")+".": "");
    byId("fdStatus").textContent += (savedPool ? " Using a saved snapshot." : "")+
      " Load slate and build refreshes salary and projection data.";
    byId("fdPool").hidden = false;
    if (sport.value==="NBA" && objective.value!=="ceiling") {
      const current = loadedLiveSlate;
      await refreshNBAContext(current,true);
      if (autoRequest!==request || current!==loadedLiveSlate || request.signal.aborted) return;
    }
    renderPlayers();
    buildCurrentLineups(null,{automaticBuild:!requestedBuild});
  } catch (error) {
    if (autoRequest !== request) return;
    byId("fdStatus").textContent = request.signal.aborted ? "Automatic slate loading timed out. You can import a FanDuel CSV." :
      error.message || "Automatic slate loading is unavailable.";
    if (listOnly) liveSlate.replaceChildren(new Option("No live slates loaded",""));
    if (!players.length) byId("fdManualImport").open = true;
  } finally {
    clearTimeout(timeout);
    clearTimeout(slowNotice);
    if (autoRequest === request) {
      autoRequest = undefined;
      autoLoad.disabled = !liveSlate.value;
    }
  }
}
function applySport() {
  if (bulkTemplate && bulkTemplate.sport!==sport.value) {
    bulkFile.value="";
    clearBulkTemplate();
  }
  const profile = profiles[sport.value];
  loadSavedMain.hidden = sport.value !== "NBA";
  byId("fdNflCsvSource").hidden = sport.value !== "NFL";
  byId("fdCfbCsvSource").hidden = sport.value !== "CFB";
  byId("fdRules").textContent = dollars.format(profile.salaryCap)+" cap · "+profile.roster.map(([slot])=>slot).join(", ");
  byId("fdTeamRules").textContent = "Lock or exclude players before building. Use at least three teams and at most "+
    profile.maxTeam+" players per team"+(profile.maxHitters ? ", including at most "+profile.maxHitters+" hitters" : "")+
    ". Check current player availability before using a lineup.";
  const positions = [...new Set(profile.roster.flatMap(([,eligible]) => eligible))];
  positionFilter.replaceChildren(new Option("All positions",""),
    ...positions.map(position => new Option(position,position)));
  difference.max = profile.roster.length;
  difference.value = sport.value==="NBA" ? 3 : Math.min(difference.valueAsNumber || 2,profile.roster.length);
}
autoLoad.addEventListener("click",() => loadPublicPool(false,null,"",{requestedBuild:true}));
refreshSlates.addEventListener("click",() => loadPublicPool(true));
loadSavedMain.addEventListener("click",() => loadPublicPool(true,null,"only",{requestedBuild:true}));
liveSlate.addEventListener("change",() => {
  autoRequest?.abort();
  autoRequest = undefined;
  autoLoad.disabled = !liveSlate.value;
  if (automatic.checked && liveSlate.value) {
    loadPublicPool();
    return;
  }
  const selected = liveSlate.value;
  const current = loadedLiveSlate?.name || importedSlateName;
  const selectedMessage = selected ? "Tap Load slate and build to use this selection." : "Choose a slate.";
  byId("fdStatus").textContent = selectedMessage+
    (current ? " Currently loaded: "+current+"." : "");
});
sport.addEventListener("change",() => {
  autoRequest?.abort();
  autoRequest = undefined;
  clearRemoval();
  players = [];
  slateLockAt = null;
  loadedLiveSlate = undefined;
  importedSlateName = undefined;
  search.value = selectionFilter.value = "";
  playerPage = 0;
  resetImport();
  clearLineups();
  byId("fdPool").hidden = true;
  applySport();
  byId("fdTarget").value=tournamentTargets[sport.value] ?? "first";
  if (sport.value==="CFB") objective.value="projection";
  applyMode();
  liveSlate.replaceChildren(new Option("Slates not loaded",""));
  liveSlate.disabled = autoLoad.disabled = true;
  listedSlates = [];
  byId("fdStatus").textContent = "Select Refresh slates to load the contest list.";
  startAutomaticSession();
});
let customCap=false;
byId("fdRate").addEventListener("change",clearLineups);
exposure.addEventListener("input",()=>{customCap=true;});
function applyMode() {
  count.max=sport.value==="NBA"?"40":"20";
  if (sport.value!=="NBA" && count.valueAsNumber>20) count.value="20";
  if (!customCap) exposure.value=sport.value==="NBA" && count.valueAsNumber>=5?"60":"100";
  byId("fdRateLabel").hidden=mode.value==="cash" || sport.value!=="NBA" || objective.value!=="tournament";
  const cash = mode.value === "cash";
  const tournament = objective.querySelector('option[value="tournament"]');
  tournament.disabled = tournament.hidden = cash || !tournamentSports.includes(sport.value);
  byId("fdTargetLabel").hidden = tournament.disabled || objective.value!=="tournament";
  const target=byId("fdTarget");
  for (const value of jointTargets) {
    const option=target.querySelector('option[value="'+value+'"]');
    option.disabled=option.hidden=sport.value!=="CFB";
    if (option.disabled && target.value===value) target.value=tournamentTargets[sport.value] ?? "first";
  }
  const topOne=target.querySelector('option[value="top1"]');
  topOne.disabled=topOne.hidden=sport.value!=="CFB";
  if (topOne.disabled && target.value==="top1") target.value=tournamentTargets[sport.value] ?? "first";
  const nbaOnly=target.querySelector('option[value="top20"]');
  nbaOnly.disabled=nbaOnly.hidden=sport.value!=="NBA";
  if (nbaOnly.disabled && target.value==="top20") target.value="first";
  byId("fdFieldLabel").hidden = cash || sport.value!=="NBA" || objective.value!=="tournament";
  if (tournament.disabled && objective.value === "tournament") objective.value = "projection";
  for (const label of document.querySelectorAll("[data-gpp]")) label.hidden = cash;
  byId("fdFootballStack").hidden = cash || !["NFL","CFB"].includes(sport.value);
  byId("fdExposureHint").hidden = cash;
  const hint=byId("fdExposureHint");
  hint.dataset.original ??= hint.textContent;
  hint.textContent=hint.dataset.original+(sport.value==="NBA" ?
    " For 5 or more lineups, unlocked players using historical FanDuel FPPG or experimental LPPE estimates are capped at 25%." : "");
  byId("fdDepthHint").hidden = cash || depth.value !== "deep";
  build.textContent = cash ? "Build cash lineup" : "Build GPP lineups";
  clearLineups();
  if (players.length) renderSlateCheck();
}
objective.addEventListener("change",applyMode);
byId("fdTarget").addEventListener("change",event=>{
  tournamentTargets[sport.value]=event.target.value;
  clearLineups();
});
byId("fdFieldSize").addEventListener("change",clearLineups);
mode.addEventListener("change",() => {
  applyMode();
  renderPlayers();
});
applySport();
applyMode();
showSavedSlate();
if (!automatic.checked) byId("fdStatus").textContent = "Automatic loading is off. Select Refresh slates or use the saved NBA Main slate.";
startAutomaticSession();

function resetPlayerPage() {
  playerPage = 0;
  renderPlayerRows();
}
search.addEventListener("input",resetPlayerPage);
for (const filter of [positionFilter,selectionFilter,playerSort]) {
  filter.addEventListener("change",resetPlayerPage);
}
previousPlayers.addEventListener("click",() => {
  playerPage--;
  renderPlayerRows();
  if (previousPlayers.disabled) nextPlayers.focus();
});
nextPlayers.addEventListener("click",() => {
  playerPage++;
  renderPlayerRows();
  if (nextPlayers.disabled) previousPlayers.focus();
});
count.addEventListener("change",applyMode);
difference.addEventListener("change",applyMode);
exposure.addEventListener("change",applyMode);
stack.addEventListener("change",applyMode);
depth.addEventListener("change",applyMode);
avoidQuestionable.addEventListener("change",() => {
  clearLineups();
  renderSlateCheck();
});
function downloadCSV(csv,filename) {
  const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
  const download=document.createElement("a");
  download.href=url;
  download.download=filename;
  download.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

const exactExportDownload=byId("fdExactExportDownload");
const exactExportStatus=byId("fdExactExportStatus");
function updateExactExportHistory() {
  if (!exactExportDownload || !exactExportStatus) return;
  try {
    const count=readFanDuelExportHistory(localStorage).length;
    exactExportDownload.disabled=!count;
    exactExportStatus.textContent=count ? count+" recent exports saved on this device. FanDuel acceptance is not checked." :
      "No FanDuel exports saved on this device yet.";
  } catch {
    exactExportDownload.disabled=true;
    exactExportStatus.textContent="Saved export history is unavailable on this device.";
  }
}
exactExportDownload?.addEventListener("click",()=>{
  try {
    const records=readFanDuelExportHistory(localStorage);
    if (!records.length) return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(records,null,2)],{type:"application/json"}));
    const anchor=document.createElement("a");
    anchor.href=url;
    anchor.download="lppe-fanduel-exact-exports.json";
    anchor.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  } catch {
    exactExportStatus.textContent="Saved export history could not be downloaded.";
  }
});
updateExactExportHistory();

function quickSelection() {
  return bulkTemplate ? selectForEmptyFanDuelEntries(bulkTemplate,bulkContest.value,lineups) : [];
}

function replaceCheckedLineups(selection) {
  checkedLineups.clear();
  for (const lineup of selection) checkedLineups.add(lineup);
  for (const [lineup,checkbox] of lineupCheckboxes) checkbox.checked=checkedLineups.has(lineup);
  updateBulkExport();
}

function checkedRisk(selected,now=Date.now()) {
  const uses=new Map(), uncertain=new Set(), stale=new Set(), unverified=new Set();
  for (const {picks} of selected) for (const {player:p} of picks) {
    const row=uses.get(p.id) || {name:p.name,count:0};
    row.count++;
    uses.set(p.id,row);
    if (/unverified|stale status/i.test(availabilityLabel(p))) uncertain.add(p.id);
    if (sport.value==="NBA" && /^(Projection CSV|Salary CSV projection)$/.test(p.source)) {
      const age=now-Date.parse(p.projectionUpdatedAt);
      if (!Number.isFinite(age)) unverified.add(p.id);
      else if (age>7200000 || age< -120000) stale.add(p.name);
    }
  }
  const warnings=[];
  if (selected.length>=5 && mode.value==="gpp") {
    const over=[...new Map(selected.flatMap(l=>l.picks.map(({player:p})=>[p.id,p]))).values()]
      .filter(p=>p.selection!=="lock" && uses.get(p.id).count*100>selected.length*Math.min(exposure.valueAsNumber,p.maxExposure??100));
    if (over.length) throw new Error("Checked subset exceeds exposure limits for "+over.map(p=>p.name).join(", ")+". Select a balanced group or rebuild.");
  }
  if (selected.length>1) {
    const heavy=[...uses.values()].filter(r=>r.count*3>selected.length*2).sort((a,b)=>b.count-a.count);
    if (heavy.length) warnings.push("Over two-thirds of checked lineups: "+heavy.map(r=>r.name+" ("+r.count+"/"+selected.length+")").join(", ")+".");
  }
  if (uncertain.size) warnings.push("Check availability for "+uncertain.size+" players.");
  if (unverified.size) warnings.push("CSV projection time unverified for "+unverified.size+" players.");
  if (stale.size) throw new Error("Refresh expired NBA CSV projections and rebuild for "+[...stale].join(", ")+".");
  return warnings.join(" ");
}
function updateBulkExport() {
  const contest=bulkTemplate?.contests.get(bulkContest.value);
  const selected=checkedLineups.size;
  const quick=quickSelection().length;
  bulkSelectEmpty.disabled=bulkBusy || !quick;
  bulkSelectEmpty.textContent=quick ? "Select first "+quick+" for empty entries" : "Select for empty entries";
  bulkClear.disabled=bulkBusy || !selected;
  bulkUpcoming.hidden=true;
  bulkButton.disabled=true;
  if (bulkBusy) {
    bulkStatus.textContent="Preparing the FanDuel CSV…";
    return;
  }
  const summary=selected+" lineup"+(selected===1 ? "" : "s")+" checked.";
  const empty=contest?.entries.filter(entry=>!entry.occupied).length;
  const capacity=contest ? " "+empty+" empty of "+contest.entries.length+" contest entries." : "";
  if (!contest || !selected) {
    bulkStatus.textContent=summary+capacity+
      (empty && !quick ? " No built lineup matches the selected contest." : "");
    return;
  }
  try {
    const preview=fillFanDuelEntries(bulkTemplate,contest.id,lineups.filter(lineup=>checkedLineups.has(lineup)));
    const {replaced}=preview;
    checkPriorExports(readFanDuelExportHistory(localStorage),bulkTemplate,contest.id,preview);
    const warning=checkedRisk(lineups.filter(lineup=>checkedLineups.has(lineup)));
    bulkButton.disabled=false;
    bulkStatus.textContent=summary+capacity+" "+warning+
      (replaced ? " This export replaces "+replaced+" existing lineup"+(replaced===1 ? "." : "s.") : "");
  } catch (error) {
    bulkStatus.textContent=error.message;
  }
}

function clearBulkTemplate() {
  bulkTemplate=undefined;
  bulkContest.replaceChildren(new Option("Choose a contest",""));
  bulkContest.disabled=true;
  updateBulkExport();
}

bulkFile.addEventListener("change",async()=>{
  const file=bulkFile.files[0];
  const selectedSport=sport.value;
  clearBulkTemplate();
  if (!file) return;
  try {
    const source=await file.text();
    if (bulkFile.files[0]!==file || sport.value!==selectedSport) return;
    bulkTemplate=readFanDuelEntries(source,selectedSport);
    for (const [id,contest] of bulkTemplate.contests) {
      bulkContest.add(new Option(contest.name+" · "+contest.entries.length+" entries",id));
    }
    if (bulkTemplate.contests.size===1) bulkContest.selectedIndex=1;
    bulkContest.disabled=false;
    updateBulkExport();
  } catch (error) {
    if (bulkFile.files[0]===file && sport.value===selectedSport) bulkStatus.textContent=error.message;
  }
});
bulkContest.addEventListener("change",updateBulkExport);
bulkSelectEmpty.addEventListener("click",()=>replaceCheckedLineups(quickSelection()));
bulkClear.addEventListener("click",()=>replaceCheckedLineups([]));
bulkButton.addEventListener("click",async()=>{
  const selected=lineups.filter(lineup=>checkedLineups.has(lineup));
  const built=lineups;
  const template=bulkTemplate;
  const contestId=bulkContest.value;
  bulkBusy=true;
  updateBulkExport();
  let message,fanDuelTab,downloaded=false;
  try {
    if (Number.isFinite(slateLockAt) && slateLockAt<=Date.now()) throw new Error("This slate has locked.");
    const result=fillFanDuelEntries(template,contestId,selected);
    // Reserve the tab during the click, before the asynchronous availability check.
    try {
      fanDuelTab=window.open("about:blank","_blank");
      if (fanDuelTab) fanDuelTab.opener=null;
    } catch {}
    if (availabilityLeagueForSport[template.sport]) await verifyCurrentAvailability(template.sport);
    if (built!==lineups || template!==bulkTemplate || contestId!==bulkContest.value ||
        selected.length!==checkedLineups.size || selected.some(lineup=>!checkedLineups.has(lineup))) return;
    if (Number.isFinite(slateLockAt) && slateLockAt<=Date.now()) throw new Error("This slate has locked.");
    const eligible=new Set(poolForBuild().filter(player=>player.selection!=="exclude").map(player=>player.id));
    if (selected.some(lineup=>lineup.picks.some(({player})=>!eligible.has(player.id)))) {
      removeIneligibleLineups();
      message = "A checked lineup was held out. Review the remaining checked lineups and export again.";
      return;
    }
    const exportedAt=Date.now();
    if (Number.isFinite(slateLockAt) && slateLockAt<=exportedAt) throw new Error("This slate has locked.");
    if (template.sport==="NBA") {
      const expired=selected.flatMap(lineup=>lineup.picks).find(({player})=>
        useCurrentNBAProjection(player,exportedAt)!==player);
      if (expired) throw new Error("Projection expired or unverified for "+expired.player.name+". Refresh the NBA slate and rebuild before exporting.");
    }
    checkedRisk(selected,exportedAt);
    checkPriorExports(readFanDuelExportHistory(localStorage),template,contestId,result);
    downloadCSV(result.csv,result.filename);
    downloaded=true;
    let historySaved=false;
    try {
      saveFanDuelExport(localStorage,template,contestId,result,exportedAt,slateLockAt);
      historySaved=true;
    } catch {}
    updateExactExportHistory();
    message="Downloaded "+result.filename+" ("+result.count+" "+(result.count===1 ? "entry" : "entries")+
      "). In FanDuel, choose CSV edit and select this file."+
      (historySaved ? " Exact export saved under Review." : " This device could not save the export record.");
    try {
      fanDuelTab?.location.replace(bulkUpcoming.href);
    } catch {
      fanDuelTab?.close();
    }
  } catch (error) {
    if (built===lineups && template===bulkTemplate && contestId===bulkContest.value) message=error.message;
  } finally {
    if (!downloaded) fanDuelTab?.close();
    bulkBusy=false;
    updateBulkExport();
    bulkUpcoming.hidden=!downloaded;
    if (message) bulkStatus.textContent=message;
  }
});

exportButton.addEventListener("click",async () => {
  const built = lineups;
  if (availabilityLeagueForSport[sport.value]) {
    exportButton.disabled=true;
    try {
      await verifyCurrentAvailability();
    } catch(error) {
      if (built === lineups) byId("fdBuildStatus").textContent = "Review export blocked. "+error.message;
      return;
    } finally { exportButton.disabled=!lineups.length; }
  }
  if (built !== lineups || !lineups.length) return;
  if (slateLockAt && slateLockAt <= Date.now()) {
    byId("fdBuildStatus").textContent = "Review export blocked because this slate has locked.";
    return;
  }
  if (removeIneligibleLineups()) return;
  downloadCSV(reviewCSV(lineups,sport.value),"fanduel-"+sport.value.toLowerCase()+"-lineups-review.csv");
});

byId("fdSpreadFive").addEventListener("click",() => {
  count.value = "20";
  customCap=true;
  exposure.value = "60";
  difference.value = "3";
  applyMode();
  byId("fdBuildStatus").textContent = "Ready to build 20 lineups with at least three different players per pair and a 12-lineup cap per unlocked player.";
});

byId("fdContestReview").addEventListener("submit",async event => {
  event.preventDefault();
  const output = byId("fdContestResult");
  const file = byId("fdLeaderboard").files[0];
  const username = byId("fdReviewUser").value.trim();
  if (!file) return;
  try {
    const rows = parseCSV(await file.text());
    const result = reviewContest(rows,username);
    output.textContent = "Field: "+result.entries.toLocaleString()+" entries."+
      (result.cutoff===null ? "" : " Top-20 cutoff: "+result.cutoff.toFixed(2)+".");
    if (result.top3) {
      const {top3Places,bestRank,bestPercentile,top3Count,top3Rate}=result.top3;
      output.append(top3Places ? " Top 3% includes rank "+top3Places+" or better." : " The field has fewer than 34 scored entries.");
      if (result.top3Cutoff!==null) output.append(" Top-3% cutoff: "+result.top3Cutoff.toFixed(2)+" FPTS.");
      if (bestRank!==null) output.append(" Best rank "+bestRank+" (top "+bestPercentile.toFixed(2)+"%). "+
        top3Count+" of "+result.userEntries+" entries reached the top 3% ("+percent.format(top3Rate)+").");
    } else output.append(" Top-3% review requires a complete, finalized leaderboard.");
    if (result.winningScore!==null) output.append(" Winning score: "+result.winningScore.toFixed(2)+".");
    if (result.userEntries) {
      if (result.winningScore!==null) output.append(" First-place finishes: "+result.wins+". Gap to first: "+Math.max(0,result.winningScore-result.best).toFixed(2)+".");
      output.append(" "+username+" placed "+result.top20Entries+" of "+result.userEntries+
        " entries in the top 20. Best score: "+result.best.toFixed(2)+"."+
        (result.cutoff===null ? "" : " Points short: "+Math.max(0,result.cutoff-result.best).toFixed(2)+"."));
    } else if (username) output.append(" No entries matched "+username+".");
    // Automatically bring in this browser's exact exports without touching files or FanDuel.
    try {
      const savedExports=readFanDuelExportHistory(localStorage);
      const audit=matchFanDuelExportReview(savedExports,file.name,rows);
      if (audit) {
        const details=document.createElement("details"), label=document.createElement("summary");
        label.textContent="Saved export match: "+audit.matched+" of "+audit.compared+" entries";
        const context=document.createElement("p");
        context.textContent=audit.changed+" different rosters · "+audit.unknown+" unavailable or ambiguous rosters · "+
          audit.ambiguousProjection+" matching rosters with more than one projection version. Matches compare player IDs, not slot positions.";
        const list=document.createElement("ul");
        for (const entry of audit.entries) {
          const item=document.createElement("li");
          const label=entry.status==="matched_players" ? "Same players" :
            entry.status==="different_players" ? "Different players" : "Could not match";
          item.textContent="Entry "+entry.entryId+" · "+label+
            (entry.multipleProjectionVersions ? " · Projection version ambiguous" :
            entry.projectedPoints===null ? "" : " · Saved projection "+entry.projectedPoints.toFixed(2));
          list.append(item);
        }
        details.append(label,context,list);
        output.append(details);
      } else if (savedExports.length) {
        output.append(" No saved LPPE export matched this file’s slate and contest. Use the original FanDuel filename.");
      }
    } catch {
      output.append(" This browser’s saved exports could not be read.");
    }
    // Historical audit only: never feed realized results into pre-lock projections.
    const field=rows.filter(row=>row.entryid);
    const handle=username.toLowerCase();
    const own=field.filter(row=>handle && row.entryname.replace(/\s*\(\d+\/\d+\)$/,"").trim().toLowerCase()===handle);
    const top=field.filter(row=>Number(row.rank)<=100);
    const roster=row=>[...new Set(Array.from((row.lineup||"").matchAll(/\((\d+-\d+)\)/g),m=>m[1]))].sort();
    const money=v=>v?.trim()?Number(v.replace(/[$,]/g,"")):NaN;
    const panel=document.createElement("details"), heading=document.createElement("summary");
    heading.textContent="Historical GPP audit · top 100 ranks";
    panel.open=true;panel.append(heading);
    const note=value=>{const p=document.createElement("p");p.textContent=value;panel.append(p);};
    const valid=group=>group.filter(row=>roster(row).length===9);
    const a=valid(top),b=valid(own);
    note("Roster coverage: "+a.length+"/"+top.length+" top-ranked entries; "+b.length+"/"+own.length+" personal entries. Ties at rank 100 included. Historical results are not forecasts.");
    if(b.length){
      const unique=new Set(b.map(row=>roster(row).join("|"))).size;
      note(unique+" distinct rosters; "+(b.length-unique)+" repeated entries beyond first copy.");
    }
    const fee=money(rows.find(row=>row.contestinfo==="Entry Fee")?.contestvalue);
    if(own.length && own.every(row=>Number.isFinite(money(row.won)))){
      const won=own.reduce((sum,row)=>sum+money(row.won),0);
      note("Cash rate: "+percent.format(own.filter(row=>money(row.won)>0).length/own.length)+"; payouts $"+won.toFixed(2)+(fee>0?" · entry cost $"+(fee*own.length).toFixed(2)+" · ROI "+percent.format(won/(fee*own.length)-1):""));
    }
    const counts=group=>{const map=new Map();for(const row of group)for(const id of roster(row))map.set(id,(map.get(id)||0)+1);return map;};
    const ac=counts(a),bc=counts(b),meta=new Map();
    for(const row of rows){const id=(row.player||"").match(/\((\d+-\d+)\)$/)?.[1];if(id)meta.set(id,row);}
    const table=document.createElement("table"),head=table.createTHead().insertRow();
    for(const label of ["Player","Top exposure","Your exposure","Field ownership","Top vs field (pp)","Actual FPTS/$1k"]){const th=document.createElement("th");th.textContent=label;head.append(th);}
    const body=table.createTBody();
    for(const [id,n] of [...ac].sort((x,y)=>y[1]-x[1]).slice(0,25)){
      const m=meta.get(id),salary=money(m?.salary),pts=money(m?.fpts);
      const tr=body.insertRow();
      for(const value of [m?.player?.replace(/\s*\(\d+-\d+\)$/,"")||id,percent.format(n/a.length),b.length?percent.format((bc.get(id)||0)/b.length):"—",m?.drafted||"—",m?.drafted && Number.isFinite(parseFloat(m.drafted)) ? (100*n/a.length-parseFloat(m.drafted)).toFixed(1) : "—",salary>0&&Number.isFinite(pts)?(pts*1000/salary).toFixed(2)+"x":"—"])tr.insertCell().textContent=value;
    }
    note("Complete nine-player rosters in field: "+valid(field).length+"/"+field.length+". Exposure uses complete rosters only; ownership uses the published field percentage.");
    const wrap=document.createElement("div");wrap.className="tablewrap";wrap.append(table);panel.append(wrap);output.append(panel);
    const archive=byId("fdReplayArchive").files[0];
    const imported=archive ? readNBAArchive(await archive.text()) : null;
    try {
      const records=imported ?? readBuildHistory();
      const replay = scoreSavedBuilds(rows,records,result.cutoff);
      let matchedForecast=false;
      for (const record of records) {
        const review=ownershipReview(rows,record.tournament);
        if (!review) continue;
        matchedForecast=true;
        const panel=document.createElement("details"),title=document.createElement("summary");
        title.textContent="Ownership forecast accuracy · "+review.players.length+" of "+review.forecastCount+" player IDs scored";
        panel.append(title);
        const coverage=document.createElement("p");
        coverage.textContent=(review.lockMatched ? "Contest start matches the saved lock." : "Contest start unknown in this export.")+
          " Positive bias means LPPE expected higher ownership than the field showed.";
        panel.append(coverage);
        for (const group of review.groups) {
          const note=document.createElement("p");
          note.textContent=group.name+" · "+group.mae.toFixed(1)+" pp mean absolute error · "+(group.bias>0?"+":"")+group.bias.toFixed(1)+" pp bias ("+group.count+" players)";
          panel.append(note);
        }
        const list=document.createElement("ul");
        for (const p of review.players) {
          const li=document.createElement("li");
          li.textContent=p.name+" · forecast "+p.predicted.toFixed(1)+"% · actual "+p.observed.toFixed(1)+"%";
          list.append(li);
        }
        panel.append(list);output.append(panel);
      }
      if (!matchedForecast) output.append(" No matching pre-lock ownership forecast was saved for this export.");
      const paired=pairHeldOut(rows,replay);
      if (paired) {
        const snapshot=records[paired.tournament.recordIndex]?.[paired.tournament.version];
        const strategies=replaySubsets(snapshot,rows);
        if(strategies.length) {
          const panel=document.createElement("details"),title=document.createElement("summary");
          title.textContent="Pre-lock strategy replay · "+strategies[0].k+" entries per strategy";
          panel.append(title);
          for(const s of strategies) {
            const p=document.createElement("p");
            p.textContent=s.label+" · mean "+s.mean.toFixed(2)+" FPTS · best rank against the exported field "+s.bestRank;
            panel.append(p);
          }
          output.append(panel);
        }
        const ceilings=reviewPlayerCeilings(rows,snapshot);
        if (ceilings) {
          const panel=document.createElement("details"),title=document.createElement("summary");
          title.textContent="Player ceiling accuracy · first pre-lock build";
          const explanation=document.createElement("p");
          explanation.textContent="Share scoring above the simulated 90th percentile. Long-run reference: about 10%. Missing or conflicting results: "+ceilings.missing+".";
          panel.append(title,explanation);
          if (ceilings.paired) {
            const p=document.createElement("p"),m=ceilings.paired;
            p.textContent="Paired pre-lock P90 loss (lower is better) · "+m.n+" players · standard "+m.standard.toFixed(3)+" · experimental "+m.recent.toFixed(3);
            panel.append(p);
          }
          for (const group of ceilings.groups) {
            const note=document.createElement("p");
            note.textContent=group.label+" · "+group.above+" of "+group.total+" ("+percent.format(group.above/group.total)+")";
            panel.append(note);
          }
          output.append(panel);
        }
        const history=JSON.parse(localStorage.getItem("lppe-fd-top20-benchmark-v1") || "{}");
        const prior=history[paired.key];
        if (!prior || (prior.contest===paired.contest &&
            Date.parse(paired.tournament.capturedAt)<=Date.parse(prior.tournament.capturedAt))) history[paired.key]=paired;
        localStorage.setItem("lppe-fd-top20-benchmark-v1",JSON.stringify(history));
        const values=Object.values(history);
        const note=document.createElement("p");
        note.textContent="First pre-lock builds across "+values.length+" reviewed slates · at least one top-20 finish: tournament "+
          values.filter(x=>x.tournament.hits>0).length+"/"+values.length+" · projection-only "+
          values.filter(x=>x.projection.hits>0).length+"/"+values.length+". One contest per slate, equal entry counts.";
        output.append(note);
      }
      const top3Pair=pairHeldOut(rows,replay,"top3");
      const comparison=comparePairedNBAResults(rows,records,top3Pair || paired);
      if (comparison) {
        const panel=document.createElement("section");
        const title=document.createElement("h3");
        title.textContent="Tournament vs projected points";
        const context=document.createElement("p");
        context.textContent="Same slate, original pre-lock builds, same number of lineups. Both are hypothetical replays, not actual entries.";
        panel.append(title,context);
        const table=document.createElement("table"), head=table.createTHead().insertRow();
        for (const label of ["Metric","Tournament","Projected points"]) {
          const th=document.createElement("th");th.scope="col";th.textContent=label;head.append(th);
        }
        const body=table.createTBody();
        for (const [label,read] of [
          ["Lineups",a=>a.size],["Best fantasy points",a=>a.bestPoints.toFixed(1)],["Best paper finish",a=>a.bestRank],
          ["Lineups in top 1%",a=>a.top1],["Lineups in top 3%",a=>a.top3],["Distinct rosters",a=>a.distinct],
          ["Lineups also found in actual field",a=>a.matchingField]
        ]) {
          const row=body.insertRow();
          for (const value of [label,read(comparison.tournament),read(comparison.projection)]) row.insertCell().textContent=value ?? "Unavailable";
        }
        const wrap=document.createElement("div");wrap.className="tablewrap";wrap.append(table);panel.append(wrap);
        if (comparison.covered!==comparison.fieldSize) {
          const coverage=document.createElement("p");
          coverage.textContent="Field duplication unavailable: only "+comparison.covered+" of "+comparison.fieldSize+" scored entries include all nine player IDs.";
          panel.append(coverage);
        }
        output.append(panel);
      }
      if (top3Pair) {
        const key="lppe-fd-top3-benchmark-v1";
        const history=JSON.parse(localStorage.getItem(key) || "{}");
        const prior=history[top3Pair.key];
        if (!prior || (prior.contest===top3Pair.contest &&
            Date.parse(top3Pair.tournament.capturedAt)<=Date.parse(prior.tournament.capturedAt))) {
          history[top3Pair.key]=top3Pair;
          localStorage.setItem(key,JSON.stringify(history));
        }
        const result=summarizeTop3Pairs(Object.values(history),"top3");
        const interval=bounds=>bounds.map(value=>percent.format(value)).join(" to ");
        output.append(" Top-3% paper replay across "+result.count+" paired slates. Tournament "+
          result.tournament+"/"+result.count+" (95% interval "+interval(result.tournamentInterval)+
          "); projected points "+result.projection+"/"+result.count+" (95% interval "+interval(result.projectionInterval)+
          "). Tournament improved "+result.improved+" and regressed "+result.regressed+" slates.");
      } else if (!paired && replay.length) {
        output.append(" Paired benchmark pending. Use complete standings and an archive containing both original builds for the same slate, lock and lineup count.");
      }
      for (const item of replay) {
        const note = document.createElement("p");
        note.textContent = item.slate+" · "+item.version+" saved build · scored "+item.scored+"/"+item.total+
          " lineups · best "+item.best.toFixed(1)+(item.hits === null ? "" : " · "+item.hits+" reached the top-20 score")+(item.top3?.top3Places ? " · "+item.top3.top3Count+" reached the paper top 3%" : "")+" · paper best rank "+item.bestRank+" · "+item.gapToFirst.toFixed(1)+" points from first"+(item.net===null ? "" : " · estimated net "+dollars.format(item.net));
        output.append(note);
      }
      if (!replay.length) output.append(" No saved pre-lock lineup could be scored. Check that the standings include one consistent point total for every player ID in the lineup.");
    } catch { output.append(" Saved build history is unavailable."); }
  } catch (error) {
    output.textContent = error.message;
  }
});

automatic.addEventListener("change",() => {
  try { localStorage.setItem("fd-automatic",automatic.checked ? "on" : "off"); } catch {}
  startAutomaticSession();
});
setInterval(startAutomaticSession,60000);
async function checkNBAChanges() {
  const slate=loadedLiveSlate;
  if (!slate || sport.value!=="NBA" || !automatic.checked || document.hidden || autoRequest || optimizer ||
      objective.value==="ceiling" || Date.now()>=slateLockAt) return;
  const original=lineups.length ? slate.lastSnapshot : null;
  const changes=[];
  const before=nbaRoleProjections(players).map(p=>({id:p.id,minutes:p.minutes}));
  if (await refreshNBAContext(slate,false,changes) && loadedLiveSlate===slate && !autoRequest && Date.now()<slateLockAt) {
    renderPlayers();
    if (removeIneligibleLineups()) return;
    const previous=new Map(before.map(p=>[p.id,p.minutes]));
    const teams=new Set(changes.map(c=>c.team));
    const minutes=nbaRoleProjections(players).filter(p=>teams.has(p.team) && !unavailable(p.status) &&
      Number.isFinite(previous.get(p.id)) && Number.isFinite(p.minutes) &&
      Math.abs(p.minutes-previous.get(p.id))>=0.1).map(p=>p.name+" "+previous.get(p.id).toFixed(1)+" → "+p.minutes.toFixed(1));
    buildCurrentLineups(changes.length && original ? {original,changes,minutes} : null,{automaticBuild:true});
  }
}
setInterval(checkNBAChanges,300000);
document.addEventListener("visibilitychange",checkNBAChanges);
function showNewsComparison(news,comparison) {
  const panel=document.createElement("section");
  const title=document.createElement("h3");
  title.textContent="Automatic NBA news rebuild";
  panel.append(title);
  const add=text=>{const p=document.createElement("p");p.textContent=text;panel.append(p)};
  for (const c of news.changes) {
    const affected=news.original.lineups.flatMap((roster,i)=>roster.some(p=>p.id===c.id)?[i+1]:[]);
    add(c.name+" · "+c.status+" · ESPN "+c.timeLabel+" "+new Date(c.at).toLocaleString()+
      " · original lineups containing player: "+(affected.join(", ")||"none")+(c.locked?" · unavailable manual lock released":""));
  }
  add("Estimated teammate minutes: "+(news.minutes.join("; ")||"no measurable change with available rotation data"));
  const usage=rosters=>{const counts=new Map();for(const roster of rosters)for(const p of roster)counts.set(p.id,(counts.get(p.id)||0)+1);return counts};
  const current=lineups.map(l=>l.picks.map(p=>p.player));
  const old=usage(news.original.lineups),next=usage(current);
  const names=new Map([...news.original.lineups.flat(),...current.flat()].map(p=>[p.id,p.name]));
  const max=(counts,n)=>n ? Math.round(100*Math.max(0,...counts.values())/n)+"%" : "unavailable";
  add("Maximum player exposure: original "+max(old,news.original.lineups.length)+" · rebuilt "+max(next,current.length));
  add("Player appearances (original → rebuilt): "+([...names].filter(([id])=>old.get(id)!==next.get(id)).map(([id,name])=>name+" "+(old.get(id)||0)+" → "+(next.get(id)||0)).join("; ")||"unchanged"));
  add(comparison ? "Same "+comparison.scenarios+" simulated contests, including ties. Original → rebuilt: first "+comparison.projectionFirsts+" → "+comparison.tournamentFirsts+"; top 20 "+comparison.projectionHits+" → "+comparison.tournamentHits+"." :
    "A matched tournament simulation is unavailable for these builds.");
  byId("fdResults").prepend(panel);
}
document.addEventListener("visibilitychange",startAutomaticSession);

try {
  byId("fdCfbSnapshotDownload").hidden=!readStoredCfbSnapshots(localStorage).length;
} catch {}
try { nflSnapshotDownload.hidden=!readStoredNflSnapshots(localStorage).length; } catch {}
nflSnapshotDownload.addEventListener("click",()=>{
  try {
    const snapshots=readStoredNflSnapshots(localStorage);
    const url=URL.createObjectURL(new Blob([JSON.stringify(snapshots)],{type:"application/json"}));
    const link=document.createElement("a");
    link.href=url;
    link.download="lppe-nfl-prelock-snapshots.json";
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  } catch {
    nflSnapshotStatus.textContent="Saved NFL snapshots could not be downloaded.";
  }
});
byId("fdCfbSnapshotDownload").addEventListener("click",()=>{
  try {
    const snapshots=readStoredCfbSnapshots(localStorage);
    const url=URL.createObjectURL(new Blob([JSON.stringify(snapshots)],{type:"application/json"}));
    const link=document.createElement("a");
    link.href=url;
    link.download="lppe-cfb-prelock-snapshots.json";
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  } catch {
    byId("fdHistoryStatus").textContent="Saved CFB snapshots could not be downloaded.";
  }
});

const historyPrefix = "lppe-fd-build-v1/";
function saveBuildHistory(baseline,ownershipForecast,comparison,news,newsComparison) {
  const now = Date.now();
  if (now >= slateLockAt) return;
  const key = historyPrefix+JSON.stringify([sport.value,loadedLiveSlate.id,slateLockAt]);
  const serialize = portfolio => portfolio.map(lineup => lineup.picks.map(({player}) => ({
    id:player.id,name:player.name,team:player.team,points:player.points,source:player.source,projectionUpdatedAt:player.projectionUpdatedAt,salary:player.salary,
    ceiling:player.ceiling,ownership:player.ownership,minutes:player.minutes,starter:player.starter})));
  const snapshot = {capturedAt:new Date(now).toISOString(),sport:sport.value,slate:loadedLiveSlate.name,
    lockAt:new Date(slateLockAt).toISOString(),requested:Number(count.value),
    target:objective.value==="tournament" ? byId("fdTarget").value : null,
    settings:Object.fromEntries(slateSettings.map(control => [control.id,control.value])),
    lineups:serialize(lineups)};
  loadedLiveSlate.lastSnapshot=snapshot;
  try {
    const existing = JSON.parse(localStorage.getItem(key));
    const record = {...existing,first:existing?.first || snapshot,latest:snapshot};
    if (news) {
      record["newsBefore_"+now]=news.original;
      record["newsAfter_"+now]={...snapshot,news:news.changes,minuteChanges:news.minutes,comparison:newsComparison};
    }
    if (baseline?.length) {
      record.tournament = {...snapshot,ownershipForecast,comparison};
      record.projection = {...snapshot,settings:{...snapshot.settings,fdObjective:"projection"},lineups:serialize(baseline)};
      const first=snapshot.target==="top3" ? "initialTop3" : "initialTournament";
      const firstBaseline=snapshot.target==="top3" ? "initialTop3Baseline" : "initialBaseline";
      if (!record[first] && snapshot.lineups.length===snapshot.requested && baseline.length===snapshot.requested) {
        record[first]={...snapshot,ownershipForecast};
        record[firstBaseline]=record.projection;
      }
    }
    localStorage.setItem(key,JSON.stringify(record));
    byId("fdHistoryStatus").textContent = "First and latest pre-lock builds saved on this device for "+loadedLiveSlate.name+".";
  } catch {
    byId("fdHistoryStatus").textContent = "Build history could not be saved on this device.";
  }
}
const paperAuto=byId("fdPaperAuto");
const paperStatus=byId("fdPaperAutoStatus");
const paperPreference="lppe-nba-paper-auto-v1";
try { paperAuto.checked=localStorage.getItem(paperPreference)==="on"; } catch {}
let paperBusy=false;
async function maybeFreezeNBAPaper() {
  const slate=loadedLiveSlate, lockAt=slateLockAt, now=Date.now();
  if (!paperAuto.checked) {paperStatus.textContent="Automatic paper benchmark is off.";return;}
  if (!paperNBAReady({enabled:sport.value==="NBA",visible:!document.hidden,slate,lockAt,now,
    busy:paperBusy || autoRequest || optimizer || build.disabled})) return;
  const key=historyPrefix+JSON.stringify(["NBA",slate.id,lockAt]);
  const attempt=key+"/auto-attempt";
  // Keep attempt markers outside the history prefix: only records belong in exports.
  const markerKey="lppe-paper-attempt/"+attempt.slice(historyPrefix.length);
  const run=async ()=>{
    if (paperBusy || document.hidden || !paperAuto.checked || loadedLiveSlate!==slate || lockAt-Date.now()<180000) return;
    paperBusy=true;
    try {
      const existing=JSON.parse(localStorage.getItem(key)) || {};
      if (existing.automaticTop3 && existing.automaticTop3Baseline) {
        paperStatus.textContent="Automatic NBA paper pair is saved on this device.";
        return;
      }
      const attemptedAt=Date.now();
      if (!paperNBARetryDue(localStorage.getItem(markerKey),attemptedAt)) return;
      localStorage.setItem(markerKey,String(attemptedAt));
      for (let index=localStorage.length-1;index>=0;index--) {
        const prior=localStorage.key(index);
        if (prior?.startsWith("lppe-paper-attempt/") && now-Number(localStorage.getItem(prior))>7*86400000) localStorage.removeItem(prior);
      }
      paperStatus.textContent="Checking NBA availability and building two paper portfolios…";
      const selected=players;
      const response=await fetch("https://lppe-api.lord-joseph.workers.dev/api/availability?league=nba",
        {cache:"no-store",signal:AbortSignal.timeout(12000)});
      if (!response.ok) throw new Error("NBA availability is unavailable.");
      const availability=await response.json();
      const last=availability.syncRuns?.find(row=>row.leagueKey==="nba");
      if (!availabilitySyncFreshness(last).fresh || availability.truncated===true || !Array.isArray(availability.records)) {
        throw new Error("NBA availability is stale or incomplete.");
      }
      if (!paperAuto.checked || loadedLiveSlate!==slate || players!==selected || Date.now()>=lockAt) {
        throw new Error("The NBA slate changed while checking availability.");
      }
      const held=availabilityHoldIds(selected,availability.records,"NBA");
      const pool=selected.filter(p=>!held.has(p.id) && !availabilityHold(p.status) && !unavailable(p.status) &&
        p.selection!=="exclude" && Number.isFinite(p.points)).map(p=>({...p,selection:"available",maxExposure:60}));
      const preferred=Number(byId("fdFieldSize").value);
      const fieldSize=Number.isInteger(preferred) && preferred>20 && preferred<=50000 ? preferred : 19841;
      const startedAt=Date.now();
      const data=await runPaperWorker(pool,fieldSize);
      const pair=paperNBARecord({data,slate,lockAt,startedAt,finishedAt:Date.now(),fieldSize});
      if (!pair) throw new Error("Both complete 20-lineup builds must finish before lock.");
      if (!paperAuto.checked || loadedLiveSlate!==slate || players!==selected) {
        throw new Error("The automatic build was turned off or the player pool changed.");
      }
      const latest=JSON.parse(localStorage.getItem(key)) || {};
      localStorage.setItem(key,JSON.stringify({...latest,...pair}));
      paperStatus.textContent="Saved 20 tournament and 20 projected-points paper lineups. Nothing was submitted.";
    } catch(error) {paperStatus.textContent="Paper build not saved: "+error.message;}
    finally {paperBusy=false;}
  };
  if (navigator.locks) await navigator.locks.request(key,{ifAvailable:true},lock=>lock ? run() : undefined);
  else await run();
}
paperAuto.addEventListener("change",()=>{
  try { localStorage.setItem(paperPreference,paperAuto.checked ? "on" : "off"); } catch {}
  if (paperAuto.checked) paperStatus.textContent="Waiting for the pre-lock window on a loaded NBA Main slate.";
  void maybeFreezeNBAPaper();
});
setInterval(maybeFreezeNBAPaper,60000);
document.addEventListener("visibilitychange",maybeFreezeNBAPaper);
if (paperAuto.checked) paperStatus.textContent="Waiting for the pre-lock window on a loaded NBA Main slate.";

function readBuildHistory() {
  return Object.keys(localStorage).filter(key => key.startsWith(historyPrefix))
    .map(key => JSON.parse(localStorage.getItem(key)));
}
byId("fdBuildHistory").addEventListener("click",() => {
  try {
    const records = readBuildHistory();
    if (!records.length) {
      byId("fdHistoryStatus").textContent = "History starts with a completed live build before slate lock.";
      return;
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(records)],{type:"application/json"}));
    const link = document.createElement("a");
    link.href = url;
    link.download = "lppe-prelock-builds.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url),1000);
  } catch { byId("fdHistoryStatus").textContent = "Saved builds could not be downloaded."; }
});

const prelockArchive = byId("fdPrelockArchive");
if (prelockArchive) {
  prelockArchive.elements.date.value = new Intl.DateTimeFormat("sv-SE",{
    timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"
  }).format();
  prelockArchive.addEventListener("submit",async event=>{
    event.preventDefault();
    const date = prelockArchive.elements.date.value;
    const button = prelockArchive.querySelector("button");
    const status = byId("fdPrelockArchiveStatus");
    const list = byId("fdPrelockArchiveResults");
    const url = new URL("https://lppe-api.lord-joseph.workers.dev/api/dfs/prelock/nba");
    url.searchParams.set("date",date);
    button.disabled=true;
    status.textContent="Checking the projection archive…";
    list.replaceChildren();
    try {
      const response = await fetch(url,{signal:AbortSignal.timeout(8000)});
      if (!response.ok) throw new Error("Archive unavailable");
      const {snapshots} = await response.json();
      for (const {id,scope,capturedAt,projectedCount} of snapshots) {
        const item = document.createElement("li");
        const link = document.createElement("a");
        const snapshotUrl = new URL(url);
        snapshotUrl.searchParams.set("snapshot",id);
        link.href=snapshotUrl.href;
        link.textContent=new Date(capturedAt).toLocaleString()+" · "+
          (scope==="verified-fanduel-main" ? "Verified FanDuel Main" : "Public preview")+" · "+
          projectedCount+" player projections (JSON)";
        item.append(link);
        list.append(item);
      }
      status.textContent=snapshots.length
        ? snapshots.length+" pre-lock snapshot"+(snapshots.length===1 ? "" : "s")+"."
        : "No pre-lock projections were captured for "+date+".";
    } catch {
      status.textContent="The projection archive could not be loaded. Try again.";
    } finally {
      button.disabled=false;
    }
  });
}

async function refreshNBAContext(slate,initial,changes=[]) {
  if (slate.checking) return false;
  slate.checking=true;
  const refreshHistory=initial || !slate.historyAt || Date.now()-slate.historyAt>=15*60000;
  const read = async path => {
    const response=await fetch("/api/nba/model"+path,{signal:AbortSignal.timeout(path.startsWith("?dfs=")?15000:7500)});
    if (!response.ok) throw new Error("Public context unavailable");
    return response.json();
  };
  try {
    const [health,history,starters,older]=await Promise.allSettled([
      read("?availability=1"),refreshHistory ? read(slate.salaryFeed ? "?dfs=1&slateDate="+slate.date.replaceAll("-","") : "") : Promise.resolve(null),read("?starters=1"),
      refreshHistory && slate.salaryFeed ? read("?dfs=2&slateDate="+slate.date.replaceAll("-","")) : Promise.resolve(null)
    ]);
    if (loadedLiveSlate!==slate || sport.value!=="NBA" || Date.now()>=slateLockAt) return false;
    let changed=false;
    if (history.value?.players?.length && history.value.schedule?.some(game =>
      new Date(game.start).toLocaleDateString("en-CA",{timeZone:"America/New_York"})===slate.date)) {
      players=addRotations(players,history.value.players,Date.now());
      slate.hasRotation=players.some(p=>p.rotation);
      changed=slate.hasRotation;
    }
    if (slate.salaryFeed && Array.isArray(history.value?.dfs) &&
        Date.parse(history.value.observedAt)>(slate.historyAt||0)) {
      slate.dfsContext=combineNBAHistory(history.value,older.value);
      slate.historyAt=Date.parse(history.value.observedAt);
      changed=true;
    }
    for (const team of starters.value?.teams || []) {
      if (Date.parse(team.start)<slateLockAt || new Date(team.start).toLocaleDateString("en-CA",{timeZone:"America/New_York"})!==slate.date) continue;
      const names=new Map(team.starters.map(name=>[nameVariant(name),name]));
      const teammates=players.filter(p=>teamCode(p.team)===teamCode(team.team));
      const starters=teammates.filter(p=>samePlayerName(p.name,names.get(nameVariant(p.name))));
      if (names.size!==5 || starters.length!==5 || new Set(starters.map(p=>nameVariant(p.name))).size!==5) continue;
      for (const p of teammates) {
        const starting=starters.includes(p);
        if (p.confirmedStarter!==starting) {
          if (!initial && (starting || p.confirmedStarter===true)) changes.push({id:p.id,name:p.name,team:p.team,status:starting?"confirmed starter":"confirmed bench",at:Date.now(),timeLabel:"observed"});
          p.confirmedStarter=starting;changed=true;
        }
      }
    }
    let excluded=0;
    const now=Date.now();
    const checkedAt=Date.parse(health.value?.checkedAt);
    const freshHealth = checkedAt >= now-600000 && checkedAt <= now+30000 && Array.isArray(health.value?.reports);
    const reports=freshHealth ? health.value.reports : [];
    const latest=new Map();
    for (const report of reports) {
      const when=Date.parse(report.updatedAt);
      if (!(when<=now && now-when<=72*3600000)) continue;
      const id=teamCode(report.team)+":"+nameVariant(report.player);
      if (!latest.has(id) || when>latest.get(id).when) latest.set(id,{...report,when});
    }
    const ids=players.map(p=>teamCode(p.team)+":"+nameVariant(p.name));
    for (const [i,p] of players.entries()) {
      const report=latest.get(ids[i]);
      if (!report || !samePlayerName(p.name,report.player) || ids.indexOf(ids[i])!==ids.lastIndexOf(ids[i]) ||
          report.when<=(p.newsAt ?? 0)) continue;
      const returnDay=String(report.returnDate||"").slice(0,10);
      if (availabilityHold(report.status) && (!returnDay || returnDay>=slate.date || new Date(report.when).toLocaleDateString("en-CA",{timeZone:"America/New_York"})===slate.date)) {
        changes.push({id:p.id,name:p.name,team:p.team,status:report.status,at:report.when,timeLabel:"reported",locked:p.selection==="lock"});
        if (!p.newsAt || !Object.hasOwn(p,"priorSelection")) {
          p.priorStatus=p.status;
          p.priorSelection=p.selection==="lock"?"available":p.selection;
        }
        p.status=report.status;p.selection="exclude";p.newsAt=report.when;changed=true;excluded++;
      } else if (Object.hasOwn(p,"priorSelection") && /^(active|available)$/i.test(report.status)) {
        changes.push({id:p.id,name:p.name,team:p.team,status:"available",at:report.when,timeLabel:"reported"});
        p.status=availabilityHold(p.priorStatus) ? p.priorStatus : report.status;
        p.selection=p.priorSelection;p.newsAt=report.when;changed=true;
      }
    }
    byId("fdNewsStatus").textContent="Public NBA rotation history matched "+players.filter(p=>p.rotation).length+
      " players · "+players.filter(p=>p.confirmedStarter===true).length+" confirmed starters. "+(freshHealth ? "Injury report checked "+new Date(checkedAt).toLocaleTimeString()+"." : "Injury report unavailable or stale.")+
      (excluded ? " Newly ruled out: "+excluded+"." : "");
    return changed;
  } finally { slate.checking=false; }
}

function showEntryCheck() {
  const output=byId("fdEntryCheck");
  output.textContent="";
  const raw=byId("fdEnteredIds").value.trim();
  if (!raw || sport.value!=="NBA" || !lineups.length) return;
  const entries=raw.split(/\r?\n/).map(row=>row.trim().split(/[\s,]+/));
  const planned=lineups.map(l=>l.picks.map(p=>String(p.player.id)));
  const known=new Set(players.map(p=>String(p.id)));
  if (entries.some(ids=>ids.length!==9 || new Set(ids).size!==9 || ids.some(id=>!known.has(id)))) {
    output.textContent="Entry comparison unavailable. Check that each row has nine distinct IDs from this slate.";
    return;
  }
  const result=reconcileNBAEntries(planned,entries);
  const notes=[result.matched+" of "+planned.length+" planned rosters matched · "+result.distinct+" distinct rosters in "+entries.length+" supplied entries."];
  if (result.missing.length) notes.push("Missing build lineup numbers: "+result.missing.join(", ")+".");
  if (result.extra.length) notes.push("Extra or different entry rows: "+result.extra.join(", ")+".");
  if (result.repeated.length) notes.push("Repeated roster on entry rows: "+result.repeated.join(", ")+".");
  output.textContent=notes.join(" ");
}
let swapTracker;
let swapExpiry;
let stoppedDraftSlate;
const swapStatus=byId("fdSwapStatus");
function stopSwap() {
  clearTimeout(swapExpiry);
  swapTracker?.worker?.terminate();
  swapTracker=undefined;
  byId("fdStopSwap").hidden=true;
  byId("fdSwapResults").replaceChildren();
}
async function refreshSwaps() {
  if (!swapTracker && automatic.checked && !document.hidden && sport.value==="NBA" && loadedLiveSlate &&
      slateLockAt && Date.now()>=slateLockAt && Date.now()-slateLockAt<12*3600000 &&
      stoppedDraftSlate!==slateLockAt && loadedLiveSlate.lastSnapshot && lineups.length && lineups.length<=40) {
    const pool={date:loadedLiveSlate.date,updatedAt:loadedLiveSlate.updatedAt,players:players.map(p=>({...p}))};
    const entries=lineups.map(l=>[...l.picks].sort((a,b)=>a.slot-b.slot).map(p=>p.player.id));
    swapTracker={pool,entries,lockedTeams:new Set(),busy:false,draft:true};
    byId("fdStopSwap").hidden=false;
  }
  const tracker=swapTracker;
  if (!tracker || tracker.busy || document.hidden) return;
  tracker.busy=true;
  clearTimeout(swapExpiry);
  const output=byId("fdSwapResults");
  output.replaceChildren();
  swapStatus.textContent="Checking NBA game locks and availability…";
  try {
    const get=async path=>{
      const r=await fetch("/api/nba/model?"+path,{signal:AbortSignal.timeout(12000)});
      if(!r.ok) throw new Error("Public NBA updates are unavailable. Retry before making a swap.");
      return r.json();
    };
    const [schedule,injuries]=await Promise.all([get("swapGames="+tracker.pool.date.replaceAll("-","")),get("availability=1")]);
    if(tracker!==swapTracker)return;
    if (!Array.isArray(injuries.reports) || !(Date.now()-Date.parse(injuries.checkedAt)<600000) ||
        !Array.isArray(schedule.games) || !(Date.now()-schedule.checkedAt<120000)) {
      throw new Error("Current lock times and availability could not be verified.");
    }
    const worker=new Worker("/fanduel-worker.js",{type:"module"});
    tracker.worker=worker;
    const data=await new Promise((resolve,reject)=>{
      worker.onmessage=({data})=>data.error ? reject(new Error(data.error)) : resolve(data);
      worker.onerror=()=>reject(new Error("Late-swap search failed."));
      worker.postMessage({swap:{pool:tracker.pool,entries:tracker.entries,games:schedule.games,reports:injuries.reports,priorLocks:[...tracker.lockedTeams]}});
    });
    if (tracker!==swapTracker)return;
    for(const swap of data.swaps) for(const team of swap.activeTeams)tracker.lockedTeams.add(team);
    const until=Math.min(...data.swaps.map(s=>s.expiresAt));
    if (!Number.isFinite(until)) {
      stoppedDraftSlate=slateLockAt;stopSwap();swapStatus.textContent="All games are locked.";return;
    }
    if(until<=Date.now()) {swapStatus.textContent="A game just locked. Rechecking.";return;}
    for(const [i,swap] of data.swaps.entries()) {
      const card=document.createElement("details"), summary=document.createElement("summary"),list=document.createElement("ol");
      card.open=i===0;
      summary.textContent="Entry "+(i+1)+" · "+swap.picks.filter(p=>p.changed).length+" proposed changes · "+dollars.format(swap.salary);
      for(const pick of swap.picks) {
        const li=document.createElement("li");
        const old=tracker.pool.players.find(p=>p.id===tracker.entries[i][pick.slot]);
        li.textContent=profiles.NBA.roster[pick.slot][0]+" · "+(pick.changed?old.name+" → ":"")+pick.name+
          (pick.locked?" · locked":"")+" · "+pick.id;
        list.append(li);
      }
      card.append(summary,list);output.append(card);
    }
    swapStatus.textContent=(tracker.draft ? "Tracking the last LPPE build. " : "Tracking your supplied entries. ")+
      "Checked "+new Date().toLocaleTimeString()+". Apply desired swaps in FanDuel and import actual entries to track them.";
    swapExpiry=setTimeout(()=>{output.replaceChildren();refreshSwaps();},Math.max(1,until-Date.now()));
  } catch(error) {
    if(tracker===swapTracker)swapStatus.textContent=error.message;
  } finally {
    tracker.worker?.terminate();tracker.worker=undefined;tracker.busy=false;
  }
}
byId("fdSwap").addEventListener("click",()=>{
  stopSwap();
  let pool=readSession()?.data;
  if(sport.value!=="NBA" || !pool?.players?.length) {swapStatus.textContent="Load the matching live NBA slate first.";return;}
  if (loadedLiveSlate && pool.lockAt===slateLockAt && readSession()?.id===loadedLiveSlate.id) pool={...pool,players:players.map(p=>({...p}))};
  const entries=byId("fdEnteredIds").value.trim().split(/\r?\n/).map(line=>line.trim().split(/[\s,]+/));
  if(entries.length>40 || entries.some(ids=>ids.length!==9 || new Set(ids).size!==9 || ids.some(id=>!pool.players.some(p=>p.id===id)))) {
    swapStatus.textContent="Enter 1–40 lineups with nine distinct player IDs from this slate on each line.";return;
  }
  swapTracker={pool,entries,lockedTeams:new Set(),busy:false};
  byId("fdStopSwap").hidden=false;refreshSwaps();
});
byId("fdStopSwap").addEventListener("click",()=>{stoppedDraftSlate=slateLockAt;stopSwap();swapStatus.textContent="Tracking stopped.";});
byId("fdEnteredIds").addEventListener("input",()=>{showEntryCheck();if(swapTracker){stopSwap();swapStatus.textContent="Restart tracking to use the edited entries.";}});
sport.addEventListener("change",()=>{availabilityHolds=new Set();stopSwap();swapStatus.textContent="";});
setInterval(refreshSwaps,300000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)refreshSwaps();});

byId("fdSwapFile").addEventListener("change",async event=>{
  const file=event.target.files[0];
  if(!file)return;
  stopSwap();
  byId("fdEnteredIds").value="";
  showEntryCheck();
  try {
    const entries=enteredNBAIds(await file.text());
    byId("fdEnteredIds").value=entries.map(ids=>ids.join(", ")).join("\n");
    showEntryCheck();
    byId("fdSwap").click();
  } catch(error) { swapStatus.textContent=error.message; }
});

let refreshingDisplayedAvailability = false;
async function refreshDisplayedAvailability() {
  if (refreshingDisplayedAvailability || !availabilityLeagueForSport[sport.value] || document.hidden ||
      !lineups.length || optimizer) return;
  const displayed = lineups;
  refreshingDisplayedAvailability = true;
  try {
    await verifyCurrentAvailability();
    if (displayed===lineups) removeIneligibleLineups();
  } catch(error) {
    if (displayed===lineups) byId("fdNewsStatus").textContent = error.message+" Fresh availability is required before export.";
  } finally {
    refreshingDisplayedAvailability = false;
  }
}
setInterval(refreshDisplayedAvailability,300000);
document.addEventListener("visibilitychange",refreshDisplayedAvailability);

const benchmarkPanel = byId("fdBenchmark");
benchmarkPanel?.addEventListener("toggle",async () => {
  if (!benchmarkPanel.open) return;
  const status = byId("fdBenchmarkStatus");
  const results = byId("fdBenchmarkResults");
  const names = {sabersim:"SaberSim",stokastic:"Stokastic",lineuphq:"LineupHQ",fantasycruncher:"Fantasy Cruncher","etr-solver":"ETR + The Solver"};
  results.replaceChildren();
  status.textContent = "Checking the latest benchmark batch…";
  try {
    const response = await fetch("https://lppe-api.lord-joseph.workers.dev/api/dfs/benchmark",{
      cache:"no-store",signal:AbortSignal.timeout(7500)
    });
    if (!response.ok) throw new Error("Benchmark service unavailable");
    const data = await response.json();
    if (!data.configured) {
      status.textContent = data.reason === "missing_storage" ?
        "Automatic benchmarks need a contest archive connection." :
        "Automatic benchmarks are waiting for a contest results and optimizer feed.";
      return;
    }
    status.textContent = "Latest batch by sport. A comparison requires equal entry counts and matching pre-lock inputs.";
    for (const batch of data.statuses) {
      const item = document.createElement("li");
      const sportName = batch.sport === "NCAAF" ? "CFB" : batch.sport;
      item.textContent = sportName + ": " + batch.status.replaceAll("_"," ") +
        (Number.isInteger(batch.accepted) ? " · "+batch.accepted+" graded · "+batch.rejected+" rejected" : "");
      if (batch.summary) {
        const comparisons = document.createElement("ul");
        for (const [engine,summary] of Object.entries(batch.summary)) {
          const comparison = document.createElement("li");
          comparison.textContent = (names[engine] ?? engine) + " · " + (summary.paired ?
            summary.paired+" paired · "+summary.wins+" wins · "+summary.losses+" losses · "+summary.ties+" ties" :
            "waiting for a matched portfolio");
          comparisons.append(comparison);
        }
        item.append(comparisons);
      }
      results.append(item);
    }
  } catch {
    status.textContent = "Benchmark status is temporarily unavailable.";
  }
});
initializeContestResultsHistory();
