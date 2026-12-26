"""Add paired ornamental gardens beside the Kitsune palace."""
import json
import math
from pathlib import Path

WORLD = Path('public/exampleWorlds/self_hunt_rebuild/world.json')
PREFIX = 'kitsune_garden_'
entities = []

def add(label, shape, pos, color, rotation=(0, 0, 0), scale=(1, 1, 1), texture=None):
    mat = {'color': [int(color[i:i+2],16)/255 for i in (0,2,4)], 'roughness': .8}
    if texture:
        mat.update(color=[1,1,1], map=texture)
    entities.append({'id': f'{PREFIX}{len(entities):04}', 'name': 'Kitsune garden • '+label,
                     'bodyType': 'static', 'shape': shape, 'position': list(pos),
                     'rotation': list(rotation), 'scale': list(scale), 'material': mat})

def box(label, pos, size, color, rotation=(0,0,0), texture=None):
    add(label, dict(type='box', width=size[0], height=size[1], depth=size[2]), pos, color, rotation, texture=texture)

def cylinder(label, pos, radius, height, color, texture=None):
    add(label, dict(type='cylinder', radius=radius, height=height), pos, color, texture=texture)

def sphere(label, pos, scale, color):
    add(label, dict(type='sphere',radius=1), pos, color, scale=scale)

def cone(label, pos, radius, height, color):
    add(label, dict(type='cone',radius=radius,height=height), pos, color)

moss='587b50'; path='d3bea1'; dark='34252b'; red='a42728'; gold='d9b052'; pink='e9a7ae'; pale='f5ddd3'; water='438f97'; stone='8d8577'

def lantern(x,z):
    cylinder('lantern foundation',(x,.17,z),.7,.32,stone)
    cylinder('lantern column',(x,1.05,z),.2,1.5,dark)
    box('lantern base',(x,1.8,z),(1,.2,1),red)
    box('lantern chamber',(x,2.25,z),(.78,.8,.78),pale)
    for dx in (-.43,.43):
        box('lantern frame',(x+dx,2.25,z+.4),(.1,.85,.1),red)
    box('lantern top',(x,2.72,z),(1,.15,1),gold)
    cone('lantern roof',(x,2.95,z),.78,.5,dark)

def blossom_tree(x,z,seed):
    cylinder('cherry trunk',(x,1.55,z),.25,3.1,'604b45')
    for dx,dy,dz,r in [(-.9,0,0,1.25),(0,.5,0,1.4),(.9,.05,0,1.2),(0,.1,.8,1.1),(0,.1,-.8,1.1)]:
        sphere('cherry blossoms',(x+dx,3.25+dy,z+dz),(r,r*.75,r), pink if (seed+int(dx*10))%2 else pale)

def pond(x,z):
    cylinder('pond stone rim',(x,.13,z),4.6,.24,stone)
    cylinder('pond water',(x,.27,z),4.15,.06,water)
    cylinder('koi medallion',(x,.315,z),1.35,.03,'ffffff',texture='japanese-ukiyo-e-koi')
    for a in range(0,360,45):
        t=math.radians(a); sphere('pond rock',(x+4.4*math.cos(t),.34,z+4.4*math.sin(t)),(.52,.3,.4),stone)
    for a in (25,145,250):
        t=math.radians(a); sphere('water lily',(x+2.7*math.cos(t),.34,z+2.7*math.sin(t)),(.42,.12,.42),pink)

for side in (-1,1):
    # The central road and existing palace steps remain open. Side paths stay
    # outside the palace footprint and connect to the terrace at its front.
    box('garden lawn',(side*38,.055,-196),(28,.05,35),moss)
    box('garden outer path',(side*28,.105,-196),(3.8,.07,35),path)
    box('garden entrance path',(side*38,.11,-179),(24,.08,3.4),path)
    box('pond path',(side*38,.11,-211),(20,.08,3.0),path)
    for z in (-181,-192,-205): lantern(side*30.8,z)
    pond(side*41,-195)
    for i,(x,z) in enumerate(((34,-184),(47,-183),(34,-206),(47,-207))): blossom_tree(side*x,z,i)
    for z in (-187,-203):
        box('garden bench seat',(side*35,.65,z),(2.6,.22,.85),red)
        for dx in (-.9,.9): box('bench leg',(side*35+dx,.34,z),(.2,.6,.7),dark)
    for z in (-181,-189,-201,-210):
        for x in (49,51):
            sphere('azalea',(side*x,.48,z),(1,.55,.9), 'bc6b77' if z%2 else '83985c')
    # A low patterned standing screen is set outside all routes.
    box('ornamental screen frame',(side*50,2.15,-194),(1.2,4.0,5.6),red)
    box('ornamental wave screen',(side*49.32,2.25,-194),(.12,3.4,4.8),'ffffff',texture='japanese-seigaiha')
    box('screen roof',(side*50,4.3,-194),(1.8,.32,6.3),dark)


def update(text):
    world=json.loads(text)
    if any(e['id'].startswith(PREFIX) for e in world['entities']):
        raise ValueError('Garden already exists')
    for asset in ('japanese-seigaiha','japanese-ukiyo-e-koi'):
        if asset not in world['assets']:
            raise ValueError('Missing asset '+asset)
    marker='\n  ],\n  "scripts":'
    if marker not in text: raise ValueError('Unexpected world formatting')
    addition=',\n'+',\n'.join('\n'.join('    '+line for line in json.dumps(e,ensure_ascii=False,indent=2).splitlines()) for e in entities)
    result=text.replace(marker,addition+marker,1)
    json.loads(result)
    return result

if __name__=='__main__':
    WORLD.write_text(update(WORLD.read_text()))
    print(f'Added {len(entities)} garden entities')
