/** Original stylized expedition character, generated locally. Y-up, +Z forward. */
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { writeFile } from 'node:fs/promises'
globalThis.FileReader ??= class { readAsArrayBuffer(blob) { blob.arrayBuffer().then(r=>{this.result=r;this.onloadend?.()}) } }

const V=(x,y,z)=>new T.Vector3(x,y,z), Q=()=>new T.Quaternion()
const rot=(x,y,z)=>Q().setFromEuler(new T.Euler(x,y,z))
const colors = {
  ivory:0xf1dfbb, cream:0xffe9bd, seam:0xc2a27d, orange:0xce7750, orangeDark:0x9c5037,
  skin:0xa45e40, skinLight:0xbb7654, skinShade:0x78442f, ear:0x8c4b35, lips:0x763e32,
  hair:0x261a18, hairLight:0x392824, beard:0x30201c, white:0xf8e8d1, iris:0x63442d, pupil:0x171113,
  leather:0x51332c, leatherLight:0x704638, pack:0xa38456, packLight:0xc0a074,
  dark:0x33302d, charcoal:0x4a4741, sole:0x241e1b, metal:0x96948a, blue:0x567b99,
}
const mats=Object.fromEntries(Object.entries(colors).map(([k,color])=>[k,new T.MeshStandardMaterial({color,roughness:k==='metal'?.5:.84,metalness:k==='metal'?.4:0})]))
const parts=Object.fromEntries(Object.keys(mats).map(k=>[k,[]]))
const bones=[], worldPos=[]
const scene=new T.Scene()
scene.userData.characterRig={forwardAxis:'+Z'}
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
const head=bone('Head',neck,[0,1.57,0])
bones[neck].userData.characterRole='neck'
bones[head].userData.characterRole='head'
const face={}, limb={}
for(const s of [-1,1]){
  const side=s===1?'left':'right', n=s===1?'L':'R'
  const center=[s*.041,1.675,.0655]
  const eye=bone(n+'_Eye',head,center), upper=bone(n+'_UpperLid',head,center), lower=bone(n+'_LowerLid',head,center)
  bones[eye].userData.characterRole=side+'Eye'
  bones[upper].userData={characterRole:side+'UpperLid',blinkClosedAngle:.53}
  bones[lower].userData={characterRole:side+'LowerLid',blinkClosedAngle:-.43}
  face[s]={center,eye,upper,lower}
}
for(const s of [-1,1]){
  const n=s<0?'R':'L'
  const thigh=bone(n+'_Thigh',hips,[s*.105,.875,0]), shin=bone(n+'_Shin',thigh,[s*.115,.47,.026])
  const foot=bone(n+'_Foot',shin,[s*.13,.13,0])
  const clavicle=bone(n+'_Clavicle',chest,[s*.083,1.407,-.006])
  const arm=bone(n+'_Arm',clavicle,[s*.195,1.39,0]), fore=bone(n+'_Forearm',arm,[s*.315,1.13,.008])
  const elbow=bone(n+'_ElbowSleeve',arm,[s*.315,1.13,.008])
  const hand=bone(n+'_Hand',fore,[s*.375,.94,.045])
  const hinge=V(-.19,-s*.06,0).normalize()
  limb[s]={thigh,shin,foot,clavicle,arm,fore,elbow,hand,hinge}
}
scene.updateMatrixWorld(true)
function add(k,b,g,p=V(0,0,0),q=Q(),scale=V(1,1,1)){
  g.applyMatrix4(new T.Matrix4().compose(p,q,scale))
  if(g.index)g=g.toNonIndexed()
  for(const a of Object.keys(g.attributes))if(!['position','normal'].includes(a))g.deleteAttribute(a)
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
loft(t=>t>.685?'orange':'ivory',torso,[[0,.91,0,.135,.083],[0,.96,0,.182,.113],[0,1.03,.005,.166,.11],[0,1.16,.007,.18,.118],[0,1.30,0,.215,.122],[0,1.39,-.006,.197,.107],[0,1.46,0,.087,.072]])
// Orange shoulder yoke, split by central ivory zipper.
for(const s of [-1,1]){
  box('cream',chest,[s*.092,1.255,.121],[.105,.098,.019],.01,rot(-.04,s*.07,0))
  box('seam',chest,[s*.092,1.247,.120],[.114,.105,.012],.012)
  box('ivory',chest,[s*.092,1.292,.13],[.119,.043,.021],.007,rot(0,0,-s*.04))
  orb('metal',chest,[s*.092,1.283,.146],[.006,.006,.003])
  line('seam',chest,[[s*.035,1.23,.128],[s*.036,1.20,.12],[s*.06,1.195,.12],[s*.135,1.20,.11]],.002)
  line('orange',torso,[[s*.13,1.16,.105],[s*.139,1.10,.113],[s*.16,1.05,.08]],.012)
  line('seam',torso,[[s*.05,1.08,.12],[s*.086,1.055,.115],[s*.135,1.045,.105]],.003)
  line('cream',chest,[[s*.013,1.365,.128],[s*.043,1.407,.109],[s*.068,1.443,.08],[s*.082,1.464,.018],[s*.072,1.449,-.059]],.012)
  line('orangeDark',chest,[[s*.02,1.385,.106],[s*.049,1.417,.092],[s*.071,1.447,.064]],.003)
}
loft('ivory',chest,[[0,1.401,0,.133,.097],[0,1.426,0,.108,.089],[0,1.449,0,.088,.079],[0,1.465,-.004,.074,.072]])
line('seam',torso,[[0,.952,.111],[0,1.08,.123],[0,1.22,.13],[0,1.39,.118]],.004)
for(let i=0;i<27;i++)box('metal',torso,[0,.975+i*.014,.126],[.01,.003,.003],.001)
box('metal',chest,[.004,1.397,.127],[.012,.025,.01],.003)
box('blue',chest,[-.10,1.355,.129],[.055,.017,.007],.003)
orb('cream',chest,[.148,1.392,.119],[.025,.025,.009])
ring('orangeDark',chest,[.148,1.392,.128],[0,0,1],.019,.002)
line('blue',chest,[[.135,1.381,.131],[.147,1.402,.132],[.16,1.381,.131]],.003)
loft('ivory',hips,[[0,.798,0,.012,.030],[0,.816,0,.139,.082],[0,.84,0,.177,.10],[0,.91,0,.177,.112],[0,.96,0,.15,.09]])
loft('leather',hips,[[0,.902,0,.181,.115],[0,.944,0,.18,.116]])
box('metal',hips,[0,.924,.12],[.07,.049,.022],.008)
box('dark',hips,[0,.924,.133],[.049,.030,.009],.004)
box('metal',hips,[0,.924,.141],[.024,.008,.006],.002)
for(const s of [-1,1]){
  const {thigh,shin,foot,clavicle,arm,fore,elbow,hand}=limb[s]
  const legs=blend(shin,thigh,.415,.525)
  loft('ivory',legs,[[s*.105,.85,0,.096,.095],[s*.115,.75,0,.099,.098],[s*.116,.61,.006,.084,.085],[s*.115,.51,.025,.073,.076],[s*.118,.45,.024,.081,.077],[s*.122,.37,.012,.08,.074],[s*.127,.28,-.015,.083,.073],[s*.13,.20,-.009,.063,.06]])
  box('orange',thigh,[s*.17,.765,.068],[.059,.175,.035],.02,rot(0,s*.60,-s*.04))
  box('cream',thigh,[s*.196,.675,.02],[.052,.128,.116],.012,rot(0,s*.14,s*.05))
  box('orangeDark',thigh,[s*.213,.727,.025],[.025,.044,.116],.01)
  orb('metal',thigh,[s*.228,.72,.041],[.004,.006,.006])
  for(const [y,zz] of [[.59,.069],[.385,.068],[.30,.068],[.24,.050]]){
    line('seam',legs,[[s*.07,y+.018,zz],[s*.12,y,zz+.023],[s*.17,y+.013,zz+.003]],.004)
  }
  orb('dark',shin,[s*.116,.465,.083],[.074,.095,.035],rot(.05,0,s*.06))
  orb('charcoal',shin,[s*.116,.478,.114],[.052,.062,.015],rot(.05,0,s*.06))
  line('leatherLight',shin,[[s*.061,.435,.093],[s*.116,.409,.106],[s*.17,.435,.093]],.004)
  // hiking boots: ankle, shaped forefoot, outsole, welt, tread and crossed laces
  loft('pack',foot,[[s*.13,.035,.034,.064,.11],[s*.13,.083,.045,.071,.103],[s*.13,.126,.012,.063,.068],[s*.13,.20,-.005,.059,.059],[s*.13,.238,-.01,.063,.059]])
  box('sole',foot,[s*.13,.022,.042],[.148,.044,.24],.018)
  for(let i=0;i<5;i++)for(const d of [-1,1])box('dark',foot,[s*.13+d*.058,.012,-.052+i*.047],[.035,.024,.025],.003)
  orb('dark',foot,[s*.13,.065,.112],[.071,.041,.067])
  box('leather',foot,[s*.13,.21,.001],[.127,.024,.12],.013)
  for(let i=0;i<5;i++){
    const y=.095+i*.021,z=.118-i*.013
    line('leather',foot,[[s*.13-.033,y,z],[s*.13,y+.012,z+.008],[s*.13+.033,y+.022,z-.01]],.0037,8)
    line('leather',foot,[[s*.13+.033,y,z],[s*.13,y+.012,z+.01],[s*.13-.033,y+.022,z-.01]],.0037,8)
    for(const d of [-1,1])orb('metal',foot,[s*.13+d*.033,y,z],[.004,.005,.004])
  }
  // belt pouch and softly constructed sleeves, blended across the elbow
  box('leather',hips,[s*.186,.879,.071],[.075,.127,.072],.013,rot(0,s*.24,s*.12))
  box('leatherLight',hips,[s*.19,.925,.1],[.077,.055,.024],.01,rot(0,s*.2,s*.12))
  orb('metal',hips,[s*.185,.908,.119],[.005,.005,.003])
  // The sleeve follows a bisecting elbow helper, keeping the outer bend rounded
  // and controlling creases near the hinge while the upper arm/forearm stay rigid.
  const sleeve=v=>{
    if(v.y>1.345)return [arm,clavicle,T.MathUtils.smoothstep(v.y,1.345,1.46)*.65]
    if(v.y>=1.13)return blend(elbow,arm,1.137,1.203)(v)
    return blend(fore,elbow,1.068,1.123)(v)
  }
  loft(t=>t<.27?'orange':'ivory',sleeve,[
    [s*.19,1.394,0,.079,.075],[s*.24,1.36,0,.091,.085],
    [s*.266,1.30,0,.082,.080],[s*.29,1.213,.004,.072,.072],
    [s*.306,1.165,.007,.063,.065],[s*.315,1.13,.008,.069,.069],
    [s*.323,1.099,.015,.065,.067],[s*.333,1.073,.021,.062,.060],
    [s*.342,1.05,.023,.067,.065],[s*.35,1.025,.023,.056,.055]
  ],32,4)
  // Soft compression folds are part of the continuous sleeve and use the exact same weights.
  for(const [y,x,z] of [[1.155,.308,.064],[1.113,.321,.078],[1.090,.329,.074]]){
    line('seam',sleeve,[[s*x-.041,y+.007,z-.016],[s*x,y-.006,z],[s*x+.041,y+.006,z-.016]],.0024,14)
  }
  box('orangeDark',arm,[s*.285,1.284,.071],[.062,.085,.028],.01,rot(0,s*.27,s*.38))
  box('cream',arm,[s*.291,1.287,.089],[.051,.063,.013],.008,rot(0,s*.27,s*.38))
  orb('dark',elbow,[s*.319,1.125,-.052],[.051,.045,.025])
  for(let i=0;i<3;i++){
    const y=1.03+i*.028,x=s*(.35-i*.012)
    line(i===0?'seam':'cream',sleeve,[[x-.048,y+.008,.052],[x,y,.085],[x+.048,y+.008,.052]],.006)
  }
  loft('skin',fore,[[s*.347,1.045,.023,.051,.05],[s*.361,.992,.032,.041,.041],[s*.375,.94,.045,.029,.03]])
  loft('leatherLight',fore,[[s*.365,.975,.035,.042,.044],[s*.375,.942,.045,.044,.04],[s*.378,.93,.045,.036,.034]])
  box('packLight',fore,[s*.369,.953,.076],[.072,.026,.014],.006,rot(0,0,-s*.18))
  orb('skin',hand,[s*.387,.905,.047],[.043,.061,.031],rot(0,0,s*.21))
  orb('pack',hand,[s*.392,.913,.065],[.042,.042,.024],rot(0,0,s*.21))
  box('dark',hand,[s*.393,.921,.086],[.057,.042,.012],.009,rot(0,0,s*.22))
  for(let j=0;j<4;j++){
    const x=s*(.359+j*.019),y=.874-Math.sin(j/3*Math.PI)*.009,z=.053
    loft('skin',hand,[[x,y+.011,z,.010,.011],[x+s*.004,y-.012,z+.003,.010,.010],[x+s*.004,y-.030,z+.011,.008,.008],[x+s*.002,y-.041,z+.022,.001,.001]],12,3)
    orb('pack',hand,[x,y+.003,z],[.011,.016,.012])
  }
  loft('skin',hand,[[s*.352,.917,.056,.013,.013],[s*.341,.889,.071,.012,.012],[s*.346,.87,.081,.008,.008],[s*.35,.864,.084,.001,.001]],14,4)
  orb('pack',hand,[s*.349,.905,.06],[.014,.019,.013])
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
  line('leather',chest,[[s*.143,1.34,-.15],[s*.162,1.43,-.053],[s*.16,1.396,.101],[s*.16,1.30,.129],[s*.142,1.15,.122],[s*.17,1.05,.03]],.020,26)
  box('metal',chest,[s*.163,1.245,.145],[.036,.039,.012],.006)
  box('leather',chest,[s*.163,1.245,.154],[.021,.025,.009],.004)
  box('pack',spine,[s*.17,1.11,-.21],[.07,.15,.13],.017)
  box('packLight',spine,[s*.18,1.169,-.22],[.07,.044,.124],.01)
  box('leather',chest,[s*.071,1.20,-.313],[.018,.205,.013],.003)
  box('metal',chest,[s*.071,1.17,-.325],[.027,.023,.009],.004)
  box('leather',chest,[s*.071,1.17,-.331],[.015,.014,.006],.002)
}
// Spherical eyelid skin patches pivot at the eyeball centre. The upper and lower
// lids rotate in opposite directions to cover its front hemisphere during a blink.
function lidShell(id,center,lower,upper){
  const vertices=[], indices=[], segments=26, rows=8
  const p=(lon,lat)=>[center[0]+.0255*Math.cos(lat)*Math.sin(lon),center[1]+.026*Math.sin(lat),center[2]+.026*Math.cos(lat)*Math.cos(lon)]
  const arch=lon=>Math.pow(Math.max(0,Math.cos(lon)),.7)
  const edge=(angle,lon)=>angle*arch(lon)
  const upperLid=lower>0
  for(let i=0;i<=rows;i++)for(let j=0;j<=segments;j++){
    const lon=-Math.PI/2+Math.PI*j/segments
    const a=upperLid?edge(lower,lon):lower, b=upperLid?upper:edge(upper,lon)
    const lat=a+(b-a)*i/rows
    vertices.push(...p(lon,lat))
    if(i<rows&&j<segments){const n=i*(segments+1)+j;indices.push(n,n+1,n+segments+1,n+1,n+segments+2,n+segments+1)}
  }
  const geom=new T.BufferGeometry();geom.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
  geom.setIndex(indices);geom.computeVertexNormals();add('skin',id,geom)
  const margin=upperLid?lower:upper
  line(upperLid?'skinShade':'skin',id,Array.from({length:15},(_,j)=>{
    const lon=-1.38+2.76*j/14;return p(lon,edge(margin,lon))
  }),upperLid?.0013:.0009,16)
}
// Human head sculpt with shaped lower jaw, broad cheekbones, brow and tapered forehead.
loft('skin',neck,[[0,1.436,0,.058,.054],[0,1.52,0,.047,.044],[0,1.607,.007,.063,.06]])
// A shallow orbital sculpt keeps the moving lid shells inside the facial contour.
// Only the narrow central aperture is recessed; upper and lower skin blend into the brow and cheek.
function sculptEyeSockets(v){
  if(v.z<.04)return
  const dx=Math.abs(v.x)-.041,dy=v.y-1.675
  const r=Math.hypot(dx/.0255,dy/.026)
  const influence=1-T.MathUtils.smoothstep(r,.78,1.24)
  if(influence===0)return
  const shellZ=.0655+.026*Math.sqrt(Math.max(0,1-r*r))
  const opening=Math.exp(-Math.pow(dx/.021,4)-Math.pow(dy/(dy>0?.010:.0085),4))
  const offset=shellZ+.0018-v.z
  const rise=.5*(offset+Math.sqrt(offset*offset+.000001))
  v.z+=influence*(rise-.0125*opening)
}
loft('skin',head,[[0,1.53,.031,.034,.035],[0,1.556,.029,.065,.056],[0,1.595,.015,.083,.073],[0,1.635,.006,.096,.092],[0,1.67,.002,.095,.092],[0,1.72,-.006,.09,.088],[0,1.766,-.012,.077,.075],[0,1.803,-.013,.028,.03],[0,1.81,-.009,.001,.001]],64,8,sculptEyeSockets)
for(const s of [-1,1]){
  orb('skinShade',head,[s*.096,1.65,-.005],[.020,.035,.02],rot(0,s*.14,-s*.16))
  orb('skin',head,[s*.100,1.651,.002],[.017,.030,.017],rot(0,s*.14,-s*.16))
  orb('ear',head,[s*.106,1.652,.014],[.010,.018,.006],rot(0,-s*.38,0))
  // Cheeks are part of the continuous head surface, avoiding raised circular pads.
  const {center,eye,upper,lower}=face[s]
  orb('white',eye,center,[.0235,.021,.021])
  orb('iris',eye,[center[0],center[1],center[2]+.018],[.0108,.0108,.004])
  orb('pupil',eye,[center[0],center[1],center[2]+.022],[.005,.006,.002])
  orb('white',eye,[center[0]-.0025,center[1]+.003,center[2]+.024],[.0023,.0023,.001])
  lidShell(upper,center,.43,1.56)
  lidShell(lower,center,-1.56,-.36)
  line('hair',head,[[s*.018,1.703,.091],[s*.035,1.708,.096],[s*.053,1.706,.088],[s*.072,1.700,.074]],.0054,12)
  // beard hugs the cheek and jaw; a softer edge around exposed mouth
  orb('beard',head,[s*.058,1.584,.058],[.032,.04,.034],rot(.02,s*.35,-s*.29))
  line('beard',head,[[s*.084,1.654,.041],[s*.079,1.61,.062],[s*.061,1.58,.075],[s*.029,1.552,.071]],.016,16)
  line('beard',head,[[s*.004,1.619,.105],[s*.018,1.615,.105],[s*.034,1.608,.091]],.0065)
  for(let j=0;j<7;j++){
    const u=j/6,x=s*(.016+u*.046)
    line('hairLight',head,[[x,1.583+.011*u,.089-.012*u],[x-s*.003,1.565+.016*u,.085-.012*u]],.0015,5)
  }
}
orb('skin',head,[0,1.659,.09],[.017,.035,.021],rot(-.22,0,0))
orb('skinLight',head,[0,1.639,.113],[.022,.015,.025])
for(const s of [-1,1]){
  orb('skin',head,[s*.018,1.631,.107],[.013,.009,.014])
  orb('skinShade',head,[s*.014,1.629,.119],[.006,.003,.004])
}
orb('beard',head,[0,1.565,.065],[.05,.026,.041])
orb('skin',head,[0,1.597,.09],[.033,.015,.018])
line('lips',head,[[-.025,1.603,.102],[0,1.599,.109],[.026,1.603,.101]],.0031,14)
line('skinLight',head,[[-.014,1.594,.106],[0,1.592,.109],[.014,1.594,.106]],.003)
orb('beard',head,[0,1.577,.099],[.014,.012,.011])
// Layered swept locks with separate tapered tips and carved strand lines.
orb('hair',head,[0,1.756,-.018],[.099,.069,.094],rot(-.15,0,0))
for(const s of [-1,1]){
  orb('hairLight',head,[s*.087,1.718,-.009],[.015,.038,.075],rot(.15,0,s*.14))
  for(let j=0;j<4;j++)line('hair',head,[[s*.092,1.696+j*.009,-.018],[s*.093,1.713+j*.006,.006],[s*.09,1.725+j*.005,.035]],.003)
}
for(let i=0;i<9;i++){
  const x=-.078+i*.019,a=Math.sin(i*1.7)
  const rows=[[x,1.737,.06,.020,.022],[x-.009,1.78,.057,.024,.024],[x+.013,1.796+a*.010,.03,.021,.022],[x+.033,1.809+a*.010,-.012,.013,.014],[x+.038,1.813+a*.010,-.034,.001,.001]]
  loft(i%3===0?'hairLight':'hair',head,rows,18,4)
  line('hairLight',head,[[x-.01,1.758,.081],[x-.005,1.79,.075],[x+.015,1.803+a*.009,.043],[x+.033,1.811+a*.009,.005]],.0018)
}
for(let i=0;i<5;i++){
  const x=-.064+i*.028
  loft('hair',head,[[x,1.767,-.065,.024,.022],[x+.008,1.802,-.07,.024,.022],[x+.028,1.810,-.084,.014,.013],[x+.039,1.815,-.072,.001,.001]],16,4)
}
const skeleton=new T.Skeleton(bones)
for(const [k,gs] of Object.entries(parts)){
  if(!gs.length)continue
  const g=mergeVertices(mergeGeometries(gs,false),1e-5)
  const mesh=new T.SkinnedMesh(g,mats[k]);mesh.name='Explorer_'+k;scene.add(mesh);mesh.bind(skeleton)
  mesh.frustumCulled=false
}
function animate(name,duration,kind){
  const n=32, times=Array.from({length:n+1},(_,i)=>duration*i/n), tracks=[]
  const quaternion=(boneId,fn)=>{const a=[];for(let i=0;i<=n;i++){const p=2*Math.PI*i/n;a.push(...fn(p).toArray())}tracks.push(new T.QuaternionKeyframeTrack(bones[boneId].name+'.quaternion',times,a))}
  const angular=(boneId,fn)=>quaternion(boneId,p=>rot(...fn(p)))
  const vals=[]
  for(let i=0;i<=n;i++){const p=2*Math.PI*i/n;vals.push(0,.86+(kind==='idle'?.004*Math.sin(p):kind==='walk'?.012*(1-Math.cos(2*p)):.035*(1-Math.cos(2*p))),0)}
  tracks.push(new T.VectorKeyframeTrack(bones[hips].name+'.position',times,vals))
  angular(hips,p=>[0,(kind==='idle'?.012:.045)*Math.sin(p),.015*Math.sin(p)])
  angular(spine,p=>[kind==='run'?.095:.012*Math.sin(2*p),-.035*Math.sin(p),-.015*Math.sin(p)])
  angular(chest,p=>[-.015*Math.sin(p),-.028*Math.sin(p),-.023*Math.sin(p)])
  angular(head,p=>[.012*Math.sin(p),.025*Math.cos(p),.01*Math.sin(p)])
  for(const s of [-1,1]){
    const {thigh,shin,foot,clavicle,arm,fore,elbow,hand,hinge}=limb[s],phase=s===1?0:Math.PI
    angular(thigh,p=>[kind==='idle'?.015*Math.cos(p+phase):(kind==='walk'?.48:.82)*Math.sin(p+phase),0,s*.02])
    angular(shin,p=>[kind==='idle'?.035:Math.max(0,Math.sin(p+phase+.3))*(kind==='walk'?.65:1.28),0,0])
    angular(foot,p=>[kind==='idle'?-.02:-.20*Math.max(0,Math.sin(p+phase+.3)),0,0])
    const swing=p=>Math.sin(p+phase)
    const delayed=p=>Math.sin(p+phase-.34)
    const flex=p=>kind==='idle'?.16+(s===1?.06:0)+.025*delayed(p):kind==='walk'?.26+.18*(.5+.5*delayed(p)):1.57+.15*delayed(p)
    angular(clavicle,p=>[kind==='idle'?.012*Math.sin(p+phase):-(kind==='walk'?.035:.065)*swing(p),s*.022*swing(p),s*(kind==='idle'?.018:.025)*Math.cos(p+phase)])
    // The thighs and arm swing oppose each other, with elbow flex delayed for follow-through.
    angular(arm,p=>[
      kind==='idle'?-.035+.025*swing(p):-(kind==='walk'?.40:.53)*swing(p)+(kind==='run'?.21:0),
      s*(kind==='idle'?.035:kind==='walk'?.05:.07),
      -s*(kind==='idle'?.15:kind==='walk'?.13:.10)
    ])
    quaternion(fore,p=>Q().setFromAxisAngle(hinge,flex(p)))
    quaternion(elbow,p=>Q().setFromAxisAngle(hinge,flex(p)*.5))
    angular(hand,p=>[(kind==='idle'?.025:.055)*Math.cos(p+phase-.52),s*(kind==='run'?.16:.06),s*.025])
  }
  return new T.AnimationClip(name,duration,tracks)
}
const clips=[animate('Idle',3,'idle'),animate('Walk',1.14,'walk'),animate('Run',.70,'run')]
scene.updateMatrixWorld(true)
const bounds=new T.Box3()
let triangles=0
for(const m of scene.children.filter(o=>o.isSkinnedMesh)){
  m.geometry.computeBoundingBox();bounds.union(m.geometry.boundingBox);triangles+=m.geometry.index.count/3
}
const glb=await new GLTFExporter().parseAsync(scene,{binary:true,animations:clips})
await writeFile('public/exampleWorlds/self_hunt_rebuild/assets/explorer.glb',Buffer.from(glb))
const data=Buffer.from(glb),json=JSON.parse(data.subarray(20,20+data.readUInt32LE(12)).toString())
console.log({bounds:[bounds.min.toArray(),bounds.max.toArray()],triangles,bytes:glb.byteLength,skins:json.skins.length,animations:json.animations.map(a=>a.name),faceRoles:json.nodes.filter(n=>n.extras?.characterRole).map(n=>n.extras),joints:bones.length})
