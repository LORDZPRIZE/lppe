import test from "node:test";
import assert from "node:assert/strict";
import {priceIndex,consensus,confirmed,historyCheck,evaluate} from "./sport-checks.js";
import {publishPicks} from "./prop-research-feed.js";
import {parseSport} from "./free-board.js";
import {freeBoardDue,injuryDue} from "./lppe-api.js";
import {availabilityHold,buildLineups} from "../fanduel-optimizer.js";
import {renderVerified} from "../verified-picks.js";

const now=Date.parse("2026-12-12T17:00Z"),iso=t=>new Date(now+t).toISOString();
const line={id:"42",league:"NHL",eventId:"game",eventStart:iso(3600000),player:"A Player",market:"Shots on goal",period:"Full game",
  line:2.5,sides:[{side:"more",tier:"standard"}],observedAt:iso(-10000)};
const quotes=["fanduel","draftkings"].flatMap(bookmakerKey=>["MORE","LESS"].map(side=>({
  ...line,bookmakerKey,side,americanOdds:side==="MORE"?-180:155,updatedAt:iso(-30000)})));
const price=consensus(line,priceIndex(quotes,now),now);
const injuries={status:"ok",observedAt:iso(-1000),records:[]};
const rosterLine={...line,playerId:"p1"};
const roster={games:[{event_id:"game",teams:[{team_abbr:"ABC",updated_at:iso(-10000),status:"confirmed",
  players:[{player_id:"p1",player_name:"A Player",role:"active",status:"confirmed"}]}]}]};
const log={player_name:"A Player",sport_key:"hockey_nhl",games:Array.from({length:11},(_,i)=>({
  event_id:String(i),team_abbr:"ABC",commence_time:iso((i-9)*86400000),season_type:"regular",status:"final",stats:{shots_on_goal:i<3?1:4}}))};
test("NHL exact independent prices plus confirmed roster and prior results",()=>{
  assert.equal(price.prices.length,2);
  const availability=confirmed(rosterLine,roster,injuries,now);
  const history=historyCheck(line,log,"hockey_nhl",now,"ABC");
  assert.equal(history.games,9);
  assert.equal(history.windows,4);
  assert.equal(history.hits,6);
  assert.ok(evaluate(line,price,availability,history,now).score>.6);
  assert.equal(confirmed(line,null,injuries,now).reason,"availability_unverified");
  assert.equal(confirmed(line,roster,{...injuries,records:[{athlete:line.player,statusCategory:"out"}]},now).reason,"availability_hold");
  assert.ok(evaluate(line,price,availability,history,now+1800000).blockers.includes("evidence_expired"));
});
test("mismatched, stale, duplicate, synthetic and one-sided prices cannot qualify",()=>{
  for(const change of [{eventId:"bad"},{line:3.5},{period:"Map 1"},{updatedAt:iso(-1800000)},{bookmakerKey:"prizepicks"}]){
    const index=priceIndex(quotes.map(q=>({...q,...change})),now);
    assert.equal(consensus(line,index,now).prices.length,0);
  }
  assert.equal(consensus(line,priceIndex([quotes[0]],now),now).prices.length,0);
  assert.equal(consensus(line,priceIndex([...quotes,...quotes],now),now).prices.length,2);
});
test("best available uses a single exact book only as a lean, excludes holds, caps total and never sends internal ranking",()=>{
  const offer={...line,side:"MORE",tier:"standard",quotes:price.prices.slice(0,1),books:1,reference:.61,
    quoteExpiry:price.until,consensus:{probability:.61,n:1,agree:1,spread:0}};
  const data=publishPicks({status:"current",checkedAt:iso(0),offers:[
    {...offer,quotes:price.prices,books:2,consensus:{...offer.consensus,n:2,agree:2},score:.62,expiresAt:now+30000},
    {...offer,player:"held",blockers:["availability_hold"]},{...offer,player:"expired",quoteExpiry:now},
    ...Array.from({length:15},(_,i)=>({...offer,player:"Player "+i}))]},now);
  assert.equal(data.picks.length,1);
  assert.equal(data.research.length,9);
  assert.ok(data.research.every(x=>x.player.startsWith("Player ")&&!Object.hasOwn(x,"rank")));
  const nodes={},make=()=>({children:[],append(el){this.children.push(el)},replaceChildren(){this.children=[]}});
  const doc={getElementById:id=>nodes[id]??=make(),createElement:make};
  renderVerified(doc,data,now);
  assert.match(nodes.verifiedStatus.textContent,/1 verified · 9 leans/);
  assert.match(nodes.verifiedList.children[1].children[1].textContent,/Availability unconfirmed/);
  renderVerified(doc,data,price.until);
  assert.equal(nodes.verifiedList.children.length,0);
});
test("CS2 map one prices cannot leak into full match lines",()=>{
  const row={sport_key:"esports",tour:"CS2",id:1,commence_time:iso(10000),bookmakers:[{key:"prizepicks",markets:[
    {key:"player_kills",last_update:iso(0),outcomes:[{name:"Over",point:12.5,description:"Example",dfs_odds_type:"standard"}]}]}]};
  const {lines}=parseSport([row],"esports",now);
  assert.equal(lines[0].league,"CS2");
  assert.equal(lines[0].period,"Map 1");
});
test("scheduled free request ceiling includes lineups, odds, histories and retries",()=>{
  for(const date of ["2026-03-08","2026-11-01","2026-12-12"]) {
    const slots=Array.from({length:96},(_,i)=>Date.parse(date)+900000*i);
    assert.equal(slots.filter(injuryDue).length,72);
    assert.ok(8*slots.filter(injuryDue).length+16*(slots.filter(freeBoardDue).length+2)<=976);
  }
});
test("DFS cannot reintroduce a scratched multi-position player by duplicate id",()=>{
  for(const text of ["Healthy scratch","IR - injured","Late scratch (illness)","Will not play"]) assert.ok(availabilityHold(text));
  const rows=Array.from({length:9},(_,i)=>({id:String(i),name:"P"+i,team:"T"+i,positions:["PG","SG","SF","PF","C"],points:40,salary:5000}));
  assert.equal(buildLineups([...rows,{...rows[0],status:"scratched"}],1,1,500).lineups.length,0);
});

test("stale confirmed roster needs fresh independent clearance matching the event, athlete and club",()=>{
  const offer={...line,playerId:"p1"};
  const team=roster.games[0].teams[0];
  const record={athlete:line.player,team:"ABC",athleteId:"p1",eventId:"game",status:"Active",
    statusCategory:"active",sourceUpdatedAt:iso(-5000)};
  function check(change={},role="active") {
    const player={...team.players[0],player_id:"p1",role};
    const stale={...team,updated_at:iso(-1900000),players:[player]};
    return confirmed(offer,{games:[{event_id:"game",teams:[stale]}]},
      {...injuries,records:[{...record,...change}]},now);
  }
  assert.equal(check().until,now+1795000);
  for(const change of [{team:"XYZ"},{eventId:"other"},{athleteId:"p2"},{sourceUpdatedAt:iso(-1800000)}])
    assert.equal(check(change).until,undefined);
  assert.equal(check({},"out").reason,"availability_hold");
});

test("research gives current multi-book clearance priority and shows stale roster details",()=>{
  const base={...line,side:"MORE",tier:"standard",books:2,quoteExpiry:now+50000,reference:.54};
  const data=publishPicks({status:"current",checkedAt:iso(0),offers:[
    {...base,player:"Stale",reference:.67,rosterIssue:"lineup_timestamp_stale"},
    {...base,player:"Current",confirmedUntil:now+10000}]},now);
  assert.deepEqual(data.research.map(o=>o.player),["Current","Stale"]);
  assert.equal(data.picks.length,0);
  const nodes={},make=()=>({children:[],append(el){this.children.push(el)},replaceChildren(){this.children=[]}});
  renderVerified({getElementById:id=>nodes[id]??=make(),createElement:make},data,now);
  assert.match(nodes.verifiedList.children[1].children[1].textContent,/The lineup confirmation has expired/);
});

test("canonical books cannot manufacture independent consensus from aliases",()=>{
  const duplicate=quotes.slice(0,2).map(q=>({...q,bookmakerKey:"fanduelus"}));
  const single=consensus(line,priceIndex([...quotes.slice(0,2),...duplicate],now),now);
  assert.equal(single.prices.length,1);
  const conflict={...duplicate[0],americanOdds:-300};
  assert.equal(consensus(line,priceIndex([...quotes.slice(0,2),...duplicate,conflict],now),now).prices.length,0);
});

test("numeric event IDs clear only exact identities; aliased college holds override clearance",()=>{
  const offer={...line,league:"CBB",eventId:"12",playerId:"espn:1"};
  const active={eventId:12,athlete:offer.player,athleteId:1,conference:true,team:"ABC",
    status:"Available",statusCategory:"available",sourceUpdatedAt:iso(-100)};
  const check=records=>confirmed(offer,null,{...injuries,records},now);
  assert.equal(check([active]).source,"Game report available");
  assert.equal(check([active,{...active,athlete:"Different spelling",status:"Out",statusCategory:"out"}]).reason,"availability_hold");
  assert.equal(check([active,{...active,athlete:"Another player"}]).reason,"player_id_conflict");
  assert.equal(check([{...active,eventId:13}]).until,undefined);
  assert.equal(check([{...active,conference:false}]).until,undefined);
});

test("final complete stat components can extend history without fabricating missing values",()=>{
  const offer={...line,market:"Points",period:"Full game"};
  const games=log.games.slice(0,8).map(g=>({...g,stats:{goals:1,assists:2}}));
  assert.equal(historyCheck(offer,{...log,games},"hockey_nhl",now,"ABC").games,8);
  for(const stats of [{goals:1},{goals:1,assists:null},{goals:-1,assists:2},{goals:1,assists:2,points_nhl:4}]) {
    assert.equal(historyCheck(offer,{...log,games:[...games.slice(0,7),{...games[7],stats}]},"hockey_nhl",now,"ABC").games,7);
  }
  const contradiction={...games[0],commence_time:iso(-15*86400000)};
  assert.equal(historyCheck(offer,{...log,games:[...games,contradiction]},"hockey_nhl",now,"ABC").reason,"conflicting_history");
});

test("canonical league club aliases expand history and do not clear a wrong NFL matchup",()=>{
 const nfl={...line,league:"NFL",sport:"football_nfl",market:"Rushing yards",playerId:"p1",homeName:"Jacksonville Jaguars",awayName:"Tennessee Titans"};
 const active={athlete:nfl.player,athleteId:"p1",eventId:nfl.eventId,team:"JAX",status:"Active",statusCategory:"active",sourceUpdatedAt:iso(-100)};
 assert.equal(confirmed(nfl,null,{...injuries,records:[active]},now).source,"Game report available");
 assert.equal(confirmed(nfl,null,{...injuries,records:[{...active,team:"BUF"}]},now).until,undefined);
 const games=log.games.slice(0,8).map(g=>({...g,team_abbr:"JAC",stats:{rushing_yards:40}}));
 assert.equal(historyCheck(nfl,{...log,player_id:"p1",sport_key:nfl.sport,games},nfl.sport,now,"JAX").games,8);
 const wrong=games.map(g=>({...g,team_abbr:"BUF"}));
 assert.equal(historyCheck(nfl,{...log,player_id:"p1",sport_key:nfl.sport,games:wrong},nfl.sport,now,"JAX").games,0);
 const nba={...line,league:"NBA",team:"BKN",opponent:"NYK",playerId:"p1"};
 const nbaRoster={games:[{event_id:"game",teams:[{...roster.games[0].teams[0],team_abbr:"BRK",
   players:[{...roster.games[0].teams[0].players[0],player_id:"p1"}]}]}]};
 assert.ok(confirmed(nba,nbaRoster,injuries,now).until>now);
});

test("same-event conflicting athlete IDs veto both game reports and confirmed lineups",()=>{
  const offer={...line,playerId:"p1"};
  const active={eventId:"game",athlete:line.player,athleteId:"p1",team:"ABC",
    status:"Active",statusCategory:"active",sourceUpdatedAt:iso(-5000)};
  const conflict={...active,athleteId:"p2"};
  const team=roster.games[0].teams[0];
  const lineup={games:[{event_id:"game",teams:[{...team,players:[{...team.players[0],player_id:"p1"}]}]}]};
  for(const feed of [null,lineup]){
    const check=records=>confirmed(offer,feed,{...injuries,records},now);
    assert.equal(check([active,conflict]).reason,"player_id_conflict");
    assert.equal(check([conflict,active]).reason,"player_id_conflict");
    assert.ok(check([active,{...conflict,eventId:"elsewhere"}]).until>now);
    assert.equal(check([active,{...conflict,status:"Out",statusCategory:"out"}]).reason,"availability_hold");
  }
});

test("exact NBA offensive and defensive splits supply historical rebound windows",()=>{
  const sport="basketball_nba",offer={...line,league:"NBA",sport,playerId:"42",market:"Rebounds"};
  const games=Array.from({length:20},(_,i)=>({...log.games[0],commence_time:iso(-(i+1)*86400000),
    event_id:String(i),stats:{offensive_rebounds:0,defensive_rebounds:4}}));
  const count=rows=>historyCheck(offer,{player_id:42,player_name:line.player,sport_key:sport,games:rows},sport,now).games;
  assert.equal(historyCheck(offer,{player_name:line.player,sport_key:sport,games},sport,now).games,0);
  for(const n of [5,10,15,20])assert.equal(count(games.slice(0,n)),n);
  for(const patch of [{rebounds:3},{offensive_rebounds:null},{defensive_rebounds:-1},{defensive_rebounds:1.5}])
    assert.equal(count([{...games[0],stats:{...games[0].stats,...patch}},...games.slice(1)]),19);
});

test("a competing same-name roster ID cannot clear a player for that game",()=>{
  const offer={...line,playerId:"p1"};
  const team=roster.games[0].teams[0];
  const player={...team.players[0],player_id:"p1"};
  const competing={...player,player_id:"p2"};
  const game=players=>({event_id:"game",teams:[{...team,players}]});
  const check=(games,records=[])=>confirmed(offer,{games},{...injuries,records},now);
  const clearance={eventId:"game",athlete:line.player,athleteId:"p1",team:"ABC",
    status:"Active",statusCategory:"active",sourceUpdatedAt:iso(-5000)};
  for(const players of [[player,competing],[competing,player]]){
    assert.equal(check([game(players)]).reason,"player_id_conflict");
    assert.equal(check([game(players)],[clearance]).reason,"player_id_conflict");
  }
  assert.equal(check([game([player,{...competing,status:"scratched"}])]).reason,"availability_hold");
  assert.ok(check([game([player,{...competing,player_id:null}])]).until>now);
  assert.ok(check([game([player]),{...game([competing]),event_id:"other"}]).until>now);
});

test("a failed roster response cannot confirm players from its embedded games",()=>{
 assert.ok(confirmed(rosterLine,roster,injuries,now).until>now);
 const failed={...roster,failure:"provider_unavailable"};
 assert.equal(confirmed(rosterLine,failed,injuries,now).detail,"lineup_malformed");
 assert.equal(confirmed(rosterLine,{failure:"provider_unavailable"},injuries,now).detail,"lineup_request_failed");
 assert.equal(confirmed(rosterLine,failed,{...injuries,records:[{athlete:line.player,statusCategory:"out"}]},now).reason,"availability_hold");
});


test("explicit roster injury flags override otherwise confirmed same-game participation",()=>{
  const offer={...line,playerId:"p1"};
  const club=roster.games[0].teams[0];
  const player={...club.players[0],player_id:"p1"};
  const check=patch=>confirmed(offer,{games:[{event_id:offer.eventId,commence_time:offer.eventStart,
    teams:[{...club,players:[{...player,...patch}]}]}]},injuries,now);
  assert.ok(check({active:true,is_active:true}).until>now);
  for(const patch of [
    {active:false},{is_active:false},{isActive:"false"},{status_category:"out"},
    {statusCategory:"injured_reserve"},{injury_status:"IR"},{injuryStatus:"Not playing"},
    {roster_status:"not dressing"},{status:"not_active"},{role:"not in lineup"}
  ]) {
    const result=check(patch);
    assert.equal(result.reason,"availability_hold",JSON.stringify(patch));
    assert.equal(result.until,undefined);
  }
});

test("a competing athlete ID cannot turn name-only quotes into a two-book exact market",()=>{
  const projection={...line,playerId:"athlete-1"};
  const pair=(book,moreId,lessId,at=iso(-1000))=>["MORE","LESS"].map(side=>({
    ...projection,bookmakerKey:book,side,playerId:side==="MORE"?moreId:lessId,
    updatedAt:at,americanOdds:side==="MORE"?-180:155
  }));
  const ambiguous=pair("draftkings");
  const partial=pair("fanduel","athlete-1");
  const competing=pair("fanatics","athlete-2","athlete-2");
  const calculate=(rows,at=now)=>consensus(projection,priceIndex(rows,now),at);
  assert.deepEqual(calculate([...ambiguous,...partial,...competing]),{prices:[],reason:"player_id_conflict"});
  const exact=pair("fanduel","athlete-1","athlete-1");
  assert.deepEqual(calculate([...ambiguous,...exact,...competing]).prices.map(p=>p.book),["fanduel"]);
  assert.equal(calculate([...ambiguous,...partial]).prices.length,2);
  const expiringRival=pair("fanatics","athlete-2","athlete-2",iso(-1799999));
  assert.equal(calculate([...ambiguous,...partial,...expiringRival],now+1).prices.length,2);
});

test("fresh team lineup cannot refresh an older or future explicit athlete declaration",()=>{
 const input=stamp=>({games:[{...roster.games[0],teams:[{...roster.games[0].teams[0],
   players:[{...roster.games[0].teams[0].players[0],updated_at:stamp}]}]}]});
 for(const stamp of [iso(-1800000),iso(1000),"2026-12-12T16:59:00"])
   assert.equal(confirmed(rosterLine,input(stamp),injuries,now).reason,"availability_unverified");
 assert.equal(confirmed(rosterLine,input(iso(-120000)),injuries,now).until,now+1680000);
 assert.equal(confirmed(rosterLine,roster,injuries,now).until,now+1790000);
});

test("an exact duplicate cannot turn a home game into an away game based on row order",()=>{
  const offer={...line,playerId:"p1"};
  const games=log.games.slice(0,9).map((g,i)=>({...g,is_home:i%2===0}));
  const first=games[0],opposite={...first,is_home:!first.is_home};
  for(const rows of [[...games,opposite],[opposite,...games]]){
    assert.equal(historyCheck(offer,{...log,player_id:"p1",games:rows},"hockey_nhl",now,"ABC").reason,"conflicting_history");
  }
  const missing={...first,is_home:undefined};
  const check=games=>historyCheck(offer,{...log,player_id:"p1",games},"hockey_nhl",now,"ABC");
  assert.deepEqual(check([missing,...games]).research,check([...games,missing]).research);
  assert.deepEqual(check([...games,missing]).research,check(games).research);
});

test("a newer anonymous quote does not erase a still-fresh competing athlete identity",()=>{
  const projection={...line,playerId:"athlete-1"};
  const pair=(book,id,at)=>["MORE","LESS"].map(side=>({...projection,bookmakerKey:book,side,
    playerId:id,updatedAt:at,americanOdds:side==="MORE"?-180:155}));
  const rival=pair("fanduel","athlete-2",iso(-1799000));
  const anonymous=pair("fanduel",undefined,iso(-1000));
  const other=pair("draftkings",undefined,iso(-1000));
  for(const rows of [[...rival,...anonymous,...other],[...anonymous,...other,...rival]]){
    const index=priceIndex(rows,now);
    assert.deepEqual(consensus(projection,index,now),{prices:[],reason:"player_id_conflict"});
    assert.equal(consensus(projection,index,now+1000).prices.length,2);
  }
  const exact=pair("fanduel","athlete-1",iso(-1000));
  assert.deepEqual(consensus(projection,priceIndex([...rival,...exact,...other],now),now).prices.map(p=>p.book),["fanduel"]);
  // A name-only offer cannot choose between the still-fresh same-name IDs.
  assert.deepEqual(consensus({...projection,playerId:null},priceIndex([...rival,...exact,...other],now),now),{prices:[],reason:"player_id_conflict"});
});

test("fresh competing IDs at another threshold or market still make anonymous same-event quotes ambiguous",()=>{
  const projection={...line,playerId:"athlete-1"};
  const pair=(book,id,extra={})=>["MORE","LESS"].map(side=>({...projection,bookmakerKey:book,side,
    playerId:id,updatedAt:iso(-1000),americanOdds:side==="MORE"?-180:155,...extra}));
  const anonymous=[...pair("fanduel",undefined),...pair("draftkings",undefined)];
  for(const extra of [{line:3.5},{market:"Goals",line:.5}]){
    const rival=pair("fanatics","athlete-2",extra);
    assert.deepEqual(consensus(projection,priceIndex([...anonymous,...rival],now),now),{prices:[],reason:"player_id_conflict"});
    const exact=pair("fanduel","athlete-1");
    assert.deepEqual(consensus(projection,priceIndex([...exact,...anonymous.slice(2),...rival],now),now).prices.map(p=>p.book),["fanduel"]);
  }
  for(const extra of [{eventId:"other"},{eventStart:iso(7200000)},{player:"Different Player"}]){
    assert.equal(consensus(projection,priceIndex([...anonymous,...pair("fanatics","athlete-2",extra)],now),now).prices.length,2);
  }
});

test("college current-game clearance must match a club in the advertised pair",()=>{
  for(const league of ["CFB","CBB","WCBB"]){
    const offer={...line,league,eventId:"12",playerId:"espn:1",
      homeName:"Example State",awayName:"Example University"};
    const active={eventId:12,athlete:offer.player,athleteId:1,conference:true,
      team:"Example State",status:"Available",statusCategory:"available",sourceUpdatedAt:iso(-100)};
    const check=(r,o=offer)=>confirmed(o,null,{...injuries,records:[r]},now);
    assert.equal(check(active).source,"Game report available");
    assert.equal(check({...active,team:"Unrelated College"}).until,undefined);
    assert.equal(check({...active,team:"EXS"}).until,undefined);
    assert.equal(check(active,{...offer,awayName:""}).until,undefined);
    assert.equal(check(active,{...offer,awayName:offer.homeName}).until,undefined);
  }
});
