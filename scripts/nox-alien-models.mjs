/** Sculpted Nox Hollow exhibits and their low-cost, ground-level foot colliders. */
const box=(id,position,size)=>({id,position,size})
const walkerFeet=[]
for(const side of [-1,1]) for(const [i,z] of [-7.30328937,-1.75328937,3.79671063].entries()){
  const x=-485+side*(i===1?8.75:8.25)
  walkerFeet.push(box('walker-'+side+'-'+i,[x,.355+.45,-299+z],[2.04,.9,1.66]))
}
export const noxAlienModels={
  'nox-walker':{
    id:'nox-walker',position:[-485,.355+8.035,-299],size:19.679684,
    proxies:walkerFeet,
  },
  'nox-humanoid':{
    id:'nox-humanoid',position:[-436,10.5,-298],size:20,
    proxies:[
      box('humanoid-left',[-437.694,1.347,-297.650],[1.57,1.69,3.35]),
      box('humanoid-right',[-434.306,1.347,-297.650],[1.57,1.69,3.35]),
    ],
  },
  'nox-spore':{
    id:'nox-spore',position:[-485,8.315,-252],size:12.97,proxies:[],
  },
}
