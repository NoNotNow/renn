/** Verify the model migration without running a simulation. */
import assert from 'node:assert/strict'
import { readFile, access } from 'node:fs/promises'
import path from 'node:path'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { Box3, Vector3 } from 'three'

const file=process.argv[2] ?? 'public/exampleWorlds/self_hunt_rebuild/world.json'
const world=JSON.parse(await readFile(file,'utf8'))
const ids=new Set()
for(const e of world.entities) {
  assert(!ids.has(e.id), 'Duplicate entity '+e.id)
  ids.add(e.id)
  if(e.model) assert(world.assets[e.model]?.type==='model', 'Missing model '+e.model)
  if(e.id.startsWith('baked-visual-')) {
    assert.equal(e.colliderEnabled,false,'Visual must have no collider '+e.id)
    assert.equal(e.shape?.type,'box')
  }
  if(e.id.startsWith('baked-proxy-nox-') || e.id.startsWith('nox-dais-proxy-')) {
    assert.equal(e.visible,false)
    assert.equal(e.shape?.type,'box')
  }
  assert.notEqual(e.shape?.type,'trimesh','Unexpected triangle collider '+e.id)
}
for(const [id,asset] of Object.entries(world.assets)) {
  if(!id.startsWith('baked-assembly-') &&
     !['forest-fir','cedar','flowering-shrub','nox-walker','nox-humanoid','nox-spore'].includes(id)) continue
  await access(path.resolve(path.dirname(file),asset.path))
}
for(const id of ['forest-fir','cedar','flowering-shrub','nox-walker','nox-humanoid','nox-spore']) {
  const b=await readFile(path.resolve(path.dirname(file),world.assets[id].path))
  const gltf=await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'')
  const s=new Box3().setFromObject(gltf.scene).getSize(new Vector3())
  assert(s.y>0 && s.z>0 && s.x>0)
  assert(s.z<Math.max(s.x,s.y),'Unexpected Z-up model '+id)
  console.log(id,s.toArray().map(n=>n.toFixed(2)).join(' × '))
}
console.log('Verified',world.entities.length,'entities')
