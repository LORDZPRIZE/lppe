import test from "node:test";
import assert from "node:assert/strict";
import {parseSport} from "./free-board.js";
import {priceIndex,consensus} from "./sport-checks.js";
const now=Date.parse("2027-01-01T17:30:00Z"),iso=ms=>new Date(now+ms).toISOString();
const fixture=(league="nba",sport="basketball_nba",market="player_points",id="nba:101")=>{
  const line={name:"Over",point:12.5,description:"Jordan Example Jr.",player_id:id,player_team:"Home Club",dfs_odds_type:"standard"};
  const offer=(patch={})=>({...line,...patch});
  const q=(name,patch={})=>({name,point:12.5,description:"Jordan Example",player_id:id,player_team:"Home Club",price:name==="Over"?-135:115,...patch});
  const pair=(patch={})=>[q("Over",patch),q("Under",patch)];
  const book=(key,outcomes,patch={})=>({key,markets:[{key:market,last_update:iso(-1000),outcomes,...patch}]});
  const game=(books,patch={})=>({id:"event-1",sport_key:sport,commence_time:iso(3600000),home_team:"Home Club",away_team:"Away Club",bookmakers:books,...patch});
  const run=(books,extra=[],compact=true)=>parseSport([game(books),...extra],league,now,compact);
  const result=(parsed,index=0)=>consensus(parsed.lines[index],priceIndex(parsed.quotes,now),now).prices.map(x=>x.book);
  return {id,offer,q,pair,book,game,run,result};
};
for(const [league,sport,market,id] of [["nba","basketball_nba","player_points","nba:101"],["nhl","hockey_nhl","player_shots_on_goal","nhl:201"],["cfb","football_ncaaf","player_pass_yds","espn:301"]]){
  test("stable cross-book ID recovers complete aliased price pairs: "+league,()=>{
    const f=fixture(league,sport,market,id);
    for(const compact of [true,false]){
      const parsed=f.run([f.book("draftkings",f.pair()),f.book("prizepicks",[f.offer()]),f.book("fanduel",f.pair())],[],compact);
      assert.deepEqual(f.result(parsed).sort(),["draftkings","fanduel"]);
      assert.equal(parsed.lines[0].player,"Jordan Example Jr.");
    }
  });
}
test("unconfirmed IDs and conflicting names or clubs never recover an alias",()=>{
 const f=fixture();
 for(const patch of [{player_id:null},{player_id:"unverified-id"},{player_id:"nba:999"},{player_team:"Away Club"}]){
   const p=f.run([f.book("prizepicks",[f.offer()]),f.book("fanduel",f.pair(patch))]);
   assert.equal(f.result(p).length,0);
 }
 const conflicting=f.run([f.book("prizepicks",[f.offer(),f.offer({description:"Jordan Example",player_id:"nba:999",point:15.5})]),f.book("fanduel",f.pair())]);
 assert.equal(f.result(conflicting).length,0);
 const rival=f.run([f.book("prizepicks",[f.offer()]),f.book("fanduel",f.pair()),
   f.book("betmgm",f.pair({player_id:"nba:999",point:20.5}))]);
 assert.equal(f.result(rival).length,0);
});
test("never stitch half-pairs, books, timestamps or thresholds together",()=>{
 const f=fixture(),pp=f.book("prizepicks",[f.offer()]);
 for(const books of [
   [f.book("fanduel",[f.q("Over")]),f.book("draftkings",[f.q("Under")])],
   [f.book("fanduel",[f.q("Over"),f.q("Under",{player_id:null})])],
   [f.book("fanduel",[f.q("Over")]),f.book("fanduel",[f.q("Under")],{last_update:iso(-2000)})],
   [f.book("fanduel",[f.q("Over"),f.q("Under",{point:13.5})])],
   [f.book("fanduel",f.pair({point:13.5}))],
   [f.book("fanduel",f.pair(),{last_update:iso(-1800000)})]
 ]) assert.equal(f.result(f.run([pp,...books])).length,0);
 const split=f.run([pp,f.book("fanduel",f.pair()),f.book("fanduel",[f.q("Over",{description:"Jordan Example Jr."})])]);
 assert.equal(f.result(split).length,0);
});
test("fresh canonical complete prices keep precedence; aliases do not create extra independent books",()=>{
 const f=fixture(),pp=f.book("prizepicks",[f.offer()]);
 const parsed=f.run([pp,f.book("fanduel",f.pair()),f.book("fanduel",f.pair({description:"Jordan Example Jr."})),
   f.book("unibet",f.pair()),f.book("ballybet",f.pair())]);
 assert.deepEqual(f.result(parsed).sort(),["ballybet","fanduel"]);
});
test("different and duplicate events never provide alias prices",()=>{
 const f=fixture(),pp=f.book("prizepicks",[f.offer()]),book=f.book("fanduel",f.pair());
 assert.equal(f.result(f.run([pp],[f.game([book],{id:"other",commence_time:iso(7200000)})])).length,0);
 assert.equal(f.result(f.run([pp],[f.game([book])])).length,0);
});

import {oddsObservation} from "./provider-coverage.js";
test("aggregate coverage measures distinct Standard player-events and incremental two-book sides",()=>{
 const f=fixture();
 const parsed=f.run([f.book("prizepicks",[f.offer()]),f.book("fanduel",f.pair({description:"Jordan Example Jr."})),
  f.book("draftkings",f.pair()),f.book("betmgm",f.pair()),f.book("fanatics",f.pair())]);
 const prices=consensus(parsed.lines[0],priceIndex(parsed.quotes,now),now).prices;
 assert.equal(prices.length,4);
 assert.equal(prices.filter(p=>p.identityAlias===true).length,3);
 const row={...parsed.lines[0],sport:"basketball_nba",tier:"standard",side:"MORE",quotes:prices,
   quoteExpiry:now+10000,consensus:{n:prices.length}};
 const check=oddsObservation(row.sport,[row,row,{...row,side:"LESS"},{...row,tier:"demon",playerId:"nba:555"}],"current",now);
 assert.deepEqual(check.standardPlayerEvents,{observed:1,twoBooks:1,threeBooks:1,fourBooks:1});
 assert.equal(check.standardAliasMatchedSides,2);
 assert.equal(check.standardAliasNewMultiBookSides,2);
});
