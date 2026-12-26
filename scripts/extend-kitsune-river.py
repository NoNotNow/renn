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

def tunnel_portal():
    # A straight, open passage. The voussoirs follow a shallow elliptical arch
    # in the YZ plane, with two recessed courses of contrasting stone.
    masonry = ('75685c', '837565', '90816e', '7c7061')
    for side in (-1, 1):
        z = -96 + side * 8.4
        box('tunnel pier footing', (-176.7, .35, z), (7.2, .7, 2.6), rock)
        for course in range(4):
            box('tunnel pier course', (-176.7, .95 + course * .58, z),
                (6.8, .57, 1.65), masonry[(course + (side > 0)) % 4])
        box('tunnel impost', (-176.4, 2.95, z), (7.2, .38, 1.95), stone)
        # Rock is kept outside the opening and away from the river channel.
        for j in range(3):
            x = -175.5 - j * 3.8
            oval('tunnel flank rock', (x, 2.5 + j * .5, -96 + side * (13.1 + j * .5)),
                 (3.4, 4.8 + j * .5, 4.1), masonry[(j + 1) % 4])
            oval('tunnel moss shelf', (x - .5, 6.2 + j * .5, -96 + side * (13.3 + j * .5)),
                 (2.9, .65, 3.5), moss)
    for row in range(2):
        count = 15 if row == 0 else 17
        for j in range(count):
            t = math.pi * (j + .5) / count
            dy, dz = 4.3 * math.cos(t), -7.65 * math.sin(t)
            norm = math.hypot(dy, dz)
            ny, nz = -dz / norm, dy / norm
            offset = row * .87
            y = 2.9 + 4.3 * math.sin(t) + ny * offset
            z = -96 + 7.65 * math.cos(t) + nz * offset
            # Local Z follows the tangent. Slight overlap closes the joints.
            angle = math.atan2(-dy, dz)
            length = norm * math.pi / count * 1.10
            box('tunnel arch stone', (-173.8 - row * .38, y, z),
                (1.55, .88, length), masonry[(j + row * 2) % 4], (angle, 0, 0))
    box('tunnel crown stone', (-172.93, 7.55, -96), (.5, 1.35, 1.0), stone)
    box('tunnel crown inlay', (-172.65, 7.55, -96), (.08, .5, .5), gold,
        (math.pi / 4, 0, 0))
    # Stepped spandrels fill the shoulders above the opening behind the arch.
    for side in (-1, 1):
        for j in range(6):
            inner = j * 1.4
            bottom = 2.9 + 4.3 * math.sqrt(1 - (inner / 7.65) ** 2) + .25
            box('tunnel spandrel', (-176.7, (bottom + 8.9) / 2, -96 + side * (inner + .7)),
                (5.3, 8.9 - bottom, 1.4), masonry[(j + 1) % 4])
    # The roof starts above the arch crown; no slab closes the passage.
    box('tunnel roof rock', (-179, 9.5, -96), (10.4, 2.0, 20.8), rock)
    box('tunnel roof ledge', (-178.8, 10.55, -96), (10.8, .34, 21.3), stone)
    for j in range(10):
        box('tunnel upper stone course', (-173.66, 9.35, -105.36 + j * 2.08),
            (.35, 1.15, 2.04), masonry[(j + 1) % 4])
    box('tunnel cornice inlay', (-173.43, 10.02, -96), (.18, .16, 20.8), red)
    for j in range(5):
        z = -104.8 + j * 4.4
        oval('tunnel crown rock', (-179.5, 11.1 + .35 * (j % 2), z),
             (4.4, 1.7 + .25 * (j % 2), 3.1), masonry[j % 4])
        oval('tunnel crown moss', (-179.7, 12.35 + .35 * (j % 2), z),
             (3.7, .55, 2.8), moss)
    # Straight water and riverbed continue under the arch.
    box('tunnel riverbed', (-182.7, .035, -96), (15.5, .06, 18.4), stone)
    box('tunnel water', (-182.7, .128, -96), (15.5, .09, 14.4), water)
    for side in (-1, 1):
        z = -96 + side * 6.55
        box('tunnel shallow margin', (-182.7, .187, z), (15.5, .03, 1.3), shallows)
        z = -96 + side * 9.5
        cylinder('tunnel lantern foot', (-171.5, .25, z), .48, .5, rock)
        box('tunnel lantern post', (-171.5, 1.35, z), (.24, 2.3, .24), red)
        box('tunnel lantern', (-171.5, 2.75, z), (.72, .68, .72), 'f1d78e')
        box('tunnel lantern cap', (-171.5, 3.15, z), (.98, .18, .98), red)


tunnel_portal()


def update(text):
    world=json.loads(text)
    existing = [e for e in world['entities'] if e['id'].startswith(PREFIX)]
    if existing:
        # Replace only the portal suffix. Preserve all other world edits verbatim.
        first = 166
        if existing[first]['id'] != f'{PREFIX}{first:04}':
            raise ValueError('Unexpected river extension layout')
        tail = existing[first:]
        if any('tunnel' not in e['name'] and 'lantern cap' not in e['name'] for e in tail):
            raise ValueError('Unexpected entities after river extension')
        if any(e not in existing for e in world['entities'][world['entities'].index(tail[0]):]):
            raise ValueError('River extension is not the final world block')
        start = text.rfind('{', 0, text.index(f'"id": "{tail[0]["id"]}"'))
        end = text.rfind('{', 0, text.index(f'"id": "{tail[-1]["id"]}"'))
        _, consumed = json.JSONDecoder().raw_decode(text[end:])
        end += consumed
        addition = ',\n'.join('\n'.join('    '+line for line in json.dumps(e,ensure_ascii=False,indent=2).splitlines()) for e in entities[first:])
        result = text[:start] + addition[4:] + text[end:]
        json.loads(result)
        return result
    marker='\n  ],\n  "scripts":'
    if marker not in text: raise ValueError('Unexpected world formatting')
    addition=',\n'+',\n'.join('\n'.join('    '+line for line in json.dumps(e,ensure_ascii=False,indent=2).splitlines()) for e in entities)
    result=text.replace(marker,addition+marker,1)
    json.loads(result)
    return result

if __name__=='__main__':
    WORLD.write_text(update(WORLD.read_text()))
    print(f'Added {len(entities)} river extension entities')
