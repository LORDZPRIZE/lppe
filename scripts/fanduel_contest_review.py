#!/usr/bin/env python3
"""Post-slate FanDuel exposure and ROI audit. Never use final results as pre-lock predictions."""
import argparse,csv,json,re,collections,statistics
from pathlib import Path
P=re.compile(r'(PG|SG|SF|PF|C|QB|RB|WR|TE|D|DST)\s+(.+?)\s+\((\d+-\d+)\)(?=,\s*(?:PG|SG|SF|PF|C|QB|RB|WR|TE|D|DST)\s+|$)')
def num(s):
 try:return float(str(s).replace('$','').replace(',','').replace('%',''))
 except (ValueError,TypeError):return None
def analyze(path,username):
 entries=0;user=[];stats={};top=collections.Counter();metadata=collections.defaultdict(set)
 with open(path,encoding='utf-8-sig',newline='') as f:
  for row in csv.DictReader(f):
   info=(row.get('Contest Info') or '').strip()
   value=(row.get('Contest Value') or '').strip()
   if info and value:metadata[info].add(value)
   if not row.get('EntryId'):continue
   entries+=1
   name=re.sub(r'\s*\(\d+/\d+\)\s*$','',row.get('EntryName','')).strip()
   picks=[{'slot':slot,'name':player,'id':pid} for slot,player,pid in P.findall(row.get('Lineup') or '')]
   rank=int(row['Rank']) if row.get('Rank','').isdigit() else None
   if rank is not None and rank<=20:
    for p in picks:top[p['id']]+=1
   if name.casefold()==username.casefold():
    user.append({'rank':rank,'score':num(row.get('Points')),'gross_winnings':num(row.get('Won')) or 0,'picks':picks})
   m=re.match(r'(.+?)\s+\((\d+-\d+)\)',row.get('Player',''))
   if m:stats[m.group(2)]={'name':m.group(1),'actual_fpts':num(row.get('FPTS')),'salary':num(row.get('Salary')),'ownership_pct':num(row.get('%Drafted'))}
 if not user:raise ValueError('Username not found in the supplied contest.')
 exposure=collections.Counter(p['id'] for e in user for p in e['picks'])
 players=[]
 for pid,n in exposure.most_common():
  s=stats.get(pid,{})
  players.append({'name':s.get('name') or next(p['name'] for e in user for p in e['picks'] if p['id']==pid),'appearances':n,'exposure_pct':round(n*100/len(user),1),'actual_fpts':s.get('actual_fpts'),'salary':s.get('salary'),'field_ownership_pct':s.get('ownership_pct'),'top20_appearances':top[pid]})
 scores=[e['score'] for e in user if e['score'] is not None]
 gross=round(sum(e['gross_winnings'] for e in user),2)
 fee_values={num(v) for v in metadata.get('Entry Fee',set())}
 fee=next(iter(fee_values)) if len(fee_values)==1 else None
 seats_values={int(num(v)) for v in metadata.get('Seats Filled',set()) if num(v) is not None}
 seats_filled=next(iter(seats_values)) if len(seats_values)==1 else None
 total_seats_values={int(num(v)) for v in metadata.get('Total Seats',set()) if num(v) is not None}
 total_seats=next(iter(total_seats_values)) if len(total_seats_values)==1 else None
 entry_cost=round(fee*len(user),2) if fee is not None else None
 net=round(gross-entry_cost,2) if entry_cost is not None else None
 field_complete=seats_filled==entries if seats_filled is not None else None
 paid=sum(e['gross_winnings']>0 for e in user)
 ranked=[e['rank'] for e in user if e['rank'] is not None]
 top3_places=int(entries*.03)
 top5_places=int(entries*.05)
 contest={key:next(iter(values)) for key,values in metadata.items() if len(values)==1}
 return {'platform':'FanDuel','source':Path(path).name,'username':username,'contest':contest,
  'contest_entries':entries,'seats_filled':seats_filled,'total_seats':total_seats,'field_size_verified':field_complete,
  'user_entries':len(user),'mean_user_score':round(statistics.mean(scores),2) if scores else None,
  'best_rank':min(ranked) if ranked else None,'paid_entries':paid,'payout_rate':round(paid/len(user),4) if user else None,
  'top3_cutoff_rank':top3_places,'top3_entries':sum(rank<=top3_places for rank in ranked),
  'top5_cutoff_rank':top5_places,'top5_entries':sum(rank<=top5_places for rank in ranked),
  'gross_winnings':gross,'entry_fee_per_entry':fee,'entry_cost':entry_cost,'net_profit':net,
  'roi_pct':round(100*net/entry_cost,2) if entry_cost else None,
  'entry_fee_source':'FanDuel contest metadata' if fee is not None else None,
  'user_lineups':sorted(user,key=lambda e:e['rank'] or 999999),'player_exposure':players,
  'warning':'Hindsight-only contest audit; do not use final scores, field ranks or winning rosters as pre-lock features.'}
if __name__=='__main__':
 a=argparse.ArgumentParser();a.add_argument('csv');a.add_argument('--username',default='Stayonthesidelinez');a.add_argument('--output');v=a.parse_args();result=json.dumps(analyze(v.csv,v.username),indent=2)
 if v.output:Path(v.output).write_text(result)
 else:print(result)
