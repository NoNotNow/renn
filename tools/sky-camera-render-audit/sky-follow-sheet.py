from PIL import Image,ImageDraw
from pathlib import Path
import sys
import json
for p in Path(sys.argv[1]).iterdir():
 if not p.is_dir(): continue
 fs=sorted(p.glob('*.png'))
 if not fs: continue
 metrics=p/'metrics.json'
 frames={str(r['index']).zfill(5):r['frame'] for r in json.loads(metrics.read_text())} if metrics.exists() else {}
 w,h=256,144
 cols=4
 sheet=Image.new('RGB',(cols*w,((len(fs)+cols-1)//cols)*(h+20)), '#161b23')
 d=ImageDraw.Draw(sheet)
 for n,f in enumerate(fs):
  x=n%cols*w;y=n//cols*(h+20)
  sheet.paste(Image.open(f).resize((w,h)),(x,y))
  d.text((x+4,y+h+3),'Frame '+str(frames.get(f.stem,f.stem)),fill='white')
 sheet.save(p.parent/(p.name+'-contact.png'))
