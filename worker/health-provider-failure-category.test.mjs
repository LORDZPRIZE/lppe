import test from 'node:test';
import assert from 'node:assert/strict';
import {dataHealth} from './data-health.js';
const now=Date.parse('2026-12-26T19:16:30Z'),iso=n=>new Date(now+n).toISOString();
const sports=['football_nfl','football_ncaaf','basketball_nba','hockey_nhl','baseball_mlb','basketball_wnba'];
test('cached odds failures expose only fixed request/response/parse/evidence categories and HTTP status',async()=>{
 const statuses=['request timeout','HTTP 429','unexpected odds format','evidence unavailable','cooldown','HTTP 503'];
 const ledger=Object.fromEntries(sports.map((sport,i)=>[sport+':odds',{latest:{sport,kind:'odds',checkedAt:iso(-60000),status:statuses[i]},lastSuccessful:{sport,kind:'odds',checkedAt:iso(-120000),status:'current'}}]));
 const reads=[];const env={PRIZEPICKS_BOARD:{get:async key=>{reads.push(key);return key==='target-checks/v1'?{ledger}:null;}}};
 const h=await dataHealth(env,sports,now);const bySport=new Map(h.sports.map(s=>[s.sport,s.odds]));
 assert.deepEqual(sports.map(s=>bySport.get(s).failureReason),['request_timeout','provider_http_error','unexpected_odds_format','evidence_unavailable','cooldown','provider_http_error']);
 assert.equal(bySport.get(sports[1]).httpStatus,429);assert.equal(bySport.get(sports[5]).httpStatus,503);
 assert.ok(sports.every(s=>bySport.get(s).providerResult==='failed'&&bySport.get(s).lastSuccessfulAt===iso(-120000)));
 assert.equal(reads.length,4);
});
test('do not forward arbitrary failure strings, exception details or success as failure',async()=>{
 const records=[['football_nfl','HTTP 429 secret'],['basketball_nba','raw request failed token'],['hockey_nhl','current'],['baseball_mlb','collector failed']];
 const ledger=Object.fromEntries(records.map(([sport,status])=>[sport+':odds',{latest:{sport,kind:'odds',checkedAt:iso(-60000),status,collectorFailure:{stage:'remote',kind:'timeout',private:'secret'}}}]));
 const env={PRIZEPICKS_BOARD:{get:async key=>key==='target-checks/v1'?{ledger}:null}};
 const h=await dataHealth(env,records.map(([s])=>s),now),bySport=new Map(h.sports.map(s=>[s.sport,s.odds]));
 assert.equal(bySport.get('football_nfl').failureReason,'other');
 assert.equal(bySport.get('basketball_nba').failureReason,'other');
 assert.equal(bySport.get('hockey_nhl').failureReason,undefined);
 assert.equal(bySport.get('baseball_mlb').failureReason,'collector_failed');
 assert.deepEqual(bySport.get('baseball_mlb').collectorFailure,{stage:'remote',kind:'timeout'});
 assert.ok(!JSON.stringify(h).includes('secret'));assert.ok(!JSON.stringify(h).includes('token'));
});
