// Report what the cached feed can support. No requests or changes to eligibility.
const NBA = "NBA";
const knownSports = [NBA,"NFL","NHL","WNBA","CFB","SOCCER","TENNIS","CS2","LOL"];
const labels = {CFB:"College football",SOCCER:"Soccer",TENNIS:"Tennis",LOL:"League of Legends"};
const ageLimit = 30*60000;
const normalized = value => typeof value === "string" ? value.trim() : "";
const date = value => typeof value === "string" && value ? Date.parse(value) : NaN;

function snapshotState(board) {
 if (!board || board.connected === false || !Array.isArray(board.lines) || board.readFailed) return "unavailable";
 if (board.scheduled) return "waiting";
 if (board.savedBoard) return "saved";
 return "current";
}

export function summarizeSportCoverage(board,{now=Date.now(),decide,hold}={}) {
 const state=snapshotState(board);
 const scope=normalized(board?.scope).toLowerCase()==="nba" ? "nba" : "shared";
 const partial=Boolean(board?.partial || ["page_limit","partial"].includes(board?.scanStatus));
 const groups=new Map(knownSports.map(sport=>[sport,new Map()]));
 let expiresAt=Infinity;
 for (const line of Array.isArray(board?.lines) ? board.lines : []) {
  if (!line || typeof line!=="object") continue;
  const sport=normalized(line.league).toUpperCase();
  const id=normalized(line.id);
  if (!sport || !id || !Number.isFinite(line.line)) continue;
  if (scope==="nba" && sport!==NBA) continue;
  if (!groups.has(sport)) groups.set(sport,new Map());
  const group=groups.get(sport);
  const key=JSON.stringify([id,line.line,line.observedAt]);
  if (!group.has(key)) group.set(key,{line,sides:new Map()});
  for (const raw of Array.isArray(line.sides) ? line.sides : []) {
   const side=normalized(raw?.side).toLowerCase();
   const tier=normalized(raw?.tier).toLowerCase();
   if (["more","less"].includes(side)) group.get(key).sides.set(JSON.stringify([side,tier]),{side,tier});
  }
 }
 const sports=[];
 for (const [sport,offers] of groups) {
  const row={sport,coverage:"missing",offers:offers.size,checkedOffers:0,checkedSides:0,clearedSides:0,reasons:[]};
  sports.push(row);
  if (scope==="nba" && sport!==NBA) {row.coverage="outside_scope";continue;}
  if (state!=="current") {row.coverage=state;continue;}
  if (!offers.size) continue;
  row.coverage=sport===NBA ? "evaluated" : "research_only";
  const counts=new Map();
  const bump=(code,n=1)=>counts.set(code,(counts.get(code)??0)+n);
  for (const {line,sides} of offers.values()) {
   if (!sides.size) {bump("side_unavailable");continue;}
   const start=date(line.eventStart), observed=date(line.observedAt);
   if (!Number.isFinite(start)) {bump("game_time_unverified",sides.size);continue;}
   if (start<=now) {bump("game_started",sides.size);continue;}
   if (!(observed<=now)) {bump("observation_unverified",sides.size);continue;}
   if (now-observed>=ageLimit) {bump("offer_stale",sides.size);continue;}
   expiresAt=Math.min(expiresAt,start,observed+ageLimit);
   if (sport!==NBA) {bump("not_evaluated",sides.size);continue;}
   row.checkedOffers++;
   for (const side of sides.values()) {
    const pick={...line,...side};
    row.checkedSides++;
    const verdict=decide?.(pick,board,now);
    if (hold?.(pick)) {bump("availability_hold");continue;}
    if (verdict?.status==="eligible" && Number.isFinite(verdict.expiresAt) && verdict.expiresAt>now) {
     row.clearedSides++;
     expiresAt=Math.min(expiresAt,verdict.expiresAt);
    } else {
     bump(verdict?.status==="eligible" ? "assessment_expired" : normalized(verdict?.reason) || "assessment_unavailable");
    }
   }
  }
  row.reasons=[...counts].toSorted(([a,ac],[b,bc])=>bc-ac || a.localeCompare(b)).map(([code,count])=>({code,count}));
 }
 return {state,scope,partial,sports,expiresAt};
}

const reasonLabels = {
 game_time_unverified:"Game time unverified",
 game_started:"Game already started",
 observation_unverified:"Offer timestamp unverified",
 offer_stale:"Offer older than 30 minutes",
 side_unavailable:"No readable side",
 not_evaluated:"No validated automatic checks for this sport",
 assessment_unavailable:"Exact offer assessment missing",
 assessment_expired:"Assessment expired",
 availability_hold:"Player held by availability check"
};

const valueLabels = {
 missing:"No rows in this snapshot",
 outside_scope:"Outside this NBA-only snapshot",
 unavailable:"Feed unavailable",
 waiting:"Waiting for a live snapshot",
 saved:"Saved lines only",
 research_only:"Research only",
 evaluated:"NBA checks"
};

export function renderSportCoverage(container,board,{now,decide,hold,labelReason}={}) {
 const report=summarizeSportCoverage(board,{now,decide,hold});
 const doc=container.ownerDocument;
 const intro=doc.createElement("p");
 intro.className="sub";
 intro.textContent=[
  report.scope==="nba" ? "NBA-only snapshot." : "PrizePicks snapshot, not the entire board.",
  report.partial ? "Feed is partial." : "",
  report.state==="current" ? "" : valueLabels[report.state]+".",
  "Missing rows do not mean no games or props. Clears are checks passed, not a profit claim."
 ].filter(Boolean).join(" ");
 const wrap=doc.createElement("div");
 wrap.className="tablewrap";
 const table=doc.createElement("table");
 const head=table.createTHead().insertRow();
 for (const text of ["Sport","Received offers","Checked offers / sides","Cleared sides","Coverage / blockers"]) {
  const th=doc.createElement("th");
  th.scope="col";
  th.textContent=text;
  head.append(th);
 }
 const body=table.createTBody();
 for (const data of report.sports) {
  const row=body.insertRow();
  const th=doc.createElement("th");
  th.scope="row";
  th.textContent=labels[data.sport]??data.sport;
  row.append(th);
  const why=data.reasons.slice(0,3).map(({code,count})=>
   (Object.hasOwn(reasonLabels,code) ? reasonLabels[code] : labelReason?.(code) || "Reason unavailable")+" ("+count+")");
  const live=data.coverage==="evaluated";
  for (const value of [data.offers,live ? data.checkedOffers+" / "+data.checkedSides : "—",
    live ? data.clearedSides : "—",[valueLabels[data.coverage],...why].join(" · ")]) {
   row.insertCell().textContent=value;
  }
 }
 wrap.append(table);
 container.replaceChildren(intro,wrap);
 return report;
}
