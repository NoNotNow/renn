import * as T from 'three'

// Bake vehicle poses into ordinary glTF bone tracks. All targets are in the
// character's ground-relative coordinate system (+Z forward, +X left).
export function vehicleClips({ bones, hips, spine, chest, neck, head, limb }) {
  const vec = (x,y,z) => new T.Vector3(x,y,z)
  const quat = () => new T.Quaternion()
  const euler = (x,y,z) => quat().setFromEuler(new T.Euler(x,y,z))
  const world = i => bones[i].getWorldPosition(vec())
  const update = () => bones[hips].updateMatrixWorld(true)
  function orient(i, q) {
    const parent = bones[i].parent
    const pq = parent?.isBone ? parent.getWorldQuaternion(quat()) : quat()
    bones[i].quaternion.copy(pq.invert().multiply(q))
    bones[i].updateMatrixWorld(true)
  }
  function solve(a,b,end,target,pole,endRotation=quat()) {
    const start=world(a), mid=world(b), tip=world(end)
    const l1=start.distanceTo(mid), l2=mid.distanceTo(tip)
    const axis=target.clone().sub(start), distance=axis.length()
    if(distance<1e-6)return
    axis.normalize()
    const d=T.MathUtils.clamp(distance,Math.abs(l1-l2)+.001,l1+l2-.001)
    const along=(l1*l1-l2*l2+d*d)/(2*d)
    const bend=pole.clone().addScaledVector(axis,-pole.dot(axis)).normalize()
    const desiredMid=start.clone().addScaledVector(axis,along)
      .addScaledVector(bend,Math.sqrt(Math.max(0,l1*l1-along*along)))
    const oldDirection=mid.clone().sub(start).normalize()
    const delta=quat().setFromUnitVectors(oldDirection,desiredMid.clone().sub(start).normalize())
    orient(a,delta.multiply(bones[a].getWorldQuaternion(quat())))
    const newMid=world(b), newTip=world(end)
    const goal=start.clone().addScaledVector(axis,d)
    const lowerDelta=quat().setFromUnitVectors(newTip.sub(newMid).normalize(),goal.sub(newMid).normalize())
    orient(b,lowerDelta.multiply(bones[b].getWorldQuaternion(quat())))
    orient(end,endRotation ?? bones[b].getWorldQuaternion(quat()))
  }
  // [time, hip height, hip lateral, hip forward, torso pitch/yaw/roll,
  // head pitch/yaw, left ankle xyz, right ankle xyz, left hand xyz, right hand xyz]
  const stand=[.86,0,0, 0,0,0, 0,0, .13,.13,0, -.13,.13,0, .35,.97,.04, -.35,.97,.04]
  const seated=[.59,0,0, .78,0,0, -.12,0, .13,.60,.52, -.13,.60,.52, .14,.90,.68, -.14,.90,.68]
  const enter=[
    [0,...stand],
    [.14,.85,.025,0, .08,.15,0, .12,.55, .13,.13,0, -.13,.13,0, .43,1.10,.23, -.34,.98,.02],
    [.29,.84,.025,0, .10,.17,-.03, .12,.48, .13,.13,0, -.13,.13,0, .46,1.10,.29, -.34,.98,.02],
    [.43,.80,-.04,-.03, .12,.10,-.04, .06,.31, .13,.13,0, -.15,.13,-.08, .42,1.09,.30, -.34,1.02,.04],
    [.57,.79,-.06,.02, .48,-.20,-.10, .13,-.18, .13,.48,.30, -.15,.13,-.08, .28,1.27,.20, -.29,1.13,.14],
    [.72,.60,-.025,.01, .82,-.14,-.07, .10,-.10, .13,.60,.52, -.13,.45,.33, .29,1.10,.22, -.25,1.01,.22],
    [.84,.59,0,0, .78,0,0, -.12,0, .13,.60,.52, -.13,.60,.52, .39,.84,.18, -.16,.90,.64],
    [1,...seated]
  ]
  const exit=[
    [0,...seated],
    [.17,.59,.015,0, .78,.24,.02, -.10,.58, .13,.60,.52, -.13,.60,.52, .40,.83,.20, -.16,.90,.64],
    [.32,.72,.04,-.01, .69,.35,.08, .06,.45, .22,.16,.28, -.13,.61,.52, .44,1.06,.22, -.22,1.02,.22],
    [.48,.74,.06,-.02, .58,.22,.07, .17,.22, .24,.13,.02, -.13,.48,.28, .34,1.23,.12, -.29,1.12,.15],
    [.65,.83,.02,-.04, .19,.05,-.03, .04,.10, .19,.13,-.04, -.13,.13,-.08, .40,1.09,.20, -.34,1.00,.04],
    [.83,.85,-.03,-.05, .06,.12,-.03, .05,.38, .13,.13,-.08, -.13,.13,-.08, .46,1.10,.28, -.35,.98,.02],
    [1,...stand]
  ]
  const ids=[hips,spine,chest,neck,head,...[-1,1].flatMap(s=>{
    const l=limb[s];return [l.thigh,l.shin,l.foot,l.clavicle,l.arm,l.fore,l.elbow,l.hand]
  })]
  const saved=bones.map(b=>({p:b.position.clone(),q:b.quaternion.clone()}))
  function pose(v) {
    for(let i=0;i<bones.length;i++){
      bones[i].position.copy(saved[i].p);bones[i].quaternion.copy(saved[i].q)
    }
    const [height,x,z,pitch,yaw,roll,hp,hy,...targets]=v
    bones[hips].position.set(x,height,z)
    bones[spine].quaternion.copy(euler(pitch*.65,yaw*.55,roll*.65))
    bones[chest].quaternion.copy(euler(pitch*.35,yaw*.45,roll*.35))
    bones[head].quaternion.copy(euler(hp,hy,0))
    update()
    for(const s of [-1,1]){
      const l=limb[s], offset=s===1?8:11
      solve(l.thigh,l.shin,l.foot,vec(...targets.slice(s===1?0:3,s===1?3:6)),vec(s*.12,0,1))
      const handTarget=vec(...targets.slice(offset-2,offset+1))
      solve(l.arm,l.fore,l.hand,handTarget,vec(s*.8,-.25,-.6),null)
      bones[l.elbow].quaternion.copy(quat().slerp(bones[l.fore].quaternion,.5))
    }
    update()
  }
  function bake(name,duration,keys) {
    const n=Math.round(duration*30),times=[],positions=[],rotations=new Map(ids.map(i=>[i,[]]))
    for(let frame=0;frame<=n;frame++){
      const t=frame/n
      let k=0
      while(k<keys.length-2&&t>keys[k+1][0])k++
      const a=keys[k],b=keys[k+1],u=T.MathUtils.clamp((t-a[0])/(b[0]-a[0]),0,1)
      const smooth=u*u*(3-2*u)
      pose(a.slice(1).map((v,j)=>T.MathUtils.lerp(v,b[j+1],smooth)))
      times.push(duration*t);positions.push(...bones[hips].position.toArray())
      for(const i of ids){
        const arr=rotations.get(i),q=bones[i].quaternion.clone()
        if(arr.length&&q.dot(new T.Quaternion(...arr.slice(-4)))<0)q.set(-q.x,-q.y,-q.z,-q.w)
        arr.push(...q.toArray())
      }
    }
    return new T.AnimationClip(name,duration,[
      new T.VectorKeyframeTrack(bones[hips].name+'.position',times,positions),
      ...ids.map(i=>new T.QuaternionKeyframeTrack(bones[i].name+'.quaternion',times,rotations.get(i)))
    ])
  }
  const steer = (phase) => {
    const p=[...seated], sway=Math.sin(phase)
    p[4]=.025*sway
    p[5]=.012*sway
    p[6]=-.03
    p[7]=.018*sway
    p[14]=.14+.012*sway
    p[15]=.90+.012*sway
    p[17]=-.14+.012*sway
    p[18]=.90-.012*sway
    return p
  }
  const drive=Array.from({length:5},(_,i)=>[i/4,...steer(i*Math.PI/2)])
  const clips=[bake('EnterVehicle',3,enter),bake('SeatedDrive',2,drive),bake('ExitVehicle',2.5,exit)]
  for(let i=0;i<bones.length;i++){bones[i].position.copy(saved[i].p);bones[i].quaternion.copy(saved[i].q)}
  update()
  return clips
}
