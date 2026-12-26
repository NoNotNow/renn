/** Additional original Nocturne sentinel and launch-pad assemblies. */
export function nocturneGroups(entities) {
  const groups = []
  const byId = new Map(entities.map(e=>[e.id,e]))
  const robotNames = new Set(['Sentinel plinth','Sentinel foot','Sentinel shin','Shin armor',
    'Knee joint','Sentinel thigh','Hip joint','Pelvis','Armored torso','Chest panel',
    'Chest status light','Shoulder joint','Shoulder plate','Upper arm','Elbow joint',
    'Forearm','Manipulator palm','Manipulator finger','Neck bearing','Robot head',
    'Visor housing','Visor light','Antenna','Antenna beacon'])
  const rocketNames = new Set(['Launch pad','Launch pad marking','Launch pad inset',
    'Rocket support','Rocket fuselage','Rocket identification band','Rocket nose',
    'Rocket window rim','Rocket window','Auxiliary booster','Booster nose','Booster band',
    'Pad beacon','Rocket stabilizer fin','Service tower column','Service tower rung','Service platform'])
  function assembly(label,start,end,anchorName,center,radius,names) {
    const parts=[]
    for(let i=start;i<=end;i++){
      const id='nocturne_district_'+String(i).padStart(5,'0'),e=byId.get(id)
      if(!e) throw new Error('Missing original Nocturne component '+id)
      if(!names.has(e.name) || e.model || (e.bodyType && e.bodyType!=='static') ||
        e.scripts?.length || e.transformers?.length || e.transformerPipeStack?.length ||
        !['box','cylinder','cone','pyramid','sphere','capsule'].includes(e.shape?.type) ||
        Math.hypot(e.position[0]-center[0],e.position[2]-center[1])>radius) {
        throw new Error('Unexpected Nocturne component '+id)
      }
      parts.push(e)
    }
    const anchor=parts.find(e=>e.name===anchorName)
    if(!anchor) throw new Error('Missing Nocturne anchor '+label)
    groups.push({id:label,anchor,entities:parts})
  }
  assembly('nocturne-sentinel-west',52,94,'Sentinel plinth',[412,-178],8,robotNames)
  assembly('nocturne-sentinel-east',95,137,'Sentinel plinth',[458,-132],8,robotNames)
  assembly('nocturne-rocket-west',397,434,'Launch pad',[20,411],10,rocketNames)
  assembly('nocturne-rocket-east',435,472,'Launch pad',[70,411],10,rocketNames)
  assembly('nocturne-rocket-south',473,510,'Launch pad',[20,459],10,rocketNames)
  return groups
}
