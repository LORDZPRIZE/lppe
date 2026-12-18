import {explorationPlan,explorationSlot} from "./propline-markets.js";

// Claim only after the coordinator has checked quota, cooldown and reserved work.
// Count attempts, including empty or failed ones, to prevent one outage monopolizing scans.
export async function claimFeed(storage,slot,seed) {
  if(!Number.isSafeInteger(slot)||slot<0)return null;
  const claim=async tx=>{
    const key="exploration:attempts:v1";
    const saved=await tx.get(key);
    const attempts={};
    for(const sport of explorationPlan){
      // Initialize once from actual coverage, so the oldest feed goes first after rollout.
      const latest=seed?.[sport+":odds"]?.latest??seed?.[sport+":provider_inventory"]?.latest;
      const at=latest?.sport===sport?Date.parse(latest.checkedAt):NaN;
      const time=saved?.[sport]??(!saved&&at<slot?at:NaN);
      if(Number.isSafeInteger(time)&&time>=0)attempts[sport]=time;
    }
    if(Object.values(attempts).some(time=>time>=slot))return null;
    const start=explorationPlan.indexOf(explorationSlot(slot));
    const order=[...explorationPlan.slice(start),...explorationPlan.slice(0,start)];
    const selected=order.sort((a,b)=>(attempts[a]??-1)-(attempts[b]??-1))[0];
    await tx.put(key,{...attempts,[selected]:slot});
    return selected;
  };
  try {
    return typeof storage.transaction==="function"?await storage.transaction(claim):await claim(storage);
  } catch {return null;}
}
