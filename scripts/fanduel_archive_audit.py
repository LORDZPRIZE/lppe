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

def reconciled_audit(conn, handle):
    """Read the private contests/lineups snapshot without joining repeated source copies."""
    contests, sports = [], {}
    percentages = (1, 3, 5, 10, 20)
    for contest in conn.execute("SELECT id,sport,start_time,entries,fee_cents FROM contests ORDER BY start_time,id"):
        key, sport, start, size, fee = contest
        record = {"contest":key, "sport":sport, "start_time":start, "field_size":size}
        if not isinstance(size, int) or size <= 0:
            contests.append(dict(record, status="incomplete_field"))
            continue
        limits = {str(p): (size*p+99)//100 for p in percentages}
        cutoffs = ", ".join("min(CASE WHEN rank<=? THEN points END)" for _ in percentages)
        field = conn.execute(f"""
            SELECT count(*), count(points), count(CASE WHEN rank BETWEEN 1 AND ? THEN 1 END),
                   max(CASE WHEN rank=1 THEN points END), min(CASE WHEN won_cents>0 THEN points END),
                   {cutoffs}
            FROM lineups WHERE contest_id=?""", (size,*limits.values(),key)).fetchone()
        if field[0] != size or field[2] != size:
            contests.append(dict(record, status="incomplete_field"))
            continue
        own = conn.execute("""SELECT rank,won_cents,roster_key FROM lineups
            WHERE contest_id=? AND lower(username)=lower(?)""", (key,handle)).fetchall()
        if not own:
            continue
        ranks = [r["rank"] for r in own]
        rosters = collections.Counter(r["roster_key"] for r in own if r["roster_key"])
        metrics = {"entries":len(own), "first_place":ranks.count(1),
                   "top_100":sum(r<=100 for r in ranks),
                   "fee_cents":fee*len(own) if fee is not None else None,
                   "payout_cents":sum(r[1] for r in own) if all(r[1] is not None for r in own) else None,
                   "duplicate_player_sets":sum(n-1 for n in rosters.values()),
                   "missing_rosters":sum(not r[2] for r in own)}
        for p, limit in limits.items():
            metrics[f"top_{p}_percent"] = sum(r<=limit for r in ranks)
        totals = sports.setdefault(sport, {})
        for name, value in metrics.items():
            prior = totals.get(name, 0)
            totals[name] = prior+value if prior is not None and value is not None else None
        contests.append(dict(record, **metrics, status="settled_descriptive_only",
            best_rank=min(ranks), field_scored=field[1], complete_field_scores=field[1]==size,
            winning_score=field[3], lowest_observed_paid_score=field[4],
            score_at_rank=dict(zip(limits,field[5:]))))
    for item in [*contests,*sports.values()]:
        cost, payout = item.get("fee_cents"), item.get("payout_cents")
        net = payout-cost if cost is not None and payout is not None else None
        item.update(net_cents=net, roi=net/cost if cost and net is not None else None)
    return {"scope":"Settled results by recorded rank. Cutoffs use observed scores at or above the rounded-up rank boundary.",
            "contests":contests, "by_sport":sports, "entries":sum(x["entries"] for x in sports.values()),
            "export_matches":None, "export_mismatches":None, "export_ambiguous":None,
            "warning":"This snapshot cannot establish pre-lock projections, model version or optimizer attribution."}

def audit(path, handle):
    conn=sqlite3.connect(Path(path).resolve().as_uri()+"?mode=ro",uri=True)
    conn.row_factory=sqlite3.Row
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if {"contests","lineups"} <= tables and "entries" not in tables:
        try:
            return reconciled_audit(conn, handle)
        finally:
            conn.close()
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
