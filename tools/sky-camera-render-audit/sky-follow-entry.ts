import {loadExampleWorldFromPublicBase} from '@/utils/loadExampleWorldFromPublicBase'
import {loadWorld} from '@/loader/loadWorld'
import * as THREE from 'three'
import { applyCameraFov } from '@/camera/fov'
import { applyVisualBase } from '@/utils/visualBaseQuaternion'
import { FollowCharacterVisibility } from '@/camera/followCharacterVisibility'
;(window as any).initAudit=async()=>{
 const {world,assets}=await loadExampleWorldFromPublicBase('/renn/','sky_steps')
 const loaded=await loadWorld(world,assets)
 const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true})
 renderer.setSize(640,360)
 renderer.toneMapping=THREE.ACESFilmicToneMapping
 renderer.shadowMap.enabled=true
 renderer.shadowMap.type=THREE.PCFShadowMap
 const visibility=new FollowCharacterVisibility(loaded.scene)
 const runnerPosition=new THREE.Vector3()
 const runner=loaded.entities.find(e=>e.entity.id==='runner')?.mesh
 const camera=new THREE.PerspectiveCamera(50,16/9,0.1,1000)
 applyCameraFov(camera, world.world.fovDegrees)
 const small=document.createElement('canvas'); small.width=64; small.height=36
 const ctx=small.getContext('2d',{willReadFrequently:true})!
 ;(window as any).auditFrame=(f:any,photo:boolean)=>{
   if(runner && f.position) {
     runner.position.set(f.position.x,f.position.y,f.position.z)
     if(f.rotation) {
       runner.quaternion.set(f.rotation.x,f.rotation.y,f.rotation.z,f.rotation.w)
       applyVisualBase(runner.quaternion, runner)
     }
   }
   camera.position.set(f.camera.x,f.camera.y,f.camera.z)
   camera.lookAt(f.target.x,f.target.y,f.target.z)
   runnerPosition.set(f.position.x,f.position.y,f.position.z)
   visibility.update('runner',camera.position,runnerPosition)
   renderer.toneMappingExposure=f.exposure??1
   renderer.render(loaded.scene,camera)
   ctx.drawImage(renderer.domElement,0,0,64,36)
   const d=ctx.getImageData(0,0,64,36).data
   const gray=new Array(64*36)
   for(let i=0;i<gray.length;i++) gray[i]=Math.round(.2126*d[4*i]+.7152*d[4*i+1]+.0722*d[4*i+2])
   return {gray,png:photo?renderer.domElement.toDataURL('image/png'):null}
 }
 ;(window as any).disposeAudit=()=>{visibility.dispose(); renderer.dispose()}
 return {entities:loaded.entities.length,warnings:loaded.warnings}
}
