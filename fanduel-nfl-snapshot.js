const prefix="lppe-fanduel-nfl-snapshot-v1/";
const maxSnapshots=12;

function validTimestamp(value) {
  return Number.isFinite(value) && value>0;
}

export function validateNflSnapshot(snapshot) {
  if (!snapshot || snapshot.version!==1 || snapshot.sport!=="NFL" || !snapshot.slateId ||
      !snapshot.name || !validTimestamp(snapshot.capturedAt) || !validTimestamp(snapshot.finishedAt) ||
      !validTimestamp(snapshot.lockAt) || !(snapshot.capturedAt<=snapshot.finishedAt && snapshot.finishedAt<snapshot.lockAt) ||
      !Array.isArray(snapshot.players) || !snapshot.players.length || !Array.isArray(snapshot.lineups) || !snapshot.lineups.length) {
    throw new Error("Invalid pre-lock NFL snapshot.");
  }
  const ids=new Set();
  for (const player of snapshot.players) {
    if (!player || typeof player.id!=="string" || !player.id || ids.has(player.id) ||
        !Number.isFinite(player.salary) || player.salary<=0) throw new Error("Invalid or duplicate player in NFL snapshot.");
    ids.add(player.id);
  }
  for (const lineup of snapshot.lineups) {
    if (!Array.isArray(lineup) || !lineup.length || lineup.some(id=>!ids.has(id)) || new Set(lineup).size!==lineup.length) {
      throw new Error("Invalid lineup in NFL snapshot.");
    }
  }
  return snapshot;
}

export function makeNflSnapshot(capture,request,result,finishedAt) {
  const {players,...settings}=request;
  const snapshot={
    version:1,sport:"NFL",slateId:String(capture.slateId),name:String(capture.name),
    capturedAt:capture.capturedAt,finishedAt,lockAt:capture.lockAt,
    settings:JSON.parse(JSON.stringify(settings,(key,value)=>
      typeof value==="number" && !Number.isFinite(value) ? null : value)),
    players:JSON.parse(JSON.stringify(players,(key,value)=>
      typeof value==="number" && !Number.isFinite(value) ? null : value)),
    lineups:result.lineups.map(lineup=>lineup.picks.map(({player})=>player.id))
  };
  validateNflSnapshot(snapshot);
  return snapshot;
}

function keyFor(snapshot) { return prefix+encodeURIComponent(snapshot.slateId); }

export function readStoredNflSnapshots(storage) {
  const snapshots=[];
  for (const key of Object.keys(storage).filter(key=>key.startsWith(prefix))) {
    try {
      const snapshot=JSON.parse(storage.getItem(key));
      validateNflSnapshot(snapshot);
      snapshots.push(snapshot);
    } catch {}
  }
  return snapshots.sort((a,b)=>b.capturedAt-a.capturedAt);
}

export function saveNflSnapshot(storage,snapshot) {
  validateNflSnapshot(snapshot);
  const key=keyFor(snapshot);
  const others=readStoredNflSnapshots(storage).filter(item=>item.slateId!==snapshot.slateId);
  for (const item of others.slice(maxSnapshots-1)) storage.removeItem(keyFor(item));
  storage.setItem(key,JSON.stringify(snapshot));
}

export function selectNflSnapshot(value,{slateId,lockAt}) {
  const snapshots=Array.isArray(value) ? value : [value];
  const matches=snapshots.filter(item=>item?.sport==="NFL" && item.slateId===String(slateId) && item.lockAt===lockAt);
  for (const snapshot of matches) validateNflSnapshot(snapshot);
  if (matches.length!==1) throw new Error("Select exactly one saved NFL snapshot for this slate and lock time.");
  return matches[0];
}
