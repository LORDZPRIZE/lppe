import test from 'node:test';
import assert from 'node:assert/strict';
import {verifiedMain,onRequestGet} from '../functions/api/nba/saved-main.js';

const date='2026-12-30', lockAt=Date.parse('2026-12-31T00:00:00Z'), now=lockAt-3600000;
const makePool=()=>({date,lockAt,label:'Main',poolType:'salary feed',gameCount:2,listedPlayerCount:12,slateId:'123',providerSlateId:'provider123',players:Array.from({length:12},(_,i)=>({id:`123-${i}`,name:`Player ${i}`,team:['BOS','CHI','DEN','MIA'][i%4],positions:['PG'],salary:5000,game:i%4<2?'BOS/CHI':'DEN/MIA',gameStart:lockAt+(i%4<2?0:3600000),gameDate:date,selection:'available'}))});

test('saved Main rejects malformed salary, positions, label and game identity',()=>{
  assert.equal(verifiedMain(makePool(),date,now),'123');
  for(const [field,value] of [['id',123],['salary',0],['salary','5000'],['positions',[]],['positions',['QB']],['team','NYK'],['gameDate','2026-12-31'],['name','']]){
    const pool=makePool();pool.players[0][field]=value;
    assert.equal(verifiedMain(pool,date,now),null,field);
  }
  assert.equal(verifiedMain({...makePool(),label:'After Hours'},date,now),null);
  assert.equal(verifiedMain({...makePool(),slateId:'456'},date,now),null);
  const crossed=makePool(); crossed.players[0].game='CHI/BOS';
  assert.equal(verifiedMain(crossed,date,now),null);
});

test('malformed cached salary pool is not served or refreshed through a provider',async t=>{
  t.mock.method(Date,'now',()=>now);
  const pool=makePool();
  const old=globalThis.caches;
  globalThis.caches={default:{match:async key=>key.url.endsWith('/saved-main/'+date)?Response.json(pool):undefined}};
  t.after(()=>{globalThis.caches=old;});
  const fetch=t.mock.method(globalThis,'fetch',()=>assert.fail('unexpected network request'));
  const lookup=()=>onRequestGet({request:new Request('https://example.test/api/nba/saved-main?date='+date)});
  const good=await lookup();
  assert.equal(good.status,200);
  assert.deepEqual(await good.json(),pool);
  pool.players[0].salary=0;
  const response=await lookup();
  assert.equal(response.status,404);
  assert.equal(fetch.mock.callCount(),0);
});
