/** Original stylized expedition character, generated locally. Y-up, +Z forward. */
import * as T from 'three'
import { vehicleClips } from './explorer-vehicle-clips.mjs'
import { createExplorerPalmGeometry } from './explorer-palm.mjs'
import { sampleKneeFlex } from './explorer-gait-reference.mjs'
import { sampleFootRoll, heelPivot, toePivot } from '../src/runtime/explorerFootRoll.mjs'
import { sampleRunKneeFlex } from './explorer-run-knee-reference.mjs'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
const gait = JSON.parse(readFileSync('src/runtime/explorerGaitProfile.json', 'utf8'))
globalThis.FileReader ??= class { readAsArrayBuffer(blob) { blob.arrayBuffer().then(r=>{this.result=r;this.onloadend?.()}) } }

const V=(x,y,z)=>new T.Vector3(x,y,z), Q=()=>new T.Quaternion()
const rot=(x,y,z)=>Q().setFromEuler(new T.Euler(x,y,z))
const colors = {
  ivory:0xe9d5b2, cream:0xf6e2bd, seam:0xbda07b, orange:0xbf6d49, orangeDark:0x965039,
  skin:0x975338, skinLight:0xab684b, skinShade:0x653724, ear:0x82432f, lips:0x773d32,
  hair:0x271b19, hairLight:0x402c25, beard:0x392620, white:0xf8e8d1, iris:0x563b2a, pupil:0x171113,
  leather:0x51332c, leatherLight:0x704638, pack:0xa38456, packLight:0xc0a074,
  dark:0x33302d, charcoal:0x4a4741, sole:0x241e1b, metal:0x96948a, blue:0x567b99,
  glove:0x88754e, gloveEdge:0x6e5a3c, glovePad:0x555044, gloveThread:0xa48e64, fingerSkin:0x80462f,
}
colors.beardFade=0xffffff
colors.faceTint=0xffffff
colors.lowerLip=0x985442
colors.sclera=0xe5d2bb
colors.irisRim=0x412e23
colors.irisGold=0x725138
colors.browHair=0x34231e
colors.templeHair=0x55473e
colors.templeLight=0x87796d
const mats=Object.fromEntries(Object.entries(colors).map(([k,color])=>[k,new T.MeshStandardMaterial({color,roughness:k==='metal'?.5:.84,metalness:k==='metal'?.4:0})]))
mats.beardFade.vertexColors=true
mats.beardFade.side=T.DoubleSide
mats.faceTint.vertexColors=true
const parts=Object.fromEntries(Object.keys(mats).map(k=>[k,[]]))
const bones=[], worldPos=[]
const scene=new T.Scene()
scene.userData.characterRig={forwardAxis:'+Z',walkReferenceSpeed:2.5,brakingLean:true,explorerGait:true,strideLength:1.35,runStrideLength:gait.runStrideLength,fastRunStrideLength:gait.fastRunStrideLength}
function bone(name,parent,p){
  const b=new T.Bone();b.name='Explorer_'+name
  const w=V(...p);b.position.copy(parent==null?w:w.clone().sub(worldPos[parent]))
  if(parent==null)scene.add(b);else bones[parent].add(b)
  bones.push(b);worldPos.push(w);return bones.length-1
}
const hips=bone('Hips',null,[0,.86,0])
const spine=bone('Spine',hips,[0,1.04,0])
const chest=bone('Chest',spine,[0,1.27,0])
const neck=bone('Neck',chest,[0,1.48,0])
const head=bone('Head',neck,[0,1.545,0])
const headDrop=.025
const headShapeMatrix=new T.Matrix4().makeScale(.92,1.07,1)
headShapeMatrix.setPosition(0,1.545*(1-1.07),0)
bones[spine].userData.characterRole='spine'
bones[chest].userData.characterRole='chest'
bones[neck].userData.characterRole='neck'
bones[head].userData.characterRole='head'
const face={}, limb={}
const eyeDepth=.0555
const shoulderInset=y=>.023*T.MathUtils.smoothstep(y,1.00,1.37)
for(const s of [-1,1]){
  const side=s===1?'left':'right', n=s===1?'L':'R'
  const center=[s*.036,1.675,eyeDepth]
  const pivot=V(center[0],center[1]-headDrop,center[2]).applyMatrix4(headShapeMatrix).toArray()
  const eye=bone(n+'_Eye',head,pivot), upper=bone(n+'_UpperLid',head,pivot), lower=bone(n+'_LowerLid',head,pivot)
  bones[eye].userData.characterRole=side+'Eye'
  bones[upper].userData={characterRole:side+'UpperLid',blinkClosedAngle:.53}
  bones[lower].userData={characterRole:side+'LowerLid',blinkClosedAngle:-.43}
  face[s]={center,eye,upper,lower}
}
for(const s of [-1,1]){
  const n=s<0?'R':'L'
  const thigh=bone(n+'_Thigh',hips,[s*.105,.875,0]), shin=bone(n+'_Shin',thigh,[s*.115,.47,.026])
  const foot=bone(n+'_Foot',shin,[s*.13,.13,0])
  const toe=bone(n+'_Toe',foot,[s*.13,0,.088])
  const clavicle=bone(n+'_Clavicle',chest,[s*.083,1.407,-.006])
  const arm=bone(n+'_Arm',clavicle,[s*(.195-shoulderInset(1.39)),1.39,0]), fore=bone(n+'_Forearm',arm,[s*(.315-shoulderInset(1.13)),1.13,.008])
  const elbow=bone(n+'_ElbowSleeve',arm,[s*(.315-shoulderInset(1.13)),1.13,.008])
  const hand=bone(n+'_Hand',fore,[s*.375,.94,.045])
  bones[arm].userData.characterRole=(s===1?'left':'right')+'UpperArm'
  const hinge=V(-.19,-s*.06,0).normalize()
  limb[s]={thigh,shin,foot,toe,clavicle,arm,fore,elbow,hand,hinge}
}
scene.updateMatrixWorld(true)
let deformArm=0
function add(k,b,g,p=V(0,0,0),q=Q(),scale=V(1,1,1)){
  if(k==='faceTint')softenLowerLidNormals(g)
  let shapeHead=false
  if(typeof b==='number'){
    let ancestor=b
    while(ancestor!==head && ancestor!=null)ancestor=bones[ancestor].parent?.isBone?bones.indexOf(bones[ancestor].parent):null
    if(ancestor===head){p=p.clone().add(V(0,-headDrop,0));shapeHead=true}
  }
  g.applyMatrix4(new T.Matrix4().compose(p,q,scale))
  if(shapeHead)g.applyMatrix4(headShapeMatrix)
  if(deformArm){
    const pos=g.attributes.position
    for(let i=0;i<pos.count;i++)pos.setX(i,pos.getX(i)-deformArm*shoulderInset(pos.getY(i)))
    g.computeVertexNormals()
  }
  if(g.index)g=g.toNonIndexed()
  for(const a of Object.keys(g.attributes))if(!['position','normal','color'].includes(a))g.deleteAttribute(a)
  const n=g.attributes.position.count, ids=new Uint16Array(n*4),weights=new Float32Array(n*4)
  for(let i=0;i<n;i++){
    const v=V().fromBufferAttribute(g.attributes.position,i)
    if(typeof b==='number'){ids[i*4]=b;weights[i*4]=1}
    else{
      const [a,c,t]=b(v);ids[i*4]=a;ids[i*4+1]=c;weights[i*4]=1-t;weights[i*4+1]=t
    }
  }
  g.setAttribute('skinIndex',new T.BufferAttribute(ids,4));g.setAttribute('skinWeight',new T.BufferAttribute(weights,4))
  parts[k].push(g)
}
const blend=(a,c,y0,y1)=>v=>[a,c,T.MathUtils.smoothstep(v.y,y0,y1)]
function orb(k,b,p,s,q=Q()){add(k,b,new T.SphereGeometry(1,20,13),V(...p),q,V(...s))}
function box(k,b,p,s,r=.008,q=Q()){add(k,b,new RoundedBoxGeometry(...s,3,r),V(...p),q)}
function line(k,b,pts,r=.004,steps=12){add(k,b,new T.TubeGeometry(new T.CatmullRomCurve3(pts.map(p=>V(...p))),steps,r,7,false))}
// A tapered strand or seam, with a soft point at either end.
function strand(k,b,pts,r,steps=20){
  const curve=new T.CatmullRomCurve3(pts.map(p=>V(...p)))
  const g=new T.TubeGeometry(curve,steps,r,8,false), pos=g.attributes.position
  for(let i=0;i<=steps;i++){
    const c=curve.getPointAt(i/steps), f=Math.max(.035,Math.pow(Math.sin(Math.PI*i/steps),.55))
    for(let j=0;j<=8;j++){
      const n=i*9+j, v=V().fromBufferAttribute(pos,n).sub(c).multiplyScalar(f).add(c)
      pos.setXYZ(n,v.x,v.y,v.z)
    }
  }
  g.computeVertexNormals();add(k,b,g)
}
function ring(k,b,p,axis,r,t,scale=[1,1,1]){
  add(k,b,new T.TorusGeometry(r,t,8,26),V(...p),Q().setFromUnitVectors(V(0,0,1),V(...axis).normalize()),V(...scale))
}
// Sculptable garment/skin profiles with independently controlled elliptical sections.
function loft(k,b,rows,sides=32,sub=4,sculpt=null){
  const c=new T.CatmullRomCurve3(rows.map(([x,y,z])=>V(x,y,z)))
  const dims=new T.CatmullRomCurve3(rows.map(([, , ,w,d],i)=>V(w,d,i)))
  const pos=[],idx=[],steps=(rows.length-1)*sub
  for(let i=0;i<=steps;i++){
    const t=i/steps,p=c.getPoint(t),r=dims.getPoint(t),axis=c.getTangent(t).normalize()
    const width=V(1,0,0).addScaledVector(axis,-axis.x).normalize()
    const depth=V().crossVectors(width,axis).normalize()
    for(let j=0;j<sides;j++){
      const a=2*Math.PI*j/sides
      const v=p.clone().addScaledVector(width,Math.cos(a)*Math.max(.0005,r.x)).addScaledVector(depth,Math.sin(a)*Math.max(.0005,r.y))
      if(sculpt)sculpt(v)
      pos.push(...v.toArray())
      if(i<steps){const n=i*sides+j,m=i*sides+(j+1)%sides;idx.push(n,n+sides,m,m,n+sides,m+sides)}
    }
  }
  const g=new T.BufferGeometry();g.setIndex(idx);g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.computeVertexNormals()
  if(typeof k==='string'){add(k,b,g);return}
  // Split a continuous cloth surface by profile row, retaining identical boundary normals.
  const surfaces=new Map()
  for(let i=0;i<steps;i++){
    const material=k((i+.5)/steps)
    if(!surfaces.has(material))surfaces.set(material,[])
    surfaces.get(material).push(...idx.slice(i*sides*6,(i+1)*sides*6))
  }
  for(const [material,indices] of surfaces){const section=g.clone();section.setIndex(indices);add(material,b,section)}

}
const torso=blend(spine,chest,1.10,1.35)
function jacketFolds(v){
  const a=Math.atan2(v.x,v.z),r=Math.hypot(v.x,v.z)||1
  let d=0
  for(const [y,slope,amp,width] of [[.985,.024,.0045,.014],[1.047,-.034,.004,.016],[1.105,.05,.003,.018],[1.26,-.04,.002,.022]]){
    const t=(v.y-y-slope*Math.sin(a))/width
    d+=amp*(Math.exp(-t*t)-.45*Math.exp(-((t-1.6)**2)))*(.25+.75*Math.abs(Math.sin(a)))
  }
  v.x+=d*v.x/r;v.z+=d*v.z/r
}
const torsoRows=[[0,.91,0,.135,.083],[0,.96,0,.202,.117],[0,1.03,.005,.192,.11],[0,1.16,.007,.199,.118],[0,1.30,0,.215,.122],[0,1.39,-.006,.197,.107],[0,1.46,0,.087,.072]]
loft(t=>t>.685?'orange':'ivory',torso,torsoRows,48,8,jacketFolds)
const torsoCurve=new T.CatmullRomCurve3(torsoRows.map(([x,y,z])=>V(x,y,z)))
const torsoDims=new T.CatmullRomCurve3(torsoRows.map(([, , ,w,d],i)=>V(w,d,i)))
// Sample the front of the jacket for the pockets, zipper and straps.
function jacketFront(x,y){
  let lo=0,hi=1
  for(let i=0;i<18;i++){
    const mid=(lo+hi)/2
    if(torsoCurve.getPoint(mid).y<y)lo=mid;else hi=mid
  }
  const t=(lo+hi)/2,p=torsoCurve.getPoint(t),d=torsoDims.getPoint(t)
  const v=V(x,y,p.z+d.y*Math.sqrt(Math.max(0,1-(x/d.x)**2)))
  jacketFolds(v)
  return v.z
}
function jacketPanel(material,x,y,w,h,lift){
  const vertices=[],indices=[],n=64,rings=8
  for(let r=0;r<=rings+1;r++)for(let j=0;j<n;j++){
    const a=2*Math.PI*j/n,c=Math.cos(a),s=Math.sin(a),t=r<=rings?Math.max(.0001,r/rings):1
    const xx=x+w*t*Math.sign(c)*Math.abs(c)**.35,yy=y+h*t*Math.sign(s)*Math.abs(s)**.35
    const z=jacketFront(xx,yy)+(r>rings?-.001:lift+.002*(1-t*t))
    vertices.push(xx,yy,z)
    if(r>0){const p=(r-1)*n+j,q=(r-1)*n+(j+1)%n,k=r*n+j,l=r*n+(j+1)%n;indices.push(p,k,q,q,k,l)}
  }
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
  g.setIndex(indices);g.computeVertexNormals();add(material,torso,g)
}
// Orange shoulder yoke, split by central ivory zipper.
for(const s of [-1,1]){
  jacketPanel('seam',s*.092,1.248,.058,.053,.002)
  jacketPanel('cream',s*.092,1.251,.054,.049,.004)
  jacketPanel('ivory',s*.092,1.292,.059,.021,.009)
  orb('metal',torso,[s*.092,1.283,jacketFront(s*.092,1.283)+.014],[.006,.006,.003])
  surface('orangeDark',torso,8,32,(u,v)=>{
    const y=1.045+.125*v, x=s*(.158-.017*v)+(u-.5)*.022
    return V(x,y,jacketFront(x,y)+.0018)
  })
  line('seam',torso,[[s*.05,1.08,.12],[s*.086,1.055,.115],[s*.135,1.045,.105]],.003)
  // Broad folded lapels with a narrow sewn edge.
  lapel(chest,[[s*.012,1.368,.131],[s*.046,1.415,.112],[s*.079,1.457,.074],[s*.088,1.488,.016],[s*.078,1.492,-.059]],s)

  line('orangeDark',chest,[[s*.02,1.385,.106],[s*.049,1.417,.092],[s*.071,1.447,.064]],.003)
}
function lapel(b,pts,s){
  const c=new T.CatmullRomCurve3(pts.map(p=>V(...p))),vertices=[],indices=[]
  for(let i=0;i<=36;i++){
    const t=i/36,p=c.getPoint(t),w=.012+.019*Math.sin(Math.PI*t)
    for(let j=0;j<=4;j++){
      const v=j/4,point=p.clone().add(V(s*w*v,-.010*v,.004*Math.sin(Math.PI*v)-.006*v))
      vertices.push(...point.toArray())
      if(i<36&&j<4){const n=i*5+j;indices.push(n,n+1,n+5,n+1,n+6,n+5)}
    }
  }
  if(s<0)for(let i=0;i<indices.length;i+=3)[indices[i+1],indices[i+2]]=[indices[i+2],indices[i+1]]
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
  g.setIndex(indices);g.computeVertexNormals();add('ivory',b,g)
  strand('seam',b,pts,.0012,28)
}
// Inner facing closes the opening between the jacket and the neck.
surface('orangeDark',chest,72,8,(u,v)=>{
  const a=2*Math.PI*u,rx=.089*(1-v)+.048*v,rz=.074*(1-v)+.044*v
  return V(Math.sin(a)*rx,1.458+.006*Math.sin(Math.PI*v),Math.cos(a)*rz)
})
// The collar opens at the front. Its folded edge follows the neck and lapels.
surfaceCollar()
function surfaceCollar(){
  const vertices=[],indices=[],n=72,m=6
  for(let i=0;i<=m;i++)for(let j=0;j<=n;j++){
    const u=j/n,v=i/m,a=.10+(2*Math.PI-.20)*u,front=Math.max(0,Math.cos(a))
    const y=1.414+.080*(1-front*front)-v*.030
    const radius=.075+v*.025
    vertices.push(Math.sin(a)*radius,y,Math.cos(a)*(.071+v*.027)-.003)
    if(i<m&&j<n){const k=i*(n+1)+j;indices.push(k,k+n+1,k+1,k+1,k+n+1,k+n+2)}
  }
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
  g.setIndex(indices);g.computeVertexNormals();add('ivory',chest,g)
}
line('seam',torso,Array.from({length:24},(_,i)=>{const y=.952+i*.019;return [0,y,jacketFront(0,y)+.002]}),.0035,48)
for(let i=0;i<27;i++){const y=.975+i*.014;box('metal',torso,[0,y,jacketFront(0,y)+.004],[.008,.0025,.0025],.001)}
box('metal',chest,[.004,1.397,.127],[.012,.025,.01],.003)
box('blue',chest,[-.10,1.355,.129],[.055,.017,.007],.003)
orb('cream',chest,[.148,1.392,.119],[.025,.025,.009])
ring('orangeDark',chest,[.148,1.392,.128],[0,0,1],.019,.002)
line('blue',chest,[[.135,1.381,.131],[.147,1.402,.132],[.16,1.381,.131]],.003)
loft('ivory',hips,[[0,.804,0,.028,.045],[0,.823,0,.153,.087],[0,.85,0,.199,.108],[0,.91,0,.194,.117],[0,.96,0,.173,.10]])
loft('leather',hips,[[0,.902,0,.199,.120],[0,.944,0,.196,.121]])
strand('seam',hips,[[.012,.904,.119],[.014,.870,.114],[.012,.838,.099],[0,.818,.081]],.0022)
for(const s of [-1,1]){
  strand('seam',hips,[[s*.026,.842,.098],[s*.072,.849,.103],[s*.13,.868,.092]],.002)
}
box('metal',hips,[0,.924,.12],[.07,.049,.022],.008)
box('dark',hips,[0,.924,.133],[.049,.030,.009],.004)
box('metal',hips,[0,.924,.141],[.024,.008,.006],.002)
for(const s of [-1,1]){
  const {thigh,shin,foot,toe,clavicle,arm,fore,elbow,hand}=limb[s]
  const legs=blend(shin,thigh,.415,.525)
  // Diagonal compression folds around the knees and gathered trouser cuffs.
  const trouserFolds=v=>{
    const cx=s*(.115+(.75-v.y)*.035),dx=v.x-cx,dz=v.z
    const a=Math.atan2(dx,dz), front=.55+.45*Math.cos(a*2)
    let fold=0
    for(const [y,tilt,amp,width] of [[.735,-.03,.004,.018],[.652,.028,.004,.016],[.57,.026,.008,.013],[.407,-.026,.009,.014],[.337,.031,.009,.012],[.275,-.023,.008,.011],[.222,.016,.006,.010]]){
      const d=(v.y-y-tilt*Math.sin(a)*s)/width
      fold+=amp*(Math.exp(-d*d)-.48*Math.exp(-((d-1.6)**2)))*front
    }
    const r=Math.hypot(dx,dz)||1
    v.x+=fold*dx/r;v.z+=fold*dz/r
  }
  loft('ivory',legs,[[s*.105,.87,0,.100,.103],[s*.116,.79,0,.108,.107],[s*.12,.72,0,.105,.104],[s*.116,.61,.006,.089,.090],[s*.115,.51,.025,.073,.076],[s*.118,.45,.024,.081,.077],[s*.122,.37,.012,.08,.074],[s*.127,.30,-.015,.087,.078],[s*.13,.255,-.009,.079,.073],[s*.13,.218,-.009,.066,.062],[s*.13,.20,-.009,.061,.059]],40,8,trouserFolds)
  box('orange',thigh,[s*.17,.765,.068],[.059,.175,.035],.02,rot(0,s*.60,-s*.04))
  box('cream',thigh,[s*.196,.675,.02],[.052,.128,.116],.012,rot(0,s*.14,s*.05))
  box('orangeDark',thigh,[s*.213,.727,.025],[.025,.044,.116],.01)
  orb('metal',thigh,[s*.228,.72,.041],[.004,.006,.006])
  // Shallow sewn knee panels follow the fabric instead of spherical pads.
  loft('dark',shin,[[s*.116,.385,.069,.021,.009],[s*.116,.413,.085,.057,.016],
    [s*.116,.476,.092,.069,.022],[s*.115,.523,.088,.058,.018],[s*.115,.546,.078,.024,.009]],32,5)
  loft('charcoal',shin,[[s*.116,.407,.102,.017,.007],[s*.116,.433,.11,.045,.009],
    [s*.116,.478,.111,.053,.01],[s*.115,.51,.103,.038,.009],[s*.115,.521,.096,.014,.006]],28,4)
  strand('leatherLight',shin,[[s*.065,.43,.101],[s*.116,.402,.101],[s*.166,.432,.101]],.0025)
  // hiking boots: ankle, shaped forefoot, outsole, welt, tread and crossed laces
  loft('leatherLight',foot,[[s*.13,.035,.005,.064,.083],[s*.13,.083,.012,.071,.071],[s*.13,.126,.012,.063,.068],[s*.13,.20,-.005,.059,.059],[s*.13,.238,-.01,.063,.059]])
  box('sole',foot,[s*.13,.022,.005],[.148,.044,.166],.012)
  box('sole',toe,[s*.13,.022,.125],[.148,.044,.074],.012)
  for(let i=0;i<5;i++)for(const d of [-1,1])box('dark',i>=3?toe:foot,[s*.13+d*.058,.012,-.052+i*.047],[.035,.024,.025],.003)
  loft('leather',toe,[[s*.13,.041,.112,.057,.061],[s*.13,.063,.111,.069,.064],
    [s*.13,.082,.101,.063,.052],[s*.13,.094,.084,.043,.032]],32,4)
  strand('packLight',toe,[[s*.13-.058,.069,.12],[s*.13,.096,.125],[s*.13+.058,.069,.12]],.002)
  box('leather',foot,[s*.13,.21,.001],[.127,.024,.12],.013)
  for(let i=0;i<5;i++){
    const y=.095+i*.021,z=.118-i*.013
    line('leather',foot,[[s*.13-.033,y,z],[s*.13,y+.012,z+.008],[s*.13+.033,y+.022,z-.01]],.0037,8)
    line('leather',foot,[[s*.13+.033,y,z],[s*.13,y+.012,z+.01],[s*.13-.033,y+.022,z-.01]],.0037,8)
    for(const d of [-1,1])orb('metal',foot,[s*.13+d*.033,y,z],[.004,.005,.004])
  }
  // belt pouch and softly constructed sleeves, blended across the elbow
  box('leather',hips,[s*.201,.879,.071],[.075,.127,.072],.013,rot(0,s*.24,s*.12))
  box('leatherLight',hips,[s*.205,.925,.1],[.077,.055,.024],.01,rot(0,s*.2,s*.12))
  orb('metal',hips,[s*.20,.908,.119],[.005,.005,.003])
  deformArm=s
  // The sleeve follows a bisecting elbow helper, keeping the outer bend rounded
  // and controlling creases near the hinge while the upper arm/forearm stay rigid.
  const sleeve=v=>{
    if(v.y>1.345)return [arm,clavicle,T.MathUtils.smoothstep(v.y,1.345,1.46)*.65]
    if(v.y>=1.13)return blend(elbow,arm,1.137,1.203)(v)
    return blend(fore,elbow,1.068,1.123)(v)
  }
  const sleeveFolds=v=>{
    const cx=s*(.315+(1.13-v.y)*.25),cz=.008+(1.13-v.y)*.15
    const dx=v.x-cx,dz=v.z-cz,a=Math.atan2(dx,dz),r=Math.hypot(dx,dz)||1
    let fold=0
    for(const [y,tilt,amp,width] of [[1.155,.017,.0025,.014],[1.108,-.019,.0035,.012],[1.075,.016,.004,.011],[1.040,-.009,.0025,.010]]){
      const t=(v.y-y-tilt*s*Math.sin(a))/width
      fold+=amp*(Math.exp(-t*t)-.45*Math.exp(-((t-1.6)**2)))*(.45+.55*Math.cos(a)**2)
    }
    v.x+=fold*dx/r;v.z+=fold*dz/r
  }
  loft(t=>t<.43?'orange':'ivory',sleeve,[
    [s*.135,1.429,-.003,.009,.025],[s*.163,1.418,-.003,.052,.066],
    [s*.195,1.392,0,.074,.078],[s*.226,1.356,0,.080,.082],
    [s*.266,1.30,0,.084,.081],[s*.29,1.213,.004,.076,.074],
    [s*.306,1.165,.007,.069,.068],[s*.315,1.13,.008,.073,.071],
    [s*.323,1.099,.015,.071,.069],[s*.333,1.073,.021,.068,.064],
    [s*.342,1.05,.023,.073,.069],[s*.35,1.025,.023,.066,.062]
  ],40,8,sleeveFolds)
  box('orangeDark',arm,[s*.285,1.284,.073],[.062,.085,.015],.007,rot(0,s*.27,s*.38))
  box('cream',arm,[s*.289,1.287,.081],[.051,.063,.007],.005,rot(0,s*.27,s*.38))
  loft('dark',elbow,[[s*.319,1.080,-.046,.018,.009],[s*.319,1.10,-.052,.043,.013],
    [s*.315,1.14,-.053,.046,.014],[s*.31,1.16,-.05,.024,.009]],24,4)
  loft('seam',sleeve,[[s*.347,1.035,.023,.069,.065],[s*.35,1.025,.023,.066,.062]],40,4)
  surface('seam',sleeve,40,4,(u,v)=>{
    const a=-2*Math.PI*u,scale=1-.28*v
    return V(s*.35+.066*Math.cos(a)*scale,1.025-.001*Math.sin(Math.PI*v),.023-.062*Math.sin(a)*scale)
  })
  loft('skin',fore,[[s*.347,1.045,.023,.051,.05],[s*.361,.992,.032,.041,.041],[s*.375,.94,.045,.029,.03]])
  // Soft, flared glove cuff over the wrist.
  const cuffFolds=v=>{
    const dx=v.x-s*.366,dz=v.z-.039,a=Math.atan2(dz,dx),r=Math.hypot(dx,dz)||1
    const fold=.0022*Math.cos(5*a+.6)*T.MathUtils.smoothstep(v.y,.957,.979)
    v.x+=fold*dx/r;v.z+=fold*dz/r
    v.y+=.0018*Math.sin(5*a+.6)*T.MathUtils.smoothstep(v.y,.966,.979)
  }
  loft('packLight',fore,[[s*.363,.979,.034,.045,.046],[s*.37,.961,.04,.040,.041],
    [s*.375,.942,.045,.040,.037],[s*.378,.928,.045,.038,.034]],40,6,cuffFolds)
  // Turn the cuff edges inward to close the fabric around the wrist.
  for(const [x,y,z,rx,rz,top] of [[s*.363,.979,.034,.045,.046,true],[s*.378,.928,.045,.038,.034,false]]){
    surface('packLight',fore,40,4,(u,v)=>{
      const a=(top?1:-1)*2*Math.PI*u,scale=1-.46*v
      const p=V(x+rx*Math.cos(a)*scale,y+(top?.0008:-.0008)*Math.sin(Math.PI*v),z-rz*Math.sin(a)*scale)
      const folded=p.clone();cuffFolds(folded)
      return p.lerp(folded,1-v)
    })
  }
  loft('leatherLight',fore,[[s*.372,.954,.043,.041,.039],[s*.375,.944,.045,.042,.039]])
  box('packLight',fore,[s*.371,.950,.080],[.028,.012,.008],.004,rot(0,0,-s*.18))
  const palmCenter=V(s*.387,.905,.047),palmRotation=rot(0,0,s*.21)
  add('glove',hand,createExplorerPalmGeometry(),palmCenter,palmRotation,V(.043,.061,.026))
  // Rounded leather panels follow the back of the hand.
  const backPanel=(material,centerY,halfWidth,halfHeight,lift)=>{
    const vertices=[],indices=[],segments=48,rings=8
    for(let ring=0;ring<=rings+1;ring++){
      const radius=ring<=rings?Math.max(.0001,ring/rings):1
      for(let k=0;k<segments;k++){
        const a=2*Math.PI*k/segments,c=Math.cos(a),n=Math.sin(a)
        const dx=halfWidth*radius*Math.sign(c)*Math.abs(c)**.48
        const dy=centerY+halfHeight*radius*Math.sign(n)*Math.abs(n)**.48
        const y=dy/.061,x=dx/(.043*(1-.18*y))
        const back=.026*Math.sqrt(Math.max(0,1-x*x-y*y))
        const z=back+(ring>rings?-.0012:lift+.0016*(1-radius**4))
        vertices.push(dx,dy,z)
        if(ring>0){
          const prev=(ring-1)*segments+k,next=(ring-1)*segments+(k+1)%segments
          const cur=ring*segments+k,after=ring*segments+(k+1)%segments
          indices.push(prev,cur,next,next,cur,after)
        }
      }
    }
    const pad=new T.BufferGeometry()
    pad.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
    pad.setIndex(indices);pad.computeVertexNormals()
    add(material,hand,pad,palmCenter,palmRotation)
  }
  backPanel('gloveEdge',.009,.033,.026,.0008)
  for(let j=0;j<3;j++){
    backPanel('glovePad',.026-j*.015,.029+(j===1?.001:0),.0062,.0027)
  }
  // Sewn edges along the palm, following its hollow and wrist taper.
  const palmSeam=(x,y)=>{
    const z=-Math.sqrt(Math.max(0,1-x*x-y*y))
    return V(x*(1-.18*y)*.043,y*.061,(z+.6*z**4)*.026-.0005)
      .applyQuaternion(palmRotation).add(palmCenter).toArray()
  }
  for(const d of [-1,1]){
    strand('gloveThread',hand,[[d*.40,.78],[d*.70,.48],[d*.82,.03],[d*.68,-.47],[d*.38,-.74]]
      .map(([x,y])=>palmSeam(x,y)),.0013,24)
  }
  strand('gloveEdge',hand,[[-s*.66,.45],[-s*.45,.17],[-s*.35,-.13],[-s*.42,-.40]]
    .map(([x,y])=>palmSeam(x,y)),.0012,20)
  for(let j=0;j<4;j++){
    const x=s*(.359+j*.019),y=.874-Math.sin(j/3*Math.PI)*.006,z=.053
    const length=[.041,.048,.044,.033][j], width=[.0092,.0094,.0090,.0078][j]
    loft(t=>t<.48?'glove':'fingerSkin',hand,[
      [x,y+.014,z,width*1.03,.011],
      [x+s*.002,y-.005,z-.001,width,.010],
      [x+s*.003,y-length*.53,z-.008,width*.92,.009],
      [x+s*.002,y-length*.83,z-.017,width*.78,.007],
      [x,y-length*.96,z-.022,width*.46,.004],
      [x-s*.001,y-length,z-.023,.001,.001]],16,4)
    const hem=[]
    for(let k=0;k<=20;k++){
      const a=2*Math.PI*k/20
      hem.push([x+s*.003+Math.cos(a)*width*.94,y-length*.48,z-.007+Math.sin(a)*.0094])
    }
    line('gloveEdge',hand,hem,.00085,24)
  }
  loft(t=>t<.48?'glove':'fingerSkin',hand,[[s*.355,.923,.052,.014,.014],
    [s*.341,.898,.041,.012,.012],[s*.342,.884,.032,.010,.010],
    [s*.348,.871,.025,.008,.008],[s*.354,.868,.024,.004,.004],
    [s*.356,.868,.024,.001,.001]],18,4)
  deformArm=0
}
// Backpack profile, rolled canvas, stitching and small pockets.
box('leather',chest,[0,1.20,-.156],[.31,.39,.19],.047)
box('pack',chest,[0,1.21,-.205],[.287,.355,.173],.033)
box('packLight',chest,[0,1.305,-.283],[.245,.124,.045],.018)
box('packLight',chest,[0,1.14,-.284],[.212,.124,.047],.016)
box('orange',chest,[.028,1.16,-.312],[.046,.043,.004],.006,rot(0,0,.4))
box('blue',chest,[-.052,1.31,-.31],[.034,.039,.005],.004,rot(0,0,-.40))
add('packLight',chest,new T.CylinderGeometry(.065,.065,.336,36),V(0,1.425,-.208),rot(0,0,Math.PI/2))
for(const s of [-1,1]){
  const x=s*.168
  const coil=[]
  for(let i=0;i<80;i++){
    const t=i/79,a=t*4.8*Math.PI,r=.005+.048*t
    coil.push([x+s*.003,1.425+Math.cos(a)*r,-.208+Math.sin(a)*r])
  }
  line('leatherLight',chest,coil,.003,64)
  line('leather',chest,[[s*.116,1.34,-.23],[s*.116,1.43,-.278],[s*.116,1.49,-.208],[s*.116,1.43,-.141],[s*.116,1.37,-.168]],.012,18)
  const strapCurve=new T.CatmullRomCurve3([
    V(s*.143,1.34,-.15),V(s*.162,1.449,-.053),V(s*.16,1.455,.012),
    V(s*.16,1.422,.087),V(s*.16,1.375,.091),V(s*.16,1.30,jacketFront(s*.16,1.30)+.009),
    V(s*.15,1.23,jacketFront(s*.15,1.23)+.013),
    V(s*.142,1.15,jacketFront(s*.142,1.15)+.009),
    V(s*.17,1.05,jacketFront(s*.17,1.05)+.006),V(s*.18,1.045,.025)])
  const strapPos=[],strapIdx=[],edges=[[],[]],steps=64,sides=16
  for(let i=0;i<=steps;i++){
    const t=i/steps,p=strapCurve.getPoint(t),axis=strapCurve.getTangent(t).normalize()
    const width=V(1,0,0).addScaledVector(axis,-axis.x).normalize()
    const depth=V().crossVectors(width,axis).normalize()
    for(let j=0;j<sides;j++){
      const a=2*Math.PI*j/sides
      strapPos.push(...p.clone().addScaledVector(width,.020*Math.cos(a)).addScaledVector(depth,.006*Math.sin(a)).toArray())
      if(i<steps){const n=i*sides+j,m=i*sides+(j+1)%sides;strapIdx.push(n,n+sides,m,m,n+sides,m+sides)}
    }
    for(let e=0;e<2;e++)edges[e].push(p.clone().addScaledVector(width,(e?1:-1)*.016).addScaledVector(depth,-.004).toArray())
  }
  const strap=new T.BufferGeometry()
  strap.setAttribute('position',new T.Float32BufferAttribute(strapPos,3))
  strap.setIndex(strapIdx);strap.computeVertexNormals();add('leather',torso,strap)
  for(const edge of edges)strand('leatherLight',torso,edge,.0011,64)
  const buckleZ=jacketFront(s*.154,1.245)+.023
  box('metal',torso,[s*.154,1.245,buckleZ],[.038,.036,.009],.005)
  box('leather',torso,[s*.154,1.245,buckleZ+.005],[.024,.023,.007],.003)
  box('pack',spine,[s*.17,1.11,-.21],[.07,.15,.13],.017)
  box('packLight',spine,[s*.18,1.169,-.22],[.07,.044,.124],.01)
  box('leather',chest,[s*.071,1.20,-.313],[.018,.205,.013],.003)
  box('metal',chest,[s*.071,1.17,-.325],[.027,.023,.009],.004)
  box('leather',chest,[s*.071,1.17,-.331],[.015,.014,.006],.002)
}
// Spherical eyelid skin patches pivot at the eyeball centre. The upper and lower
// lids rotate in opposite directions to cover its front hemisphere during a blink.
function lidShell(id,center,lower,upper){
  const vertices=[], indices=[],tints=[],segments=40,rows=12
  const p=(lon,lat)=>[center[0]+.0255*Math.cos(lat)*Math.sin(lon),center[1]+.026*Math.sin(lat),center[2]+.026*Math.cos(lat)*Math.cos(lon)]
  const arch=lon=>Math.pow(Math.max(0,Math.cos(lon)),1.15)
    *(1-.10*Math.sign(center[0])*Math.sin(lon))
  // The upper lid slopes outward while the lower lid lifts toward the cheek.
  const edge=(angle,lon)=>{
    const outward=Math.sign(center[0])*Math.sin(lon)
    const smile=angle<0?.080*Math.max(0,outward)*Math.cos(lon):0
    return angle*arch(lon)-.035*outward+smile
  }
  const upperLid=lower>0
  for(let i=0;i<=rows;i++)for(let j=0;j<=segments;j++){
    const lon=-Math.PI/2+Math.PI*j/segments
    const a=upperLid?edge(lower,lon):lower, b=upperLid?upper:edge(upper,lon)
    const lat=a+(b-a)*i/rows
    const point=p(lon,lat)
    vertices.push(...point)
    tints.push(...faceColorAt(point[0],point[1],1).toArray())
    if(i<rows&&j<segments){const n=i*(segments+1)+j;indices.push(n,n+1,n+segments+1,n+1,n+segments+2,n+segments+1)}
  }
  const geom=new T.BufferGeometry();geom.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
  geom.setAttribute('color',new T.Float32BufferAttribute(tints,3))
  geom.setIndex(indices);geom.computeVertexNormals();add('faceTint',id,geom)
  const margin=upperLid?lower:upper
  if(upperLid)strand('skinShade',id,Array.from({length:15},(_,j)=>{
    const lon=-1.04+2.08*j/14;return p(lon,edge(margin,lon))
  }),.00065,16)
}
// Continuous facial surface. Facial planes, nose and lips share the same skin mesh.
loft('skin',neck,[[0,1.436,-.006,.058,.054],[0,1.51,-.008,.046,.043],[0,1.582,.007,.063,.06]])
const headRows=[
  [0,1.536,.031,.039,.032],[0,1.553,.028,.059,.050],
  [0,1.579,.019,.073,.068],[0,1.604,.010,.082,.080],
  [0,1.639,.003,.091,.090],[0,1.672,.001,.091,.091],
  [0,1.708,-.004,.088,.088],[0,1.751,-.010,.081,.079],
  [0,1.786,-.012,.052,.052],[0,1.801,-.010,.001,.001]
]
const headCurve=new T.CatmullRomCurve3(headRows.map(([x,y,z])=>V(x,y,z)))
const headDims=new T.CatmullRomCurve3(headRows.map(([, , ,w,d],i)=>V(w,d,i)))
const gaussian=(x,y,sx,sy)=>Math.exp(-((x/sx)**2+(y/sy)**2))
// A softened trapezoid gives the nose a broad ridge and sloping side planes.
function noseRidge(x,y){
  const width=.0125+.0035*(1-T.MathUtils.smoothstep(y,1.644,1.690))
  const side=T.MathUtils.smoothstep(Math.abs(x)/width,.20,1.65)
  // A nearly straight slope from the glabella to the tip, with soft ends.
  const t=T.MathUtils.clamp((1.716-y)/.060,0,1)
  const slope=.72*t+.28*t*t*(3-2*t)
  const base=T.MathUtils.smoothstep(y,1.615,1.638)
  const projection=.024-.006*(1-T.MathUtils.smoothstep(y,1.654,1.712))
  return projection*(1-side)*slope*base
}
function noseTip(x,y){
  const across=Math.exp(-Math.pow(Math.abs(x)/.0205,2.6))
  const vertical=Math.exp(-(((y-1.639)/(y<1.639?.012:.019))**2))
  return .0165*across*vertical
}
// Cheekbone planes and the shallow folds beside the muzzle stay below the lids.
function cheekFacet(x,y){
  const a=Math.abs(x),upper=Math.min(1.658,1.653+.38*(a-.050)),lower=1.635+.56*(a-.050)
  const width=T.MathUtils.smoothstep(a,.025,.041)*(1-T.MathUtils.smoothstep(a,.072,.088))
  const vertical=T.MathUtils.smoothstep(y,lower-.007,lower+.005)
    *(1-T.MathUtils.smoothstep(y,upper-.005,Math.min(upper+.006,1.663)))
    *(1-T.MathUtils.smoothstep(y,1.659,1.664))
  return width*vertical
}
function nasalFold(x,y){
  const line=.028+(1.632-y)*.48
  return gaussian(Math.abs(x)-line,y-1.618,.0038,.012)
    *(1-T.MathUtils.smoothstep(y,1.631,1.636))
}
function facialPlanes(v,includeSockets=true){
  if(v.z<.035)return
  const x=v.x,y=v.y
  // Supraorbital ridge, cheekbone plane, hollow below cheek and muzzle.
  v.z+=.010*gaussian(Math.abs(x)-.039,y-1.707,.037,.012)
    -.008*gaussian(Math.abs(x)-.036,y-1.688,.026,.016)
    +.008*gaussian(Math.abs(x)-.057,y-1.649,.026,.016)
    -.005*gaussian(Math.abs(x)-.066,y-1.610,.023,.021)
    +.006*gaussian(x,y-1.602,.038,.023)
    +.0025*gaussian(Math.abs(x)-.038,y-1.612,.014,.012)
    +.0018*gaussian(Math.abs(x)-.048,y-1.658,.023,.009)
    -.0015*gaussian(Math.abs(x)-(.032+(1.615-y)*.48),y-1.613,.0045,.012)
    +.00114*cheekFacet(x,y)
    -.0015*nasalFold(x,y)
    +.009*gaussian(x,y-1.559,.041,.018)
    +noseRidge(x,y)
    +noseTip(x,y)
    +.015*gaussian(Math.abs(x)-.023,y-1.635,.009,.008)
    -.0012*gaussian(x,y-(1.732-.9*x*x),.056,.0024)
    -.0008*gaussian(x,y-(1.720-.7*x*x),.045,.0022)
  if(includeSockets)sculptEyeSockets(v)
}
function sculptEyeSockets(v){
  const dx=Math.abs(v.x)-.036,dy=v.y-1.675+.035*dx-.0007*T.MathUtils.smoothstep(dx,0,.020)
  const r=Math.hypot(dx/.0255,dy/.026)
  const influence=1-T.MathUtils.smoothstep(r,.70,1.42)
  if(influence===0)return
  const shellZ=eyeDepth+.026*Math.sqrt(Math.max(0,1-r*r))
  const arch=Math.max(.12,1-(dx/.022)**2)
  const opening=Math.exp(-Math.pow(dx/.022,8)-Math.pow(Math.abs(dy/((dy>0?.0102:.0087)*arch)),3.2))
  const offset=shellZ+.0018-v.z
  const rise=.5*(offset+Math.sqrt(offset*offset+.000009))
  v.z+=influence*(rise-.0128*opening)
}
function headPoint(t,a,offset=0,includeSockets=true){
  const p=headCurve.getPoint(t),d=headDims.getPoint(t)
  const v=V(p.x+d.x*Math.sin(a),p.y,p.z+d.y*Math.cos(a))
  if(Math.cos(a)>0)facialPlanes(v,includeSockets)
  v.x+=offset*Math.sin(a);v.z+=offset*Math.cos(a)
  return v
}
function headAtY(y,a,offset=0){
  let lo=0,hi=1
  for(let i=0;i<18;i++){const m=(lo+hi)/2;if(headCurve.getPoint(m).y<y)lo=m;else hi=m}
  return headPoint((lo+hi)/2,a,offset)
}
// Place facial details on the sculpted surface in front-view coordinates.
function faceAtXY(x,y,offset=0,includeSockets=true){
  let lo=0,hi=1
  for(let i=0;i<18;i++){const m=(lo+hi)/2;if(headCurve.getPoint(m).y<y)lo=m;else hi=m}
  const t=(lo+hi)/2,width=headDims.getPoint(t).x
  const p=headPoint(t,Math.asin(T.MathUtils.clamp(x/width,-.999,.999)),0,includeSockets)
  p.z+=offset
  return p
}
// Blend the steep socket and moving lid normals into the broader cheek
// surface below each eye. This keeps backlighting from outlining the socket.
function softenLowerLidNormals(geometry){
  const positions=geometry.getAttribute('position'),normals=geometry.getAttribute('normal')
  if(!normals)return
  for(let i=0;i<positions.count;i++){
    const x=positions.getX(i),y=positions.getY(i),z=positions.getZ(i)
    if(z<.035)continue
    const dx=(Math.abs(x)-.036)/.029,dy=(y-1.662)/.012
    const weight=.98*Math.exp(-(dx**4)-(dy**4))
    if(weight<.005)continue
    const h=.0005
    const across=faceAtXY(x+h,y,0,false).sub(faceAtXY(x-h,y,0,false))
    const up=faceAtXY(x,y+h,0,false).sub(faceAtXY(x,y-h,0,false))
    const cheekNormal=across.cross(up).normalize()
    // The recessed socket should follow the cheek's forward-facing shading
    // plane instead of catching light from behind the head.
    cheekNormal.x=T.MathUtils.clamp(cheekNormal.x,-.18,.18)
    cheekNormal.y=Math.min(cheekNormal.y,-.20)
    cheekNormal.normalize()
    const normal=V().fromBufferAttribute(normals,i).lerp(cheekNormal,weight).normalize()
    normals.setXYZ(i,normal.x,normal.y,normal.z)
  }
}
function surface(k,b,nu,nv,point,color=null){
  const vertices=[],indices=[],colors=[]
  for(let i=0;i<=nv;i++)for(let j=0;j<=nu;j++){
    vertices.push(...point(j/nu,i/nv).toArray())
    if(color)colors.push(...color(j/nu,i/nv).toArray())
    if(i<nv&&j<nu){const n=i*(nu+1)+j;indices.push(n,n+1,n+nu+1,n+1,n+nu+2,n+nu+1)}
  }
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
  if(color)g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  g.setIndex(indices);g.computeVertexNormals();add(k,b,g)
}
const baseSkin=new T.Color(colors.skin),warmSkin=new T.Color(0xa8593e),shadeSkin=new T.Color(0x58241e)
const lightSkin=new T.Color(colors.skinLight)
const noseLight=new T.Color(0xc17b59)
// Concentrate samples around the eyes and nose for smooth lid openings.
function faceSample(u,v){
  const longitude=(u-.5)*Math.PI*2
  const a=longitude-.65*Math.sin(longitude)
  const t=v-.65*Math.sin(2*Math.PI*v)/(2*Math.PI)
  const p=headPoint(t,a)
  // Tuck the skin beneath the beard and into the neck at the jaw base.
  const tuck=1-T.MathUtils.smoothstep(p.y,1.53,1.586)
  p.x*=1-.19*tuck
  p.z=.012+(p.z-.012)*(1-.24*tuck)
  p.y+=.006*tuck
  return {a,p}
}
function faceColorAt(x,y,front){
  const warmth=front*(.38*gaussian(Math.abs(x)-.054,y-1.647,.027,.018)
    +.30*gaussian(x,y-1.639,.024,.016))
  const browUnderside=1.6945-.24*(Math.abs(x)-.036)
  const shadow=front*(.72*gaussian(Math.abs(x)-.038,y-browUnderside,.030,.009)
    +.15*gaussian(Math.abs(x)-.038,y-1.690,.027,.009)
    +.21*gaussian(Math.abs(x)-.037,y-1.660,.025,.006)
    +.13*gaussian(Math.abs(x)-.032,y-1.602,.005,.006)
    +.46*gaussian(Math.abs(x)-.017,y-1.656,.006,.026)
    +.62*gaussian(x,y-1.625-.006*Math.abs(x/.020),.014,.003)
    +.23*gaussian(Math.abs(x)-.027,y-1.634,.004,.006)
    +.24*nasalFold(x,y)
    +.048*gaussian(Math.abs(x)-.059,y-1.627-.60*(Math.abs(x)-.055),.020,.007)
      *(1-T.MathUtils.smoothstep(y,1.642,1.651)))
  const highlight=front*(.43*gaussian(x,y-1.672,.006,.031)+.91*gaussian(x,y-1.644,.014,.006))
  const tip=front*.48*Math.exp(-((x/.0105)**4)-((y-1.645)/.0048)**2)
  return baseSkin.clone().lerp(warmSkin,warmth).lerp(shadeSkin,shadow)
    .lerp(lightSkin,highlight).lerp(lightSkin,front*.126*cheekFacet(x,y))
    .lerp(noseLight,tip)
}
function facialTint(u,v){
  const {a,p}=faceSample(u,v)
  return faceColorAt(p.x,p.y,Math.max(0,Math.cos(a)))
}
surface('faceTint',head,224,140,(u,v)=>faceSample(u,v).p,facialTint)
for(const s of [-1,1]){
  // The pinna faces forward and outward. Its closed back tapers into the skull.
  function earSample(u,v){
    const angle=-s*2*Math.PI*u,r=Math.sin(Math.PI*v),front=v<=.5
    const h=r*Math.cos(angle),k=r*Math.sin(angle)
    const rim=Math.exp(-(((r-.79)/.18)**2))
    const fold=Math.exp(-(((h-(.12+.32*k-.40*k*k))/.17)**2)-((k-.02)/.61)**4)
    const depth=front
      ? .004*Math.cos(Math.PI*v)+.0055*rim+.0028*fold
      : .016*Math.cos(Math.PI*v)+.0055*rim
    const inset=front?0:(1-r)**2
    const width=.020*(.91+.14*k)
    const horizontal=width*h+.003*k
    return {
      p:V(s*(.100+.60*horizontal+.80*depth-.018*inset),
        1.647+.028*k,
        .002-.80*horizontal+.60*depth-.004*inset),
      rim,fold,front,r
    }
  }
  surface('faceTint',head,64,32,(u,v)=>earSample(u,v).p,(u,v)=>{
    const {rim,fold,front,r}=earSample(u,v)
    return baseSkin.clone().lerp(shadeSkin,front?.68*(1-rim)*(1-.55*fold)*(1-r*.35):.06)
      .lerp(warmSkin,front?.24*(1-rim):0)
      .lerp(lightSkin,front?.24*rim+.16*fold:0)
  })
  const {center,eye,upper,lower}=face[s]
  orb('sclera',eye,center,[.0235,.021,.021])
  const irisX=center[0]+s*.0024
  const irisY=center[1]+.0044,irisRadius=.0103
  orb('iris',eye,[irisX,irisY,center[2]+.019],[irisRadius,irisRadius,.004])
  add('irisRim',eye,new T.TorusGeometry(.0092,.00035,8,36),
    V(irisX,irisY,center[2]+.0208))
  const flecks=[]
  for(let j=0;j<28;j++){
    const a=2*Math.PI*(j+.16*Math.sin(j*7))/28
    for(const [r,angle] of [[.0043,a],[.0069,a-.022],[.0069,a+.022]]){
      const z=center[2]+.019+.004*Math.sqrt(1-(r/irisRadius)**2)+.00012
      flecks.push(irisX+r*Math.cos(angle),irisY+r*Math.sin(angle),z)
    }
  }
  const irisDetail=new T.BufferGeometry()
  irisDetail.setAttribute('position',new T.Float32BufferAttribute(flecks,3))
  irisDetail.computeVertexNormals()
  add('irisGold',eye,irisDetail)
  orb('pupil',eye,[irisX,irisY,center[2]+.022],[.0065,.0063,.002])
  orb('white',eye,[irisX-.0022,irisY+.0027,center[2]+.024],[.0015,.0015,.001])
  lidShell(upper,center,.33,1.56)
  lidShell(lower,center,-1.56,-.285)
  // Broad inner brows rise toward the bridge and taper toward the temples.
  const browPoint=(u,v)=>{
    const t=s>0?u:1-u,x=.0125+.0585*t
    const mid=1.705-.0145*t+.0028*Math.sin(Math.PI*t)+s*.0005*Math.sin(Math.PI*t)
    const roundStart=Math.sqrt(Math.max(.16,1-(1-T.MathUtils.smoothstep(t,0,.06))**2))
    const half=(.0078*(1-.52*t**2))*(.90+.10*Math.sin(Math.PI*t))*roundStart
      *Math.sqrt(Math.max(.012,1-T.MathUtils.smoothstep(t,.92,1)))
    return faceAtXY(s*x,mid+(2*v-1)*half,.0012+.0022*Math.sin(Math.PI*v)).toArray()
  }
  surface('beardFade',head,48,10,(u,v)=>V(...browPoint(u,v)),(u,v)=>{
    const edge=Math.max(T.MathUtils.smoothstep(Math.abs(2*v-1),.72,1)*.52,
      (1-T.MathUtils.smoothstep(s>0?u:1-u,0,.07))*.48)
    return new T.Color(colors.hair).lerp(baseSkin,edge)
  })
  for(let j=0;j<16;j++){
    const u=(j+.5)/16
    const p=browPoint(u,.22),q=browPoint(T.MathUtils.clamp(u+s*.027,0,1),.79)
    p[2]+=.0004;q[2]+=.0004
    strand('browHair',head,[p,q],.00045,5)
  }
  // Nostrils sit on the underside of the sculpted alar wings.
  const nostril=Array.from({length:5},(_,i)=>{
    const t=i/4
    return faceAtXY(s*(.007+.017*t),1.626+.005*t+.0013*Math.sin(Math.PI*t),.0014).toArray()
  })
  strand('beard',head,nostril,.00145,10)
}
// Beard follows the jaw surface, leaving the cheeks and mouth exposed.
const beardTop=a=>1.581+.003*(1-Math.exp(-((a/.38)**2)))
  +.040*T.MathUtils.smoothstep(Math.abs(a),.55,.77)
  +.049*T.MathUtils.smoothstep(Math.abs(a),.77,1.24)
  +.0020*Math.exp(-(((Math.abs(a)-1.04)/.19)**2))
  +.00035*Math.sin(23*a)+.00018*Math.sin(41*a)
const beardBottom=a=>1.539+.036*Math.pow(Math.abs(a)/1.675,1.8)
const beardColor=new T.Color(colors.beard),skinColor=new T.Color(colors.skin)
surface('beardFade',head,144,42,(u,v)=>{
  const a=(u-.5)*2*(1.70-.58*(1-v)**1.6),top=beardTop(a),bottom=beardBottom(a)
  return headAtY(bottom+(top-bottom)*v,a,.0022+.003*Math.sin(v*Math.PI))
},(u,v)=>{
  const fade=Math.max(T.MathUtils.smoothstep(v,.86,1),T.MathUtils.smoothstep(Math.abs(2*u-1),.96,1))
  return beardColor.clone().lerp(skinColor,fade*.72)
})
// Wrap the beard beneath the chin toward the neck.
surface('beardFade',head,100,12,(u,v)=>{
  const a=(2*u-1)*1.12,y=beardBottom(a)
  const outer=headAtY(y,a,.0022)
  const inner=V(.040*Math.sin(a),1.543,.002+.038*Math.cos(a))
  const bend=outer.clone()
  bend.y-=.004+.005*(a/1.12)**2
  bend.x+=.0006*Math.sin(a);bend.z+=.0006*Math.cos(a)
  return outer.multiplyScalar((1-v)**2).addScaledVector(bend,2*v*(1-v)).addScaledVector(inner,v*v)
},(u,v)=>beardColor.clone().lerp(skinColor,.30*T.MathUtils.smoothstep(v,.82,1)))
// Short strokes follow the direction of growth across the jaw.
for(let j=0;j<440;j++){
  const v=.12+.84*randomFace(j+802)
  const a=(2*randomFace(j+1)-1)*(1.66-.58*(1-v)**1.6),top=beardTop(a)
  const bottom=beardBottom(a)
  const y=bottom+(top-bottom)*v
  const length=.004+.005*randomFace(j+1603)
  const endBottom=beardBottom(a*.98)
  const p=headAtY(y,a,.0047),q=headAtY(Math.max(endBottom+.001,y-length),a*.98,.0049)
  strand(j%5===0?'hairLight':'beard',head,[p.toArray(),q.toArray()],.00065,5)
}
function randomFace(n){const x=Math.sin(n*127.1+311.7)*43758.5453;return x-Math.floor(x)}
// A broad, closed smile tucked close beneath the moustache.
const mouthY=u=>1.607+.0055*Math.pow(Math.abs(2*u-1),2.2)+.00015*Math.sin(2*Math.PI*u)
for(const upper of [true,false]){
  surface('faceTint',head,40,10,(u,v)=>{
    const x=(u-.5)*.080,arch=Math.sin(Math.PI*u),w=upper?v:1-v
    const cupid=upper?1-.15*Math.exp(-(((u-.5)/.105)**2)):1
    const y=mouthY(u)+(upper?1:-1)*w*arch*(upper?.0032:.0038)*cupid
    return faceAtXY(x,y,.0015+arch*Math.sin(w*Math.PI)*.0008)
  },(u,v)=>{
    const w=upper?v:1-v
    const fade=Math.max(T.MathUtils.smoothstep(w,.55,1),
      1-T.MathUtils.smoothstep(Math.sin(Math.PI*u),0,.30))
    return new T.Color(upper?colors.lips:colors.lowerLip).lerp(baseSkin,fade)
  })
}
const mouthLine=Array.from({length:17},(_,j)=>{
  const u=j/16
  return faceAtXY((u-.5)*.080,mouthY(u),.0026).toArray()
})
strand('hair',head,mouthLine,.00115,24)
// The moustache follows the upper lip and blends into the cheek beard.
function moustachePoint(u,v){
  const x=(2*u-1)*.068,t=Math.abs(x)/.068
  const mid=1.619+.0018*Math.sin(Math.PI*t)-.023*T.MathUtils.smoothstep(t,.57,1)
  const half=.0069*(1-.08*t**4)*(1-.10*Math.exp(-((t/.075)**2)))
    *(1+.020*Math.sin(x*1250)+.012*Math.sin(x*2110))
  const blend=T.MathUtils.smoothstep(t,.82,1)
  return faceAtXY(x,mid+(2*v-1)*half,.0028+.002*Math.sin(Math.PI*v)-.0007*blend)
}
surface('beardFade',head,72,12,moustachePoint,(u,v)=>
  beardColor.clone().lerp(skinColor,.45*Math.pow(Math.abs(2*v-1),5)
    *(1-.8*T.MathUtils.smoothstep(Math.abs(2*u-1),.72,1))))
for(const s of [-1,1]){
  // Fine strands follow the moustache toward the cheek beard.
  for(let j=0;j<36;j++){
    const t=(j+.5)/36,u=.5+s*.48*t
    const p=moustachePoint(u,.86),q=moustachePoint(T.MathUtils.clamp(u+s*.018,0,1),.15)
    p.z+=.0004;q.z+=.0004
    strand(j%4===0?'hairLight':'beard',head,[p.toArray(),q.toArray()],.00065,5)
  }
}
// Small tapered patch below the lower lip.
surface('beardFade',head,20,12,(u,v)=>{
  const y=1.572+.025*v,half=(.010+.002*Math.sin(v*1.6))
    *(1-.38*T.MathUtils.smoothstep(v,.72,1))
  return faceAtXY((2*u-1)*half,y,.0028+.0015*Math.sin(Math.PI*u))
},(u,v)=>beardColor.clone().lerp(skinColor,Math.max(.45*T.MathUtils.smoothstep(v,.82,1),.35*Math.abs(2*u-1)**6)))
// A swept quiff over closely cropped temples.
function hairline(a){
  const front=(Math.cos(a)+1)/2
  const angle=Math.acos(Math.cos(a))
  const temple=.025*Math.exp(-(((angle-1.60)/.62)**2))
  const side=1.618+.122*Math.pow(front,.80)+.025*(1-front)**2+.010*front**4-temple
    +.003*Math.sin(5*a)+.002*Math.sin(11*a)
  const nape=1.586+.060*Math.pow(1+Math.cos(a),1.20)
    +.0012*Math.sin(5*a)+.0007*Math.sin(9*a)
  return T.MathUtils.lerp(side,nape,T.MathUtils.smoothstep(angle,1.82,2.38))
}
function scalpFlow(a,y){
  const phase=43*a+90*(y-1.6)+1.8*Math.sin(13*a+110*(y-1.6))
  const patch=.5+.5*Math.sin(235*(y-1.6)+3*Math.sin(9*a)+2*Math.sin(17*a))
  const second=71*a+130*(y-1.6)+1.5*Math.sin(11*a-140*(y-1.6))
  return .65*Math.sin(phase)*patch**2+.35*Math.sin(second)*(1-patch)**2
}
function scalpPoint(y,a,extra=0){
  const y0=hairline(a),v=T.MathUtils.clamp((y-y0)/(1.800-y0),0,1)
  const rear=T.MathUtils.smoothstep(Math.abs(a),1.85,2.45)
  const flow=scalpFlow(a,y)
  const relief=rear*T.MathUtils.smoothstep(y-y0,0,.022)
    *(1-T.MathUtils.smoothstep(y,1.73,1.76))*(.003+.0005*flow)
  const p=headAtY(y,a,.003+.005*Math.sin(Math.PI*v)+relief+extra)
  p.y+=.006*Math.sin(Math.PI*v/2)
  return p
}
const templeGrey=new T.Color(0x75675e),hairBase=new T.Color(colors.hair)
const scalpLight=new T.Color(colors.hairLight)
function scalpTint(a,y){
  const v=(y-hairline(a))/(1.800-hairline(a))
  const side=T.MathUtils.smoothstep(Math.abs(a),.97,1.35)
  const crop=side*(1-T.MathUtils.smoothstep(y,1.710,1.735))
  const rear=T.MathUtils.smoothstep(Math.abs(a),1.85,2.45)
  const nape=1-T.MathUtils.smoothstep(y-hairline(a),0,.035)
  const flow=.5+.5*scalpFlow(a,y)
  return hairBase.clone().lerp(templeGrey,crop*(.85*(1-rear)+rear*(.06+.28*nape)))
    .lerp(scalpLight,rear*flow*.12)
    .lerp(skinColor,(1-T.MathUtils.smoothstep(v,0,.025))*.35)
}
surface('beardFade',head,288,84,(u,v)=>{
  const a=(u-.5)*Math.PI*2,y=hairline(a)+(1.800-hairline(a))*v
  // Fill the spaces between crown locks with a continuous hair surface.
  const crown=.005*T.MathUtils.smoothstep(y,1.745,1.775)
    *(1-T.MathUtils.smoothstep(y,1.794,1.800))
  return scalpPoint(y,a,crown)
},(u,v)=>{
  const a=(u-.5)*Math.PI*2,y=hairline(a)+(1.800-hairline(a))*v
  return scalpTint(a,y)
})
// Close the tiny polar opening at the top of the scalp.
surface('beardFade',head,128,8,(u,v)=>{
  const a=(u-.5)*Math.PI*2,p=scalpPoint(1.800,a)
  return p.lerp(V(0,1.807,-.010),v)
},()=>hairBase.clone())
// Sparse short strokes follow the rear scalp, thinning toward the nape.
// Shallow overlapping locks carry the crown's direction down behind the ears.
// Their edges follow the scalp and blend into its color.
for(let row=0;row<3;row++)for(let j=0;j<13;j++){
  const seed=row*37+j
  const a=2.08+(2*Math.PI-4.16)*(j+.35*(row%2))/12
    +.025*(randomFace(seed+7000)-.5)
  const bottom=Math.max(hairline(a)+.007,1.612+row*.040)
    +.012*randomFace(seed+7100)
  const length=Math.min(.043+.016*randomFace(seed+7200),1.757-bottom)
  const turn=-.025-.100*randomFace(seed+7300)
  const width=.100+.038*randomFace(seed+7400)
  surface('beardFade',head,16,10,(u,v)=>{
    const taper=Math.pow(Math.max(0,Math.sin(Math.PI*u)),.55)*(.80+.20*u)
    const aa=a+turn*u+.018*Math.sin(Math.PI*u)+(2*v-1)*width*taper
    const y=bottom+length*u
    return scalpPoint(y,aa,.00035+.0040*taper*Math.sin(Math.PI*v))
  },(u,v)=>{
    const aa=a+turn*u,angle=Math.atan2(Math.sin(aa),Math.cos(aa))
    const strength=Math.sin(Math.PI*u)*Math.sin(Math.PI*v)
    return scalpTint(angle,bottom+length*u).lerp(scalpLight,.32*strength)
  })
}
for(let j=0;j<230;j++){
  const a=2.12+2.04*randomFace(j+4800)
  const wrapped=Math.atan2(Math.sin(a),Math.cos(a))
  const bottom=hairline(a),y=bottom+.005+(1.739-bottom-.005)*randomFace(j+5100)
  const density=T.MathUtils.smoothstep(y-bottom,.005,.046)
  if(randomFace(j+5500)>density)continue
  const length=.004+.008*randomFace(j+5800)
  const turn=.025+.050*randomFace(j+6100)
  const width=.0025+.002*randomFace(j+6400)
  const strength=(.12+.13*randomFace(j+6700))*density
  surface('beardFade',head,4,4,(u,v)=>{
    const t=u,aa=a+turn*t+(2*v-1)*width*Math.sin(Math.PI*t)
    return scalpPoint(y+length*t,aa,.00045)
  },(u,v)=>{
    const aa=a+turn*u,yy=y+length*u
    const angle=Math.atan2(Math.sin(aa),Math.cos(aa))
    return scalpTint(angle,yy).lerp(scalpLight,strength*Math.sin(Math.PI*u)*Math.sin(Math.PI*v))
  })
}
// Elliptical tapered locks follow each curved sweep, with a few fine ridges.
function hairLock(points,width,thickness,detail){
  const curve=new T.CatmullRomCurve3(points.map(p=>V(...p)))
  function lockPoint(t,angle){
    const c=curve.getPoint(t),tangent=curve.getTangent(t).normalize()
    const normal=c.clone().sub(V(0,1.685,-.01))
    normal.addScaledVector(tangent,-normal.dot(tangent)).normalize()
    const side=normal.clone().cross(tangent).normalize()
    const taper=Math.max(.018,Math.pow(Math.sin(Math.PI*(.12+.88*t)),.65))
    return c.addScaledVector(side,width*taper*Math.sin(angle))
      .addScaledVector(normal,thickness*taper*Math.cos(angle))
  }
  surface('hair',head,22,12,(u,v)=>lockPoint(u,2*Math.PI*v))
  for(let j=0;j<detail;j++){
    const angle=(j-(detail-1)/2)*.49
    const ridge=Array.from({length:15},(_,i)=>lockPoint(.05+.89*i/14,angle).toArray())
    strand('hairLight',head,ridge,.00085,16)
  }
}
// Low, overlapping tufts fan sideways across the forehead.
for(let j=0;j<10;j++){
  const a=-1.05+2.10*j/9
  const root=scalpPoint(hairline(a)+.001,a,.001)
  const dx=[-.025,-.038,-.049,-.041,-.044,-.034,-.020,.028,.032,.025][j]
  const rise=[.011,.020,.026,.037,.027,.039,.025,.025,.019,.012][j]
  const back=[.014,.018,.021,.029,.019,.027,.025,.019,.015,.013][j]
  const x=root.x,y=root.y,z=root.z
  hairLock([
    root.toArray(),
    [x+dx*.21,y+rise*.65,z-back*.10],
    [x+dx*.66,y+rise,z-back*.53],
    [x+dx,y+rise*.83,z-back]
  ],[.011,.016,.018,.017,.015,.020,.016,.016,.013,.010][j],
    .0065,j%3===0?2:1)
}
// A loose curl falls forward over the hairline.
hairLock([[.011,1.755,.080],[-.010,1.769,.086],[-.025,1.758,.091],
  [-.027,1.741,.092],[-.023,1.735,.091]],.010,.005,1)
// Staggered lateral sweeps cover the crown with flattened, curved tips.
for(let row=0;row<3;row++){
  for(let col=0;col<4;col++){
    const j=row*4+col,x=.074-col*.037+row*.003,z=.048-row*.037
    const dx=-.040-.012*Math.sin(j*1.8),dz=-.010-.008*Math.cos(j*1.5)
    const crown=(px,pz,lift)=>[px,1.800-.023*((px/.085)**2+((pz+.012)/.085)**2)+lift,pz]
    hairLock([crown(x,z,.001),crown(x+dx*.24,z+dz*.15,.006),
      crown(x+dx*.69,z+dz*.55,.006),crown(x+dx,z+dz,.001)],
      .013+.003*Math.sin(j*2.1),.006,1)
  }
}
// Overlapping side and crown locks continue the sweep toward the back.
for(const s of [-1,1]){
  for(let j=0;j<9;j++){
    const a=s*(1.0+1.98*j/8),y=1.752+.009*Math.sin(j*1.9+s)
    const p=scalpPoint(y,a,.002)
    const q=scalpPoint(Math.min(1.794,y+.025),a+s*.16,.004)
    const r=scalpPoint(1.784+.004*Math.sin(j*2.3),a+s*.34,.004)
    const end=scalpPoint(1.772+.004*Math.cos(j),a+s*(.48+.08*Math.sin(j)),.002)
    hairLock([p.toArray(),q.toArray(),r.toArray(),end.toArray()],.013+.002*Math.cos(j*2),.0065,1)
  }
}
for(let j=0;j<14;j++){
  const a=2.15+1.98*j/13,y=1.706+.012*Math.sin(j*1.6)
  const points=[scalpPoint(y,a,.0005),scalpPoint(y+.019,a-.05,.0015),
    scalpPoint(y+.038,a-.13,.002),scalpPoint(y+.045,a-.22,.001)]
  hairLock(points.map(p=>p.toArray()),.012,.0035,0)
}
// Two diagonal shaved lines follow the cropped temples.
for(const s of [-1,1]){
  for(let j=0;j<110;j++){
    const a=s*(1.12+.92*randomFace(j+2500)),bottom=hairline(a)+.002
    const y=bottom+(1.732-bottom)*randomFace(j+2800)
    if(y<bottom||y>1.732)continue
    const p=scalpPoint(y,a,.0008),q=scalpPoint(y+.003,a+s*.022,.0008)
    strand(j%4===0?'templeLight':'templeHair',head,[p.toArray(),q.toArray()],.00038,4)
  }
  for(let stripe=0;stripe<2;stripe++){
    const pts=Array.from({length:13},(_,i)=>{
      const t=i/12,a=s*(1.15+.76*t),y=Math.max(hairline(a)+.002,1.691+stripe*.009+.014*t)
      const p=scalpPoint(y,a,.001)
      p.x+=s*.001
      return p.toArray()
    })
    strand('hair',head,pts,.0017,16)
  }
}
const skeleton=new T.Skeleton(bones)
for(const [k,gs] of Object.entries(parts)){
  if(!gs.length)continue
  const g=mergeVertices(mergeGeometries(gs,false),1e-5)
  const mesh=new T.SkinnedMesh(g,mats[k]);mesh.name='Explorer_'+k;scene.add(mesh);mesh.bind(skeleton)
  mesh.frustumCulled=false
}
function animate(name,duration,kind){
  const running=kind==='run'||kind==='fastRun'
  const runStride=kind==='fastRun'?gait.fastRunStrideLength:gait.runStrideLength
  const runStance=kind==='fastRun'?gait.fastRunStanceFraction:gait.runStanceFraction
  const n=32, times=Array.from({length:n+1},(_,i)=>duration*i/n), tracks=[]
  const quaternion=(boneId,fn)=>{const a=[];for(let i=0;i<=n;i++){const p=2*Math.PI*i/n;a.push(...fn(p).toArray())}tracks.push(new T.QuaternionKeyframeTrack(bones[boneId].name+'.quaternion',times,a))}
  const angular=(boneId,fn)=>quaternion(boneId,p=>rot(...fn(p)))
  const vals=[]
  for(let i=0;i<=n;i++){const p=2*Math.PI*i/n;vals.push(0,running
    ?gait.runPelvisLow+gait.runPelvisRise*(1-Math.cos(2*p))/2
    :.86+(kind==='idle'?.004*Math.sin(p):.012*(1-Math.cos(2*p))),0)}
  tracks.push(new T.VectorKeyframeTrack(bones[hips].name+'.position',times,vals))
  angular(hips,p=>[0,(kind==='idle'?.026:.045)*Math.sin(p),.015*Math.sin(p)])
  angular(spine,p=>[running?(kind==='fastRun'?gait.fastRunTorsoLean:gait.runTorsoLean):kind==='idle'?.015+.008*Math.sin(2*p):.012*Math.sin(2*p),-.035*Math.sin(p),kind==='idle'?.033-.008*Math.sin(p):-.015*Math.sin(p)])
  angular(chest,p=>[-.015*Math.sin(p),-.028*Math.sin(p),-.023*Math.sin(p)])
  angular(head,p=>[.012*Math.sin(p),.025*Math.cos(p),.01*Math.sin(p)])
  for(const s of [-1,1]){
    const {thigh,shin,foot,toe,clavicle,arm,fore,elbow,hand,hinge}=limb[s],phase=s===1?0:Math.PI
    const walkAngles=p=>{
      const u=(p+phase)/(2*Math.PI), k=sampleKneeFlex(s===1?'L':'R',p/(2*Math.PI))-Math.atan2(.026,.405)+Math.atan2(-.026,.34)
      const a=Math.hypot(.405,.026), b=Math.hypot(.34,.026)
      const t1=Math.atan2(.026,.405), t2=Math.atan2(-.026,.34)-k
      const z=a*Math.sin(t1)+b*Math.sin(t2), down=a*Math.cos(t1)+b*Math.cos(t2)
      const desired=-.24*Math.sin(2*Math.PI*u)
      const hip=Math.atan2(z,down)-Math.asin(T.MathUtils.clamp(desired/Math.hypot(z,down),-1,1))
      const pitch=.32*Math.sin(2*Math.PI*u)
      return [hip,k,pitch-hip-k]
    }
    // Phase zero is midstance for this leg. The swing Hermite curve matches
    // the backward ground velocity at both contact boundaries.
    const runAngles=p=>{
      const u=((p+phase)/(2*Math.PI)%1+1)%1, half=runStance/2
      let z, lift=0
      if(u<=half || u>=1-half) {
        z=-runStride*(u>0.5?u-1:u)
      } else {
        const t=(u-half)/(1-2*half), t2=t*t, t3=t2*t
        const tangent=-runStride*(1-2*half)
        z=(2*t3-3*t2+1)*(-runStride*half)
          +(-2*t3+3*t2)*(runStride*half)
          +(2*t3-3*t2+t)*tangent+(t3-t2)*tangent
        const arc=Math.sin(Math.PI*t)**2
        // Reach forward in flight, then retract into the next contact.
        const reach=kind==='fastRun'?gait.fastRunForwardReach:gait.runForwardReach
        z+=reach*arc*T.MathUtils.smoothstep(t,.25,.75)
        const kneePrior=sampleRunKneeFlex(s===1?'L':'R',p/(2*Math.PI))
        const a=Math.hypot(.405,.026), b=Math.hypot(.34,.026)
        const distance=Math.sqrt(Math.max(0,a*a+b*b+2*a*b*Math.cos(kneePrior)))
        const down=Math.sqrt(Math.max(0,distance*distance-z*z))
        const pelvis=gait.runPelvisLow+gait.runPelvisRise*(1-Math.cos(2*p))/2
        const measuredLift=Math.max(0,pelvis+.015-.13-down)
        lift=T.MathUtils.lerp(gait.runSwingHeight*arc,measuredLift,arc)
      }
      const pelvis=gait.runPelvisLow+gait.runPelvisRise*(1-Math.cos(2*p))/2
      z-=kind==='fastRun'?gait.fastRunRearOffset:gait.runRearOffset
      if(u>half && u<1-half) {
        const t=(u-half)/(1-2*half)
        const rear=kind==='fastRun'?gait.fastRunRearSwing:gait.runRearSwing
        // Continue the trailing leg behind the body just after toe-off.
        if(t<.55) z-=rear*Math.sin(Math.PI*t/.55)**2
      }
      const roll=sampleFootRoll(u,runStance)
      const pitch=roll.pitch
      // Rotate the ankle around the active heel or ball point.
      const pivot=pitch>=0?toePivot:heelPivot
      const rotated=V(...pivot).applyAxisAngle(V(1,0,0),pitch)
      const offset=V(...pivot).sub(rotated)
      z+=offset.z
      if(u>half && u<1-half) {
        // Retract the foot before contact and avoid a forward kick.
        const limit=gait.maxSwingAhead
        z=(z+limit-Math.sqrt((z-limit)**2+.035**2))/2
      }
      const down=pelvis+.015-.13-lift-offset.y
      const a=Math.hypot(.405,.026), b=Math.hypot(.34,.026)
      const d=T.MathUtils.clamp(Math.hypot(z,down),Math.abs(a-b)+1e-6,a+b-1e-6)
      const cos=v=>T.MathUtils.clamp(v,-1,1)
      const aim=Math.atan2(z,down)
      const upper=aim+Math.acos(cos((d*d+a*a-b*b)/(2*d*a)))
      const lower=aim-Math.acos(cos((d*d+b*b-a*a)/(2*d*b)))
      const rawHip=Math.atan2(.026,.405)-upper
      const knee=Math.atan2(-.026,.34)-lower-rawHip
      // Limit the forward thigh swing smoothly. The foot remains free in flight.
      const limit=Math.atan2(.026,.405)-1.5
      const hip=(rawHip+limit+Math.sqrt((rawHip-limit)**2+.02**2))/2
      return [hip,knee,pitch-hip-knee]
    }
    angular(thigh,p=>[kind==='idle'?-.035+.012*Math.cos(p+phase):kind==='walk'?walkAngles(p)[0]:runAngles(p)[0],0,s*(kind==='idle'?.035:0)])
    angular(shin,p=>[kind==='idle'?.075:kind==='walk'?walkAngles(p)[1]:runAngles(p)[1],0,0])
    angular(foot,p=>[kind==='idle'?-.02:kind==='walk'?walkAngles(p)[2]:runAngles(p)[2],0,0])
    angular(toe,p=>[running?sampleFootRoll((p+phase)/(2*Math.PI),runStance).toe:0,0,0])
    const swing=p=>Math.sin(p+phase)
    const delayed=p=>Math.sin(p+phase-.48)
    const flex=p=>kind==='idle'?.28+(s===1?.13:0)+.035*delayed(p):kind==='walk'?.50+.35*delayed(p):1.42+.32*delayed(p)
    angular(clavicle,p=>[kind==='idle'?.012*Math.sin(p+phase):-(kind==='walk'?.035:.065)*swing(p),s*.022*swing(p),s*(kind==='idle'?.018:.025)*Math.cos(p+phase)])
    // The thighs and arm swing oppose each other, with elbow flex delayed for follow-through.
    angular(arm,p=>[
      kind==='idle'?-.035+s*.055+.025*swing(p):-(kind==='walk'?.50:.70)*swing(p)+(running?-.14:0),
      s*(kind==='idle'?.035:kind==='walk'?.05:.07),
      -s*(kind==='idle'?.15:kind==='walk'?.13:.10)
    ])
    quaternion(fore,p=>Q().setFromAxisAngle(hinge,flex(p)))
    quaternion(elbow,p=>Q().setFromAxisAngle(hinge,flex(p)*.5))
    angular(hand,p=>[(kind==='idle'?.025:.055)*Math.cos(p+phase-.52),s*(running?1.18:kind==='walk'?1.35:1.28),s*.025])
  }
  return new T.AnimationClip(name,duration,tracks)
}
const clips=[animate('Idle',3,'idle'),animate('Walk',1.14,'walk'),
  animate('Run',gait.runStrideLength/gait.runReferenceSpeed,'run'),
  animate('RunFast',gait.fastRunStrideLength/gait.fastRunReferenceSpeed,'fastRun'),
  ...vehicleClips({bones,hips,spine,chest,neck,head,limb})]
scene.updateMatrixWorld(true)
const bounds=new T.Box3()
let triangles=0
for(const m of scene.children.filter(o=>o.isSkinnedMesh)){
  m.geometry.computeBoundingBox();bounds.union(m.geometry.boundingBox);triangles+=m.geometry.index.count/3
}
const glb=await new GLTFExporter().parseAsync(scene,{binary:true,animations:clips})
await writeFile('public/global/characters/explorer-source.glb',Buffer.from(glb))
const data=Buffer.from(glb),json=JSON.parse(data.subarray(20,20+data.readUInt32LE(12)).toString())
console.log({bounds:[bounds.min.toArray(),bounds.max.toArray()],triangles,bytes:glb.byteLength,skins:json.skins.length,animations:json.animations.map(a=>a.name),faceRoles:json.nodes.filter(n=>n.extras?.characterRole).map(n=>n.extras),joints:bones.length})
