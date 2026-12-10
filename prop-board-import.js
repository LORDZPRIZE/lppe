import {csvRecords} from "./fanduel-optimizer.js";
import {fillLeagueMenu,leagueLabel,prizePicksLeague} from "./prizepicks-leagues.js";

const MAX_FILE_SIZE = 2_000_000;
const PAGE_SIZE = 50;
const clean = value => String(value ?? "").trim();
const column = value => clean(value).toLowerCase().replace(/[^a-z0-9]/g,"");

export function readPropBoardCSV(csv) {
  const [header=[],...rows] = csvRecords(csv);
  const columns = header.map(column);
  const required = ["league","player","market","line","side"];
  if (required.some(key=>columns.filter(value=>value===key).length!==1) ||
      new Set(columns.filter(Boolean)).size!==columns.filter(Boolean).length) {
    throw new Error("Use unique CSV columns League, Player, Market, Line, and Side.");
  }
  const offers = new Map();
  let skipped = 0;
  for (const row of rows) {
    if (!row.some(value=>clean(value))) continue;
    const get = key => clean(row[columns.indexOf(key)]);
    const league = prizePicksLeague(get("league"));
    const player = get("player"), market = get("market"), threshold = get("line");
    const line = Number(threshold), side = get("side").toUpperCase();
    if (!league || !player || player.length>120 || !market || market.length>120 || !threshold ||
        !Number.isFinite(line) || !["MORE","LESS"].includes(side)) {
      skipped++;
      continue;
    }
    const offer = {league,player,market,line,side,tier:get("tier").slice(0,40),period:get("period").slice(0,60),
      eventStart:get("eventstart").slice(0,60),observedAt:get("observedat").slice(0,60)};
    offers.set(JSON.stringify(offer),offer);
  }
  return {offers:[...offers.values()],skipped};
}

function mountPropTable(root,kind) {
  const league = root.querySelector("select");
  const search = root.querySelector('input[type="search"]');
  const status = root.querySelector('[role="status"]');
  const table = root.querySelector("table");
  const body = table.tBodies[0];
  const [previous,next] = root.querySelectorAll("button");
  let offers = [], skipped = 0, page = 0;
  const time = value => /T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value) && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleString() : "Unknown";
  function render() {
    const query = search.value.trim().toLowerCase();
    const matching = offers.filter(row=>(league.value==="all" || row.league===league.value) &&
      [row.player,row.market].some(value=>value.toLowerCase().includes(query)));
    const first = page*PAGE_SIZE;
    const visible = matching.slice(first,first+PAGE_SIZE);
    body.replaceChildren();
    for (const item of visible) {
      const row = body.insertRow();
      for (const value of [leagueLabel(item.league),item.player,item.market,item.side,item.line,
          item.tier || "—",item.period || "—",time(item.eventStart),time(item.observedAt)]) {
        row.insertCell().textContent = value;
      }
    }
    table.hidden = !visible.length;
    previous.hidden = next.hidden = matching.length<=PAGE_SIZE;
    previous.disabled = first===0;
    next.disabled = first+PAGE_SIZE>=matching.length;
    status.textContent = matching.length ? `Showing ${first+1}–${first+visible.length} of ${matching.length} ${kind} sides.` :
      `No matching ${kind} sides.`;
    if (skipped) status.textContent += ` Skipped ${skipped} invalid rows.`;
  }
  function resetPage() {page=0;render();}
  league.addEventListener("change",resetPage);
  search.addEventListener("input",resetPage);
  previous.addEventListener("click",()=>{page--;render();});
  next.addEventListener("click",()=>{page++;render();});
  return (rows,invalid=0,message="") => {
    offers = rows;
    skipped = invalid;
    fillLeagueMenu(league,offers);
    resetPage();
    if (message) status.textContent = message + (offers.length ? " "+status.textContent : "");
  };
}

export function mountImportedPropBoard(root) {
  const file = root.querySelector('input[type="file"]');
  const update = mountPropTable(root,"imported");
  file.addEventListener("change",async ()=>{
    const chosen = file.files[0];
    if (!chosen) return;
    try {
      if (chosen.size>MAX_FILE_SIZE) throw new Error("Choose a CSV under 2 MB.");
      const csv = await chosen.text();
      if (file.files[0]!==chosen) return;
      const {offers,skipped} = readPropBoardCSV(csv);
      update(offers,skipped);
    } catch (error) {
      if (file.files[0]!==chosen) return;
      update([],0,error.message);
    }
  });
}

export function mountAutomaticPropBoard(root,{load}) {
  const update = mountPropTable(root,"research");
  const messages = {
    not_connected:"Waiting for an authorized all-sports feed.",
    waiting:"Waiting for the first scheduled snapshot.",
    stale:"The feed has no fresh upcoming offers.",
    empty:"The latest snapshot has no usable upcoming offers.",
    unavailable:"The latest feed check failed."
  };
  let pending = false, fingerprint = null;
  async function refresh() {
    if (!root.open || root.ownerDocument.hidden || pending) return;
    pending = true;
    try {
      const result = await load();
      const next = JSON.stringify(result);
      if (next===fingerprint) return;
      fingerprint = next;
      const message = result.status==="current" ? "Snapshot checked "+new Date(result.checkedAt).toLocaleString()+"." :
        messages[result.status] ?? messages.unavailable;
      update(result.status==="current" ? result.offers : [],result.skipped ?? 0,message);
    } catch {
      fingerprint = null;
      update([],0,messages.unavailable);
    } finally {pending=false;}
  }
  root.addEventListener("toggle",refresh);
  root.ownerDocument.addEventListener("visibilitychange",refresh);
  setInterval(refresh,60_000);
  refresh();
}
