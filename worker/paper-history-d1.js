// Cache-only D1 archive. It does not fetch providers, change approval/ranking,
// or access private paid-entry tables. First exact observation wins.
import {mappedStat} from "./propline-markets.js";
import {propModelVersion} from "./prop-validation.js";
const probability=p=>Number.isFinite(p)&&p>0&&p<1;
const timestamp=x=>typeof x==="string"&&Number.isFinite(Date.parse(x));
const key=(o,model)=>JSON.stringify([o.sport,String(o.eventId),Date.parse(o.eventStart),String(o.playerId),o.market,o.period,o.tier,o.side,o.line,model]);
export function paperForecastRows(board,now){
  const events=new Set(), results=[];
  if(!Number.isSafeInteger(now))return results;
  for(const tier of ["standard","goblin","demon"]){
    const rows=board?.topTenByTier?.[tier]??(tier==="standard"?board?.topTen:[])??[];
    if(!Array.isArray(rows))continue;
    for(const [index,o] of rows.slice(0,10).entries()){
      if(!o||o.tier!==tier||!o.player||!o.playerId||!o.eventId||!o.league||!o.market||
        !/^[a-z0-9_]+$/.test(o.sport??"")||!/^[a-z0-9_-]+$/i.test(o.eventId)||
        o.period!=="Full game"||!mappedStat(o.sport,o.market)||!Number.isFinite(o.line)||
        !["MORE","LESS"].includes(o.side)||!timestamp(o.observedAt)||!timestamp(o.eventStart)||
        !(Date.parse(o.observedAt)<=now&&now-Date.parse(o.observedAt)<1800000&&now<Math.floor(Date.parse(o.eventStart)/1000)*1000&&o.quoteExpiry>now)||
        !probability(o.consensus?.probability)||!Number.isInteger(o.consensus?.n)||o.consensus.n<1)continue;
      const id=key(o,propModelVersion);if(events.has(id))continue;events.add(id);
      const quotes=(Array.isArray(o.quotes)?o.quotes:[]).filter(q=>q&&typeof q.book==="string"&&probability(q.more)&&
        timestamp(q.at)&&Date.parse(q.at)<=now&&now-Date.parse(q.at)<1800000).map(q=>({book:q.book,more:q.more,over:q.over??null,under:q.under??null,at:q.at}));
      results.push([id,o.sport,o.league,String(o.eventId),new Date(o.eventStart).toISOString(),String(o.playerId),o.player,o.market,o.period,tier,
        o.side,o.line,new Date(o.observedAt).toISOString(),now,propModelVersion,o.consensus.probability,o.consensus.n,Number(o.verified===true&&!o.blockers?.length&&[o.expiresAt,o.confirmedUntil].every(t=>t==null||t>now)),index+1,
        JSON.stringify(quotes)]);
    }
  }
  return results;
}
const forecastColumns="prediction_key,sport,league,event_id,event_start,player_id,player,market,period,tier,side,line,observed_at,captured_at,model_version,market_probability,books,verified,rank,quotes_json";
// D1 limits SQL to 100 bound parameters. Use four 20-column rows per
// statement and twenty five-column settlement rows per statement.
function chunks(values,size){return Array.from({length:Math.ceil(values.length/size)},(_,i)=>values.slice(i*size,(i+1)*size));}
const values=(rows,width)=>rows.map(()=>`(${Array(width).fill("?").join(",")})`).join(",");
export async function archivePaperForecasts(db,board,now){
  if(!db)return 0;
  const rows=paperForecastRows(board,now);
  if(!rows.length)return 0;
  const results=await db.batch(chunks(rows,4).map(group=>db.prepare("INSERT INTO pp_paper_forecasts("+forecastColumns+") VALUES "+values(group,20)+" ON CONFLICT(prediction_key) DO NOTHING").bind(...group.flat())));
  return results.reduce((sum,r)=>sum+(r.meta?.changes??0),0);
}
export async function archivePaperSettlements(db,box,now,settle,pendingOnly=false,diagnostic=null){
  if(!db||!box||!["final","cancelled","canceled"].includes(box.status)||!box.sport_key||!box.id||
     !timestamp(box.commence_time)||!(Date.parse(box.commence_time)<now))return 0;
  // This only reuses the exact already-returned box, never calls a provider.
  const {results=[]}=await db.prepare("SELECT * FROM pp_paper_latest_results WHERE sport=? AND event_id=? AND event_start=? ORDER BY (result IS NULL) DESC,captured_at LIMIT 120")
    .bind(box.sport_key,String(box.id),new Date(box.commence_time).toISOString()).all();
  const writes=[];
  if(diagnostic)Object.assign(diagnostic,{pending:0,missingPlayer:0,incomplete:0});
  for(const r of results){
    if(pendingOnly&&r.result!=null)continue;
    const row={sport:r.sport,league:r.league,eventId:r.event_id,eventStart:r.event_start,playerId:r.player_id,player:r.player,
      market:r.market,period:r.period,side:r.side,line:r.line,capturedAt:r.captured_at,result:"pending"};
    settle(row,box,now);
    if(diagnostic&&r.result==null){
      diagnostic.pending++;
      if(row.result==="pending"){
        const found=Array.isArray(box.stats)&&box.stats.some(s=>s?.player_id!=null&&String(s.player_id)===String(row.playerId));
        if(found)diagnostic.incomplete++;
        else diagnostic.missingPlayer++;
      }
    }
    if(!["win","loss","push","void"].includes(row.result)||row.gradedAt!==now)continue;
    const actual=Number.isFinite(row.actual)?row.actual:null,reason=row.reason??null;
    if(r.result===row.result&&r.actual===actual&&r.reason===reason)continue;
    if(r.graded_at!=null&&r.graded_at>=now)continue;
    writes.push([r.prediction_key,now,actual,row.result,reason]);
  }
  // Bound each batch, and avoid starving the production tracker if a game has many editions.
  if(!writes.length)return 0;
  const batches=chunks(writes,20).map(group=>db.prepare("INSERT INTO pp_paper_settlements(prediction_key,graded_at,actual,result,reason) VALUES "+values(group,5)+" ON CONFLICT(prediction_key,graded_at) DO NOTHING").bind(...group.flat()));
  return (await db.batch(batches)).reduce((sum,r)=>sum+(r.meta?.changes??0),0);
}
