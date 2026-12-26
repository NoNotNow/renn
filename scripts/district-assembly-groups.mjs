/** Group the original district houses and their paired plaza furniture.
 * No terrain, trees, water or landmarks are included. Pass the resulting
 * groups to convertWorld(..., {additionalGroups: districtGroups(world.entities)}).
 */
const districts = [
  ['Koi Harbor',[-42,-42]], ['Saffron Court',[42,-42]],
  ['Wolfwood',[-42,42]], ['Prism Reach',[42,42]],
]
const houseParts = new Set([
  'footing','house','eave band','door','window','frieze','emblem',
  'lower roof','roof tier','upper roof','dome drum','dome','finial',
  'steep roof','crystal roof','spire',
])
const p=e=>e.position ?? [0,0,0]
const dist=(a,b)=>Math.hypot(p(a)[0]-p(b)[0],p(a)[2]-p(b)[2])
export function districtGroups(entities) {
  const groups=[]
  const eligible=e=>/^(?:district|landmark)_\d+$/.test(e.id) && !e.model &&
    e.visible !== false && e.colliderEnabled !== false &&
    (!e.bodyType || e.bodyType==='static') && !e.scripts?.length &&
    !e.transformers?.length && !e.transformerPipeStack?.length
  for(const [district,center] of districts) {
    const prefix=district+' • '
    const candidates=entities.filter(e=>eligible(e) && e.name?.startsWith(prefix) &&
      Math.hypot(p(e)[0]-center[0],p(e)[2]-center[1]) < 40)
    const suffix=e=>e.name.slice(prefix.length)
    function cluster(label,parts,anchors,maxDistance,minParts) {
      const buckets=new Map(anchors.map(a=>[a.id,[]]))
      for(const e of parts) {
        let best=null, nearest=maxDistance
        for(const a of anchors) {
          const d=dist(e,a)
          if(d<=nearest) {nearest=d;best=a}
        }
        if(best) buckets.get(best.id).push(e)
      }
      for(const anchor of anchors) {
        const es=buckets.get(anchor.id)
        if(es.length>=minParts) groups.push({id:'district-'+label+'-'+anchor.id,anchor,entities:es})
      }
    }
    const houses=candidates.filter(e=>suffix(e)==='house')
    cluster('house',candidates.filter(e=>houseParts.has(suffix(e))),houses,5.25,4)
    for(const [label,anchorName,partName] of [
      ['lamp','lamp post','lamp globe'], ['seat','plaza seat','seat foot'],
    ]) {
      const anchors=candidates.filter(e=>suffix(e)===anchorName)
      cluster(label,candidates.filter(e=>suffix(e)===anchorName||suffix(e)===partName),anchors,1.5,2)
    }
  }
  return groups
}
