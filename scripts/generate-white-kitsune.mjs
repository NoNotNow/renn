/** Ivory sanctuary fox, Y-up and +Z-forward, with animated articulated tail pivots. */
import * as T from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { writeFile } from 'node:fs/promises'

globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(result => { this.result = result; this.onloadend?.() }) }
}
const V = (x, y, z) => new T.Vector3(x, y, z)
const material = (color, metalness = 0, roughness = .68, emissive = 0, emissiveIntensity = 0) =>
  new T.MeshStandardMaterial({ color, metalness, roughness, emissive, emissiveIntensity })
const palette = {
  snow: material(0xfffaf1), ivory: material(0xece1cb), frost: material(0xd2c7ba),
  ink: material(0x302529), rose: material(0x9b4c42), gold: material(0xd7ae60, .65, .35),
  amber: material(0xe8a748, .2, .28, 0x9a4500, .35), bright: material(0xfff3d9, 0, .26)
}
const root = new T.Group()
root.name = 'WhiteKitsune'
function mesh(parent, materialName, geometry, position = V(0,0,0)) {
  const object = new T.Mesh(geometry, palette[materialName])
  object.position.copy(position)
  parent.add(object)
  return object
}
function ball(parent, mat, p, size, rotation = 0) {
  const sphere = mesh(parent, mat, new T.SphereGeometry(1, 24, 16), p)
  sphere.scale.set(...size)
  sphere.rotation.z = rotation
  return sphere
}
function pivot(parent, name, p, axis, idleAmplitude, idleHz, phase = 0, amplitude = 0, cyclesPerMeter = .55) {
  const group = new T.Group()
  group.name = name
  group.position.copy(p)
  group.userData.rennMotion = { axis, idleAmplitude, idleHz, phase, amplitude, cyclesPerMeter }
  parent.add(group)
  return group
}
/** Tapered cross-sections along a spline, with softly irregular fur ridges. */
function sweep(parent, mat, points, radii, flatten = 1, normal = V(0,0,1), ridges = 0, colors = false) {
  const curve = new T.CatmullRomCurve3(points)
  const positions = [], indices = [], vertexColors = []
  const steps = 32, sides = 20
  for (let i=0; i<=steps; i++) {
    const t = i / steps
    const p = curve.getPoint(t), tangent = curve.getTangent(t).normalize()
    const u = new T.Vector3().crossVectors(tangent, normal)
    if (u.lengthSq() < .0001) u.crossVectors(tangent,V(1,0,0))
    u.normalize()
    const v = new T.Vector3().crossVectors(tangent, u).normalize()
    const n = t * (radii.length - 1), j = Math.min(Math.floor(n),radii.length-2)
    const radius = T.MathUtils.lerp(radii[j],radii[j+1],n-j)
    for (let k=0; k<sides; k++) {
      const a = 2 * Math.PI * k / sides
      const r = radius * (1 + ridges * Math.sin(a*5 + t*8) * Math.sin(Math.PI*t))
      const q = p.clone().addScaledVector(u,Math.cos(a)*r).addScaledVector(v,Math.sin(a)*r*flatten)
      positions.push(...q.toArray())
      if (colors) {
        const shade = new T.Color(0xe4d6c6).lerp(new T.Color(0xffffff),T.MathUtils.smoothstep(t, .05, .6))
        const tip = T.MathUtils.smoothstep(t + .065*Math.cos(a*5 + t*8),.79,.86)
        shade.lerp(new T.Color(0xb53b2c),tip)
        shade.lerp(new T.Color(0xd7613f),tip*T.MathUtils.smoothstep(t,.89,.99))
        vertexColors.push(shade.r,shade.g,shade.b)
      }
      if(i<steps) {
        const a=i*sides+k, b=i*sides+(k+1)%sides
        indices.push(a,b,a+sides,b,b+sides,a+sides)
      }
    }
  }
  const g = new T.BufferGeometry()
  g.setIndex(indices)
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  g.computeVertexNormals()
  const m = mesh(parent,mat,g)
  if (colors) {
    g.setAttribute('color',new T.Float32BufferAttribute(vertexColors,3))
    m.material = palette[mat].clone()
    m.material.vertexColors = true
  }
  return m
}
function ring(parent, p, radii, axis) {
  const torus = mesh(parent, 'gold', new T.TorusGeometry(...radii, 10, 48), p)
  torus.quaternion.setFromUnitVectors(V(0,0,1),axis.clone().normalize())
  return torus
}
// Athletic quadruped silhouette, sculpted chest, tucked waist and rounded haunches.
ball(root,'ivory',V(0,1.31,-.23),[.47,.48,.96])
ball(root,'snow',V(0,1.36,.41),[.50,.57,.60])
ball(root,'snow',V(0,1.36,-.76),[.49,.48,.48])
sweep(root,'snow',[V(0,1.36,.36),V(0,1.77,.68),V(0,2.0,.90)],[.39,.35,.28],.88,V(1,0,0))
for(const side of [-1,1]) {
  const s = side
  const front = pivot(root,`Front${s<0?'L':'R'}`,V(s*.31,1.30,.64),[1,0,0],.004,.34,s<0?0:Math.PI,.40)
  sweep(front,'snow',[V(0,.09,0),V(s*.08,-.42,-.01),V(s*.07,-1.06,.02)],[.20,.12,.085],.9)
  ball(front,'ink',V(s*.07,-1.15,.095),[.125,.105,.19])
  const rear = pivot(root,`Rear${s<0?'L':'R'}`,V(s*.35,1.27,-.72),[1,0,0],.004,.34,s<0?Math.PI:0,.35)
  ball(rear,'snow',V(0,-.10,.01),[.25,.36,.33],s*.06)
  sweep(rear,'ivory',[V(0,-.14,.00),V(s*.04,-.53,.14),V(s*.03,-.74,-.08),V(s*.02,-1.02,-.04)],[.19,.13,.09,.07],.85)
  ball(rear,'ink',V(s*.02,-1.12,.03),[.13,.105,.18])
  // Layered white ruff curls below the jaw and onto each shoulder.
  for(let i=0;i<4;i++) {
    sweep(root,i%2?'ivory':'snow',[V(s*.12,1.88-i*.10,.72),V(s*(.29+i*.035),1.69-i*.08,.92),V(s*(.48+i*.025),1.38-i*.07,.57)],[.085,.14,.006],.50,V(0,0,1))
  }
}
ring(root,V(0,1.74,.70),[.35,.032],V(0,.82,.57))
ball(root,'amber',V(0,1.51,.94),[.085,.13,.055])
ball(root,'gold',V(0,1.37,.955),[.046,.049,.039])
// Articulated head with a tapered muzzle, dark ears and fox-mask markings.
const head = pivot(root,'Head',V(0,1.97,.90),[0,1,0],.095,.19,.3,.06,.11)
ball(head,'snow',V(0,.05,.11),[.40,.34,.36])
sweep(head,'snow',[V(0,.03,.20),V(0,-.12,.44),V(0,-.15,.65)],[.27,.20,.085],.72,V(0,1,0))
ball(head,'ivory',V(0,-.215,.43),[.17,.085,.23])
ball(head,'ink',V(0,-.12,.68),[.09,.06,.065])
for(const s of [-1,1]) {
  // Fox ears are broad at the skull and sharp at the tip, with red-brown interiors.
  sweep(head,'ink',[V(s*.25,.23,.02),V(s*.34,.50,.015),V(s*.40,.80,-.055)],[.19,.13,.002],.42,V(0,0,1))
  sweep(head,'rose',[V(s*.26,.29,.098),V(s*.34,.51,.069),V(s*.39,.72,-.019)],[.115,.08,.001],.24,V(0,0,1))
  sweep(head,'snow',[V(s*.24,.25,.079),V(s*.30,.37,.11),V(s*.34,.47,.1)],[.095,.075,.002],.30,V(0,0,1))
  // Almond-shaped eyes, fox-like diagonal tear markings, and ivory cheek tufts.
  sweep(head,'rose',[V(s*.115,.045,.404),V(s*.24,.105,.37),V(s*.355,.155,.245)],[.003,.064,.002],.50)
  sweep(head,'ink',[V(s*.13,.052,.420),V(s*.235,.108,.397),V(s*.337,.144,.288)],[.004,.043,.001],.48)
  ball(head,'amber',V(s*.231,.108,.416),[.028,.043,.015],-s*.24)
  ball(head,'ink',V(s*.234,.108,.429),[.012,.025,.008],-s*.24)
  ball(head,'bright',V(s*.222,.126,.437),[.009,.009,.006])
  sweep(head,'rose',[V(s*.13,.055,.417),V(s*.105,-.050,.46),V(s*.127,-.11,.48)],[.018,.012,.001],.30)
  for(let j=0;j<3;j++) {
    sweep(head,j%2?'ivory':'snow',[V(s*.26,-.04-j*.064,.28),V(s*.39,-.06-j*.069,.22),V(s*(.53-j*.045),-.15-j*.07,.12)],[.09,.10,.003],.55)
  }
}
sweep(head,'rose',[V(0,.18,.398),V(0,.26,.345),V(0,.32,.282)],[.008,.043,.001],.37)
for(const s of [-1,1]) {
  sweep(head,'gold',[V(s*.31,-.17,.302),V(s*.43,-.10,.305),V(s*.46,.055,.26),V(s*.425,.13,.213)],[.012,.045,.032,.001],.26)
  sweep(head,'gold',[V(s*.09,.18,.381),V(s*.145,.235,.334),V(s*.145,.27,.293)],[.003,.026,.001],.3)
}
// Nine curved tails occupy distinct angles and depths, each with its own local idle phase.
for(let i=0;i<9;i++) {
  const a = (i-4)*.26, side = Math.sign(a), n = Math.abs(i-4)
  const base = V((i-4)*.038,1.38,-1.03 - .012*n)
  const tail = pivot(root,`Tail${String(i+1).padStart(2,'0')}`,base,[0,0,1],.046+.009*n,.16+i*.011,i*.77,.075,.17)
  const x = Math.sin(a), y = Math.cos(a)
  const points = [V(0,0,0), V(x*.75,y*.20,-.68), V(x*1.72,y*1.03,-1.35-.08*n),
    V(x*2.85,y*2.25,-1.58-.11*n), V(x*3.06-side*.04,y*2.81+.12,-1.52-.08*n),
    V(x*3.12-side*.24,y*3.18+.08,-1.32-.09*n)]
  sweep(tail,'snow',points,[.095,.24,.31,.29,.17,.002],.82,V(0,0,1),.055,true)
  // Smaller feathered tufts blend into the main sweep and echo combed fur.
  for(let j=0;j<2;j++) {
    const p=points[2].clone().lerp(points[3],.66+j*.18)
    sweep(tail,'ivory',[p.clone().add(V(-side*.15,0,-.025)),p.clone().add(V(-side*.15,.15,.035)),p.clone().add(V(-side*.06,.35,.025))],[.11,.085,.002],.65,V(0,0,1))
  }
}
// Validate the authored model and write a binary glTF with Renn motion metadata in node extras.
const bounds = new T.Box3().setFromObject(root)
const glb = await new GLTFExporter().parseAsync(root,{ binary:true })
await writeFile('public/exampleWorlds/self_hunt_rebuild/assets/white-kitsune.glb',Buffer.from(glb))
console.log('White kitsune dimensions:',bounds.getSize(V(0,0,0)).toArray())
