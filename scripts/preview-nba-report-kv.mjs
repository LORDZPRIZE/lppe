// One-shot operator-controlled preview proof only. No production target,
// provider retries, credentials in output, or schedule activation.
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const preview = "01f25dfd91cd490fb082232625f02d5f"; // isolated binding in wrangler.toml
const quarter = 900000, maxBytes = 1024 * 1024;
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
function checkBudget(budget, now) {
  const validInt = n => Number.isSafeInteger(n) && n >= 0;
  if (budget?.plan !== "free" || !validInt(budget.observedAt) ||
      budget.observedAt > now || now - budget.observedAt > 600000 ||
      new Date(budget.observedAt).toISOString().slice(0,10) !== new Date(now).toISOString().slice(0,10) ||
      !validInt(budget.reads) || !validInt(budget.mutations) || !validInt(budget.storageMB) ||
      budget.reads > 90000 || budget.mutations > 800 || budget.storageMB > 800) {
    throw new Error("Fresh conservative free-tier quota receipt required");
  }
}
export async function publishPreviewReport(receipt, {
  accountId, token, budget, now = Date.now(),
  clock = Date.now, request = (...args) => fetch(...args)
} = {}) {
  checkBudget(budget, now);
  if (!/^[a-f0-9]{32}$/i.test(accountId ?? "") || typeof token !== "string" || !token.trim())
    throw new Error("Dedicated preview credential and account required");
  const { at, key, data, expiresAt, count } = receipt ?? {};
  if (!Number.isSafeInteger(at) || at !== Math.floor(now / quarter) * quarter ||
      expiresAt !== at + 2 * quarter || expiresAt - now < 60000 ||
      key !== "nba-official-report-bridge/v1/" + at ||
      !(data instanceof Uint8Array) || data.length < 4 || data.length > maxBytes ||
      !Number.isSafeInteger(count) || count < 1 ||
      data[0] !== 37 || data[1] !== 80 || data[2] !== 68 || data[3] !== 70)
    throw new Error("Validated current-edition binary receipt required");
  return roundTrip({key,data,expiresAt},{
    accountId,token,budget,now,clock,request,
    stillCurrent: writeAt => Math.floor(writeAt / quarter) * quarter === at
  }).then(result=>({...result,at:new Date(at).toISOString(),rows:count,mode:"official_report"}));
}
// A transport-only probe uses a separate key that the official report reader
// cannot recognize, non-report binary bytes, and an absolute five-minute TTL.
export async function publishPreviewProbe({
  accountId,token,budget,now=Date.now(),clock=Date.now,
  request=(...args)=>fetch(...args)
}={}) {
  checkBudget(budget,now);
  if (!/^[a-f0-9]{32}$/i.test(accountId ?? "") || typeof token !== "string" || !token.trim())
    throw new Error("Dedicated preview credential and account required");
  const data=new Uint8Array([0,255,128,1,76,80,80,69,10]);
  const minute=Math.floor(now/60000)*60000;
  const key="lppe-transport-probe/v1/"+minute;
  const expiresAt=minute+300000;
  const result=await roundTrip({key,data,expiresAt},{
    accountId,token,budget,now,clock,request,
    stillCurrent: writeAt => Math.floor(writeAt/60000)*60000===minute
  });
  return {...result,mode:"synthetic_transport_only",rows:0};
}
async function roundTrip({key,data,expiresAt},{accountId,token,budget,now,clock,request,stillCurrent}) {
  // Deliberately no caller-selectable namespace, no retries, no raw response log.
  const url = "https://api.cloudflare.com/client/v4/accounts/" + accountId +
    "/storage/kv/namespaces/" + preview + "/values/" + encodeURIComponent(key);
  const expiration = String(expiresAt / 1000);
  const headers = { Authorization: "Bearer " + token };
  const call = async (url, options) => {
    try { return await request(url, {...options, redirect: "error", signal: AbortSignal.timeout(15000)}); }
    catch { throw new Error("Preview KV transport failed; do not retry blindly"); }
  };
  const writeAt = clock();
  checkBudget(budget, writeAt);
  if (writeAt < now || !stillCurrent(writeAt) || expiresAt - writeAt < 60000)
    throw new Error("Report expired or edition changed before write");
  const write = await call(url + "?expiration=" + expiration, {
    method:"PUT", headers:{...headers,"Content-Type":"application/octet-stream"}, body:data
  });
  if (!write.ok) throw new Error("Preview KV write refused: HTTP " + write.status);
  let result;
  try { result = await write.json(); } catch { throw new Error("Preview KV write receipt invalid"); }
  if (result?.success !== true) throw new Error("Preview KV write not confirmed");
  if (clock() >= expiresAt) throw new Error("Report expired before readback");
  const read = await call(url,{ method:"GET", headers });
  if (!read.ok) throw new Error("Preview readback unavailable: HTTP " + read.status);
  if (read.headers.get("expiration") !== expiration) throw new Error("Preview expiry did not match original edition");
  let bytes;
  try { bytes = new Uint8Array(await read.arrayBuffer()); } catch { throw new Error("Preview readback failed"); }
  if (clock() >= expiresAt || bytes.length !== data.length || hash(bytes) !== hash(data))
    throw new Error("Preview readback not identical or expired");
  return { namespace:"isolated_preview", expiresAt:new Date(expiresAt).toISOString(),
    bytes:data.length, sha256:hash(data), writeVerified:true, readbackVerified:true };
}
async function main() {
  const now = Date.now();
  const counter=value=>/^(0|[1-9]\d*)$/.test(value??"")?Number(value):NaN;
  const budget = {plan:process.env.LPPE_PREVIEW_KV_PLAN,
    observedAt:Date.parse(process.env.LPPE_PREVIEW_KV_OBSERVED_AT ?? ""),
    reads:counter(process.env.LPPE_PREVIEW_KV_READS),
    mutations:counter(process.env.LPPE_PREVIEW_KV_MUTATIONS),
    storageMB:counter(process.env.LPPE_PREVIEW_KV_STORAGE_MB)};
  checkBudget(budget,now);
  if (!process.env.LPPE_REPORT_PREVIEW_KV_TOKEN || !/^[a-f0-9]{32}$/i.test(process.env.CLOUDFLARE_ACCOUNT_ID ?? ""))
    throw new Error("Dedicated KV-only credential and account required");
  const mode=process.env.LPPE_PREVIEW_MODE ?? "official_report";
  const options={now,budget,accountId:process.env.CLOUDFLARE_ACCOUNT_ID,token:process.env.LPPE_REPORT_PREVIEW_KV_TOKEN};
  if (mode==="synthetic_transport_only") {
    console.log(JSON.stringify(await publishPreviewProbe(options))); return;
  }
  if(mode!=="official_report")throw new Error("Invalid preview mode");
  const tip = Date.parse(process.env.LPPE_PREVIEW_NBA_TIP_ISO ?? "");
  const pacific = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Los_Angeles"});
  if (!Number.isFinite(tip) || tip <= now || tip-now > 2*60*60000 || pacific.format(tip)!==pacific.format(now))
    throw new Error("Verified ordinary upcoming NBA tip within two hours required");
  const {collectOfficialReport} = await import("./capture-nba-official-report.mjs");
  const receipt = await collectOfficialReport(now);
  console.log(JSON.stringify(await publishPreviewReport(receipt,{
    now, budget, accountId:process.env.CLOUDFLARE_ACCOUNT_ID, token:process.env.LPPE_REPORT_PREVIEW_KV_TOKEN
  })));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  main().catch(() => { console.error("Preview publication not verified; inspect guarded prerequisites, do not retry blindly."); process.exitCode=1; });
