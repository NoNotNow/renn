"""Extend the Kitsune river through a western tunnel to an eastern lake."""
import json
import math
from pathlib import Path

WORLD = Path('public/exampleWorlds/self_hunt_rebuild/world.json')
PREFIX = 'kitsune_river_extension_'
entities = []
water = '287f89'
shallows = '54a6a4'
stone = '8b7464'
rock = '5f6662'
moss = '4a6345'
foam = 'b1d6c6'
gold = 'd2a65f'
red = '9f3430'


def add(label, shape, position, color, rotation=(0, 0, 0), scale=(1, 1, 1)):
    entities.append({
        'id': f'{PREFIX}{len(entities):04}', 'name': 'Kitsune river • '+label,
        'bodyType': 'static', 'shape': shape, 'position': list(position),
        'rotation': list(rotation), 'scale': list(scale),
        'material': {'color': [int(color[i:i+2],16)/255 for i in (0,2,4)], 'roughness': .8},
    })


def box(label, p, size, color, rotation=(0,0,0)):
    add(label, dict(type='box', width=size[0], height=size[1], depth=size[2]), p, color, rotation)


def cylinder(label, p, radius, height, color):
    add(label, dict(type='cylinder', radius=radius, height=height), p, color)


def oval(label, p, scale, color):
    add(label, dict(type='sphere', radius=1), p, color, scale=scale)


def center(x):
    return -80 + 3*math.sin(x/27) + 1.5*math.sin(x/13)


def segment(a,b,width):
    dx,dz=b[0]-a[0],b[1]-a[1]
    length=math.hypot(dx,dz)
    yaw=-math.atan2(dz,dx)
    x,z=(a[0]+b[0])/2,(a[1]+b[1])/2
    box('curved riverbed',(x,.032,z),(length+2,.06,width+4),stone,(0,yaw,0))
    box('river water',(x,.122,z),(length+2,.09,width),water,(0,yaw,0))
    nx,nz=-dz/length,dx/length
    for side in (-1,1):
        s=side*(width/2-.65)
        box('shallow margin',(x+nx*s,.18,z+nz*s),(length+2,.03,1.3),shallows,(0,yaw,0))
        for t in (.15,.58,.9):
            d=side*(width/2+1)
            oval('bank stone',(a[0]+dx*t+nx*d,.27,a[1]+dz*t+nz*d),(.8,.35,.65),rock)
    for t in (.3,.7):
        box('water ripple',(a[0]+dx*t,.185,a[1]+dz*t),(2.3,.018,.12),foam,(0,yaw,0))


# Each extension starts inside the end of the original stream, concealing seams.
west=[(-126,center(-126)),(-141,-79),(-153,-83),(-164,-91),(-175,-96)]
east=[(126,center(126)),(139,-85),(151,-91),(162,-102),(171,-113),(180,-122)]
for points in (west,east):
    for a,b in zip(points,points[1:]): segment(a,b,14.4)

# Circular lake with a quieter shallow rim and wooded edges.
cylinder('lake gravel basin',(190,.034,-127),24,.068,stone)
cylinder('lake shallows',(190,.115,-127),22,.09,shallows)
cylinder('lake water',(190,.168,-127),19.7,.04,water)
for i in range(28):
    a=math.tau*i/28
    # Leave an uninterrupted opening where the channel enters the lake.
    if 2.45 < a < 3.5:
        continue
    x,z=190+23*math.cos(a),-127+23*math.sin(a)
    oval('lakeside boulder',(x,.36,z),(1.2,.46,.9),rock)
for i in range(7):
    a=math.tau*i/7
    x,z=190+12*math.cos(a),-127+12*math.sin(a)
    oval('water lily leaf',(x,.21,z),(.8,.08,.8),'6f9c70')
    oval('water lily flower',(x,.34,z),(.33,.2,.33),'edb9bd')
for x,z in ((174,-144),(184,-150),(200,-150),(211,-141),(213,-119),(208,-109)):
    cylinder('lakeside tree trunk',(x,1.6,z),.32,3.2,'60483e')
    oval('lakeside blossoms',(x,3.8,z),(2.2,1.5,2.1),'dca6ab')
    oval('lakeside blossoms',(x+.8,4.4,z+.4),(1.5,1.1,1.5),'f1c7c2')

# A simple stone tunnel mouth at the western end, oriented along the river.
# Pillars and lintel form a real opening rather than covering the water.
for z in (-104,-88):
    box('tunnel stone pier',(-176,3.2,z),(5,6.4,3.0),rock)
    box('tunnel inset trim',(-173.4,3.2,z),(0.25,5.8,2.5),gold)
box('tunnel arch lintel',(-176,6.8,-96),(5,1.0,19),rock)
box('tunnel shadow inside',(-179,3,-96),(.25,5.8,14),'20212a')
oval('tunnel hillside north',(-178,2.6,-108),(10,4.5,6.5),moss)
oval('tunnel hillside south',(-178,2.6,-84),(10,4.5,6.5),moss)
box('tunnel capstone',(-176,7.4,-96),(6,.35,20),stone)
for z in (-104,-88):
    box('tunnel lantern post',(-171,1.6,z),(.25,3,.25),red)
    box('tunnel lantern',(-171,3.3,z),(.9,.75,.9),'f1d78e')
    box('lantern cap',(-171,3.75,z),(1.1,.2,1.1),red)


def update(text):
    world=json.loads(text)
    if any(e['id'].startswith(PREFIX) for e in world['entities']):
        raise ValueError('River extension already exists')
    marker='\n  ],\n  "scripts":'
    if marker not in text: raise ValueError('Unexpected world formatting')
    addition=',\n'+',\n'.join('\n'.join('    '+line for line in json.dumps(e,ensure_ascii=False,indent=2).splitlines()) for e in entities)
    result=text.replace(marker,addition+marker,1)
    json.loads(result)
    return result

if __name__=='__main__':
    WORLD.write_text(update(WORLD.read_text()))
    print(f'Added {len(entities)} river extension entities')
