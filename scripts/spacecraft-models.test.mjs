import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Box3, Euler, Matrix4, Quaternion, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

const gallery='public/exampleWorlds/spacecraft_gallery'
const basin='public/exampleWorlds/self_hunt_rebuild'
const readWorld=async dir=>JSON.parse(await readFile(dir+'/world.json','utf8'))
const ids=['aurora-rocket','atlas-spaceship','international-space-station']
async function load(file) {
  const b=await readFile(file)
  return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'')
}

test('gallery references three valid, detailed Y-up models',async()=>{
  const world=await readWorld(gallery)
  for(const id of ids) {
    const entity=world.entities.find(e=>e.model===id)
    assert(entity,'Missing gallery entity '+id)
    assert.equal(entity.colliderEnabled,false)
    const asset=world.assets[id]
    assert.equal(asset.type,'model')
    const {scene}=await load(gallery+'/'+asset.path)
    const size=new Box3().setFromObject(scene).getSize(new Vector3())
    assert(size.x>0 && size.y>0 && size.z>0)
    if(id==='aurora-rocket') assert(size.y>=65,'Launch vehicle should be full-sized')
    assert(size.z<Math.max(size.x,size.y),'Unexpected Z-up model '+id)
    let meshes=0
    scene.traverse(o=>{if(o.isMesh) meshes++})
    assert(meshes>=6,'Missing material detail '+id)
    assert.equal(entity.modelScale.length,3)
    assert(Math.abs(entity.modelScale[0]-Math.max(...size.toArray()))<.001)
  }
})

test('launch basin uses the gallery rocket and retains its structural proxies',async()=>{
  const world=await readWorld(basin)
  const asset=world.assets['aurora-launch-vehicle']
  assert.deepEqual(await readFile(basin+'/'+asset.path),await readFile(gallery+'/assets/aurora-rocket.glb'))
  const rockets=world.entities.filter(e=>e.model==='aurora-launch-vehicle')
  assert.equal(rockets.length,3)
  for(const rocket of rockets) {
    assert.equal(rocket.colliderEnabled,false)
    const [x,,z]=rocket.position
    assert(world.entities.some(e=>e.visible===false && e.shape?.type==='box' &&
      Math.abs(e.position[0]-x)<.1 && Math.abs(e.position[2]-z)<.1),
      'Missing launch pad collision proxy '+rocket.id)
  }
})

test('Plaza Coupe keeps the requested visual alignment',async()=>{
  const world=await readWorld(basin)
  const coupe=world.entities.find(e=>e.id==='plaza-coupe')
  assert.deepEqual(coupe.modelPosition,[0,-0.07109473744927784,0])
  assert.deepEqual(coupe.modelRotation,[0,-1.5883495320882408,0])
  assert.deepEqual(coupe.modelScale,[4.1,4.1,4.1])
})

test('launch basin contains the orbital ISS above the rocket tips',async()=>{
  const world=await readWorld(basin)
  const iss=world.entities.find(e=>e.id==='nocturne-orbital-iss')
  assert(iss)
  assert.equal(iss.model,'international-space-station')
  assert.equal(iss.colliderEnabled,false)
  const asset=world.assets[iss.model]
  const bytes=await readFile(basin+'/'+asset.path)
  assert.deepEqual(bytes,await readFile(gallery+'/assets/international-space-station.glb'))
  const {scene}=await load(basin+'/'+asset.path)
  const bounds=new Box3().setFromObject(scene)
  const center=bounds.getCenter(new Vector3())
  const size=bounds.getSize(new Vector3())
  const maxDimension=Math.max(...size.toArray())
  bounds.translate(center.negate())
  const scale=iss.modelScale.map(v=>v/maxDimension)
  const transform=new Matrix4().compose(new Vector3(...iss.position),
    new Quaternion().setFromEuler(new Euler(...iss.rotation)),new Vector3(...scale))
  bounds.applyMatrix4(transform)
  assert(bounds.min.y>75,'Station should clear the launch vehicles')
})
