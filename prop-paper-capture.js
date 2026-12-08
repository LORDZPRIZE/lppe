const ageMs=30*60*1000;
const storageKey="lppe-prop-paper-cards-v1";
const zoned=value=>typeof value==="string" && /(?:Z|[+-]\d\d:\d\d)$/i.test(value) ? Date.parse(value) : NaN;
const iso=value=>new Date(value).toISOString();
const nonempty=value=>typeof value==="string" && Boolean(value.trim());
const offerKey=({offerId,line,observedAt,side,tier})=>JSON.stringify([offerId,line,observedAt,side,tier]);
const resultKey=({eventId,playerId,market,period})=>JSON.stringify([eventId,playerId,market,period]);

export function paperOffers(board,now=Date.now()) {
  if (board?.connected!==true || board.savedBoard || board.scheduled || !Array.isArray(board.lines) ||
      !Array.isArray(board.evidence)) return [];
  const records=new Map();
  for (const e of board.evidence) {
    if (!e) continue;
    const key=JSON.stringify([e.id,e.line,e.observedAt]);
    records.set(key,records.has(key) ? null : e);
  }
  const found=new Map();
  for (const row of board.lines) {
    if (!row || row.league!=="NBA" || ![row.id,row.player,row.market,row.period].every(nonempty) ||
        !Number.isFinite(row.line) || row.period.trim().toLowerCase()!=="full game") continue;
    const observed=zoned(row.observedAt), providerStart=zoned(row.eventStart);
    if (!(observed<=now && now-observed<ageMs && now<providerStart)) continue;
    const e=records.get(JSON.stringify([row.id,row.line,row.observedAt]));
    if (!e || ![e.eventId,e.playerId].every(nonempty)) continue;
    const verifiedStart=typeof e.start==="number" ? e.start : zoned(e.start);
    const start=Number.isFinite(verifiedStart) ? Math.min(providerStart,verifiedStart) : providerStart;
    if (!(now<start)) continue;
    for (const s of Array.isArray(row.sides) ? row.sides : []) {
      if (!s || !["more","less"].includes(s.side) || !nonempty(s.tier)) continue;
      const side=s.side.toUpperCase(),tier=s.tier.trim().toLowerCase();
      const leg={eventId:e.eventId,playerId:e.playerId,market:(nonempty(e.stat)?e.stat:row.market).trim().toLowerCase(),
        period:"full_game",offerId:row.id,line:row.line,side,tier,observedAt:row.observedAt,startAt:iso(start),
        player:row.player,displayMarket:row.market,league:row.league};
      const key=offerKey(leg);
      if (!found.has(key)) found.set(key,leg);
    }
  }
  return [...found.values()].sort((a,b)=>zoned(a.startAt)-zoned(b.startAt) ||
    a.player.localeCompare(b.player)||a.displayMarket.localeCompare(b.displayMarket)||a.line-b.line||a.side.localeCompare(b.side));
}

export function readPaperCents(value) {
  const match=String(value??"").trim().match(/^(\d{1,6})(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  return 100*Number(match[1])+Number((match[2]??"").padEnd(2,"0"));
}

export function freezePaperCard({board,keys,policy,stake,payouts,payoutEvidence,id},now=Date.now()) {
  if (!Array.isArray(keys) || keys.length<2 || keys.length>6 || new Set(keys).size!==keys.length) {
    throw new Error("Choose two to six distinct, current prop sides.");
  }
  const current=new Map(paperOffers(board,now).map(leg=>[offerKey(leg),leg]));
  const legs=keys.map(key=>current.get(key));
  if (legs.some(leg=>!leg)) throw new Error("A selected line expired, changed, or started. Recheck the exact card before saving.");
  if (new Set(legs.map(resultKey)).size!==legs.length) throw new Error("Use just one side and line per exact player, game and market.");
  const stakeCents=readPaperCents(stake),returns=Array.isArray(payouts) ? payouts.map(readPaperCents) : [];
  if (!nonempty(policy) || policy.trim().length>80 || !nonempty(id)) throw new Error("Enter the fixed trial policy name.");
  if (!(stakeCents>0) || returns.length!==legs.length+1 || returns.some(v=>v===null) ||
      !nonempty(payoutEvidence) || payoutEvidence.trim().length>280) {
    throw new Error("Enter the hypothetical stake, all exact quoted gross payouts (including explicit zeros), and a quote reference.");
  }
  return {id,mode:"paper",policy:policy.trim(),capturedAt:iso(now),stakeCents,payoutCentsByHits:returns,
    payoutEvidence:payoutEvidence.trim(),legs};
}

export function paperTrialExport(cards) {
  const sorted=[...cards].sort((a,b)=>zoned(a.capturedAt)-zoned(b.capturedAt));
  if (!sorted.length) throw new Error("No paper cards have been saved on this device.");
  return {holdoutFrom:sorted[0].capturedAt,cards:sorted,results:[]};
}

export function mountPaperCapture(container,{getBoard,getSelected=()=>[]}) {
  if (!container || typeof getBoard!=="function") return {refresh(){}};
  const doc=container.ownerDocument;
  const node=(tag,value)=>{const e=doc.createElement(tag);if(value!==undefined)e.textContent=value;return e;};
  const control=(label,input)=>{const wrapper=node("label",label+" ");wrapper.append(input);return wrapper;};
  const input=(placeholder,maxLength)=>{const e=node("input");e.type="text";e.placeholder=placeholder;e.maxLength=maxLength;return e;};
  const button=(value)=>{const e=node("button",value);e.type="button";e.className="secondary";return e;};
  const form=node("form");form.className="toolbar";
  const add=node("select");add.setAttribute("aria-label","Current offer side");
  const addButton=button("Add paper leg"),fromBuilder=button("Use selected Builder props"),download=button("Download paper trial JSON");
  const detail=node("p","Paper only. Nothing is entered, uploaded or wagered. Choose two to six current NBA sides that LPPE can match to a game and player. This does not mean the side cleared.");
  detail.className="sub";
  const policy=input("e.g. LPPE-v1 or baseline-v1",80);
  const stake=input("0.00",9);stake.inputMode="decimal";
  const source=input("e.g. saved quote screenshot filename and time",280);
  const confirmation=node("input");confirmation.type="checkbox";
  const payoutWrap=node("div"),selectedList=node("ol"),inventory=node("p"),status=node("p");
  const submit=button("Save exact paper card");submit.type="submit";
  status.setAttribute("role","status");
  form.append(add,addButton,fromBuilder,selectedList,control("Frozen policy name",policy),control("Paper stake ($)",stake),
    payoutWrap,control("Private quote reference",source),
    control("I entered the exact gross payouts quoted for these legs at this stake, including returned stake.",confirmation),
    submit,download);
  container.append(detail,inventory,form,status);
  let entries=new Map(),keys=[],payFields=[];
  const label=leg=>leg.player+" · "+leg.side+" "+leg.line+" "+leg.displayMarket+" · "+leg.tier;
  function stored() {
    const raw=localStorage.getItem(storageKey);
    const cards=raw===null ? [] : JSON.parse(raw);
    if (!Array.isArray(cards) || cards.some(c=>!c || c.mode!=="paper" || !nonempty(c.id) || !Number.isFinite(zoned(c.capturedAt)))) {
      throw new Error("Saved paper cards could not be read.");
    }
    return cards;
  }
  function renderChoices() {
    const selected=add.value;
    const placeholder=node("option","Choose a current NBA offer");placeholder.value="";
    add.replaceChildren(placeholder);
    for (const [key,leg] of entries) {
      if (keys.includes(key)) continue;
      const option=node("option",label(leg));option.value=key;add.append(option);
    }
    if ([...add.options].some(option=>option.value===selected)) add.value=selected;
    add.disabled=entries.size<=keys.length || keys.length>=6;
    addButton.disabled=add.disabled;
    fromBuilder.disabled=!entries.size;
    submit.disabled=keys.length<2;
    let count;
    try {count=stored().length;} catch {}
    inventory.textContent=(count===undefined ? "Browser storage unavailable." :
      count+" paper "+(count===1?"card":"cards")+" on this device.")+
      (!entries.size ? " No fresh, identity-matched NBA offers are available to capture." : "");
    download.disabled=!count;
  }
  function renderLegs() {
    selectedList.replaceChildren();
    for (const key of keys) {
      const row=node("li",label(entries.get(key))+" "),remove=button("Remove");
      remove.setAttribute("aria-label","Remove "+label(entries.get(key)));
      remove.addEventListener("click",()=>setLegs(keys.filter(k=>k!==key)));
      row.append(remove);selectedList.append(row);
    }
    payoutWrap.replaceChildren();payFields=[];
    if (keys.length>=2) {
      payoutWrap.append(node("p","Exact quoted gross return by number of hits ($). Enter 0 only if the quote pays nothing at that count."));
      for (let hits=0;hits<=keys.length;hits++) {
        const e=input("0.00",9);e.inputMode="decimal";payFields.push(e);
        payoutWrap.append(control(hits+" hit"+(hits===1?"":"s"),e));
      }
    }
    // Terms are specific to the exact card. A changed leg invalidates its quote.
    confirmation.checked=false;
    source.value="";
    renderChoices();
  }
  function setLegs(next) { keys=next;renderLegs(); }
  function refresh() {
    entries=new Map(paperOffers(getBoard()).map(leg=>[offerKey(leg),leg]));
    const remaining=keys.filter(key=>entries.has(key));
    if (remaining.length!==keys.length) {
      setLegs(remaining);
      status.textContent="A paper leg changed or expired. The old payout quote was cleared.";
    } else renderChoices();
  }
  addButton.addEventListener("click",()=>{
    if (!entries.has(add.value)||keys.includes(add.value)||keys.length>=6) return;
    setLegs([...keys,add.value]);
  });
  fromBuilder.addEventListener("click",()=>{
    refresh();
    const chosen=getSelected();
    if (!Array.isArray(chosen)||chosen.length<2||chosen.length>6) {
      status.textContent="Select two to six Builder props, or add exact offers here.";return;
    }
    const matched=chosen.map(p=>offerKey({offerId:p?.id,line:p?.line,observedAt:p?.observedAt,
      side:p?.side?.toUpperCase(),tier:p?.tier?.toLowerCase()}));
    if (new Set(matched).size!==matched.length||matched.some(key=>!entries.has(key))) {
      status.textContent="Some Builder selections do not match fresh exact offers. Add the matching sides here instead.";return;
    }
    setLegs(matched);status.textContent="Builder legs copied. Enter the quote for this exact paper card.";
  });
  form.addEventListener("submit",event=>{
    event.preventDefault();
    try {
      if (!confirmation.checked) throw new Error("Confirm the exact payout quote before saving.");
      const card=freezePaperCard({board:getBoard(),keys,policy:policy.value,stake:stake.value,
        payouts:payFields.map(e=>e.value),payoutEvidence:source.value,id:globalThis.crypto.randomUUID()});
      const cards=stored();
      const signature=legs=>JSON.stringify(legs.map(l=>JSON.stringify([l.eventId,l.offerId,l.line,l.side,l.tier])).sort());
      if (cards.some(c=>c.policy===card.policy && Array.isArray(c.legs) && signature(c.legs)===signature(card.legs))) {
        throw new Error("This exact card is already saved for that policy.");
      }
      localStorage.setItem(storageKey,JSON.stringify([...cards,card]));
      status.textContent="Paper card saved before tipoff on this device. No entry was placed.";
      setLegs([]);
    } catch(error) {status.textContent=error.message||"This browser could not save the paper card.";}
  });
  download.addEventListener("click",()=>{
    try {
      const trial=paperTrialExport(stored());
      const url=URL.createObjectURL(new Blob([JSON.stringify(trial,null,2)],{type:"application/json"}));
      const a=node("a");a.href=url;a.download="lppe-paper-prop-trial.json";a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch(error) {status.textContent=error.message||"Paper trail export is unavailable.";}
  });
  refresh();
  return {refresh};
}
