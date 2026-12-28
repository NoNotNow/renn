/** Y-up, +Z-forward crashed exploration shuttle with grounded debris. */
import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { mkdir, writeFile } from 'node:fs/promises'

globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(result => { this.result = result; this.onloadend?.() }) }
}
const V = (x, y, z) => new T.Vector3(x, y, z)
const material = (color, metalness = .38, roughness = .72, emissive = 0, emissiveIntensity = 0) =>
  new T.MeshStandardMaterial({ color, metalness, roughness, emissive, emissiveIntensity, side: T.DoubleSide })
const palette = {
  ceramic: material(0xb9b8ab), panel: material(0x858f91), orange: material(0xc67637),
  graphite: material(0x343b3c), frame: material(0x57595a, .72), scorch: material(0x282522, .12, .95),
  window: material(0x243b43, .58, .22), copper: material(0x9a6345, .61),
  indicator: material(0xda873e, .18, .4, 0xff6017, .4),
}
const parts = Object.fromEntries(Object.keys(palette).map(key => [key, []]))
const crash = new T.Matrix4().makeRotationFromEuler(new T.Euler(.12, 0, -.19))
crash.setPosition(0, 1.65, 0)

function add(key, geometry, position = V(0, 0, 0), rotation = new T.Quaternion(), grounded = false) {
  geometry.applyMatrix4(new T.Matrix4().compose(position, rotation, V(1, 1, 1)))
  if (!grounded) geometry.applyMatrix4(crash)
  if (geometry.index) geometry = geometry.toNonIndexed()
  for (const attr of Object.keys(geometry.attributes)) {
    if (!['position', 'normal'].includes(attr)) geometry.deleteAttribute(attr)
  }
  parts[key].push(geometry)
}
function box(key, p, size, angles = [0, 0, 0], grounded = false) {
  add(key, new T.BoxGeometry(...size), V(...p), new T.Quaternion().setFromEuler(new T.Euler(...angles)), grounded)
}
function tube(key, a, b, r0, r1 = r0, sides = 12) {
  const start = V(...a), end = V(...b), axis = end.clone().sub(start)
  add(key, new T.CylinderGeometry(r1, r0, axis.length(), sides), start.clone().lerp(end, .5),
    new T.Quaternion().setFromUnitVectors(V(0, 1, 0), axis.normalize()))
}
function ring(key, p, r, thickness) {
  add(key, new T.TorusGeometry(r, thickness, 6, 16), V(...p))
}
function surface(key, vertices, triangles) {
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(vertices.flat(), 3))
  geometry.setIndex(triangles)
  geometry.computeVertexNormals()
  add(key, geometry)
}
// Convex, beveled wing profiles with irregular torn tips and exposed spars.
function wing(key, polygon, thickness) {
  const top = polygon.map(([x, y, z]) => [x, y + thickness / 2, z])
  const bottom = polygon.map(([x, y, z]) => [x, y - thickness / 2, z])
  const count = polygon.length, triangles = []
  for (let i = 1; i < count - 1; i++) triangles.push(0, i, i + 1, count, count + i + 1, count + i)
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count
    triangles.push(i, j, count + j, i, count + j, count + i)
  }
  surface(key, [...top, ...bottom], triangles)
}
// Octagonal cross sections. The missing starboard panels open into the engine bay.
const sections = [
  [-6.4, 1.35, .9, .06], [-4.7, 2.0, 1.23, .14], [-1.4, 2.08, 1.32, .22],
  [1.8, 1.82, 1.22, .18], [4.1, 1.43, .85, .04], [6.8, .74, .44, -.28], [7.6, .18, .18, -.4],
]
const sectionRing = ([z, width, height, center]) => [
  [-.57, 1], [.57, 1], [1, .40], [1, -.46], [.58, -1], [-.58, -1], [-1, -.46], [-1, .40],
].map(([x, y]) => [x * width, y * height + center, z])
const rings = sections.map(sectionRing)
for (let i = 0; i < rings.length - 1; i++) {
  for (let j = 0; j < 8; j++) {
    if ((i === 0 || i === 1) && (j === 1 || j === 2)) continue
    if (i === 1 && j === 0) continue
    const next = (j + 1) % 8
    const key = j >= 3 && j <= 5 ? 'graphite' : (i === 2 && j === 6 ? 'panel' : 'ceramic')
    surface(key, [rings[i][j], rings[i][next], rings[i+1][next], rings[i+1][j]], [0, 1, 2, 0, 2, 3])
  }
}
surface('graphite', rings[0], [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 0, 5, 6, 0, 6, 7])
surface('panel', rings.at(-1), [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 0, 5, 6, 0, 6, 7])
// Black cheeks and segmented dark blue cockpit windows sit above the forebody.
const cabin = [[-1.42, 1.52, .9], [1.42, 1.52, .9], [1.10, 1.33, 3.8], [-1.10, 1.33, 3.8],
  [-.89, 2.0, 1.0], [.89, 2.0, 1.0], [.63, 1.78, 3.15], [-.63, 1.78, 3.15]]
surface('window', cabin, [0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7, 4, 5, 6, 4, 6, 7])
for (const [a, b] of [[0, 4], [1, 5], [2, 6], [3, 7], [4, 5], [5, 6], [6, 7], [7, 4]]) tube('frame', cabin[a], cabin[b], .072)
tube('frame', [0, 1.82, 3.22], [0, 2.01, 1.08], .065)
// Coolant bay, severed orange pipes and ribs visible through open shell.
for (const z of [-5.7, -4.4, -3.1, -1.7]) {
  ring('frame', [0, .13, z], 1.17, .11)
  tube('frame', [1.08, -.55, z], [1.45, .90, z], .08)
}
tube('graphite', [0, 0, -6.1], [0, 0, -.9], .78, .65)
for (const y of [-.22, .31, .75]) {
  tube('copper', [.92, y, -6.1], [1.25, y, -3.0], .10)
  tube('copper', [1.25, y, -3.0], [1.7, y+.18, -2.35], .10)
  tube('scorch', [1.7, y+.18, -2.35], [1.83, y+.13, -2.1], .105)
}
box('graphite', [0, 1.53, -3.5], [1.25, .16, 1.3], [0, 0, -.08])
box('indicator', [.1, 1.64, -3.4], [.32, .05, .55])
// Left wing mostly intact, right wing broken with a torn diagonal edge.
wing('panel', [[-1.65, -.10, 1.8], [-5.0, -.05, -2.4], [-5.35, -.15, -6.05], [-1.65, -.15, -4.7]], .44)
wing('ceramic', [[-1.85, .14, 1.35], [-4.65, .19, -2.56], [-4.86, .10, -5.66], [-2.0, .01, -4.41]], .12)
wing('orange', [[-3.68, .25, -1.45], [-4.24, .25, -2.12], [-4.42, .20, -5.5], [-3.88, .20, -5.25]], .035)
wing('panel', [[1.63, -.1, 1.7], [3.58, -.20, -.67], [3.01, -.08, -2.1], [3.59, -.35, -3.0], [1.6, -.15, -4.7]], .42)
wing('scorch', [[2.93, .12, -.08], [3.56, .06, -.69], [3.02, .14, -2.07], [3.55, -.08, -3.0], [2.77, .05, -3.57]], .07)
for (const z of [-1.05, -2.55, -3.7]) tube('frame', [2.0, -.05, z], [3.8, -.46, z-.55], .11)
// Twin engines, one crushed and exposing its turbine.
for (const side of [-1, 1]) {
  const x = side * 2.95
  const end = side < 0 ? -6.98 : -6.55
  tube('frame', [x, -.12, -3.8], [x, -.12, end], .79, .89, 12)
  if (side < 0) tube('panel', [x, -.12, -3.75], [x, -.12, -5.93], .92, .99, 12)
  ring('graphite', [x, -.12, end], .76, .13)
  ring('copper', [x, -.12, end-.03], .47, .075)
  for (let i = 0; i < 7; i++) {
    box('graphite', [x + Math.cos(i * 2*Math.PI/7)*.29, -.12 + Math.sin(i*2*Math.PI/7)*.29, end-.02], [.49, .10, .10], [0, 0, i*2*Math.PI/7])
  }
}
// Hull seams, orange rescue markings, bent antenna and scorched impact plate.
for (const side of [-1, 1]) {
  wing('orange', [[side * .63, 1.34, 3.86], [side*.94, 1.19, 3.86], [side*.54, .58, 6.05], [side*.31, .69, 6.05]], .025)
  for (let i = 0; i < 4; i++) box('frame', [side*.78, 1.56, -.2-i*.23], [.32, .08, .11])
}
wing('scorch', [[.17, .61, 6.05], [.62, .53, 6.15], [.48, .24, 6.82], [0, .0, 7.59], [-.28, .26, 6.77]], .065)
wing('ceramic', [[-.54, 1.43, -4.9], [.69, 1.48, -4.6], [.31, 2.08, -3.9], [-.61, 1.66, -4.0]], .12)
tube('frame', [-1.1, 1.07, -5.12], [-1.34, 2.48, -5.95], .10, .065)
tube('frame', [-1.34, 2.48, -5.95], [-.82, 2.70, -6.59], .065, .04)
box('indicator', [-.82, 2.70, -6.59], [.14, .14, .14])
// Fallen airfoil and scattered pieces lead into the buried nose.
for (const [key, p, size, angles] of [
  ['panel', [4.55, .28, -2.9], [1.8, .38, 2.3], [.08, .43, .17]],
  ['orange', [4.75, .48, -3.13], [.32, .08, 1.5], [.08, .43, .17]],
  ['ceramic', [4.08, .21, 2.3], [1.1, .30, .65], [.35, -.31, .2]],
  ['frame', [3.24, .15, 4.23], [.24, .15, 1.55], [0, -.35, 0]],
  ['scorch', [-1.28, .09, 8.15], [.66, .16, 1.03], [0, .4, .08]],
  ['ceramic', [2.0, .14, 7.6], [.74, .18, .89], [.08, .9, .06]],
  ['graphite', [-2.63, .28, 4.3], [.55, .54, .68], [.35, .13, -.31]],
]) box(key, p, size, angles, true)

const wreck = new T.Group()
wreck.name = 'Crashed exploration shuttle'
// The longest dimension is horizontal. Preserve the authored Y-up axis on import.
wreck.userData.rennUpAxis = 'Y'
for (const [key, geometries] of Object.entries(parts)) {
  const merged = mergeGeometries(geometries)
  if (!merged) throw Error(`Unable to merge ${key}`)
  const mesh = new T.Mesh(merged, palette[key])
  mesh.name = key
  wreck.add(mesh)
}
const bounds = new T.Box3().setFromObject(wreck, true)
const size = bounds.getSize(V(0, 0, 0)), center = bounds.getCenter(V(0, 0, 0))
// Bake the final dimensions and ground-level origin into the mesh coordinates.
for (const mesh of wreck.children) {
  mesh.geometry.translate(-center.x, -bounds.min.y, -center.z)
  mesh.geometry.scale(12/size.x, 5/size.y, 18/size.z)
}
const path = 'public/exampleWorlds/self_hunt_rebuild/assets'
await mkdir(path, { recursive: true })
const glb = await new GLTFExporter().parseAsync(wreck, { binary: true })
await writeFile(`${path}/hunt-wreck.glb`, Buffer.from(glb))
console.log('Wreck bounds:', new T.Box3().setFromObject(wreck, true).getSize(V(0, 0, 0)).toArray())
