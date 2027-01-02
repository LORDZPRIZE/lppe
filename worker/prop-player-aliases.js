// PropLine documents player_id as its stable, league-issued cross-book key:
// https://prop-line.com/docs (Odds response fields, player_id).
// Reconcile only within a uniquely identified event in the same response;
// never guess an identity from a spelling, nickname, or external provider ID.
import {canonicalPropBook} from "./prop-evidence.js";
import {normal} from "./sport-checks.js";

const stableId=id=>typeof id==="string"&&/^(nba|wnba|nhl|mlb|espn):[0-9]+$/.test(id)?id:null;
const append=(map,key,value)=>{
  if(!map.has(key))map.set(key,new Set());
  map.get(key).add(value);
};

export function propLinePlayerAliases(home,away) {
  const offerNames=new Map(),offerIds=new Map(),observedIds=new Map(),clubs=new Map(),badClub=new Set();
  const gameClubs=new Set([normal(home),normal(away)].filter(Boolean));
  const observe=(row,club)=>{
    const n=normal(row.player),id=stableId(row.playerId);
    if(row.playerId!=null&&String(row.playerId))append(observedIds,n,String(row.playerId));
    if(id&&club!=null&&String(club).trim()){
      const c=normal(club);
      if(gameClubs.size!==2||!gameClubs.has(c))badClub.add(id);
      else append(clubs,id,c);
    }
  };
  return {
    offer(row,club) {
      observe(row,club);
      const id=stableId(row.playerId),n=normal(row.player);
      append(offerIds,n,id);
      if(id){
        if(!offerNames.has(id))offerNames.set(id,new Map());
        offerNames.get(id).set(n,row.player);
      }
    },
    quote(row,club) {if(offerNames.size)observe(row,club);},
    candidate(row) {
      const id=stableId(row.playerId),names=offerNames.get(id);
      return !!(names?.size===1&&!names.has(normal(row.player)));
    },
    reconcile(quotes) {
      if(!offerNames.size||!quotes.some(q=>this.candidate(q)))return quotes;
      const target=q=>{
        const id=stableId(q.playerId),names=offerNames.get(id);
        if(names?.size!==1)return null;
        const [[n,player]]=names;
        const alias=normal(q.player);
        if(n===alias||gameClubs.size!==2||badClub.has(id)||(clubs.get(id)?.size??0)>1||
           offerIds.get(n)?.size!==1||!offerIds.get(n).has(id)||
           offerIds.has(alias)||observedIds.get(n)?.size!==1||!observedIds.get(n).has(id)||
           observedIds.get(alias)?.size!==1||!observedIds.get(alias).has(id))return null;
        return {n,player,id};
      };
      const owner=(q,n)=>JSON.stringify([n,canonicalPropBook(q),q.period,q.market,q.line]);
      const originalOwners=new Set(quotes.map(q=>owner(q,normal(q.player))));
      const groups=new Map();
      for(const q of quotes){
        const t=target(q);
        // A fresh canonical-name row owns its book/market/threshold even
        // if it is one-sided. Do not stitch it to an alias or replace it.
        if(!t||originalOwners.has(owner(q,t.n)))continue;
        const key=JSON.stringify([owner(q,t.n),q.bookmakerKey,normal(q.player),t.id,q.updatedAt]);
        if(!groups.has(key))groups.set(key,{player:t.player,rows:[],MORE:new Set(),LESS:new Set()});
        const g=groups.get(key);g.rows.push(q);g[q.side].add(q.americanOdds);
      }
      const aliases=new Map();
      for(const g of groups.values()){
        if(g.MORE.size!==1||g.LESS.size!==1)continue;
        for(const q of g.rows)aliases.set(q,g.player);
      }
      return quotes.map(q=>aliases.has(q)?{...q,player:aliases.get(q),stableIdAlias:true}:q);
    }
  };
}
