"""Replace the original Kitsune shrine with an ornate grand palace."""
import json
import math
from pathlib import Path

WORLD = Path('public/exampleWorlds/self_hunt_rebuild/world.json')
PREFIX = 'kitsune_palace_'
entities = []
red = 'a91f25'
verm = 'd83a2e'
gold = 'e3b453'
ivory = 'f7e6d3'
dark = '281723'
roof = '3b2334'
stone = '80605b'


def add(label, shape, pos, color, rot=(0, 0, 0), texture=None):
    mat = {'color': [int(color[i:i+2],16)/255 for i in (0,2,4)], 'roughness': 0.65}
    if texture:
        mat.update(color=[1,1,1], map=texture)
    entities.append({'id': f'{PREFIX}{len(entities):04}', 'name': 'Kitsune Palace • '+label,
                     'bodyType': 'static', 'shape': shape, 'position': list(pos),
                     'rotation': list(rot), 'scale': [1,1,1], 'material': mat})


def box(label, p, size, color, rot=(0,0,0), texture=None):
    add(label, {'type':'box','width':size[0],'height':size[1],'depth':size[2]},p,color,rot,texture)


def cylinder(label,p,r,h,color):
    add(label, {'type':'cylinder','radius':r,'height':h},p,color)


def cone(label,p,r,h,color,rot=(0,0,0)):
    add(label, {'type':'cone','radius':r,'height':h},p,color,rot)


# Broad raised terrace and shallow, generous central stairway.
box('terrace foundation', (0,.26,-198), (46,.5,34), stone)
box('terrace dark border', (0,.56,-198), (44,.16,32), dark)
box('terrace paving', (0,.68,-198), (43,.1,31), ivory)
for i in range(5):
    box('ceremonial step', (0,.12+i*.11,-178.2-i*.75), (13+i*.5,.22,1.5), stone)
    box('step golden edge', (0,.24+i*.11,-177.48-i*.75), (13+i*.5,.035,.07), gold)

# Main hall and flanking wings form a wide symmetrical facade.
box('central hall', (0,5.75,-198), (25,10,19), ivory)
for side in (-1,1):
    x=side*17
    box('wing', (x,4.05,-198), (9,6.6,17), ivory)
    box('wing base', (x,.92,-198), (10,.45,18), red)
    for dx in (-3.8,0,3.8):
        box('wing column', (x+dx,4.0,-189.42), (.38,6.1,.4), red)
    box('wing lintel', (x,6.7,-189.38), (8.8,.35,.4), gold)
    box('wing window surround', (x,3.9,-189.34), (5,3.6,.18), dark)
    box('wing golden screen', (x,3.9,-189.22), (4.7,3.3,.09), gold)
    for dx in (-1.5,-.5,.5,1.5):
        box('wing window lattice', (x+dx,3.9,-189.15), (.12,3.25,.1), red)
    for y in (3.0,4.0,5.0):
        box('wing window lattice', (x,y,-189.14), (4.65,.1,.1), red)

# Recessed entrance, crest and richly layered front elevation.
box('entry surround', (0,4.0,-188.42), (7.4,6.5,.28), gold)
box('entry shadow', (0,3.9,-188.23), (6.6,6,.18), dark)
for x in (-2.0,2.0):
    box('lacquer door', (x,3.55,-188.1), (2.5,4.8,.14), red)
    cylinder('door handle', (x+(.5 if x<0 else -.5),3.3,-187.96), .18,.16,gold)
box('crest frame', (0,8.35,-188.34), (5.4,5.4,.28), gold)
box('nine tails crest', (0,8.35,-188.13), (4.95,4.95,.14), ivory, texture='kitsune-nine-tails')
for x in (-11.6,-8,-4,4,8,11.6):
    box('vermilion column', (x,5.7,-188.27), (.48,9.7,.55), red)
    box('column foot', (x,1.05,-188.27), (.82,.45,.85), dark)
    box('column capital', (x,10.45,-188.27), (.9,.36,.85), gold)
for y in (2,7.0,10.6):
    box('facade beam', (0,y,-188.2), (24,.26,.45), red if y<10 else gold)
for side in (-1,1):
    for dx in (5.8,9.7):
        x=side*dx
        box('facade screen surround', (x,4.4,-188.12), (3.05,3.8,.15), dark)
        box('facade screen', (x,4.4,-188.0), (2.78,3.5,.08), gold)
        for yy in (3.3,4.4,5.5):
            box('screen lattice', (x,yy,-187.93), (2.7,.11,.08), red)
        box('screen lattice', (x,4.4,-187.92), (.11,3.45,.08), red)

# Supported upper storeys bridge every roof tier to the floor below.
box('central roof support beam', (0,10.87,-198), (24,.45,18.5), red)
box('middle storey wall', (0,12.85,-198), (16,2.2,12), ivory)
box('upper storey wall', (0,15.65,-198), (9.5,2.2,7.0), ivory)
for width, depth, y in ((16,12,12.85),(9.5,7,15.65)):
    for side in (-1,1):
        box('upper storey corner post', (side*(width/2-.2),y,-198+depth/2), (.4,2.25,.4), red)
    box('upper storey lintel', (0,y+.95,-198+depth/2+.03), (width,.23,.25), gold)
    box('cloud pattern frieze', (0,y,-198+depth/2+.09), (width-.8,1.35,.1), ivory, texture='chinese-cloud-pattern')
for side in (-1,1):
    box('wing wave frieze', (side*17,6.15,-189.14), (7.5,.75,.1), ivory, texture='japanese-seigaiha')

# Stacked sweeping eaves with gold bands and upturned ends.
def roof_tier(x,z,y,width,depth):
    box('deep roof eave', (x,y,z), (width,.5,depth), roof)
    box('gold eave edge', (x,y+.27,z+depth/2-.08), (width,.14,.18), gold)
    box('upper roof tier', (x,y+.55,z), (width*.82,.55,depth*.79), roof)
    box('roof ridge', (x,y+.93,z), (width*.7,.2,.6), red)
    for side in (-1,1):
        box('upturned roof tip', (x+side*(width/2-.1),y+.38,z+depth/2-.25),
            (2,.24,.8), gold, (0,0,side*.24))
        cone('ridge finial', (x+side*width*.3,y+1.35,z), .25,.75,gold)

roof_tier(0,-198,11.2,29,23)
roof_tier(0,-198,14.0,21,17)
roof_tier(0,-198,16.8,13,11)
for x in (-17,17):
    roof_tier(x,-198,7.2,11.5,20)

# A continuous rail and uprights anchor the tail ornaments to the roof.
box('crest supporting base', (0,18.0,-198), (12.5,.4,1.2), red)
box('crest supporting rail', (0,18.5,-198), (12.5,.35,.65), gold)
for i in range(9):
    a=(i-4)*.2
    x=math.sin(a)*8
    box('crest upright', (x,18.45,-198), (.24,1.0,.3), gold)

# Nine gold-tipped tails fan out above the ridge.
for i in range(9):
    a=(i-4)*.2
    x=math.sin(a)*8
    y=19.2+math.cos(a)*1.3
    cone('nine-tail crest plume',(x,y,-198),.42,3.2,ivory if i%2==0 else verm,(0,0,-a))
    cone('golden tail tip',(x+math.sin(a)*1.15,y+math.cos(a)*1.15,-198),.23,.85,gold,(0,0,-a))

# Lanterns, banners and ornate guardian columns frame the entrance.
for side in (-1,1):
    x=side*8.6
    cylinder('lantern stone foot',(x,1.05,-180.8),.75,.7,dark)
    cylinder('lantern pedestal',(x,1.9,-180.8),.3,1.1,red)
    box('lantern body',(x,2.9,-180.8),(1.2,1.2,1.2),gold)
    box('lantern paper',(x,2.9,-180.15),(.9,.9,.09),ivory)
    cone('lantern cap',(x,3.7,-180.8),.9,.55,roof)
    box('banner post',(side*13.4,4.5,-185),(.24,7.5,.24),dark)
    box('banner hanging',(side*13.4,5.7,-184.84),(2.2,3.3,.1),red)
    box('banner gold border',(side*13.4,5.7,-184.76),(1.8,2.9,.07),gold)
    box('banner kitsune emblem',(side*13.4,5.7,-184.69),(1.5,1.5,.06),ivory,texture='kitsune-nine-tails')


def update(text):
    world=json.loads(text)
    for texture in ('kitsune-nine-tails', 'chinese-cloud-pattern', 'japanese-seigaiha'):
        if texture not in world['assets']:
            raise ValueError(f'Missing texture: {texture}')
    old=[e['id'] for e in world['entities'] if e['id'].startswith(PREFIX)]
    if not old:
        old=[f'kitsune_district_{i:04d}' for i in range(287,312)]
    ids={e['id'] for e in world['entities']}
    if not all(i in ids for i in old):
        raise ValueError('Original shrine is missing or changed')
    # The original shrine occupies a contiguous sequence of formatted objects.
    start=text.rfind('    {',0,text.index('"id": "'+old[0]+'"'))
    last=text.rfind('    {',0,text.index('"id": "'+old[-1]+'"'))
    _, length=json.JSONDecoder().raw_decode(text[last:].lstrip())
    end=last+4+length
    new=',\n'.join('\n'.join('    '+line for line in json.dumps(e,ensure_ascii=False,indent=2).splitlines()) for e in entities)
    result=text[:start]+new+text[end:]
    json.loads(result)
    return result


if __name__=='__main__':
    WORLD.write_text(update(WORLD.read_text()))
    print(f'Created {len(entities)} palace entities')
