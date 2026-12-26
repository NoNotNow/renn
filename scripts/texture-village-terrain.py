"""Texture the existing terrain in the example world while preserving its geometry."""
import json
from pathlib import Path

WORLD = Path('public/exampleWorlds/self_hunt_rebuild/world.json')
STONE = '32254bdb72b2477224edbcfd2e6228d7'
GRASS = 'caner-ercan-highresscreenshot00014-kopya'


def terrain_texture(entity):
    name = entity.get('name', '')
    if name in ('Country • rolling hill', 'Kitsune terrain • mossy forest floor'):
        return GRASS, (5, 5, 1)
    if name in ('Kitsune terrain • wooded ridge', 'Kitsune terrain • distant foothill'):
        return GRASS, (3, 3, 1)
    if name in ('Basalt outcrop', 'Kitsune terrain • bank stone'):
        return STONE, (1, 1, 1)
    if name.endswith(' • embankment') or name == 'Nocturne road embankment':
        return STONE, (4, 2, 1)
    if name == 'Kitsune terrain • gravel bed':
        return STONE, (3, 2, 1)
    return None


def update(text):
    doc = json.loads(text)
    changes = []
    for entity in doc['entities']:
        selected = terrain_texture(entity)
        if selected is None:
            continue
        texture, repeat = selected
        if texture not in doc['assets']:
            raise ValueError(f'Missing terrain texture {texture}')
        marker = '"id": ' + json.dumps(entity['id'])
        at = text.find(marker)
        start = text.rfind('    {', 0, at)
        if at < 0 or start < 0:
            raise ValueError(f"Cannot find entity {entity['id']}")
        _, length = json.JSONDecoder().raw_decode(text[start:].lstrip())
        end = start + 4 + length
        material = entity.setdefault('material', {})
        material.update(map=texture, mapRepeat=list(repeat),
                        mapWrapS='mirroredRepeat', mapWrapT='mirroredRepeat')
        replacement = '\n'.join('    ' + line for line in json.dumps(entity, ensure_ascii=False, indent=2).splitlines())
        changes.append((start, end, replacement))
    if not changes:
        raise ValueError('No matching terrain entities found')
    for start, end, replacement in reversed(changes):
        text = text[:start] + replacement + text[end:]
    json.loads(text)
    return text


if __name__ == '__main__':
    WORLD.write_text(update(WORLD.read_text()))
    print('Applied grass and stone textures to terrain')
