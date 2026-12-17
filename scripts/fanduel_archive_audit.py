#!/usr/bin/env python3
"""Private, read-only historical performance audit; never treat settled fields as pregame input."""
import argparse, collections, datetime, json, sqlite3
from pathlib import Path

def safe_time(value):
    try:
        t=datetime.datetime.fromisoformat(value.replace("Z","+00:00"))
        return t if t.tzinfo else None
    except (AttributeError,ValueError,TypeError):
        return None

def audit(path, handle):
    conn=sqlite3.connect(Path(path).resolve().as_uri()+"?mode=ro",uri=True)
    conn.row_factory=sqlite3.Row
    contests=[]; matched=set(); mismatched=set(); ambiguous=set(); linked=collections.defaultdict(set)
    for r in conn.execute("SELECT payload_json FROM fd_optimizer_builds"):
        data=json.loads(r["payload_json"]); names,values=data.get("header",[]),data.get("row",[])
        if len(names)!=len(values) or "entry_id" not in names or "contest_id" not in names: continue
        entry=values[names.index("entry_id")]; contest=str(values[names.index("contest_id")]).split("-")[-1]
        ids=tuple(sorted(str(v) for n,v in zip(names,values) if n not in ("entry_id","contest_id","contest_name","entry_fee") and str(v) and "-" in str(v)))
        if entry and ids: linked[(contest,entry)].add(ids)
    for c in conn.execute("SELECT contest_id,sport,seats_filled,fee_cents FROM contests ORDER BY starts_at,contest_id"):
        key=c["contest_id"]; n=c["seats_filled"]
        field=conn.execute("SELECT count(*) AS n,count(rank) AS ranked,count(points) AS scored,avg(points) AS mean,max(points) AS first FROM entries WHERE contest_id=?",(key,)).fetchone()
        if not n or n!=field["n"] or n!=field["ranked"]:
            contests.append({"contest":key,"sport":c["sport"],"status":"incomplete_field"});continue
        own=conn.execute("SELECT entry_id,rank,points,payout_cents,lineup_json FROM entries WHERE contest_id=? AND lower(handle)=lower(?) ORDER BY entry_id",(key,handle)).fetchall()
        if not own:continue
        if any(r["rank"]<1 or r["rank"]>n for r in own):raise ValueError("Invalid rank")
        scores=[r["points"] for r in own if r["points"] is not None]; fee=c["fee_cents"]
        for r in own:
            k=(key,r["entry_id"]); variants=linked.get(k,set())
            if not variants or not r["lineup_json"]:continue
            ids=tuple(sorted(x["playerId"] for x in json.loads(r["lineup_json"])))
            if len(variants)>1:ambiguous.add(k)
            elif ids in variants:matched.add(k)
            else:mismatched.add(k)
        places=lambda pct:max(1,(n*pct+99)//100)
        portfolios=collections.Counter(tuple(sorted(x["playerId"] for x in json.loads(r["lineup_json"]))) for r in own if r["lineup_json"])
        contests.append({"contest":key,"sport":c["sport"],"status":"settled_descriptive_only","field_size":n,"field_scored":field["scored"],"complete_field_scores":field["scored"]==n,"entries":len(own),"field_mean_observed_only":field["mean"],
            "mean_score":sum(scores)/len(scores) if scores else None,"best_rank":min(r["rank"] for r in own),"best_score":max(scores) if scores else None,"highest_observed_score":field["first"],
            "top_1_percent":sum(r["rank"]<=places(1) for r in own),"top_3_percent":sum(r["rank"]<=places(3) for r in own),
            "fee_cents":fee*len(own) if fee is not None else None,
            "payout_cents":sum(r["payout_cents"] for r in own) if all(r["payout_cents"] is not None for r in own) else None,
            "duplicate_player_sets":sum(n-1 for n in portfolios.values())})
    projections=conn.execute("SELECT recorded_at,projection FROM fd_pregame_projections").fetchall()
    # Even a timestamp alone is insufficient: exact matched slate, salary pool,
    # versioned inputs and submitted portfolio must all be present.
    report={"scope":"settled historical audit; not out-of-sample optimizer backtest",
      "contests":contests,"entries":sum(c.get("entries",0) for c in contests),
      "export_matches":len(matched),"export_mismatches":len(mismatched),"export_ambiguous":len(ambiguous),
      "projection_artifact_rows":len(projections),"projection_rows_with_timezone_timestamp":sum(safe_time(r["recorded_at"]) is not None and r["projection"] is not None for r in projections),
      "warning":"No optimizer accuracy/ROI attribution from exports without verified pre-lock provenance. Use gradeContest for prospective matched portfolios."}
    conn.close();return report
if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("database");p.add_argument("--handle",required=True);p.add_argument("--output",type=Path)
    a=p.parse_args(); text=json.dumps(audit(a.database,a.handle),indent=2)
    if a.output:a.output.write_text(text+"\n")
    else:print(text)
