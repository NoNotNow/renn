/** Repeated village lamps, monuments and the Kitsune river tunnel masonry. */
export function villageDetailGroups(entities) {
  const groups=[],used=new Set()
  const eligible=e=>!e.model && (!e.bodyType || e.bodyType==='static') &&
    !e.scripts?.length && !e.transformers?.length && !e.transformerPipeStack?.length &&
    ['box','cylinder','cone','pyramid','sphere','capsule'].includes(e.shape?.type)
  const source=entities.filter(eligible)
  function add(id,anchor,parts){
    if(!anchor || parts.length<2)throw new Error('Incomplete village detail '+id)
    for(const e of parts){
      if(used.has(e.id))throw new Error('Overlapping village detail '+e.id)
      used.add(e.id)
    }
    groups.push({id,anchor,entities:parts})
  }
  const villages=['Sunstone Court','Savannah Lanterns','Painted Highlands','Jade Lanterns',
    'Boreal Crossing','Tidal Myth Isles','Astral Crags','Ochre Waterholes']
  for(const village of villages){
    const prefix=village+' • '
    const lamps=source.filter(e=>e.id.startsWith('village_expansion_') &&
      ['lamp foot','lamp post','lamp glass','lamp cap'].some(n=>e.name===prefix+n))
    const feet=lamps.filter(e=>e.name===prefix+'lamp foot')
    if(lamps.length!==16 || feet.length!==4)throw new Error('Unexpected lamps in '+village)
    for(const foot of feet){
      const parts=lamps.filter(e=>Math.hypot(e.position[0]-foot.position[0],e.position[2]-foot.position[2])<.6)
      if(parts.length!==4)throw new Error('Incomplete lamp '+foot.id)
      add('village-lamp-'+foot.id,foot,parts)
    }
    const monument=source.filter(e=>e.id.startsWith('village_expansion_') &&
      ['monument base','monument frame','monument artwork','monument cap'].some(n=>e.name===prefix+n))
    if(monument.length!==4)throw new Error('Incomplete monument in '+village)
    add('village-monument-'+monument[0].id,monument.find(e=>e.name===prefix+'monument base'),monument)
  }
  // The riverbed, water, shallow margins and lanterns remain separate. The
  // masonry and rock roof form one continuous visual assembly around the arch.
  const masonry=new Set(['pier footing','pier course','impost','flank rock','moss shelf',
    'arch stone','crown stone','crown inlay','spandrel','roof rock','roof ledge',
    'upper stone course','cornice inlay','crown rock','crown moss'])
  const tunnel=source.filter(e=>e.id.startsWith('kitsune_river_extension_') &&
    e.name?.startsWith('Kitsune river • tunnel ') && masonry.has(e.name.slice('Kitsune river • tunnel '.length)))
  const crown=tunnel.find(e=>e.name==='Kitsune river • tunnel crown stone')
  if(tunnel.length!==93 || !crown)throw new Error('Unexpected Kitsune tunnel masonry: '+tunnel.length)
  add('kitsune-river-tunnel-masonry',crown,tunnel)
  return groups
}
