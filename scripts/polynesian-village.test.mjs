import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const root='public/exampleWorlds/self_hunt_rebuild'
const world=JSON.parse(await readFile(root+'/world.json','utf8'))
const village=world.entities.filter(e=>e.id.startsWith('polynesia-'))

test('village has unique entities and its main features',()=>{
  assert.equal(new Set(world.entities.map(e=>e.id)).size,world.entities.length)
  assert(village.length>100)
  for(const name of ['Marae courtyard','Community fare','Family fare','Canoe house',
    'Earth oven shelter','Double-hulled voyaging canoe','Cultivated taro beds','Coconut palm']){
    assert(village.some(e=>e.name==='Village • '+name),'Missing '+name)
  }
  assert(village.some(e=>e.visible===false && e.colliderEnabled!==false))
  for(const e of village){
    assert(e.position.every(Number.isFinite))
    if(e.model)assert.equal(e.colliderEnabled,false)
  }
})

test('all village assets are valid binary glTF with embedded materials',async()=>{
  const models=new Set(village.filter(e=>e.model).map(e=>e.model))
  for(const id of models){
    const ref=world.assets[id]
    assert.equal(ref.type,'model')
    const bytes=await readFile(root+'/'+ref.path)
    assert.equal(bytes.toString('ascii',0,4),'glTF')
    assert.equal(bytes.readUInt32LE(4),2)
    assert.equal(bytes.readUInt32LE(8),bytes.length)
    const jsonLength=bytes.readUInt32LE(12)
    const gltf=JSON.parse(bytes.toString('utf8',20,20+jsonLength))
    assert(gltf.meshes.length>0)
    assert(gltf.materials.length>0)
    if(['polynesia-dwelling','polynesia-meeting','polynesia-canoe'].includes(id))
      assert(gltf.images?.length>0,'Missing woven textures for '+id)
  }
})
