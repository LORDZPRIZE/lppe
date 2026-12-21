import {normal} from "./sport-checks.js";

// The NHL feed can abbreviate a given name on one side. Match only the same
// stable provider ID and an unambiguous label within this exact final. Cached
// labels have already lost spaces, so take the token boundary from the pick.
export function hockeyIdentity(row,stats){
  if(!row.playerId||!normal(row.player)||!Array.isArray(stats))return false;
  const id=String(row.playerId),name=normal(row.player);
  const labels=new Set(stats.filter(s=>s?.player_id!=null&&String(s.player_id)===id).map(s=>normal(s.player_name)));
  if(labels.size!==1)return false;
  const [label]=labels;
  if(label===name)return true;
  if(!label||row.period!=="Full game"||row.sport!=="hockey_nhl"||row.league!=="NHL")return false;
  const words=String(row.player).trim().split(/\s+/).map(normal).filter(Boolean);
  if(words.length<2)return false;
  const given=words[0],family=words.slice(1).join("");
  if(family.length<2)return false;
  const short=given[0]+family;
  const expanded=given.length===1&&label.startsWith(given)&&label.endsWith(family)&&label.length>short.length;
  if(label!==short&&label!==family+given&&!expanded)return false;
  return !stats.some(s=>{
    if(String(s?.player_id)===id)return false;
    const other=normal(s?.player_name);
    return other===label||other===name||other===short||other.startsWith(given[0])&&other.endsWith(family);
  });
}
