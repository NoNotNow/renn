/** Stylized Y-up, +Z-forward creatures inspired by the world's creature illustrations. */
import * as T from 'three'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { mkdir, writeFile } from 'node:fs/promises'

globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(r => { this.result=r; this.onloadend?.() }) }
}
const V=(x,y,z)=>new T.Vector3(x,y,z), Y=V(0,1,0), Z=V(0,0,1)
const Q=()=>new T.Quaternion(), rot=(x,y,z)=>Q().setFromEuler(new T.Euler(x,y,z))
const material=(color,metalness=.12,roughness=.48,emissive=0,intensity=0)=>
  new T.MeshStandardMaterial({color,metalness,roughness,emissive,emissiveIntensity:intensity,side:T.DoubleSide})
let mats, parts
function start(palette) {
  mats=palette; parts=Object.fromEntries(Object.keys(mats).map(k=>[k,[]]))
}
function add(k,g,p=V(0,0,0),q=Q(),s=V(1,1,1)) {
  g.applyMatrix4(new T.Matrix4().compose(p,q,s))
  if(g.index) g=g.toNonIndexed()
  for(const a of Object.keys(g.attributes)) if(!['position','normal'].includes(a)) g.deleteAttribute(a)
  parts[k].push(g)
}
function ball(k,p,s,q=Q()) { add(k,new T.SphereGeometry(1,16,10),p,q,V(...s)) }
function cone(k,a,b,r0,r1=0,n=12) {
  const d=b.clone().sub(a)
  add(k,new T.CylinderGeometry(r1,r0,d.length(),n),a.clone().lerp(b,.5),Q().setFromUnitVectors(Y,d.normalize()))
}
function ring(k,p,axis,r,t) {
  add(k,new T.TorusGeometry(r,t,6,24),p,Q().setFromUnitVectors(Z,axis.clone().normalize()))
}
// Variable-width swept surfaces. A preferred normal controls the flattened cross-section.
function sweep(k,points,radii,flatten=1,normal=V(0,0,1),steps=24,sides=10) {
  const curve=new T.CatmullRomCurve3(points)
  const pos=[], idx=[]
  for(let i=0;i<=steps;i++) {
    const t=i/steps,p=curve.getPoint(t),d=curve.getTangent(t).normalize()
    let u=new T.Vector3().crossVectors(d,normal)
    if(u.lengthSq()<.001) u.crossVectors(d,V(0,1,0))
    u.normalize()
    const v=new T.Vector3().crossVectors(d,u).normalize()
    const n=t*(radii.length-1), j=Math.min(Math.floor(n),radii.length-2)
    const r=T.MathUtils.lerp(radii[j],radii[j+1],n-j)
    for(let s=0;s<sides;s++) {
      const a=s/sides*Math.PI*2
      const w=p.clone().addScaledVector(u,Math.cos(a)*r).addScaledVector(v,Math.sin(a)*r*flatten)
      pos.push(w.x,w.y,w.z)
      if(i<steps) { const m=i*sides+s, next=i*sides+(s+1)%sides
        idx.push(m,next,m+sides,next,next+sides,m+sides) }
    }
  }
  const g=new T.BufferGeometry()
  g.setIndex(idx);g.setAttribute('position',new T.Float32BufferAttribute(pos,3));g.computeVertexNormals();add(k,g)
}
async function save(name) {
  if(process.env.RENN_VINE_GUARD_ONLY==='1') return
  const group=new T.Group()
  for(const [k,gs] of Object.entries(parts)) if(gs.length) {
    let geo=mergeGeometries(gs,false)
    if(!geo) throw Error('Cannot merge '+k)
    // The runtime recomputes normals after normalizing. Indexed vertices
    // preserve smooth botanical surfaces through that operation.
    if(name==='alien-vine-emissary') geo=mergeVertices(geo,1e-5)
    const mesh=new T.Mesh(geo,mats[k]);mesh.name=k;group.add(mesh)
  }
  group.name=name
  const glb=await new GLTFExporter().parseAsync(group,{binary:true})
  await writeFile('public/exampleWorlds/self_hunt_rebuild/assets/'+name+'.glb',Buffer.from(glb))
}
await mkdir('public/exampleWorlds/self_hunt_rebuild/assets',{recursive:true})

// Nine-tailed fox. Ivory tail tips fan outward behind the russet body.
start({
  fur:material(0xc6472b),dark:material(0x63282c),ivory:material(0xffdfad),
  gold:material(0xd79c42,.65,.3),eye:material(0x35202a,.4,.18),
  ember:material(0xffa039,.2,.3,0xff651a,.55)
})
ball('fur',V(0,1.48,-.10),[.57,.62,1.03])
ball('ivory',V(0,1.50,.52),[.44,.55,.49])
for(const x of [-.40,.40]) for(const z of [-.69,.55]) {
  const knee=V(x*1.12,.64,z-.13),paw=V(x*1.13,.19,z+.08)
  sweep('fur',[V(x,1.48,z),knee,paw],[.23,.17,.13],1,Z,14)
  ball('dark',paw,[.20,.17,.30])
  for(const dx of [-.085,.085]) ball('ivory',V(paw.x+dx,.16,paw.z+.22),[.064,.07,.095])
}
ball('fur',V(0,2.04,.78),[.58,.58,.57])
ball('ivory',V(0,1.91,1.15),[.43,.30,.48])
ball('eye',V(0,2.04,1.54),[.18,.13,.15])
for(const s of [-1,1]) {
  cone('fur',V(s*.31,2.37,.77),V(s*.52,3.15,.66),.25,.025)
  cone('dark',V(s*.33,2.46,.91),V(s*.49,3.02,.76),.14,.005)
  ball('eye',V(s*.42,2.15,1.14),[.17,.18,.13])
  ball('ember',V(s*.45,2.16,1.24),[.075,.11,.058])
  for(let i=0;i<3;i++) cone('ivory',V(s*.35,1.99-i*.06,1.04),V(s*(.74+i*.05),2.02-i*.1,.95),.12)
}
ring('gold',V(0,1.70,.57),V(0,.7,.7),.45,.055)
ball('ember',V(0,1.59,1.00),[.12,.16,.09])
for(let i=0;i<9;i++) {
  const a=(i-4)/4*1.19
  const ex=Math.sin(a)*3.1,ey=1.48+Math.cos(a)*2.65
  const end=V(ex,ey,-1.55-.32*Math.cos(a*2))
  const mid=V(ex*.65,1.45+(ey-1.45)*.53,-1.40-.26*Math.cos(a))
  const tipBase=mid.clone().lerp(end,.58)
  sweep('fur',[V((i-4)*.045,1.43,-.78),mid,tipBase],[.14,.33,.23],.85,Z,20)
  sweep('ivory',[mid.clone().lerp(tipBase,.83),tipBase,end.clone().add(V(-Math.sin(a)*.12,.16,-.02))],
    [.24,.21,.002],.85,Z,16)
}
await save('myth-kitsune')

// Phoenix: layered flight feathers, golden shafts, flame-shaped tail and talons.
start({
  red:material(0xb72d24),orange:material(0xf06423),gold:material(0xf3b548,.5,.3),
  light:material(0xffd26d,.2,.35,0xff6913,.38),dark:material(0x742833),
  eye:material(0x281e28,.45,.16)
})
ball('red',V(0,1.78,0),[.53,.81,.62])
ball('gold',V(0,1.79,.38),[.37,.60,.28])
sweep('orange',[V(0,2.1,0),V(0,2.65,.12),V(0,2.98,.40)],[.36,.26,.23],1,Z,18)
ball('orange',V(0,2.98,.39),[.37,.37,.45])
cone('gold',V(0,2.95,.72),V(0,2.84,1.13),.18)
for(const s of [-1,1]) {
  ball('eye',V(s*.29,3.03,.62),[.105,.12,.10])
  ball('light',V(s*.35,3.06,.68),[.04,.047,.04])
  for(let i=0;i<3;i++) sweep('gold',[V(s*.08,3.18,.22),V(s*(.12+i*.10),3.49,.08),V(s*(.13+i*.15),3.68-i*.09,-.10)],
    [.08,.10,.001],.55,Z,12)
  const hip=V(s*.27,1.32,.08),ankle=V(s*.34,.40,.25)
  cone('gold',hip,ankle,.11,.065)
  for(let j=-1;j<=1;j++) cone('gold',ankle,V(s*.34+j*.17,.10,.61-Math.abs(j)*.10),.063,.008)
  // Wing spars and overlapping, splayed primary feathers.
  sweep('red',[V(s*.33,2.1,-.05),V(s*1.5,2.74,-.08),V(s*3.13,3.37,-.34),V(s*4.55,3.62,-.69)],
    [.27,.35,.23,.015],.65,Z,28)
  for(let i=0;i<9;i++) {
    const t=i/8
    const a=V(s*(.82+2.55*t),2.28+1.12*t,-.13-.28*t)
    const b=V(s*(1.20+3.34*t),1.54+1.76*t,-.28-.45*t)
    const c=V(s*(1.40+3.34*t),1.40+1.98*t,-.45-.48*t)
    sweep(i%2?'orange':'red',[a,b,c],[.15,.24,.005],.38,Z,18)
    sweep('gold',[a.clone().add(V(0,0,.09)),b.clone().add(V(0,0,.075)),c],[.025,.035,.001],.7,Z,14,7)
  }
  for(let i=0;i<6;i++) {
    const t=i/5
    ball('gold',V(s*(.62+2.32*t),2.27+.94*t,.12-.25*t),[.24,.13,.12],rot(0,0,s*.32))
  }
}
for(let i=-2;i<=2;i++) {
  sweep(i%2?'orange':'light',[V(i*.06,1.35,-.28),V(i*.27,.79,-.79),V(i*.39,.30+Math.abs(i)*.08,-1.24),V(i*.45,.09+Math.abs(i)*.15,-1.43)],
    [.13,.25,.18,.001],.60,Z,20)
}
await save('myth-phoenix')

// Crown basilisk: raised cobra hood, plated coils, crown and luminous eyes.
start({
  green:material(0x21734c),jade:material(0x45a572),dark:material(0x174332),
  belly:material(0xd7a440,.35,.43),gold:material(0xe4b34e,.64,.27),
  eye:material(0x261c23,.3,.2),light:material(0xffb632,.15,.3,0xff7214,.7)
})
const coil=[]
for(let i=0;i<=28;i++) {
  const t=i/28,a=t*Math.PI*4.4
  coil.push(V(Math.cos(a)*(1.08-.27*t),.28+t*1.28,Math.sin(a)*(1.02-.23*t)))
}
sweep('green',coil,[.045,.24,.31,.32,.28],1,Y,110,12)
const neck=[coil.at(-1),V(.28,2.03,-.20),V(-.12,2.85,.02),V(0,3.65,.18)]
sweep('green',neck,[.29,.31,.29,.26],1,Z,36,14)
ball('jade',V(0,3.43,.03),[.77,.68,.27])
ball('belly',V(0,3.46,.23),[.46,.54,.19])
for(let i=0;i<5;i++) {
  const y=3.10+i*.18
  sweep('gold',[V(-.34,y,.31),V(0,y-.06,.43),V(.34,y,.31)],[.028,.043,.028],1,Z,12,7)
}
ball('green',V(0,3.99,.23),[.43,.39,.54])
ball('jade',V(0,3.89,.59),[.37,.23,.36])
for(const s of [-1,1]) {
  ball('light',V(s*.31,4.06,.54),[.13,.15,.12])
  ball('eye',V(s*.35,4.06,.61),[.045,.11,.05])
  cone('gold',V(s*.32,4.23,.13),V(s*.56,4.69,.04),.13)
  cone('belly',V(s*.17,3.77,.74),V(s*.17,3.59,.78),.065)
}
for(let i=-2;i<=2;i++) {
  const a=V(i*.13,4.30,.18)
  cone('gold',a,V(i*.20,4.69+(2-Math.abs(i))*.18,.12),.10,.012)
  ball('light',V(i*.20,4.69+(2-Math.abs(i))*.18,.12),[.055,.065,.055])
}
for(let i=3;i<27;i++) {
  const p=coil[i],out=V(p.x,0,p.z).normalize()
  ball('jade',p.clone().addScaledVector(out,.21),[.12,.10,.12])
}
await save('myth-basilisk')

// Griffin: lion body and tail, raptor head, talons and tiered wings.
start({
  lion:material(0xc18037),mane:material(0x754028),cream:material(0xf5dfab),
  bronze:material(0xb87529,.5,.32),gold:material(0xf2bc55,.5,.3),
  eye:material(0x272126,.35,.17),wing:material(0x985e31)
})
ball('lion',V(0,1.36,-.18),[.63,.65,1.05])
ball('mane',V(0,1.63,.48),[.61,.69,.59])
for(const s of [-1,1]) {
  const x=s*.42
  ball('lion',V(x,1.19,-.80),[.30,.42,.40])
  sweep('lion',[V(x,1.28,-.85),V(s*.53,.66,-.61),V(s*.51,.20,-.77)],[.21,.17,.12],1,Z,16)
  ball('mane',V(s*.51,.17,-.65),[.20,.16,.28])
  for(let j=-1;j<=1;j++) ball('cream',V(s*.51+j*.10,.15,-.43),[.056,.075,.09])
  sweep('cream',[V(x,1.58,.57),V(s*.47,.88,.61),V(s*.47,.33,.79)],[.23,.15,.10],1,Z,18)
  cone('bronze',V(s*.47,.50,.75),V(s*.47,.20,.89),.12,.09)
  for(let j=-1;j<=1;j++){
    const toe=V(s*.47+j*.14,.12,1.06-Math.abs(j)*.04)
    cone('gold',V(s*.47,.22,.85),toe,.065,.044)
    cone('eye',toe,toe.clone().add(V(j*.018,-.04,.075)),.044,.004)
  }
  for(let i=0;i<5;i++){
    const y=1.27+i*.15
    sweep('mane',[V(s*.27,y,.68),V(s*.56,y-.05,.51),V(s*.69,y-.19,.37)],[.12,.16,.004],.7,Z,13)
  }
  // Wings rise from shoulders, with rows of long, tapered flight feathers.
  sweep('wing',[V(s*.39,1.75,-.10),V(s*1.12,2.38,-.27),V(s*2.00,2.77,-.48),V(s*2.82,3.04,-.64)],
    [.24,.31,.25,.03],.7,Z,24)
  for(let i=0;i<8;i++){
    const t=i/7
    const a=V(s*(.63+1.79*t),1.96+.93*t,-.18-.37*t)
    const b=V(s*(.87+2.03*t),1.47+.96*t,-.39-.47*t)
    const c=V(s*(1.06+2.07*t),1.29+1.04*t,-.56-.55*t)
    sweep(i%2?'bronze':'wing',[a,b,c],[.14,.20,.003],.40,Z,17)
    sweep('gold',[a.clone().add(V(0,0,.065)),b.clone().add(V(0,0,.065)),c],[.023,.035,.001],.7,Z,13,7)
  }
  for(let i=0;i<5;i++){
    const t=i/4
    ball('gold',V(s*(.67+1.43*t),2.02+.72*t,-.03-.42*t),[.19,.13,.11],rot(0,0,s*.38))
  }
}
ball('cream',V(0,1.99,.75),[.47,.47,.49])
ball('bronze',V(0,1.93,1.10),[.26,.19,.32])
sweep('gold',[V(0,1.97,1.18),V(0,1.91,1.36),V(0,1.76,1.38)],[.17,.12,.005],1,Z,14)
for(const s of [-1,1]){
  ball('eye',V(s*.34,2.07,1.04),[.115,.12,.10])
  ball('gold',V(s*.40,2.08,1.10),[.054,.064,.045])
  sweep('cream',[V(s*.26,2.29,.68),V(s*.38,2.49,.48),V(s*.48,2.58,.31)],[.13,.14,.003],.6,Z,13)
}
sweep('lion',[V(0,1.35,-.98),V(.29,1.12,-1.47),V(.70,1.42,-1.72),V(.82,1.73,-1.67)],[.13,.11,.08,.065],1,Y,22)
ball('mane',V(.83,1.75,-1.67),[.16,.22,.16])
await save('myth-griffin')

// Basalt golem: irregular stone plates and luminous molten seams.
start({
  basalt:material(0x424a54,.16,.82),slate:material(0x65727a,.12,.76),
  dark:material(0x242c35,.1,.86),lava:material(0xff7025,.1,.4,0xff3d06,1.05),
  hot:material(0xffb03f,.05,.35,0xff6812,1.25)
})
function rock(k,p,scale,phase=0) {
  let g=new T.DodecahedronGeometry(1,0)
  if(g.index)g=g.toNonIndexed()
  const a=g.getAttribute('position')
  for(let i=0;i<a.count;i++){
    const x=a.getX(i),y=a.getY(i),z=a.getZ(i)
    const n=1+.13*Math.sin(x*17+y*23+z*13+phase)
    a.setXYZ(i,x*n,y*n,z*n)
  }
  g.computeVertexNormals()
  add(k,g,p,rot(.12*Math.sin(phase),.15*Math.cos(phase),.10*Math.sin(phase*2)),V(...scale))
}
function seam(points,r=.032,k='lava') {sweep(k,points,[r*.4,r,r*.75,.003],1,Z,17,7)}
for(const s of [-1,1]){
  const x=s*.49
  rock('dark',V(x,.20,.14),[.43,.22,.69],s)
  rock('slate',V(x,.37,.31),[.39,.27,.54],s+2)
  rock('basalt',V(x,.87,-.04),[.32,.56,.35],s+5)
  rock('slate',V(x,.95,.23),[.26,.39,.17],s+7)
  seam([V(x-.15,1.21,.34),V(x+.02,1.01,.40),V(x-.07,.77,.39),V(x+.05,.60,.34)],.035)
  rock('dark',V(x,1.39,0),[.34,.32,.32],s+8)
  rock('basalt',V(x,1.77,-.03),[.40,.53,.42],s+9)
  seam([V(x-.2,1.92,.34),V(x,1.77,.41),V(x+.09,1.57,.36),V(x+.02,1.43,.30)],.035)
}
rock('dark',V(0,2.13,0),[.68,.36,.45],4)
rock('basalt',V(0,2.70,0),[.91,.73,.53],2)
rock('slate',V(-.40,2.83,.34),[.43,.45,.28],3)
rock('slate',V(.40,2.83,.34),[.43,.45,.28],8)
seam([V(-.75,3.10,.36),V(-.28,2.99,.56),V(0,2.63,.57),V(.13,2.38,.49)],.05)
seam([V(.76,3.10,.36),V(.31,2.91,.56),V(0,2.63,.57),V(-.25,2.48,.46)],.045)
rock('hot',V(0,2.72,.59),[.19,.25,.12],4)
for(const s of [-1,1]){
  rock('dark',V(s*.92,2.94,0),[.46,.46,.49],s+4)
  rock('slate',V(s*1.04,3.02,0),[.53,.47,.54],s+6)
  seam([V(s*1.31,3.24,.32),V(s*1.11,3.07,.49),V(s*1.22,2.85,.43),V(s*1.39,2.72,.26)],.043)
  rock('basalt',V(s*1.19,2.51,0),[.32,.52,.33],s+9)
  rock('dark',V(s*1.31,2.15,0),[.32,.26,.31],s+3)
  rock('slate',V(s*1.41,1.91,.02),[.39,.47,.39],s+10)
  seam([V(s*1.57,2.16,.33),V(s*1.38,1.97,.41),V(s*1.55,1.79,.37),V(s*1.54,1.58,.27)],.036)
  rock('basalt',V(s*1.44,1.48,.09),[.35,.31,.34],s+13)
  for(let i=0;i<3;i++)rock('slate',V(s*(1.22+i*.19),1.32,.29),[.12,.21,.17],i+4)
}
rock('dark',V(0,3.35,0),[.36,.25,.31],2)
rock('slate',V(0,3.70,.03),[.44,.45,.39],5)
rock('basalt',V(0,3.94,0),[.48,.27,.42],3)
for(const s of [-1,1]){
  ball('lava',V(s*.20,3.72,.345),[.145,.08,.08],rot(0,0,s*.23))
  ball('hot',V(s*.20,3.72,.40),[.065,.047,.05])
}
seam([V(-.35,3.91,.27),V(-.15,3.94,.37),V(.03,3.86,.42),V(.08,3.53,.38)],.028)
await save('alien-stone-golem')

// Vine emissary: a slender botanical figure with a pale, tapered mask,
// intertwined tendrils, folded leaf layers and five-petal violet blooms.
start({
  bark:material(0x356a3b,.08,.66),stem:material(0x659342,.06,.58),
  leaf:material(0x62a944,.06,.51),deep:material(0x287449,.07,.61),
  lightLeaf:material(0x9bc657,.06,.49),rib:material(0xc3db78,.12,.43),
  face:material(0xc5dd84,.08,.47),cheek:material(0x93bd5d,.08,.49),
  eye:material(0x142824,.32,.16),iris:material(0x397653,.25,.24,0x0c2414,.16),
  rim:material(0x698849,.2,.39),
  violet:material(0x9146bd,.14,.40),lilac:material(0xc87ee1,.10,.39),
  pollen:material(0xffe6a1,.12,.32,0xffc66d,.58),
  glint:material(0xe9f9b4,.05,.22,0xadc96c,.3)
})
// Smooth, closed elliptical rings describe the face and the torso.
function loft(k, profile, zAt, steps=32, sides=24) {
  const curve=new T.CatmullRomCurve3(profile.map(([rx,y,rz])=>V(rx,y,rz)))
  const pos=[],idx=[]
  for(let i=0;i<=steps;i++){
    const t=i/steps,p=curve.getPoint(t),z=zAt(t)
    for(let j=0;j<sides;j++){
      const a=j/sides*Math.PI*2
      pos.push(Math.cos(a)*Math.max(.001,p.x),p.y,z+Math.sin(a)*Math.max(.001,p.z))
      if(i<steps){
        const n=i*sides+j,m=i*sides+(j+1)%sides
        idx.push(n,n+sides,m,m,n+sides,m+sides)
      }
    }
  }
  const g=new T.BufferGeometry()
  g.setIndex(idx);g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  g.computeVertexNormals();add(k,g)
}
function vine(k,pts,radii,steps=28) { sweep(k,pts,radii,1,Z,steps,9) }
function glint(p,s) { add('glint',new T.SphereGeometry(1,8,6),p,Q(),V(...s)) }
// Folded, pointed leaves with an arched midrib and delicate lateral veins.
function blade(base,tip,bend,width,k='leaf',normal=Z) {
  const mid=base.clone().lerp(tip,.5).add(bend)
  const radii=[.007,width*.70,width,width*.62,.001]
  sweep(k,[base,mid,tip],radii,.24,normal,20,10)
  const curve=new T.CatmullRomCurve3([base,mid,tip])
  // Follow the swept leaf surface so the veins end within its outline.
  function surface(t,side) {
    const p=curve.getPoint(t),d=curve.getTangent(t).normalize()
    const u=new T.Vector3().crossVectors(d,normal)
    if(u.lengthSq()<.001) u.crossVectors(d,Y)
    u.normalize()
    const v=new T.Vector3().crossVectors(d,u).normalize()
    const n=t*(radii.length-1),i=Math.min(Math.floor(n),radii.length-2)
    const r=T.MathUtils.lerp(radii[i],radii[i+1],n-i)
    return p.addScaledVector(u,r*side)
      .addScaledVector(v,-r*.24*Math.sqrt(1-side*side)-.001)
  }
  sweep('rib',[.03,.25,.5,.75,.98].map(t=>surface(t,0)),[.006,.010,.007,.001],1,normal,20,6)
  for(const s of [-1,1]) for(const t of [.34,.55,.72]){
    const pts=[0,.35,.7,1].map(f=>surface(t+f*.16,s*f*.74))
    sweep('rib',pts,[.0045,.004,.001],1,normal,10,5)
  }
}
// Five cupped petals around a bright pollen cluster, facing outward.
function bloom(center,r,normal=Z) {
  const q=Q().setFromUnitVectors(Z,normal.clone().normalize())
  const local=(x,y,z)=>V(x,y,z).applyQuaternion(q).add(center)
  for(let j=0;j<5;j++){
    const a=j*Math.PI*2/5+.28,c=Math.cos(a),s=Math.sin(a)
    const b=local(c*r*.13,s*r*.13,0)
    const m=local(c*r*.63-s*r*.10,s*r*.63+c*r*.10,r*.18)
    const e=local(c*r,s*r,r*.12)
    sweep(j%2?'violet':'lilac',[b,m,e],[r*.07,r*.30,r*.33,r*.22,.001],.30,normal,18,10)
    sweep('lilac',[b.clone().addScaledVector(normal,r*.045),m.clone().addScaledVector(normal,r*.08),e],
      [r*.012,r*.025,.001],1,normal,12,6)
  }
  ball('pollen',center.clone().addScaledVector(normal,r*.13),[r*.23,r*.23,r*.18],q)
  for(let j=0;j<5;j++){
    const a=j*Math.PI*2/5
    glint(local(Math.cos(a)*r*.13,Math.sin(a)*r*.13,r*.26),[r*.045,r*.045,r*.045])
  }
}
// Long, sinuous legs and root toes.
for(const s of [-1,1]){
  const hip=V(s*.20,1.77,0),knee=V(s*.30,1.02,.08),ankle=V(s*.33,.19,.015)
  vine('stem',[hip,V(s*.26,1.43,-.015),knee,V(s*.29,.57,-.03),ankle],[.16,.145,.12,.095,.075],34)
  for(let j=0;j<2;j++){
    const pts=[]
    for(let i=0;i<=20;i++){
      const t=i/20,a=t*Math.PI*3+j*Math.PI
      const x=s*(.20+.13*t),y=1.76-t*1.56,z=.035
      pts.push(V(x+Math.cos(a)*(.145-.06*t),y,z+Math.sin(a)*(.14-.06*t)))
    }
    vine(j?'bark':'lightLeaf',pts,[.038,.036,.027,.014],44)
  }
  for(let j=-1;j<=1;j++){
    vine('stem',[ankle,V(s*.33+j*.075,.11,.21),V(s*.33+j*.14,.045,.36-Math.abs(j)*.04)],
      [.08,.057,.003],17)
  }
  blade(V(s*.29,.91,.08),V(s*.46,.46,.13),V(s*.08,0,.03),.095,'deep')
  blade(V(s*.22,1.72,.10),V(s*.46,1.36,.18),V(s*.07,0,.04),.12,'leaf')
}
// Slender waist, flared shoulders and long neck.
loft('stem',[[.04,1.61,.04],[.25,1.75,.16],[.27,1.92,.17],[.17,2.13,.13],
  [.22,2.39,.16],[.37,2.72,.19],[.37,2.85,.17],[.15,2.99,.12],[.095,3.21,.09]],
  t=>-.025*Math.sin(t*Math.PI))
const guardArmParts=new Map()
for(const s of [-1,1]){
  const pts=[]
  for(let i=0;i<=24;i++){
    const t=i/24,a=t*Math.PI*3.1+(s<0?Math.PI:0)
    const r=.21+.10*Math.sin(t*Math.PI*1.7)
    pts.push(V(Math.cos(a)*r,1.68+t*1.29,Math.sin(a)*r*.68))
  }
  vine(s<0?'bark':'lightLeaf',pts,[.032,.039,.030,.012],46)
  // Overlapping leaf layers sweep upward from the center of the chest.
  for(let j=0;j<3;j++){
    const y=2.19+j*.24
    blade(V(s*.015,y,.145),V(s*(.19+j*.055),y+.25,.13),
      V(s*.035,.02,.055),.080+j*.012,j%2?'deep':'leaf')
  }
  // An airy spray behind each shoulder frames the silhouette.
  const trail=[V(s*.21,2.79,-.08),V(s*.53,3.08,-.18),V(s*.65,3.39,-.27),V(s*.59,3.63,-.31)]
  vine('stem',trail,[.063,.055,.036,.004],28)
  blade(trail[1],V(s*.82,3.34,-.16),V(s*.04,.07,.03),.12,'leaf')
  blade(trail[2],V(s*.76,3.60,-.20),V(s*.03,.04,.03),.10,'lightLeaf')
  const beforeArm=Object.fromEntries(Object.entries(parts).map(([key,items])=>[key,items.length]))
  const sh=V(s*.34,2.81,0),el=V(s*.58,2.38,.025),wrist=V(s*.72,1.99,.12)
  vine('stem',[sh,V(s*.48,2.62,-.02),el,wrist],[.115,.102,.083,.061],30)
  vine('lightLeaf',[sh.clone().add(V(0,0,.08)),V(s*.51,2.57,.09),el.clone().add(V(0,0,.07)),wrist],
    [.025,.032,.026,.008],27)
  vine('deep',[sh.clone().add(V(0,0,-.08)),V(s*.48,2.60,.07),V(s*.61,2.39,-.04),wrist],
    [.026,.034,.027,.009],26)
  vine('bark',[V(s*.35,2.78,.06),V(s*.53,2.58,.11),V(s*.60,2.36,-.04),
    V(s*.68,2.15,.12),wrist],[.025,.032,.026,.018,.006],34)
  blade(V(s*.38,2.79,.02),V(s*.66,2.91,.09),V(s*.02,.07,.035),.105,'lightLeaf')
  blade(V(s*.59,2.38,.06),V(s*.78,2.11,.16),V(s*.04,.015,.04),.085,'deep')
  for(let j=-1;j<=1;j++){
    vine('leaf',[wrist,V(s*(.74+j*.04),1.87,.15),V(s*(.76+j*.075),1.75+Math.abs(j)*.025,.18)],
      [.040,.028,.004],16)
  }
  for(const [key,items] of Object.entries(parts)) {
    for(const geometry of items.slice(beforeArm[key])) guardArmParts.set(geometry,s>0?'L':'R')
  }
}
// Two soft stems cross the chest and curl around the waist.
vine('lightLeaf',[V(-.31,2.83,.12),V(-.19,2.73,.23),V(.04,2.60,.26),
  V(.20,2.39,.18),V(.15,2.18,.13),V(-.12,2.02,.16)],
  [.018,.038,.045,.037,.025,.006],42)
vine('stem',[V(.30,2.83,.12),V(.19,2.70,.22),V(-.03,2.54,.27),
  V(-.19,2.37,.19),V(-.16,2.19,.13),V(.08,1.98,.17)],
  [.018,.035,.038,.032,.023,.005],42)
// A high forehead tapers into a narrow chin. Face surface is smooth and pale lime.
loft('face',[[.008,3.17,.008],[.105,3.24,.095],[.18,3.42,.15],[.235,3.61,.19],
  [.248,3.78,.18],[.205,3.92,.14],[.10,4.00,.075],[.005,4.025,.005]],
  t=>.045+.018*Math.sin(t*Math.PI),40,32)
for(const s of [-1,1]){
  // Dark almond eyes set into a thin olive rim.
  const a=V(s*.028,3.60,.222),m=V(s*.137,3.64,.225),b=V(s*.230,3.69,.167)
  sweep('rim',[a,m,b],[.002,.050,.064,.043,.001],.47,Z,24,12)
  sweep('eye',[a.clone().add(V(s*.012,.004,.015)),m.clone().add(V(0,0,.023)),b.clone().add(V(-s*.008,-.002,.012))],
    [.001,.040,.052,.034,.001],.45,Z,24,12)
  ball('iris',V(s*.135,3.641,.267),[.025,.037,.010],rot(0,0,-s*.12))
  glint(V(s*.128,3.656,.278),[.010,.012,.008])
  glint(V(s*.149,3.630,.277),[.004,.005,.004])
  // Leaf-shaped markings on the forehead echo the crown.
  sweep('cheek',[V(s*.075,3.77,.231),V(s*.115,3.86,.203),V(s*.125,3.96,.14)],
    [.001,.023,.019,.001],.20,Z,22,10)
  blade(V(s*.16,3.45,.17),V(s*.37,3.72,.07),V(s*.03,.02,.02),.085,'cheek')
  blade(V(s*.20,3.67,-.03),V(s*.39,3.93,-.12),V(s*.04,.04,0),.09,'leaf')
}
sweep('cheek',[V(-.065,3.34,.192),V(0,3.325,.208),V(.065,3.34,.192)],[.001,.012,.001],.45,Z,12,7)
// Cascading stems behind the head and a bright, asymmetric floral crown.
for(let j=-2;j<=2;j++){
  const x=j*.067
  vine(j%2?'stem':'bark',[V(x,3.98,-.055),V(x*1.5,3.70,-.16),V(x*1.65,3.33,-.19),
    V(x*2.7,3.03,-.23),V(x*3.2,2.80-Math.abs(j)*.045,-.20)],
    [.045,.055,.04,.025,.002],34)
}
for(const s of [-1,1]){
  blade(V(s*.08,3.95,.00),V(s*.37,4.19,-.02),V(s*.035,.055,.015),.095,'lightLeaf')
  blade(V(s*.13,3.90,-.04),V(s*.43,4.04,-.10),V(s*.05,.03,0),.09,'deep')
}
bloom(V(-.105,4.08,.085),.285,V(-.18,.24,1).normalize())
bloom(V(.245,3.97,.04),.145,V(.4,.25,1).normalize())
bloom(V(.37,2.84,.19),.16,V(.30,.12,1).normalize())
bloom(V(-.23,1.85,.17),.125,V(-.20,.04,1).normalize())
bloom(V(-.37,2.78,.18),.145,V(-.28,.10,1).normalize())
bloom(V(.10,2.55,.19),.11,V(.08,.02,1).normalize())
bloom(V(-.14,2.25,.15),.095,V(-.12,.02,1).normalize())
bloom(V(.55,3.26,-.13),.125,V(.30,.14,1).normalize())
bloom(V(-.68,2.15,.16),.10,V(-.18,.10,1).normalize())
bloom(V(.30,1.19,.18),.10,V(.15,.06,1).normalize())
await save('alien-vine-emissary')

// Separate the guard's rigid head and root legs from the body for runtime motion.
async function saveVineGuard() {
  const root=new T.Group()
  root.name='VineGuard'
  const pivots={
    Body:V(0,1.77,0), Head:V(0,3.20,0),
    L_Hip:V(.20,1.77,0), R_Hip:V(-.20,1.77,0),
    L_Knee:V(.30,1.02,.08), R_Knee:V(-.30,1.02,.08),
    L_Ankle:V(.33,.19,.015), R_Ankle:V(-.33,.19,.015),
    L_Shoulder:V(.34,2.81,0), R_Shoulder:V(-.34,2.81,0),
    L_Elbow:V(.58,2.38,.025), R_Elbow:V(-.58,2.38,.025)
  }
  const groups={}
  for(const [name,pivot] of Object.entries(pivots)) {
    const node=new T.Group()
    node.name=name
    node.position.copy(pivot)
    node.userData.rennMotion={
      axis:name==='Head'?[0,1,0]:name==='Body'?[0,0,1]:[1,0,0],
      amplitude:name==='Head'?.025:name==='Body'?.035:.64,
      phase:name==='R_Hip'?Math.PI:0,
      cyclesPerMeter:name.endsWith('_Hip')?.48:.16, offset:0,
      idleAmplitude:name==='Head'?.025:0, idleHz:.25
    }
    if(name==='Body') node.userData.rennMotion={
      mode:'gaitBody',run:true,axis:[0,0,1],amplitude:.035,sway:.035,offset:.085,
      phase:0,cyclesPerMeter:.48
    }
    if(name.endsWith('_Hip')) node.userData.rennMotion={
      mode:'runLeg',axis:[1,0,0],phase:name[0]==='L'?0:Math.PI,
      cyclesPerMeter:.48,knee:name[0]+'_Knee',ankle:name[0]+'_Ankle'
    }
    if(name.endsWith('_Shoulder') || name.endsWith('_Elbow')) {
      const shoulder=name.endsWith('_Shoulder')
      node.userData.rennMotion={
        axis:[1,0,0], amplitude:shoulder?.45:.30, cyclesPerMeter:.48,
        phase:(name[0]==='L'?0:Math.PI)+Math.PI/2,
        offset:shoulder?-.06:-.65
      }
    }
    if(name.endsWith('_Knee') || name.endsWith('_Ankle')) {
      const side=name[0]
      const knee=name.endsWith('_Knee')
      node.userData.rennMotion={
        axis:[1,0,0], amplitude:knee?.23:.18, cyclesPerMeter:.48,
        phase:(side==='L'?0:Math.PI)+(knee?-Math.PI/2:Math.PI/2),
        offset:knee?.23:-.08
      }
    }
    groups[name]=node
    root.add(node)
  }
  // An identity parent lets the walking solver lower the entire body while
  // leaving the authored running and reaching hierarchy unchanged.
  const pelvis=new T.Group()
  pelvis.name='Pelvis'
  root.add(pelvis)
  pelvis.add(groups.Body,groups.L_Hip,groups.R_Hip)
  groups.Body.add(groups.Head)
  groups.Head.position.sub(pivots.Body)
  const armLengthScale=1.7
  for(const side of ['L','R']) {
    groups.Body.add(groups[side+'_Shoulder'])
    groups[side+'_Shoulder'].position.sub(pivots.Body)
    groups[side+'_Shoulder'].add(groups[side+'_Elbow'])
    groups[side+'_Elbow'].position.sub(pivots[side+'_Shoulder'])
    groups[side+'_Elbow'].position.multiplyScalar(armLengthScale)
    const hand=new T.Group()
    hand.name=side+'_Hand'
    hand.position.copy(V((side==='L'?1:-1)*.76,1.77,.18)).sub(pivots[side+'_Elbow'])
    hand.position.multiplyScalar(armLengthScale)
    groups[side+'_Elbow'].add(hand)
    groups[side+'_Hip'].add(groups[side+'_Knee'])
    groups[side+'_Knee'].position.sub(pivots[side+'_Hip'])
    groups[side+'_Knee'].add(groups[side+'_Ankle'])
    groups[side+'_Ankle'].position.sub(pivots[side+'_Knee'])
  }
  const socket=new T.Group()
  socket.name='GrabSocket'
  socket.position.set(0,1.77,.18)
  root.add(socket)
  const center=V(0,0,0)
  const grouped=Object.fromEntries(Object.keys(pivots).map(n=>[n,{}]))
  for(const [materialName,geometries] of Object.entries(parts)) {
    for(const geometry of geometries) {
      geometry.computeBoundingBox()
      geometry.boundingBox.getCenter(center)
      const armSide=guardArmParts.get(geometry)
      const name=armSide ? armSide+'_Shoulder' : center.y>3.20 && Math.abs(center.x)<.49 ? 'Head'
        : center.y<1.72 && Math.abs(center.x)>.10 ? (center.x>0?'L_Hip':'R_Hip') : 'Body'
      const leg=name.endsWith('_Hip')
      const pieces=armSide?splitLegGeometry(geometry,armSide,true):leg?splitLegGeometry(geometry,name[0]):[[name,geometry]]
      for(const [part, piece] of pieces) {
        const p=pivots[part]
        const g=piece.clone().translate(-p.x,-p.y,-p.z)
        if(armSide) g.scale(armLengthScale,armLengthScale,armLengthScale)
        ;(grouped[part][materialName]??=[]).push(g)
      }
    }
  }
  for(const [name,materials] of Object.entries(grouped)) {
    for(const [key,geometries] of Object.entries(materials)) {
      const geometry=mergeVertices(mergeGeometries(geometries,false),1e-5)
      groups[name].add(new T.Mesh(geometry,mats[key]))
    }
  }
  // Sample the lowest actual sole vertices over a small grid so the contact
  // plane follows the plant's irregular toes instead of its ankle pivot.
  for(const side of ['L','R']) {
    const ankle=groups[side+'_Ankle']
    ankle.updateWorldMatrix(true,true)
    const bounds=new T.Box3().setFromObject(ankle)
    const lowest=bounds.min.y
    const samples=new Map()
    for(const mesh of ankle.children) {
      const positions=mesh.geometry?.getAttribute('position')
      if(!positions) continue
      for(let i=0;i<positions.count;i++) {
        const point=V(positions.getX(i),positions.getY(i),positions.getZ(i))
        const world=ankle.localToWorld(point.clone())
        if(world.y>lowest+.12) continue
        const key=Math.floor(point.x/.08)+':'+Math.floor(point.z/.08)
        const previous=samples.get(key)
        if(!previous||point.y<previous.y) samples.set(key,point)
      }
    }
    if(!samples.size) throw Error('Missing sole samples for '+side)
    ankle.userData.rennFootSole=[...samples.values()].map(point=>point.toArray())
  }
  // Only walking uses planted soles. Faster movement keeps the vine's
  // separate running pose and the car interaction retains its own body pose.
  pelvis.userData.rennHumanoidGait={
    stride:1.55,lift:.13,maxDrop:.25,walkSpeed:[.75,1.3],body:'Body',
    legs:['L','R'].map(side=>{
      const points=groups[side+'_Ankle'].userData.rennFootSole
      const bounds=new T.Box3()
      for(const point of points) bounds.expandByPoint(V(...point))
      const sole=bounds.getCenter(V(0,0,0))
      sole.y=bounds.min.y
      return {hip:side+'_Hip',knee:side+'_Knee',ankle:side+'_Ankle',sole:sole.toArray()}
    })
  }
  const glb=await new GLTFExporter().parseAsync(root,{binary:true})
  await writeFile('public/exampleWorlds/self_hunt_rebuild/assets/alien-vine-guard.glb',Buffer.from(glb))
}
// Assign rigid vine sections to the nearest joint. Geometry is non-indexed.
function splitLegGeometry(geometry, side, arm=false) {
  const positions=geometry.getAttribute('position'), normals=geometry.getAttribute('normal')
  const buckets=arm?{Shoulder:[],Elbow:[]}:{Hip:[],Knee:[],Ankle:[]}
  for(let i=0;i<positions.count;i+=3) {
    const y=(positions.getY(i)+positions.getY(i+1)+positions.getY(i+2))/3
    const bucket=arm?(y<2.38?'Elbow':'Shoulder'):y<.19?'Ankle':y<1.02?'Knee':'Hip'
    buckets[bucket].push(i,i+1,i+2)
  }
  return Object.entries(buckets).filter(([,indices])=>indices.length).map(([joint,indices])=>{
    const result=new T.BufferGeometry()
    for(const [key,attribute] of [['position',positions],['normal',normals]]) {
      const values=new Float32Array(indices.length*3)
      indices.forEach((v,i)=>{values[i*3]=attribute.getX(v);values[i*3+1]=attribute.getY(v);values[i*3+2]=attribute.getZ(v)})
      result.setAttribute(key,new T.BufferAttribute(values,3))
    }
    return [side+'_'+joint,result]
  })
}
await saveVineGuard()
