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

// Loader reference: a model is normalized to its own unit cube and drawn at the
// entity scale, so its world box is the local box scaled and then moved.
async function worldBounds(dir,world,entity) {
  const asset=world.assets[entity.model]
  assert(asset,'Missing asset for '+entity.id)
  assert.equal(asset.type,'model')
  const {scene}=await load(dir+'/'+asset.path)
  const bounds=new Box3().setFromObject(scene)
  const center=bounds.getCenter(new Vector3())
  const size=bounds.getSize(new Vector3())
  const maxDimension=Math.max(...size.toArray())
  bounds.translate(center.negate())
  const scale=(entity.modelScale ?? [1,1,1]).map(v=>v/maxDimension)
  const transform=new Matrix4().compose(new Vector3(...entity.position),
    new Quaternion().setFromEuler(new Euler(...(entity.rotation ?? [0,0,0]))),
    new Vector3(...scale))
  return bounds.applyMatrix4(transform)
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

test('launch basin splits each rocket into a fixed pad and a movable vehicle',async()=>{
  const world=await readWorld(basin)
  const galleryWorld=await readWorld(gallery)
  const installationAsset=world.assets['aurora-launch-installation']
  const vehicleAsset=world.assets['aurora-vehicle']
  assert.deepEqual(installationAsset,{type:'model',path:'assets/aurora-launch-installation.glb'})
  assert.deepEqual(vehicleAsset,{type:'model',path:'assets/aurora-vehicle.glb'})
  const installations=world.entities.filter(e=>e.model==='aurora-launch-installation')
  const vehicles=world.entities.filter(e=>e.model==='aurora-vehicle')
  assert.equal(installations.length,3)
  assert.equal(vehicles.length,3)
  // The reference build the pair must reproduce.
  const reference=await load(gallery+'/'+galleryWorld.assets['aurora-rocket'].path)
  const referenceBox=new Box3().setFromObject(reference.scene)
  assert(Math.abs(referenceBox.max.y-referenceBox.min.y-67.525)<.01,'Reference vehicle changed')
  for(const [suffix,x,z] of [['west',20,411],['east',70,411],['south',20,459]]) {
    const installation=installations.find(e=>e.id==='aurora-installation-'+suffix)
    const vehicle=vehicles.find(e=>e.id==='aurora-vehicle-'+suffix)
    assert(installation,'Missing installation '+suffix)
    assert(vehicle,'Missing vehicle '+suffix)
    assert.equal(installation.name,'Aurora launch installation • '+suffix)
    assert.equal(vehicle.name,'Aurora launch vehicle • '+suffix)
    for(const part of [installation,vehicle]) {
      assert.equal(part.colliderEnabled,false)
      assert.equal(part.bodyType,'static')
      assert.deepEqual(part.rotation,[0,0,0])
      assert.deepEqual(part.scale,[1,1,1])
      assert.deepEqual(part.shape,{type:'box',width:.01,height:.01,depth:.01})
      assert(part.position.every(Number.isFinite),'Non-finite position on '+part.id)
      assert.equal(part.modelScale.length,3)
    }
    // The invisible pad proxy stays under the installation; the launch runtime
    // pairs each vehicle with the nearest named support collider.
    assert(world.entities.some(e=>e.visible===false && e.shape?.type==='box' &&
      e.colliderEnabled!==false && /rocket support/i.test(e.name ?? '') &&
      Array.isArray(e.position) &&
      Math.abs(e.position[0]-vehicle.position[0])<1 &&
      Math.abs(e.position[2]-vehicle.position[2])<1),
      'Missing launch pad collision proxy for '+suffix)
    // Both parts placed from their own centres rebuild the combined vehicle.
    const installed=await worldBounds(basin,world,installation)
    const launched=await worldBounds(basin,world,vehicle)
    const pair=installed.clone().union(launched)
    const expected=referenceBox.clone()
    const center=expected.getCenter(new Vector3())
    expected.translate(new Vector3(x-center.x,-expected.min.y,z-center.z))
    for(const axis of ['x','y','z']) {
      assert(Math.abs(pair.min[axis]-expected.min[axis])<.01,
        'Split parts drift on '+axis+' min at '+suffix)
      assert(Math.abs(pair.max[axis]-expected.max[axis])<.01,
        'Split parts drift on '+axis+' max at '+suffix)
    }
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
