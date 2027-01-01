const root=process.cwd(),fs=require('node:fs'),path=require('node:path')
const esbuild=require(root+'/node_modules/esbuild')
const {chromium}=require(root+'/node_modules/playwright')
const [tracePath,out]=process.argv.slice(2)
if(!tracePath||!out) throw Error('usage: node sky-follow-audit.cjs trace.json output-directory')
;(async()=>{
 const input=JSON.parse(fs.readFileSync(tracePath,'utf8'))
 const groups=Array.isArray(input)?{route:input}:input
 fs.mkdirSync(out,{recursive:true})
 const bundle=await esbuild.build({entryPoints:[path.join(__dirname,'sky-follow-entry.ts')],bundle:true,write:false,platform:'browser',format:'iife',tsconfig:root+'/tsconfig.json',nodePaths:[root+'/node_modules'],define:{'import.meta.env':'{"BASE_URL":"/renn/","PROD":true}','__BUILD_SHA__':'"qa"'}})
 const browser=await chromium.launch({headless:true,args:['--enable-webgl','--use-gl=angle','--use-angle=swiftshader']})
 try{
  const page=await browser.newPage()
  page.on('pageerror',e=>console.error('pageerror',e))
  page.on('console',m=>{if(m.type()==='error') console.error('browser',m.text())})
  await page.route('http://sky-steps.test/**',async route=>{
   const u=new URL(route.request().url()), prefix='/renn/exampleWorlds/sky_steps/'
   if(u.pathname.endsWith('/asset-hashes.json')) return route.fulfill({contentType:'application/json',body:'{}'})
   if(u.pathname==='/favicon.ico') return route.fulfill({status:204,body:''})
   if(u.pathname==='/') return route.fulfill({contentType:'text/html',body:'<html><body></body></html>'})
   let file
   if(u.pathname.startsWith(prefix)) file=path.join(root,'public/exampleWorlds/sky_steps',decodeURIComponent(u.pathname.slice(prefix.length)))
   else if(u.pathname.startsWith('/renn/global/')) file=path.join(root,'public',decodeURIComponent(u.pathname.slice('/renn/'.length)))
   if(!file||!fs.existsSync(file)) return route.fulfill({status:404,body:'missing'})
   const ext=path.extname(file)
   return route.fulfill({contentType:({'.json':'application/json','.png':'image/png','.glb':'model/gltf-binary','.jpg':'image/jpeg'})[ext]||'application/octet-stream',body:fs.readFileSync(file)})
  })
  await page.goto('http://sky-steps.test/')
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  console.log('scene',JSON.stringify(await page.evaluate(()=>window.initAudit())))
  for(const [name,frames] of Object.entries(groups)){
   if(!Array.isArray(frames)) continue
   const dir=path.join(out,name);fs.mkdirSync(dir,{recursive:true})
   let prev=null,prevDiff=null,rows=[]
   const stride=Number(process.env.RENDER_STRIDE||4), photoEvery=Number(process.env.PHOTO_EVERY||24)
   const indices=frames.map((_,i)=>i).filter(i=>i%stride===0||i===frames.length-1)
   for(let n=0;n<indices.length;n++){
    const i=indices[n],f=frames[i],photo=i%photoEvery===0||i===frames.length-1
    const {gray,png}=await page.evaluate(([f,p])=>window.auditFrame(f,p),[f,photo])
    if(png) fs.writeFileSync(path.join(dir,String(i).padStart(5,'0')+'.png'),Buffer.from(png.split(',')[1],'base64'))
    const diff=prev?gray.map((v,j)=>v-prev[j]):null
    const mad=diff?diff.reduce((a,v)=>a+Math.abs(v),0)/diff.length:0
    const accel=diff&&prevDiff?diff.reduce((a,v,j)=>a+Math.abs(v-prevDiff[j]),0)/diff.length:0
    const norm=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)
    const camStep=i?norm(f.camera,frames[i-1].camera):0
    const camAccel=i>1?Math.hypot(...['x','y','z'].map(k=>f.camera[k]-2*frames[i-1].camera[k]+frames[i-2].camera[k])):0
    const brightness=gray.reduce((a,v)=>a+v,0)/gray.length
    const aba=diff&&prevDiff?diff.reduce((a,v,j)=>a+(v*prevDiff[j]<0?Math.min(Math.abs(v),Math.abs(prevDiff[j])):0),0)/diff.length:0
    rows.push({index:i,frame:f.frame,mad,accel,aba,brightness,camStep,camAccel})
    prev=gray;prevDiff=diff
   }
   fs.writeFileSync(path.join(dir,'metrics.json'),JSON.stringify(rows,null,2))
   console.log(name,frames.length,'frames')
  }
  await page.evaluate(()=>window.disposeAudit?.())
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
