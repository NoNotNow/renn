/** Render repeatable review sheets and a short video from the shipped GLB clips.
 * Run: node scripts/render-vehicle-animation-review.mjs
 * Requires Playwright Chromium (npx playwright install chromium).
 */
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const output = path.resolve(process.argv[2] ?? 'test-results/vehicle-animation')
await mkdir(output, { recursive: true })
const server = await createServer({
  configFile: false, optimizeDeps: { noDiscovery: true, include: [] },
  plugins: [{ name: 'review-page', configureServer(server) {
    server.middlewares.use('/review-page', (_req, res) => {
      res.setHeader('Content-Type', 'text/html')
      res.end('<!doctype html><html><body></body></html>')
    })
  } }],
  server: { host: '127.0.0.1', port: 0 }, logLevel: 'error',
})
let browser
try {
  await server.listen()
  const address = server.httpServer.address()
  browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 })
  page.on('console', message => { if (message.type() === 'error') console.error(message.text()) })
  await page.goto(`http://127.0.0.1:${address.port}/review-page`)
  const clips = await page.evaluate(async () => {
    const THREE = await import('/node_modules/three/build/three.module.js')
    const { GLTFLoader } = await import('/node_modules/three/examples/jsm/loaders/GLTFLoader.js')
    const { vehicleMarker, setVehicleDoor, vehicleDoorOpenness, vehicleRootPose } = await import('/src/runtime/vehicleRig.ts')
    const { CharacterAnimation, registerCharacterClips } = await import('/src/runtime/characterAnimation.ts')
    const base = '/exampleWorlds/self_hunt_rebuild/assets/'
    const loader = new GLTFLoader()
    const [explorer, coupe] = await Promise.all(['/global/characters/explorer.glb', base + 'plaza-coupe.glb'].map(url => loader.loadAsync(url)))
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x263442)
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
    renderer.setSize(480, 360)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.4
    document.body.replaceChildren(renderer.domElement)
    scene.add(new THREE.HemisphereLight(0xffefd7, 0x829dc0, 2.3))
    const key = new THREE.DirectionalLight(0xffe6c6, 3.2)
    key.position.set(1, 5, 3)
    scene.add(key)
    const fill = new THREE.DirectionalLight(0xa6ceff, 2)
    fill.position.set(-3, 3, -4)
    scene.add(fill)
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: 0x526372, roughness: 1 }))
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -0.015
    scene.add(ground)
    const grid = new THREE.GridHelper(16, 32, 0x74899a, 0x627586)
    grid.position.y = -0.01
    scene.add(grid)
    // The model's native coordinates have the front at -X and the left side at +Z.
    // Normalize to the same maximum extent as the world entity's modelScale.
    const car = coupe.scene
    car.updateMatrixWorld(true)
    const bounds = new THREE.Box3().setFromObject(car)
    const size = bounds.getSize(new THREE.Vector3())
    const center = bounds.getCenter(new THREE.Vector3())
    const scale = 4.1 / Math.max(size.x, size.y, size.z)
    const carRoot = new THREE.Group()
    carRoot.scale.setScalar(scale)
    car.position.sub(center)
    carRoot.add(car)
    carRoot.position.y = .86 - .07109473744927784
    scene.add(carRoot)
    carRoot.updateMatrixWorld(true)
    const approach = vehicleMarker(car, 'VehicleDoorApproach')
    const seat = vehicleMarker(car, 'VehicleSeatGround')
    if (!approach || !seat) throw new Error('Vehicle markers missing')
    const actor = new THREE.Group()
    const actorModel = explorer.scene
    actorModel.updateMatrixWorld(true)
    const actorBounds = new THREE.Box3().setFromObject(actorModel)
    const actorSize = actorBounds.getSize(new THREE.Vector3())
    const actorScale = 1.85 / Math.max(actorSize.x, actorSize.y, actorSize.z)
    const actorCenter = actorBounds.getCenter(new THREE.Vector3())
    actorModel.position.set(-actorCenter.x * actorScale, -actorBounds.min.y * actorScale - .925, -actorCenter.z * actorScale)
    actorModel.rotation.y = Math.PI
    actorModel.scale.setScalar(actorScale)
    // Center offsets must be expressed in the rotated model frame.
    actorModel.position.x = actorCenter.x * actorScale
    actorModel.position.z = actorCenter.z * actorScale
    actor.add(actorModel)
    scene.add(actor)
    registerCharacterClips(actor, actorModel, explorer.animations)
    const animation = CharacterAnimation.create(actor)
    if (!animation) throw new Error('Character animation unavailable')
    const camera = new THREE.PerspectiveCamera(38, 4 / 3, 0.05, 100)
    const cameraPoses = { side: [-5.5, 1.85, 0], oblique: [-4.6, 2.5, 3.6] }
    function render(name, t, view) {
      const clip = explorer.animations.find(clip => clip.name === name)
      if (!clip || !animation.setVehiclePose(name, t / clip.duration)) throw new Error('Missing clip: ' + name)
      const progress = t / clip.duration
      const pose = vehicleRootPose(approach, seat, 0, name, progress)
      actor.position.copy(pose.position)
      actor.rotation.y = pose.yaw
      setVehicleDoor(car, vehicleDoorOpenness(name, progress))
      const handle = car.getObjectByName('VehicleDoorHandle')
      if (handle) {
        const smooth = (a, b) => THREE.MathUtils.smoothstep(progress, a, b)
        const opening = name === 'EnterVehicle'
          ? smooth(.08, .15) * (1 - smooth(.29, .43))
          : smooth(0, .05) * (1 - smooth(.17, .30))
        const closing = smooth(.75, .84) * (1 - smooth(.95, 1))
        actor.updateWorldMatrix(true, true)
        handle.updateWorldMatrix(true, false)
        animation.reachVehicleHandle(handle.getWorldPosition(new THREE.Vector3()), Math.max(opening, closing))
      }
      camera.position.set(...cameraPoses[view])
      camera.lookAt(-.55, 1.02, .10)
      renderer.render(scene, camera)
      return renderer.domElement.toDataURL('image/png')
    }
    window.vehicleReview = { render, renderer, clips: explorer.animations.map(({ name, duration }) => ({ name, duration })) }
    return window.vehicleReview.clips
  })
  console.log('Clips:', clips)
  for (const name of ['EnterVehicle', 'ExitVehicle']) {
    const clip = clips.find(item => item.name === name)
    if (!clip) throw new Error('Missing clip ' + name)
    for (const view of ['side', 'oblique']) {
      const frames = []
      for (let i = 0; i < 12; i++) {
        const time = clip.duration * i / 11
        const url = await page.evaluate(({ name, time, view }) => window.vehicleReview.render(name, time, view), { name, time, view })
        frames.push(url)
      }
      const sheet = await page.evaluate(async ({ frames, name, view, duration }) => {
        const canvas = document.createElement('canvas')
        canvas.width = 4 * 480
        canvas.height = 3 * 384 + 38
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#17232e'; ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.fillStyle = '#fff'; ctx.font = 'bold 22px sans-serif'; ctx.fillText(name + ' · ' + view, 14, 27)
        for (let i = 0; i < frames.length; i++) {
          const img = new Image(); img.src = frames[i]; await img.decode()
          const x = (i % 4) * 480, y = 38 + Math.floor(i / 4) * 384
          ctx.drawImage(img, x, y)
          ctx.fillStyle = '#fff'; ctx.font = '16px monospace'
          ctx.fillText((duration * i / 11).toFixed(2) + ' s', x + 12, y + 378)
        }
        return canvas.toDataURL('image/png')
      }, { frames, name, view, duration: clip.duration })
      await writeFile(path.join(output, name + '-' + view + '.png'), Buffer.from(sheet.split(',')[1], 'base64'))
    }
  }
  const video = await page.evaluate(async clips => {
    const canvas = window.vehicleReview.renderer.domElement
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm;codecs=vp9', videoBitsPerSecond: 4_000_000 })
    const chunks = []
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
    const finished = new Promise(resolve => { recorder.onstop = resolve })
    recorder.start()
    for (const name of ['EnterVehicle', 'ExitVehicle']) {
      const duration = clips.find(clip => clip.name === name).duration
      const start = performance.now()
      await new Promise(resolve => {
        function frame() {
          const t = Math.min(duration, (performance.now() - start) / 1000)
          window.vehicleReview.render(name, t, 'oblique')
          if (t < duration) requestAnimationFrame(frame)
          else resolve()
        }
        requestAnimationFrame(frame)
      })
    }
    recorder.stop()
    await finished
    const blob = new Blob(chunks, { type: 'video/webm' })
    return await new Promise(resolve => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.readAsDataURL(blob)
    })
  }, clips)
  await writeFile(path.join(output, 'vehicle-animation.webm'), Buffer.from(video.split(',')[1], 'base64'))
  console.log('Review artifacts:', output)
} finally {
  await browser?.close()
  await server.close()
}
