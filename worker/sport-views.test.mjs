import test from "node:test";
import assert from "node:assert/strict";
import {publishPicks} from "./prop-research-feed.js";
import {retainedPairs} from "./sport-views.js";
import {renderSportViews} from "../prop-panels.js";
const now=Date.parse("2026-12-17T21:00:00Z"),iso=n=>new Date(now+n).toISOString();
const offer=(league,id,extra={})=>({
  league,sport:{NBA:"basketball_nba",NFL:"football_nfl",NHL:"icehockey_nhl",CBB:"basketball_ncaab"}[league],
  eventId:"g"+league,eventStart:iso(7200000),observedAt:iso(-60000),player:league+" Player "+id,playerId:id,
  market:{NHL:"Shots on Goal",NFL:"Passing Yards"}[league]??"Points",period:"Full game",line:15.5,
  side:"MORE",tier:"standard",books:3,quoteExpiry:now+1740000,
  quotes:["fanduel","draftkings","betmgm"].map(book=>({book,more:.55,over:-135,under:115,at:iso(-60000)})),
  consensus:{n:3,probability:league==="NHL"?.6:.54,agree:3,spread:0},reference:.54,blockers:["history_unverified"],...extra});
const publish=(offers,status="current")=>publishPicks({status,checkedAt:iso(0),offers},now);
const nba=offer("NBA","a"),nfl=offer("NFL","b"),nhl=offer("NHL","c");

test("deep NHL market can occupy every overall slot while NBA and NFL have independent Top 10s",t=>{
  const fetch=t.mock.method(globalThis,"fetch",()=>{throw Error("No provider calls");});
  const rows=[...Array.from({length:14},(_,i)=>offer("NHL","h"+i)),...Array.from({length:11},(_,i)=>offer("NBA","a"+i)),nfl,
    offer("CBB","empty",{quotes:[],books:0,consensus:null}),offer("NBA","goblin",{tier:"goblin"}),offer("NFL","demon",{tier:"demon"})];
  const before=structuredClone(rows),board=publish(rows);
  assert.deepEqual(board.topTen.map(r=>r.playerId),rows.slice(0,10).map(r=>r.playerId));
  assert.ok(board.topTen.every(r=>r.league==="NHL"));
  assert.deepEqual(Object.fromEntries(board.topTenBySport.map(g=>[g.league,g.rows.length])),{NHL:10,NBA:10,NFL:1,CBB:0});
  assert.equal(board.topTenByTier.goblin.length,1);assert.equal(board.topTenByTier.demon.length,1);
  assert.ok(board.topTenBySport.every(g=>g.rows.every(r=>r.tier==="standard"&&r.league===g.league&&r.quotes.length===r.consensus.n)));
  assert.deepEqual(rows,before);assert.equal(fetch.mock.callCount(),0);
});
test("held players across markets, expired and future quotes, conflicting aliases and shared platforms cannot fill sport slots",()=>{
  const all=[nba,offer("NBA","held",{blockers:["availability_hold"]}),offer("NBA","held",{line:16.5}),
    offer("NBA","stale",{quotes:nba.quotes.map(q=>({...q,at:iso(-1800000)}))}),
    offer("NBA","future",{quotes:nba.quotes.map(q=>({...q,at:iso(1000)}))}),
    offer("NBA","dup",{quotes:nba.quotes.map((q,i)=>({...q,book:["unibet","betparx","ballybet"][i]}))}),
    offer("NBA","conflict",{quotes:[...nba.quotes,{...nba.quotes[0],book:"fanduelus",over:-180}]}),
    offer("NBA","started",{eventStart:iso(-10)}),offer("NBA","old-observation",{observedAt:iso(-1800000)}),
    offer("NBA","expired",{quoteExpiry:now}),offer("NBA","other-day",{eventStart:iso(86400000)}),
    offer("NBA","a",{side:"LESS",consensus:{...nba.consensus,probability:.46}})];
  assert.deepEqual(publish(all).topTenBySport[0].rows.map(r=>r.playerId),["a"]);
  assert.deepEqual(publish(all,"stale").topTenBySport,[]);
  assert.deepEqual(publish(all,"stale").confidenceView.rows,[]);
});
test("exact prices and independent alternates remain separate and stale alternate prices disappear",()=>{
  const extra=[{...nba.quotes[0],line:16.5,book:"fanduelus"},{...nba.quotes[0],line:15.5,book:"bovada"},
    {...nba.quotes[0],line:17.5,book:"bovada",at:iso(-1800000)},{...nba.quotes[0],line:16.5,book:"unibet"},
    {...nba.quotes[0],line:16.5,book:"ballybet"},{...nba.quotes[0],line:14.5,book:"betrivers"}];
  const row=publish([{...nba,otherLines:extra}]).topTenBySport[0].rows[0];
  assert.equal(row.consensus.n,3);assert.equal(row.consensus.probability,.54);
  assert.equal(row.otherLines.length,2);assert.ok(row.otherLines.every(q=>q.line!==row.line));
  const single={...nba,quotes:[nba.quotes[0]],consensus:{...nba.consensus,n:1},books:1};
  assert.equal(retainedPairs(single,now).length,1);
});
test("confidence view keeps original probability, favors better supported evidence, and never promotes verification",()=>{
  const stronger={...nba,history:{games:12,hits:8},confirmedUntil:now+120000,blockers:["insufficient_games"]};
  const opposing={...nhl,blockers:["history_opposes"],modelGap:.25,consensus:{...nhl.consensus,probability:.56}};
  const board=publish([stronger,opposing]);
  assert.equal(board.topTen[0].league,"NBA");
  assert.equal(board.confidenceView.mode,"research_only");
  assert.equal(board.confidenceView.rows[0].league,"NBA");
  assert.equal(board.confidenceView.rows[0].consensus.probability,.54);
  assert.equal(board.confidenceView.rows[0].verified,false);
});
function dom(){
  const node=tagName=>({tagName,children:[],value:"",textContent:"",append(...v){this.children.push(...v);},
    replaceChildren(){this.children=[];this.textContent="";},insertBefore(child,at){this.children.splice(this.children.indexOf(at),0,child);}});
  const panel=node("DIV");panel.id="dailyStandardPanel";
  const overall=node("OL");overall.id="probabilityTopTen";panel.append(overall);
  const find=(n,id)=>n.id===id?n:n.children.map(c=>find(c,id)).find(Boolean);
  return {createElement:tag=>node(tag.toUpperCase()),getElementById:id=>find(panel,id)};
}
test("selector keeps selected league across polls, labels confidence as research, and clears expired prices",t=>{
  t.mock.method(Date,"now",()=>now);
  const d=dom(),board=publish([nba,nfl,nhl]);
  assert.ok(renderSportViews(d,board,now,true)>now);
  const select=d.getElementById("sportTopTenChoice"),list=d.getElementById("sportTopTenList"),status=d.getElementById("sportTopTenStatus");
  assert.equal(select.value,"sport:NBA");
  select.value="sport:NFL";select.onchange();
  assert.match(JSON.stringify(list),/NFL Player/);assert.doesNotMatch(JSON.stringify(list),/NHL Player/);
  renderSportViews(d,board,now,true);assert.equal(select.value,"sport:NFL");
  select.value="confidence";select.onchange();assert.match(status.textContent,/not proven more accurate/);
  assert.ok(list.children.length>0);
  renderSportViews(d,board,now+1800000,true);assert.equal(list.children.length,0);
  assert.match(status.textContent,/Waiting for fresh/);
  renderSportViews(d,board,now,false);assert.equal(list.children.length,0);
});

test("two-book NBA outranks a weaker deep hockey board and tomorrow stays separate",()=>{
  const strong={...nba,quotes:nba.quotes.slice(0,2),books:2,consensus:{n:2,agree:2,probability:.63,spread:.01}};
  const board=publish([...Array.from({length:12},(_,i)=>offer("NHL","h"+i)),strong,{...nfl,eventStart:iso(86400000)}]);
  assert.equal(board.topTen[0].league,"NBA");
  assert.deepEqual(board.upcoming,[{league:"NFL",count:1,start:iso(86400000)}]);
  assert.ok(!board.sports.includes("NFL"));
});
