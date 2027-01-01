import json,sys,statistics
from pathlib import Path
for p in Path(sys.argv[1]).glob('*/metrics.json'):
 a=json.loads(p.read_text())
 def stats(k):
  v=sorted(r[k] for r in a[2:])
  return dict(mean=round(statistics.mean(v),3),p95=round(v[int((len(v)-1)*.95)],3),max=round(v[-1],3))
 keys = ['mad','accel','aba','camStep','camAccel'] if 'aba' in a[0] else ['mad','accel','camStep','camAccel']
 print(p.parent.name,'samples',len(a),{k:stats(k) for k in keys})
 for k in ['accel','camAccel']:
  print(' top',k,[(r['frame'],round(r[k],3)) for r in sorted(a[2:],key=lambda r:r[k],reverse=True)[:8]])
