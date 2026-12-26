/**
 * Bake the static architectural assemblies in Self Hunt Rebuild into GLB visuals.
 *
 * The exported convertWorld() returns a new document and writes only GLBs to
 * outputDir. Callers must explicitly provide isReachable(entity) for collision
 * placement. The source document is never modified. The CLI is intentionally
 * omitted so the caller can combine this with other world migrations.
 *
 * Coverage includes village houses, Kitsune Palace, launch stations and bridges.
 * Additional groups and sculpted replacements are supplied by the caller. Roads, terrain, trees,
 * scripts and existing models are left alone. Local texture maps are embedded
 * in GLBs, with unsupported or missing maps retained as visual-only primitives.
 * Set textureRoot to the source world directory and textureSize to the desired
 * maximum embedded image dimension (default 256).
 *
 * Structural pieces within reach become invisible box proxies. All other
 * baked components have no collider. No triangle mesh is used for physics.
 */
import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createCanvas, Canvas, Image, ImageData, loadImage } from 'canvas'

// The Three.js exporter uses browser canvas interfaces for texture encoding.
globalThis.HTMLCanvasElement ??= Canvas
globalThis.HTMLImageElement ??= Image
globalThis.ImageData ??= ImageData
globalThis.document ??= {
  createElement(tag) {
    if (tag !== 'canvas') throw new Error('Unsupported DOM element '+tag)
    const canvas=createCanvas(1,1)
    canvas.toBlob=(callback,type='image/png')=>callback(new Blob([canvas.toBuffer(type)],{type}))
    return canvas
  },
}
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(r => { this.result = r; this.onloadend?.() }) }
}
const vec = a => new T.Vector3(...a)
const pos = e => e.position ?? [0, 0, 0]
const round = x => Math.round(x * 1e6) / 1e6
const hash = s => createHash('sha256').update(s).digest('hex').slice(0, 20)
const nearest = (e, anchors) => anchors.reduce((best, a) => {
  const d = Math.hypot(pos(e)[0]-pos(a)[0], pos(e)[2]-pos(a)[2])
  return d < best.d ? { a, d } : best
}, { a: null, d: Infinity })

function geometry(s) {
  switch (s?.type) {
    case 'box': return new T.BoxGeometry(s.width, s.height, s.depth)
    case 'cylinder': return new T.CylinderGeometry(s.radius, s.radius, s.height, 32)
    case 'cone': return new T.ConeGeometry(s.radius, s.height, 32)
    case 'pyramid': return new T.ConeGeometry(s.baseSize / Math.SQRT2, s.height, 4)
    case 'sphere': return new T.SphereGeometry(s.radius, 32, 32)
    case 'capsule': return new T.CapsuleGeometry(s.radius, Math.max(0, s.height-2*s.radius), 8, 16)
    default: throw new Error('Unsupported assembly shape: ' + s?.type)
  }
}
function dimensions(s) {
  switch (s.type) {
    case 'box': return [s.width, s.height, s.depth]
    case 'pyramid': return [s.baseSize, s.height, s.baseSize]
    case 'sphere': return [s.radius*2, s.radius*2, s.radius*2]
    case 'cylinder': case 'cone': case 'capsule': return [s.radius*2, s.height, s.radius*2]
    default: throw new Error('Unsupported collision shape')
  }
}
function eligible(e) {
  return e.visible !== false && e.colliderEnabled !== false && !e.model && (!e.bodyType || e.bodyType === 'static') &&
    !e.scripts?.length && !e.transformers?.length && !e.transformerPipeStack?.length &&
    ['box','cylinder','cone','pyramid','sphere','capsule'].includes(e.shape?.type)
}
function structural(e) {
  const n = e.name ?? ''
  return [
    /^(?:Walker foot|Walker lower limb|Alien foot|Alien shin|Spore tendril|Sentinel plinth|Sentinel foot|Launch pad|Rocket support)$/,
    /^(?:Koi Harbor|Saffron Court|Wolfwood|Prism Reach) • (?:house|lamp post|plaza seat)$/,
    /(?: house • walls|Kitsune Palace • (?:central hall|wing|terrace foundation)|Launch station • (?:foundation|pressure vessel)|Kitsune terrain • bridge (?:deck|post|handrail|pier))$/,
    /^Kitsune Sanctuary • (?:stone foundation|ivory plaster|vermilion pillar|gate stone socket|lantern (?:foot|post))$/,
    /^Kitsune river • tunnel (?:pier footing|pier course|flank rock)$/,
    / • (?:lamp foot|lamp post|monument base)$/,
  ].some(pattern => pattern.test(n))
}

function proxy(e) {
  const d = dimensions(e.shape)
  return { ...e, shape: { type:'box', width:d[0], height:d[1], depth:d[2] },
    visible:false, colliderEnabled:true }
}
function groupsFor(entities) {
  const groups = []
  function cluster(label, candidates, anchors, maxDistance) {
    if (!anchors.length) return
    const buckets = new Map(anchors.map(a => [a.id, []]))
    for (const e of candidates) {
      const {a,d} = nearest(e, anchors)
      if (a && d <= maxDistance) buckets.get(a.id).push(e)
    }
    for (const a of anchors) {
      const es = buckets.get(a.id)
      if (es.length > 1) groups.push({ id:label+'-'+a.id, anchor:a, entities:es })
    }
  }
  const eligibleEntities = entities.filter(eligible)
  const houses = eligibleEntities.filter(e => / house • /.test(e.name ?? ''))
  cluster('house', houses, houses.filter(e => e.name.endsWith(' house • foundation')), 8)
  const palace = eligibleEntities.filter(e => e.name?.startsWith('Kitsune Palace • '))
  if (palace.length) groups.push({ id:'kitsune-palace', anchor:palace[0], entities:palace })
  const stations = eligibleEntities.filter(e => e.name?.startsWith('Launch station • '))
  cluster('launch-station', stations, stations.filter(e => e.name === 'Launch station • foundation'), 24)
  const bridges = eligibleEntities.filter(e => e.name?.startsWith('Kitsune terrain • bridge '))
  // Each deck's first segment starts an ID block. Split at the large gaps
  // between bridge deck centers, then assign components to the nearest center.
  const decks = bridges.filter(e => e.name.endsWith('bridge deck')).sort((a,b)=>pos(a)[0]-pos(b)[0])
  const clusters = []
  for (const d of decks) {
    const last = clusters.at(-1)
    if (!last || Math.abs(pos(d)[0]-pos(last[0])[0]) > 15) clusters.push([d])
    else last.push(d)
  }
  const anchors = clusters.map(ds => {
    const p = [0,1,2].map(i=>ds.reduce((s,d)=>s+pos(d)[i],0)/ds.length)
    return {id:ds[0].id, position:p}
  })
  cluster('bridge', bridges, anchors, 30)
  // The three Nox exhibits share some small detail names, so constrain both
  // the source ID family and a spatial window around each original dais.
  const nox = [
    { id:'nox-walker', center:[-485,-299], anchor:'Walker abdomen',
      names:['Walker abdomen','Walker dorsal shell','Walker head','Walker eye','Walker pupil',
        'Walker upper limb','Walker joint','Walker lower limb','Walker foot','Walker feeler',
        'Feeler light','Dorsal light','Dorsal carapace crest','Shell plate','Limb joint plate'] },
    { id:'nox-humanoid', center:[-436,-298], anchor:'Alien torso',
      names:['Alien foot','Alien shin','Alien knee','Alien thigh','Alien torso','Alien thorax light',
        'Alien upper arm','Alien elbow','Alien forearm','Alien digit','Alien neck',
        'Alien elongated skull','Alien crown crest','Thorax rib','Alien eye','Alien pupil',
        'Jaw ridge','Alien antenna','Antenna pearl'] },
    { id:'nox-spore', center:[-485,-252], anchor:'Spore bell',
      names:['Spore bell','Spore rim','Spore tendril','Tendril light','Spore eye','Spore pupil'] },
  ]
  for (const spec of nox) {
    const names=new Set(spec.names)
    const es=eligibleEntities.filter(e => e.id.startsWith('nocturne_district_') &&
      names.has(e.name) && Math.hypot(pos(e)[0]-spec.center[0],pos(e)[2]-spec.center[1]) < 15)
    const anchor=es.find(e=>e.name===spec.anchor)
    if (anchor && es.length > 1) groups.push({id:spec.id,anchor,entities:es})
  }
  return groups
}
function canonical(es, anchor) {
  const origin = pos(anchor)
  return es.map(e => ({
    shape:e.shape, position:pos(e).map((v,i)=>round(v-origin[i])),
    rotation:e.rotation ?? [0,0,0], scale:e.scale ?? [1,1,1],
    material:e.material ?? {},
  }))
}
// Curved accents add manufactured seams and luminous filaments to the Nox
// exhibits while keeping the original poses and silhouette.
async function bake(es, anchor, textures) {
  const byMaterial = new Map(), origin=vec(pos(anchor))
  function collect(g,m) {
    const flat=g.index ? g.toNonIndexed() : g
    for (const a of Object.keys(flat.attributes)) if (!['position','normal','uv'].includes(a)) flat.deleteAttribute(a)
    const key=JSON.stringify(m)
    if (!byMaterial.has(key)) byMaterial.set(key,[])
    byMaterial.get(key).push(flat)
  }
  for (const e of es) {
    const m=e.material ?? {}
    const g=geometry(e.shape)
    const matrix=new T.Matrix4().compose(vec(pos(e)).sub(origin),
      new T.Quaternion().setFromEuler(new T.Euler(...(e.rotation ?? [0,0,0]))),
      vec(e.scale ?? [1,1,1]))
    g.applyMatrix4(matrix)
    collect(g,m)
  }
  const scene=new T.Scene()
  for (const [key,gs] of byMaterial) {
    const m=JSON.parse(key)
    let map
    if (m.map && textures.has(m.map)) {
      map=new T.CanvasTexture(textures.get(m.map))
      map.colorSpace=T.SRGBColorSpace
      const wrapping={repeat:T.RepeatWrapping,clampToEdge:T.ClampToEdgeWrapping,mirroredRepeat:T.MirroredRepeatWrapping}
      map.wrapS=wrapping[m.mapWrapS ?? 'repeat'] ?? T.RepeatWrapping
      map.wrapT=wrapping[m.mapWrapT ?? 'repeat'] ?? T.RepeatWrapping
      map.repeat.set(...(m.mapRepeat ?? [1,1]).slice(0,2))
      map.offset.set(...(m.mapOffset ?? [0,0]).slice(0,2))
      map.rotation=m.mapRotation ?? 0
    }
    const material=new T.MeshStandardMaterial({
      color:new T.Color(...(m.color ?? [.7,.7,.7])),
      ...(map ? {map} : {}),
      opacity:m.opacity ?? 1, transparent:(m.opacity ?? 1)<1,
      roughness:m.roughness ?? .8, metalness:m.metalness ?? 0,
      ...(m.emissive ? {emissive:new T.Color(...m.emissive),emissiveIntensity:m.emissiveIntensity ?? 1} : {}),
    })
    scene.add(new T.Mesh(mergeGeometries(gs,false),material))
  }
  const bounds=new T.Box3().setFromObject(scene)
  const center=bounds.getCenter(new T.Vector3())
  const size=bounds.getSize(new T.Vector3())
  const zUp=size.z >= size.x && size.z >= size.y
  for (const mesh of scene.children) {
    mesh.geometry.translate(-center.x,-center.y,-center.z)
    // Export Y-dominant models so the runtime's Z-up heuristic never rotates
    // shared cached geometry. modelRotation restores the original orientation.
    if (zUp) mesh.geometry.rotateX(Math.PI/2)
  }
  const glb=await new GLTFExporter().parseAsync(scene,{binary:true})
  return { bytes:Buffer.from(glb), center:center.add(origin).toArray(), size:Math.max(...size.toArray()), zUp }
}
export async function convertWorld(world, { outputDir, assetPathPrefix='assets', isReachable, additionalGroups=[], replacementModels={}, textureRoot='public/exampleWorlds/self_hunt_rebuild', textureSize=256 } = {}) {
  if (!outputDir || typeof isReachable !== 'function') throw new Error('outputDir and isReachable are required')
  const groups=[...groupsFor(world.entities), ...additionalGroups]
  const sourceIds=new Set(world.entities.map(e=>e.id)), groupIds=new Set(), groupedIds=new Set()
  for (const group of groups) {
    if (!group.id || groupIds.has(group.id) || !group.anchor || !group.entities?.length)
      throw new Error('Invalid or duplicate assembly group '+group.id)
    groupIds.add(group.id)
    for (const e of group.entities) {
      if (!sourceIds.has(e.id) || !eligible(e) || groupedIds.has(e.id))
        throw new Error('Invalid or overlapping assembly entity '+e.id)
      groupedIds.add(e.id)
    }
  }
  const removed=new Set(), added=[], assets={...world.assets}
  const stats={groups:0, visualModels:0, proxies:0, mappedPieces:0, ungrouped:0}
  const cache=new Map(), textures=new Map()
  // Keep unsupported, missing and unreadable texture maps as original visuals.
  // Limit embedded images to a practical size while retaining source colors.
  const mapIds=new Set(groups.flatMap(g=>g.entities.map(e=>e.material?.map).filter(Boolean)))
  for (const id of mapIds) {
    const asset=world.assets?.[id]
    if (asset?.type !== 'texture' || !asset.path) continue
    try {
      const image=await loadImage(path.resolve(textureRoot,asset.path))
      const ratio=Math.min(1,textureSize/Math.max(image.width,image.height))
      const canvas=createCanvas(Math.max(1,Math.round(image.width*ratio)),Math.max(1,Math.round(image.height*ratio)))
      canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height)
      textures.set(id,canvas)
    } catch { /* Original textured primitive remains in the world. */ }
  }
  await mkdir(outputDir,{recursive:true})
  for (const group of groups) {
    // Unsupported maps remain in the document so their asset references
    // resolve normally. Unknown texture representations are also kept outside.
    const baked=group.entities.filter(e=>(!e.material?.map || textures.has(e.material.map)) && !e.material?.texture)
    if (!baked.length) continue
    const key=hash(JSON.stringify([canonical(baked,group.anchor),group.id.startsWith('nox-') ? group.id+'-accents-v1' : null]))
    const replacement=replacementModels[group.id]
    let model
    if (replacement) {
      const asset={type:'model',path:path.posix.join(assetPathPrefix,replacement.id+'.glb')}
      if (assets[replacement.id] && JSON.stringify(assets[replacement.id]) !== JSON.stringify(asset))
        throw new Error('Asset ID collision '+replacement.id)
      assets[replacement.id]=asset
      model={id:replacement.id,size:replacement.size,
        offset:replacement.position.map((v,i)=>v-pos(group.anchor)[i])}
    } else {
      model=cache.get(key)
    }
    if (!model) {
      model=await bake(baked,group.anchor,textures)
      const filename='assembly-'+key+'.glb', id='baked-assembly-'+key
      const asset={type:'model',path:path.posix.join(assetPathPrefix,filename)}
      if (assets[id] && JSON.stringify(assets[id]) !== JSON.stringify(asset)) throw new Error('Asset ID collision '+id)
      assets[id]=asset
      await writeFile(path.join(outputDir,filename),model.bytes)
      model={id, size:model.size, zUp:model.zUp, offset:model.center.map((v,i)=>v-pos(group.anchor)[i])}
      cache.set(key,model)
    }
    const visualId='baked-visual-'+group.id
    if (world.entities.some(e=>e.id===visualId)) throw new Error('Entity ID collision '+visualId)
    added.push({
      id:visualId, name:'Baked '+group.id, bodyType:'static', colliderEnabled:false,
      shape:{type:'box',width:.01,height:.01,depth:.01},
      position:pos(group.anchor).map((v,i)=>v+model.offset[i]),
      model:model.id, modelScale:[model.size,model.size,model.size],
      // Restore the original orientation of pre-rotated Z-dominant exports.
      ...(model.zUp ? {modelRotation:[-Math.PI/2,0,0]} : {}),
    })
    stats.groups++; stats.visualModels++
    for (const e of group.entities) {
      if (removed.has(e.id)) throw new Error('Overlapping assembly '+e.id)
      removed.add(e.id)
      const mapped=!baked.includes(e)
      if (mapped) {
        added.push({...e,colliderEnabled:false})
        stats.mappedPieces++
      }
      if (!replacement && structural(e) && isReachable(e)) {
        // Mapped structural pieces already have a visual entity using the
        // original ID. Give the separate proxy a deterministic ID.
        added.push({...proxy(e),id:mapped ? 'baked-proxy-'+e.id : e.id})
        stats.proxies++
      }
    }
    if (replacement) for (const proxy of replacement.proxies) {
      const [width,height,depth]=proxy.size
      added.push({id:'baked-proxy-nox-'+proxy.id,name:'Nox exhibit • foot collision',
        bodyType:'static',visible:false,shape:{type:'box',width,height,depth},
        position:proxy.position})
      stats.proxies++
    }
  }
  stats.ungrouped=world.entities.filter(e=>eligible(e) && (
    / house • |^Kitsune Palace • |^Launch station • |^Kitsune terrain • bridge /.test(e.name ?? '')
  ) && !removed.has(e.id)).length
  return {world:{...world,assets,entities:[...world.entities.filter(e=>!removed.has(e.id)),...added]},stats}
}
