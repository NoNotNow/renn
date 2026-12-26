/**
 * Additional disjoint assemblies for bake-world-assemblies.mjs.
 * Keep roads, landscape, portraits' mapped surfaces and garden paths separate.
 */
export function kitsuneGroups(entities) {
  const groups = []
  const used = new Set()
  const eligible = e => !e.model && (!e.bodyType || e.bodyType === 'static') &&
    !e.scripts?.length && !e.transformers?.length && !e.transformerPipeStack?.length &&
    ['box','cylinder','cone','pyramid','sphere','capsule'].includes(e.shape?.type)
  const source = entities.filter(eligible)
  const distance = (a,b) => Math.hypot(a.position[0]-b.position[0],a.position[2]-b.position[2])
  function add(id,anchor,parts) {
    if (parts.length < 2) throw new Error('Incomplete Kitsune assembly '+id)
    for (const e of parts) {
      if (used.has(e.id)) throw new Error('Overlapping Kitsune assembly '+e.id)
      used.add(e.id)
    }
    groups.push({id,anchor,entities:parts})
  }
  function cluster(label, candidates, anchors, limit) {
    const buckets=new Map(anchors.map(a=>[a.id,[]]))
    for(const e of candidates) {
      let best=null, dist=Infinity
      for(const a of anchors) {const d=distance(e,a);if(d<dist){best=a;dist=d}}
      if(!best || dist>limit) throw new Error('Unassigned '+label+' '+e.id)
      buckets.get(best.id).push(e)
    }
    for(const a of anchors) add(label+'-'+a.id,a,buckets.get(a.id))
  }
  const sanctuaryNames=new Set(['stone foundation','ivory plaster','lacquer post','door',
    'window frame','paper window','window lattice','fox crest','eave beam','lower roof',
    'roof tier','roof upper tier','ridge'])
  const houses=source.filter(e=>e.name?.startsWith('Kitsune Sanctuary • ') &&
    sanctuaryNames.has(e.name.slice('Kitsune Sanctuary • '.length)))
  const portraits=source.filter(e=>['Kitsune • portrait frame','Kitsune • creature portrait'].includes(e.name))
  cluster('kitsune-house',[...houses,...portraits],
    houses.filter(e=>e.name==='Kitsune Sanctuary • stone foundation'),7)

  const gateNames=new Set(['torii crossbeam','torii lintel','torii plaque','gate stone socket',
    'vermilion pillar','black lintel cap','pillar gold collar','raised lintel end'])
  const gates=source.filter(e=>e.name?.startsWith('Kitsune Sanctuary • ') &&
    gateNames.has(e.name.slice('Kitsune Sanctuary • '.length)))
  cluster('kitsune-gate',gates,gates.filter(e=>e.name==='Kitsune Sanctuary • torii crossbeam'),8)

  const banners=source.filter(e=>['Kitsune Sanctuary • banner post',
    'Kitsune Sanctuary • heraldic frame','Kitsune Sanctuary • kitsune heraldry'].includes(e.name))
  if(banners.length)cluster('kitsune-banner',banners,banners.filter(e=>e.name==='Kitsune Sanctuary • banner post'),1.6)

  // Each set has its own naming convention. Do not mix adjacent village styles.
  for(const [label,prefix,anchor,names] of [
    ['sanctuary-lantern','Kitsune Sanctuary • lantern ','foot',['foot','post','paper','frame','roof']],
    ['garden-lantern','Kitsune garden • lantern ','foundation',['foundation','column','base','chamber','frame','top','roof']],
    ['river-lantern','Kitsune river • tunnel lantern','',['',' cap',' foot',' post']],
    ['crossroads-lantern','Crossroads plaza • lantern ','base',['base','frame','paper','post','roof','sill']],
  ]){
    const allowed=new Set(names.map(n=>prefix+n))
    const parts=source.filter(e=>allowed.has(e.name))
    if(parts.length)cluster(label,parts,parts.filter(e=>e.name===prefix+anchor),1.6)
  }
  // The inhabitant source currently contains one fox keeper and one river spirit.
  for(const [label,prefix,anchor] of [
    ['fox-keeper','Kitsune • Fox keeper • ','head'],
    ['river-spirit','Kitsune • River spirit • ','bell'],
  ]){
    const parts=source.filter(e=>e.name?.startsWith(prefix))
    const anchors=parts.filter(e=>e.name===prefix+anchor)
    if(parts.length && anchors.length!==1)throw new Error('Unexpected '+label+' anchor count')
    if(parts.length)add(label,anchors[0],parts)
  }
  return groups
}
