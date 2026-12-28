import test from "node:test";
import assert from "node:assert/strict";
import {confirmed,historyCheck} from "./sport-checks.js";
import {enrich} from "./history-cache.js";

const now=Date.parse("2026-12-22T15:00:00Z"),iso=n=>new Date(now+n).toISOString();
const line={league:"NBA",sport:"basketball_nba",player:"Test Player",playerId:"42",eventId:"123",team:"BOS",opponent:"MIA",
  homeName:"Boston Celtics",awayName:"Miami Heat",eventStart:iso(7200000),market:"Points",period:"Full game",
  line:2.5,id:"offer",sides:[{side:"more",tier:"standard"}]};
const declaration={athlete:"Test Player",athleteId:"42",team:"BOS",status:"Available",statusCategory:"available",
  official:{status:"Available",game:line.eventStart,at:iso(-10000)}};

test("consistent repeated official NBA clearance preserves the newest genuine source time",()=>{
  const newer={...declaration,team:"Boston Celtics",official:{...declaration.official,at:iso(-5000)}};
  const check=records=>confirmed(line,null,{status:"ok",observedAt:iso(-1000),records},now);
  assert.equal(check([declaration,newer]).until,now+1795000);
  assert.equal(check([declaration,{...newer,official:{...newer.official,at:iso(1000)}}]).until,now+1790000);
  for(const patch of [{team:"MIA"},{athleteId:"43"},{athlete:"Someone Else"},{statusCategory:"questionable"},
    {official:{...newer.official,status:"Questionable"}}]){
    assert.equal(check([declaration,{...newer,...patch}]).until,undefined);
  }
  // Neither silence nor two stale rows can grant clearance.
  assert.equal(check([]).until,undefined);
  const stale={...declaration,official:{...declaration.official,at:iso(-1900000)}};
  assert.equal(check([stale,stale]).until,undefined);
});

test("canonicalized numeric and string cache IDs prefer valid nonempty history over empty cooldown",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const games=Array.from({length:20},(_,i)=>({event_id:"past"+i,commence_time:iso(-(i+1)*86400000),
    team_abbr:"BOS",status:"final",season_type:"regular",stats:{points:4}}));
  const log={sport_key:line.sport,player_name:line.player,player_id:42,games};
  const full={time:now-120000,log};
  const empty={time:now-60000,log:{...log,games:[]}};
  const numericKey=JSON.stringify([line.sport,123,42,"testplayer"]);
  const stringKey=JSON.stringify([line.sport,"123","42","testplayer"]);
  for(const entries of [[[numericKey,full],[stringKey,empty]],[[stringKey,empty],[numericKey,full]]]){
    const offer={books:2,blockers:["history_unverified"]};
    const result=await enrich([{line,sport:line.sport,offer,price:{score:.63,spread:.02,until:now+600000,
      prices:[{more:.63},{more:.63}]},availability:{until:now+600000,club:"BOS"}}],
      {get:async()=>entries,put:async()=>{}},()=>assert.fail("extra provider lookup"),now,0);
    assert.equal(result.calls,0);
    assert.equal(offer.history.games,20);
    assert.deepEqual(offer.history.rates.map(x=>x.n),[5,10,15,20]);
  }
});


test("identical exact-athlete lineup duplicates do not hide current participation",()=>{
  const current={team_abbr:"BOS",status:"confirmed",updated_at:iso(-5000),
    players:[{player_id:"42",player_name:line.player,status:"confirmed",role:"starter"}]};
  const roster=(...teams)=>({games:[{event_id:line.eventId,commence_time:line.eventStart,teams}]});
  const injuries={status:"ok",observedAt:iso(-1000),records:[]};
  const check=(...teams)=>confirmed(line,roster(...teams),injuries,now);
  assert.equal(check(current,{...current,players:[{...current.players[0],player_id:42}]}).until,now+1795000);
  for(const change of [{team_abbr:"MIA"},{status:"expected"},{updated_at:iso(-4000)},
    {players:[{...current.players[0],role:"bench"}]},
    {players:[{...current.players[0],player_id:"43"}]}]){
    const result=check(current,current,{...current,...change});
    assert.equal(result.until,undefined);
  }
  assert.equal(check(current,{...current,players:[{...current.players[0],role:"out"}]}).reason,"availability_hold");
  assert.equal(check({...current,updated_at:iso(-1800001)},{...current,updated_at:iso(-1800001)}).until,undefined);
  assert.equal(confirmed(line,roster(current,current),{...injuries,status:"error"},now).until,undefined);
});

test("name-only cache rows cannot shadow exact player research across events or canonical IDs",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const candidate={...line,line:2,league:"NBA",sides:[{side:"less",tier:"standard"}]};
  const games=Array.from({length:20},(_,i)=>({event_id:"prior"+i,commence_time:iso(-(i+1)*86400000),
    team_abbr:"BOS",status:"final",season_type:"regular",stats:{points:i%3===0?2:4}}));
  const exact={time:now-120000,log:{sport_key:line.sport,player_name:line.player,player_id:42,games}};
  const partial={time:now-60000,log:{sport_key:line.sport,player_name:line.player,games:games.slice(0,2)}};
  const currentKey=JSON.stringify([line.sport,"123","42","testplayer"]);
  for(const oldKey of [JSON.stringify([line.sport,123,42,"testplayer"]),JSON.stringify([line.sport,"other","42","testplayer"])]){
    for(const rows of [[[oldKey,exact],[currentKey,partial]],[[currentKey,partial],[oldKey,exact]]]){
      const offer={books:2,blockers:["history_unverified"]};
      const result=await enrich([{line:candidate,sport:line.sport,offer,price:{score:.38,spread:.02,until:now+600000,
        prices:[{more:.62},{more:.62}]},availability:{reason:"availability_unverified"}}],
        {get:async()=>rows,put:async()=>{}},()=>assert.fail("unexpected history call"),now,0);
      assert.equal(result.calls,0);
      assert.equal(offer.history?.games,20);
      assert.deepEqual(offer.history.rates.map(w=>w.n),[5,10,15,20]);
      assert.equal(offer.history.rates.at(-1).pushes,7);
      assert.ok(offer.blockers.includes("push_possible"));
      assert.equal(offer.score,undefined);
    }
  }
});

test("a targeted reserved history slot can repair an old short exact sample without expanding the request limit",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const games=Array.from({length:20},(_,i)=>({event_id:"past"+i,commence_time:iso(-(i+1)*86400000),
    team_abbr:"BOS",status:"final",season_type:"regular",stats:{points:4}}));
  const log={sport_key:line.sport,player_name:line.player,player_id:"42",games};
  const id=JSON.stringify([line.sport,line.eventId,line.playerId,"testplayer"]);
  const short={time:now-1800001,log:{...log,games:games.slice(0,5)}};
  const candidate=(l=line,score=.63)=>({line:l,sport:l.sport,offer:{books:2,blockers:["history_unverified"]},
    price:{score,spread:.01,until:now+600000,prices:[{more:.63},{more:.63}]},
    availability:{reason:"availability_unverified",club:"BOS"}});
  let rows=[[id,short]],actual=0;
  const kv={get:async()=>rows,put:async(k,value)=>{assert.equal(k,"free-history/v1");rows=JSON.parse(value);}};
  const fetch=async()=>{actual++;return log;};
  for(const [limit,options] of [[0,{retryShort:true}],[1,{}]]){
    const c=candidate();
    const result=await enrich([c],kv,fetch,now,limit,options);
    assert.equal(result.calls,0);assert.equal(c.offer.history.games,5);
  }
  const first=candidate(),second=candidate({...line,id:"other-market",line:3.5});
  const result=await enrich([first,second],kv,fetch,now,1,{retryShort:true});
  assert.equal(result.calls,1);assert.equal(actual,1);
  assert.deepEqual(first.offer.history.rates.map(w=>w.n),[5,10,15,20]);
  assert.equal(second.offer.history.games,20);
  assert.equal(first.offer.score,undefined);
  assert.equal(rows.find(([key])=>key===id)[1].time,now);
});

test("short exact retries retain the old sample and time on non-improvement and cool down the athlete across events",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const log={sport_key:line.sport,player_name:line.player,player_id:"42",games:Array.from({length:5},(_,i)=>({
    event_id:"prior"+i,commence_time:iso(-(i+1)*86400000),team_abbr:"BOS",status:"final",season_type:"regular",stats:{points:4}}))};
  const id=JSON.stringify([line.sport,line.eventId,line.playerId,"testplayer"]);
  const before={time:now-1800001,log};
  const make=l=>({line:l,sport:l.sport,offer:{books:2,blockers:["history_unverified"]},
    price:{score:.63,spread:.01,until:now+600000,prices:[{more:.63},{more:.63}]},availability:{reason:"availability_unverified",club:"BOS"}});
  for(const reply of [log,{...log,player_id:undefined},{...log,games:[]}]){
    let rows=[[id,before]],actual=0;
    const kv={get:async()=>rows,put:async(k,value)=>{rows=JSON.parse(value);}};
    const c=make(line),other=make({...line,eventId:"next-game"});
    const result=await enrich([c,other],kv,async()=>{actual++;return reply;},now,1,{retryShort:true});
    assert.equal(result.calls,1);assert.equal(actual,1);
    assert.equal(result.misses.history_short_retry_no_gain,1);
    assert.deepEqual(rows.find(([key])=>key===id)[1],before);
    assert.equal(c.offer.history.games,5);
    const retry=await enrich([make({...line,eventId:"new-event"})],kv,()=>assert.fail("repeat lookup during cooldown"),now,1,{retryShort:true});
    assert.equal(retry.calls,0);
  }
});

test("only comparable favored near-start exact short records are eligible for the optional retry",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const log={sport_key:line.sport,player_name:line.player,player_id:"42",games:Array.from({length:5},(_,i)=>({
    event_id:"prior"+i,commence_time:iso(-(i+1)*86400000),team_abbr:"BOS",status:"final",season_type:"regular",stats:{points:4}}))};
  const id=JSON.stringify([line.sport,line.eventId,line.playerId,"testplayer"]);
  const old={time:now-1800001,log};
  for(const [patch,item,books,score] of [
    [{}, {...old,time:now-10000},2,.63],
    [{}, {...old,log:{...log,player_id:undefined}},2,.63],
    [{line:3},old,2,.63],[{},old,1,.63],[{},old,2,.51],
    [{sides:[{side:"more",tier:"demon"}]},old,2,.63],
    [{eventStart:iso(9000000)},old,2,.63],
  ]){
    const l={...line,...patch};
    const c={line:l,sport:l.sport,offer:{books,blockers:[]},price:{score,spread:.01,until:now+600000,prices:[{more:score},{more:score}]},
      availability:{reason:"availability_unverified",club:"BOS"}};
    const result=await enrich([c],{get:async()=>[[id,item]],put:async()=>{}},()=>assert.fail("ineligible retry"),now,1,{retryShort:true});
    assert.equal(result.calls,0);
  }
});


test("stat-specific sparse raw history retries only for an actual usable-game gain",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const games=Array.from({length:20},(_,i)=>({event_id:"game"+i,commence_time:iso(-(i+1)*86400000),
    team_abbr:"BOS",status:"final",season_type:"regular",stats:{points:4,rebounds:3}}));
  const log={sport_key:line.sport,player_name:line.player,player_id:"42",games};
  const sparse={...log,games:games.map((g,i)=>i<5?g:{...g,stats:{rebounds:3}})};
  const key=JSON.stringify([line.sport,line.eventId,line.playerId,"testplayer"]);
  const make=(market="Points")=>({line:{...line,market},sport:line.sport,offer:{books:2,blockers:[]},
    price:{score:.63,spread:.01,until:now+600000,prices:[{more:.63},{more:.63}]},availability:{reason:"availability_unverified",club:"BOS"}});
  // A complete cached market does not consume the optional reservation,
  // and a raw-long sparse market cannot renew its cache for no improvement.
  const before={time:now-1800001,log:sparse};
  let rows=[[key,before]],calls=0;
  const kv={get:async()=>rows,put:async(k,value)=>rows=JSON.parse(value)};
  const full=make("Rebounds"),short=make();
  const result=await enrich([full,short],kv,async()=>{calls++;return sparse},now,1,{retryShort:true});
  assert.equal(result.calls,1);assert.equal(calls,1);
  assert.equal(full.offer.history.games,20);
  assert.equal(short.offer.history.games,5);
  assert.equal(result.misses.history_short_retry_no_gain,1);
  assert.deepEqual(rows.find(([id])=>id===key)[1],before);
  assert.equal((await enrich([make()],kv,()=>assert.fail("retry during cooldown"),now,1,{retryShort:true})).calls,0);
  // Conflicting exact final values never become an actionable short sample.
  rows=[[key,{...before,log:{...log,games:[...games,{...games[0],stats:{points:99}}]}}]];
  const conflict=make();
  assert.equal((await enrich([conflict],kv,()=>assert.fail("conflicting history is not a short sample"),now,1,{retryShort:true})).calls,0);
  assert.ok(conflict.offer.blockers.includes("conflicting_history"));
  assert.equal(conflict.offer.history,undefined);
  assert.equal(conflict.offer.score,undefined);
});


test("temporary retry failures preserve exact short research on both sides without granting clearance or renewing age",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const log={sport_key:line.sport,player_name:line.player,player_id:"42",games:Array.from({length:5},(_,i)=>({
    event_id:"prior"+i,commence_time:iso(-(i+1)*86400000),team_abbr:"BOS",status:"final",season_type:"regular",stats:{points:4}}))};
  const id=JSON.stringify([line.sport,line.eventId,line.playerId,"testplayer"]);
  const before={time:now-1800001,log};
  const make=side=>({line:{...line,sides:[{side,tier:"standard"}]},sport:line.sport,offer:{books:2,blockers:[]},
    price:{score:side==="more"?.63:.37,spread:.01,until:now+600000,prices:[{more:.63},{more:.63}]},
    availability:{reason:"availability_unverified",club:"BOS"}});
  for(const [reason,reply,retain] of [
    ["history_unavailable",null,true],["provider_http_503",{failure:"provider_http_503"},true],
    ["provider_http_429",{failure:"provider_http_429"},true],["ambiguous_player",{failure:"ambiguous_player"},false],
    ["player_id_conflict",{...log,player_id:"99"},false],["history_identity_mismatch",{...log,player_name:"Other"},false],
    ["provider_http_404",{failure:"provider_http_404"},false]
  ]){
    let rows=[[id,before]];
    const kv={get:async()=>rows,put:async(k,v)=>rows=JSON.parse(v)};
    const sides=[make("more"),make("less")];
    const result=await enrich(sides,kv,async()=>reply,now,1,{retryShort:true});
    assert.equal(result.calls,1);
    assert.equal(result.misses[reason],1);
    const disputed=["ambiguous_player","player_id_conflict","history_identity_mismatch"].includes(reason);
    // A temporary outage preserves the exact prior sample at its genuine
    // timestamp. An explicit athlete identity dispute withdraws it, so a
    // later cache-only scan cannot silently restore it.
    if(disputed)assert.equal(rows.find(([k])=>k===id),undefined);
    else assert.deepEqual(rows.find(([k])=>k===id)[1],before);
    for(const {offer} of sides){
      assert.equal(offer.history?.games,retain?5:undefined,reason);
      assert.ok(offer.blockers.includes(retain?"insufficient_games":reason));
      assert.equal(offer.score,undefined);
      assert.equal(offer.expiresAt,undefined);
    }
    if(retain){
      const replay=make("more");
      assert.equal((await enrich([replay],kv,()=>assert.fail(),now,1,{retryShort:true})).calls,0);
      assert.equal(replay.offer.history.games,5);
    }else if(disputed){
      const replay=make("more");
      assert.equal((await enrich([replay],kv,()=>assert.fail(),now+1000,0)).calls,0);
      assert.equal(replay.offer.history,undefined);
      assert.equal(replay.offer.score,undefined);
    }
  }
});

test("a repaired oldest record survives cache overflow alongside a fresh second athlete",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const log={sport_key:line.sport,player_name:line.player,player_id:"42",games:Array.from({length:20},(_,i)=>({
    event_id:"prior"+i,commence_time:iso(-(i+1)*86400000),team_abbr:"BOS",status:"final",season_type:"regular",stats:{points:4}}))};
  const key=JSON.stringify([line.sport,line.eventId,line.playerId,"testplayer"]);
  let rows=[[key,{time:now-1800001,log:{...log,games:log.games.slice(0,5)}}]];
  for(let i=0;i<71;i++)rows.push([JSON.stringify([line.sport,"other"+i,"99","other"]),
    {time:now-100000+i,log:{...log,player_name:"Other",player_id:"99"}}]);
  const kv={get:async()=>rows,put:async(k,v)=>rows=JSON.parse(v)};
  const make=l=>({line:l,sport:l.sport,offer:{books:2,blockers:[]},
    price:{score:.63,spread:.01,until:now+600000,prices:[{more:.63},{more:.63}]},availability:{reason:"availability_unverified",club:"BOS"}});
  const repair=await enrich([make(line)],kv,async()=>log,now,1,{retryShort:true});
  assert.equal(repair.calls,1);
  const next={...line,player:"Next Player",playerId:"80"};
  await enrich([make(next)],kv,async()=>({...log,player_name:next.player,player_id:next.playerId}),now+1,1);
  assert.equal(rows.filter(([,v])=>v.log).length,72);
  const replay=make(line);
  await enrich([replay],kv,()=>assert.fail(),now+2,0);
  assert.equal(replay.offer.history?.games,20);
  assert.equal(rows.find(([k])=>k===key)[1].time,now);
});

test("duplicate projections need independent game clearance at least as recent as the projection",()=>{
  const team={team_abbr:"BOS",status:"expected",updated_at:iso(-15000),
    players:[{player_id:42,player_name:line.player,status:"expected",role:"starter"}]};
  const check=(records,second=team)=>confirmed(line,{games:[{event_id:line.eventId,teams:[team,second]}]},
    {status:"ok",observedAt:iso(-1000),records},now);
  assert.equal(check([declaration]).until,now+1790000);
  assert.equal(check([]).until,undefined);
  assert.equal(check([{...declaration,official:{...declaration.official,at:iso(-20000)}}]).until,undefined);
  for(const patch of [{team_abbr:"MIA"},{updated_at:iso(-16000)},{status:"confirmed"},
    {players:[{...team.players[0],role:"out"}]}])
    assert.equal(check([declaration],{...team,...patch}).until,undefined);
});

test("NBA PRA windows use complete exact rebound splits only",()=>{
  const offer={...line,market:"Points + Rebounds + Assists"};
  const games=Array.from({length:20},(_,i)=>({event_id:"g"+i,status:"final",season_type:"regular",
    commence_time:iso(-(i+1)*86400000),stats:{points:10,assists:2,offensive_rebounds:0,defensive_rebounds:3}}));
  const count=(patch,id="42")=>historyCheck(offer,{player_name:line.player,player_id:id,sport_key:line.sport,
    games:games.map(g=>({...g,stats:{...g.stats,...patch}}))},line.sport,now).games;
  assert.equal(count({}),20);
  assert.equal(count({},null),0);
  for(const patch of [{rebounds:4},{points_rebounds_assists:17},{defensive_rebounds:null},{assists:-1}])
    assert.equal(count(patch),0);
});

test("a duplicate adverse roster row blocks an otherwise confirmed starter",()=>{
  const p={player_id:42,player_name:line.player,status:"confirmed",role:"starter"};
  const check=players=>confirmed(line,{games:[{event_id:line.eventId,teams:[
    {team_abbr:"BOS",status:"confirmed",updated_at:iso(-1000),players}]}]},
    {status:"ok",observedAt:iso(-1000),records:[]},now);
  assert.ok(check([p]).until>now);
  for(const status of ["late scratch","healthy-scratch","will_not_play","probable"])
    assert.equal(check([p,{...p,player_id:null,status}]).reason,"availability_hold");
});

test("unconfirmed exact one-club history extends research only with overlapping finals",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const games=Array.from({length:20},(_,i)=>({event_id:"past"+i,commence_time:iso(-(i+1)*86400000),
    team_abbr:"BOS",status:"final",season_type:"regular",stats:{points:4}}));
  const key=JSON.stringify([line.sport,line.eventId,line.playerId,"testplayer"]);
  let rows=[];
  const run=async games=>{
    const log={sport_key:line.sport,player_id:42,player_name:line.player,games};
    rows=[[key,{time:now-1000,log}],...rows.filter(([k])=>k==="rolling")];
    const c={line,sport:line.sport,offer:{books:2,blockers:[]},price:{score:.56,spread:.01,until:now+600000,prices:[{more:.56},{more:.56}]},
      availability:{reason:"availability_unverified"}};
    await enrich([c],{get:async()=>rows,put:async(k,v)=>rows=JSON.parse(v)},()=>assert.fail(),now,0);
    assert.equal(c.offer.score,undefined);
    assert.equal(c.offer.history.games,games.length);
    return c.offer.history.rates.map(w=>w.n);
  };
  await run(games.slice(4));
  assert.deepEqual(await run(games.slice(0,5)),[5,10,15,20]);
  assert.deepEqual(await run([{...games[0],team_abbr:"MIA"},...games.slice(1,5)]),[5]);
  assert.deepEqual(await run([{...games[0],stats:{points:99}},...games.slice(1,5)]),[5]);
});

test("exact current official clearance is not hidden by a compatible general positive record",()=>{
  const general={athlete:line.player,athleteId:line.playerId,team:"Boston Celtics",status:"Available",statusCategory:"available"};
  const check=records=>confirmed(line,null,{status:"ok",observedAt:iso(-1000),records},now);
  assert.equal(check([declaration,general]).source,"NBA official available");
  assert.equal(check([general,declaration]).until,now+1790000);
  assert.equal(check([general]).until,undefined);
  for(const patch of [{athleteId:"43"},{athlete:"Other Person"},{team:"MIA"},
    {status:"Questionable",statusCategory:"questionable"},
    {official:{...declaration.official,game:iso(3600000)}}]){
    assert.equal(check([declaration,{...general,...patch}]).until,undefined);
  }
});


test("contradictory exact short retries withdraw older cached stats and already assessed sibling markets",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const games=Array.from({length:20},(_,i)=>({
    event_id:"prior"+i,commence_time:iso(-(i+1)*86400000),team_abbr:"BOS",status:"final",
    season_type:"regular",stats:i<5?{points:4,rebounds:3}:{rebounds:3}
  }));
  const log={sport_key:line.sport,player_name:line.player,player_id:"42",games};
  const key=JSON.stringify([line.sport,line.eventId,line.playerId,"testplayer"]);
  const otherKey=JSON.stringify([line.sport,"earlier","42","testplayer"]);
  const rollingKey=JSON.stringify([line.sport,"42","testplayer","bos","Full game","points"]);
  const make=market=>({line:{...line,market},sport:line.sport,offer:{books:2,blockers:["history_unverified"]},
    price:{score:.63,spread:.01,until:now+600000,prices:[{more:.63},{more:.63}]},
    availability:{reason:"availability_unverified",club:"BOS"}});
  for(const change of [{stats:{points:5,rebounds:3}},{team_abbr:"MIA"},
      {commence_time:iso(-86400000+60000)},{did_not_play:true,stats:{}},{event_id:"alternate-final"}]){
    let rows=[[key,{time:now-1800001,log}],[otherKey,{time:now-1800002,log}],
      ["rolling",{samples:[[rollingKey,games.slice(0,5).map(g=>[g.event_id,[Date.parse(g.commence_time),4]])]]}]];
    const kv={get:async()=>rows,put:async(k,v)=>{rows=JSON.parse(v);}};
    const full=make("Rebounds"),short=make("Points"),sibling=make("Points");
    const result=await enrich([full,short,sibling],kv,async()=>({...log,games:[{...games[0],...change},...games.slice(1)]}),now,1,{retryShort:true});
    assert.equal(result.calls,1);
    assert.equal(result.misses?.conflicting_history,1);
    for(const c of [full,short,sibling]){
      assert.ok(c.offer.blockers.includes("conflicting_history"),JSON.stringify(change));
      assert.equal(c.offer.history,undefined);
      assert.equal(c.offer.score,undefined);
    }
    assert.ok(!rows.some(([k])=>k===key||k===otherKey));
    assert.ok(!rows.find(([k])=>k==="rolling")?.[1].samples.some(([k])=>k===rollingKey));
  }
});

test("an official declaration for a different tip cannot fall back to generic event clearance",()=>{
  const check=records=>confirmed(line,null,{status:"ok",observedAt:iso(-1000),records},now);
  const report={...declaration,eventId:line.eventId,sourceUpdatedAt:iso(-5000)};
  assert.ok(check([report]).until>now);
  assert.equal(check([{...report,official:{...report.official,game:iso(10800000)}}]).until,undefined);
  assert.equal(check([{...report,official:{...report.official,game:"invalid"}}]).until,undefined);
  assert.equal(check([{...report,official:{...report.official,status:"Questionable",game:iso(10800000)}}]).until,undefined);
});

test("disagreeing exact cached game logs cannot supply a history window on either side",async t=>{
  t.mock.timers.enable({apis:["Date"],now});
  const games=Array.from({length:20},(_,i)=>({event_id:"past"+i,commence_time:iso(-(i+1)*86400000),
    team_abbr:"BOS",status:"final",season_type:"regular",stats:{points:4}}));
  const log={sport_key:line.sport,player_name:line.player,player_id:"42",games};
  const id=JSON.stringify([line.sport,line.eventId,line.playerId,"testplayer"]);
  const sibling=JSON.stringify([line.sport,"other-event",42,"testplayer"]);
  const other=JSON.stringify([line.sport,"other-event","99","someoneelse"]);
  const sample=JSON.stringify([line.sport,line.playerId,"testplayer","BOS","Full game","points"]);
  for(const change of [{stats:{points:99}},{event_id:"alternate-final"}]){
    const corrected={...log,games:[{...games[0],...change},...games.slice(1)]};
    const make=side=>({line:{...line,sides:[{side,tier:"standard"}]},sport:line.sport,offer:{books:2,blockers:["history_unverified"]},
      price:{score:side==="more"?.63:.37,spread:.01,until:now+600000,prices:[{more:.63},{more:.63}]},
      availability:{until:now+600000,club:"BOS"}});
    const pair=[make("more"),make("less")];
    let entries=[[id,{time:now-10000,log}],[sibling,{time:now-5000,log:corrected}],
      [other,{time:now-10000,log:{...log,player_id:"99",player_name:"Someone Else"}}],
      ["rolling",{samples:[[sample,[["past0",[now-86400000,4]]]]]}]];
    const kv={get:async()=>entries,put:async(k,v)=>{assert.equal(k,"free-history/v1");entries=JSON.parse(v);}};
    const status=await enrich(pair,kv,()=>assert.fail("no added provider read"),now,0);
    assert.equal(status.calls,0);
    assert.equal(status.misses?.conflicting_history,1);
    for(const {offer} of pair){
      assert.ok(offer.blockers.includes("conflicting_history"));
      assert.equal(offer.history,undefined);
      assert.equal(offer.score,undefined);
    }
    assert.deepEqual(entries.map(([k])=>k),[other]);
  }
});

test("unconfirmed exact NHL one-club logs may extend only research across an overlapping final",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const nhl={...line,sport:"hockey_nhl",league:"NHL",market:"Shots on goal",
  homeName:"Los Angeles Kings",awayName:"New York Rangers",team:"SAC",opponent:"NYR"};
 const games=Array.from({length:20},(_,i)=>({event_id:"nhl-past"+i,commence_time:iso(-(i+1)*86400000),
  team_abbr:i%2?"LA":"LAK",status:"final",season_type:"regular",stats:{shots_on_goal:i%3?3:2}}));
 const key=JSON.stringify([nhl.sport,nhl.eventId,nhl.playerId,"testplayer"]);
 const makeRun=()=>{
  let rows=[];
  return async(games,{offerLine=nhl,playerId=nhl.playerId}={})=>{
   const log={sport_key:nhl.sport,player_id:playerId,player_name:nhl.player,games};
   rows=[[key,{time:now-1000,log}],...rows.filter(([k])=>k==="rolling")];
   const c={line:offerLine,sport:nhl.sport,offer:{books:2,blockers:[]},
     price:{score:.56,spread:.01,until:now+600000,prices:[{more:.56},{more:.56}]},
     availability:{reason:"availability_unverified"}};
   await enrich([c],{get:async()=>rows,put:async(k,v)=>rows=JSON.parse(v)},()=>assert.fail("provider request"),now,0);
   assert.equal(c.offer.score,undefined);
   assert.equal(c.availability.club,undefined);
   return c.offer;
  };
 };
 const run=makeRun();await run(games.slice(9));
 const after=await run(games.slice(0,10));
 const alone=await makeRun()(games.slice(0,10));
 assert.equal(after.history.games,10);
 assert.deepEqual(after.history.rates.map(w=>w.n),[5,10,15,20]);
 assert.deepEqual(alone.history.rates.map(w=>w.n),[5,10]);
 for(const k of ["games","forecast","support","windows","recentMAE","baselineMAE"])
  assert.equal(after.history[k],alone.history[k],k);
 assert.ok(after.blockers.includes("availability_unverified"));
 for(const invalid of [
   {offerLine:{...nhl,homeName:"Toronto Maple Leafs"}},{offerLine:{...nhl,awayName:undefined}},
   {offerLine:{...nhl,awayName:"LAK"}},{playerId:null},{playerId:"wrong"}
 ]){
  const read=makeRun();await read(games.slice(9));const o=await read(games.slice(0,10),invalid);
  assert.ok(!(o.history?.rates??[]).some(w=>w.n>10),JSON.stringify(invalid));
 }
 for(const change of [{team_abbr:"TOR"},{team_abbr:null},{stats:{shots_on_goal:99}},{did_not_play:true,stats:{}}]){
  const read=makeRun();await read(games.slice(9));
  const o=await read([...games.slice(0,9),{...games[9],...change}]);
  assert.ok(!(o.history?.rates??[]).some(w=>w.n>10),JSON.stringify(change));
 }
});

test("mixed-club exact NHL logs withdraw disputed older rolling windows without a new provider read",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const nhl={...line,sport:"hockey_nhl",league:"NHL",market:"Shots on goal",
  homeName:"Los Angeles Kings",awayName:"New York Rangers",team:"SAC",opponent:"NYR"};
 const games=Array.from({length:20},(_,i)=>({event_id:"past"+i,commence_time:iso(-(i+1)*86400000),
  team_abbr:"LAK",status:"final",season_type:"regular",stats:{shots_on_goal:3}}));
 const key=JSON.stringify([nhl.sport,nhl.eventId,nhl.playerId,"testplayer"]);
 const rollingKey=JSON.stringify([nhl.sport,nhl.playerId,"testplayer","lak","Full game","shots_on_goal"]);
 for(const change of [{team_abbr:"TOR"},{team_abbr:null,stats:{}},{team_abbr:"LAK",stats:{shots_on_goal:7}}]){
   let cache=[];
   const run=async sample=>{
     cache=[[key,{time:now-1000,log:{sport_key:nhl.sport,player_id:nhl.playerId,player_name:nhl.player,games:sample}}],
       ...cache.filter(([k])=>k==="rolling")];
     const c={line:nhl,sport:nhl.sport,offer:{books:2,blockers:[]},
       price:{score:.56,spread:.01,until:now+600000,prices:[{more:.56},{more:.56}]},availability:{reason:"availability_unverified"}};
     const r=await enrich([c],{get:async()=>cache,put:async(k,v)=>cache=JSON.parse(v)},()=>assert.fail("provider lookup"),now,0);
     assert.equal(r.calls,0);assert.equal(c.offer.score,undefined);
     return c.offer.history.rates.map(w=>w.n);
   };
   assert.deepEqual(await run(games),[5,10,15,20]);
   // Third-club observation for a different game makes the entire log mixed.
   // A correction on an older, retained game must still be checked.
   const trade={...games[0],event_id:"trade",team_abbr:"TOR",commence_time:iso(-22*86400000)};
   await run([...games.slice(0,3),{...games[12],...change},trade]);
   assert.ok(!cache.find(([k])=>k==="rolling")?.[1].samples.some(([k])=>k===rollingKey),JSON.stringify(change));
   assert.deepEqual(await run(games.slice(0,10)),[5,10],JSON.stringify(change));
   assert.deepEqual(await run(games),[5,10,15,20]);
   // A real distinct other-club game does not itself contradict a retained LA final.
   await run([...games.slice(0,3),trade]);
   assert.deepEqual(await run(games.slice(0,10)),[5,10,15,20]);
 }
});

test("reserved gap repair can replace an equally sized history only when sibling evidence is preserved",async t=>{
 t.mock.timers.enable({apis:["Date"],now});
 const games=Array.from({length:20},(_,i)=>({event_id:"gap-past"+i,commence_time:iso(-(i+1)*86400000),
  team_abbr:"BOS",status:"final",season_type:"regular",stats:{points:4,rebounds:5}}));
 const log={sport_key:line.sport,player_name:line.player,player_id:"42",games:games.map((g,i)=>i===4?{...g,stats:{rebounds:5}}:g)};
 const key=JSON.stringify([line.sport,line.eventId,line.playerId,"testplayer"]);
 const make=(market="Points")=>({line:{...line,market,observedAt:iso(-1000)},sport:line.sport,offer:{books:2,blockers:[]},
  price:{score:.85,spread:.01,until:now+600000,prices:[{more:.85},{more:.84}]},availability:{until:now+600000,club:"BOS"}});
 for(const siblingLost of [false,true]){
  let rows=[[key,{time:now-2700000,log}]];
  const kv={get:async()=>rows,put:async(k,v)=>rows=JSON.parse(v)};
  const p=make(),r=make("Rebounds");
  const fixed={...log,games:games.map((g,i)=>i===19?{...g,stats:{rebounds:5}}:
    siblingLost&&i===1?{...g,stats:{points:4}}:g)};
  // Fixed points: both copies contain 19 valid observations, but the
  // repaired 19 are contiguous. Rebounds must not lose its complete 20.
  let reads=0;
  const result=await enrich([p,r],kv,async()=>{reads++;return fixed;},now,1,{retryShort:true});
  assert.equal(reads,1);assert.equal(result.calls,1);
  assert.equal(p.offer.history.games,19);
  if(siblingLost){
   assert.equal(p.offer.history.reason,"incomplete_history_window");
   assert.ok(result.misses.history_short_retry_sibling_loss);
   assert.equal(rows.find(([k])=>k===key)[1].time,now-2700000);
  }else{
   assert.equal(p.offer.history.reason,null);
   assert.equal(p.offer.history.consecutiveGames,19);
   assert.equal(p.offer.score,.85);
   assert.equal(rows.find(([k])=>k===key)[1].time,now);
  }
  assert.equal(r.offer.history.games,20);
  const rerun=await enrich([make()],kv,()=>assert.fail("cooldown must prevent another read"),now,1,{retryShort:true});
  assert.equal(rerun.calls,0);
 }
});
