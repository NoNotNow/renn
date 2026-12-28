// Offline experimental port of the EA/UBC Motion VAE actor and decoder.
// Requires upstream checkpoints and pose0.npy; see the research note for setup.
const fs = require('fs');
const path = require('path');
const directory = process.argv[2];
if (!directory) {
  console.error('Usage: node scripts/evaluate-explorer-motion-vae.cjs CHECKPOINT_DIRECTORY');
  process.exit(1);
}
function load(name) {
  const b = fs.readFileSync(path.join(directory, name + '.safetensors'));
  const end = 8 + Number(b.readBigUInt64LE(0));
  const h = JSON.parse(b.toString('utf8', 8, end)), t = {};
  for (const [k,v] of Object.entries(h)) {
    if (k === '__metadata__') continue;
    if(v.dtype !== 'F32') throw Error(k + ': ' + v.dtype);
    t[k] = new Float32Array(v.data_offsets[1] / 4 - v.data_offsets[0] / 4);
    for(let i=0;i<t[k].length;i++) t[k][i]=b.readFloatLE(end+v.data_offsets[0]+4*i);
  }
  return t;
}
const p=load('posevae_c1_e6_l32'), c=load('con_JoystickEnv-v0');
const cat=(...xs)=>Float32Array.from(xs.flatMap(x=>Array.from(x)));
const elu=x=>x>=0?x:Math.expm1(x);
function linear(x,w,b,act=x=>x) {
  const y=new Float32Array(b.length);
  for(let i=0;i<b.length;i++){let s=b[i];for(let j=0;j<x.length;j++)s+=w[i*x.length+j]*x[j];y[i]=act(s);}
  return y;
}
function action(raw,forward,side) {
  let x=cat(raw,[forward,side]);
  for(const n of [0,2,4,6]) x=linear(x,c['actor.actor.'+n+'.weight'],c['actor.actor.'+n+'.bias'],n===6?Math.tanh:x=>Math.max(0,x));
  return x.map(v=>v*4);
}
function decode(raw,z) {
  let cond=raw.map((v,i)=>(v-p.data_avg[i])/p.data_std[i]);
  let gate=cat(z,cond);
  for(const n of [0,2,4]) gate=linear(gate,p['decoder.gate.'+n+'.weight'],p['decoder.gate.'+n+'.bias'],n===4?x=>x:elu);
  let mx=Math.max(...gate), probs=gate.map(v=>Math.exp(v-mx)), sum=probs.reduce((a,b)=>a+b,0);probs=probs.map(v=>v/sum);
  let layer=cond;
  for(let n=0;n<3;n++) {
    let x=cat(z,layer), size=n===2?267:256, w=p['decoder.w'+n], b=p['decoder.b'+n];
    let y=new Float32Array(size);
    for(let e=0;e<6;e++) for(let i=0;i<size;i++) {
      let v=b[e*size+i];
      for(let j=0;j<x.length;j++)v+=x[j]*w[(e*x.length+j)*size+i];
      y[i]+=probs[e]*v;
    }
    layer=n<2?y.map(elu):y;
  }
  return layer.map((v,i)=>v*p.data_std[i]+p.data_avg[i]);
}
const b=fs.readFileSync(path.join(directory, 'pose0.npy')), off=10+b.readUInt16LE(8);
const initial=Float32Array.from({length:267},(_,i)=>b.readFloatLE(off+4*i));
for(const [label,angle] of [['forward',0],['side+',Math.PI/2],['side-',-Math.PI/2],['back',Math.PI],['stop',0]]) {
  let raw=initial.slice(), facing=0, sumX=0,sumY=0,sumYaw=0, maxAbs=0, finite=true, t0=performance.now();
  for(let t=0;t<90;t++) {
    let speed=label==='stop'?0:.25;
    let a=angle+facing;
    let z=action(raw,speed*Math.cos(a),speed*Math.sin(a));
    raw=decode(raw,z);
    finite=finite&&raw.every(Number.isFinite);
    maxAbs=Math.max(maxAbs,...raw.map(Math.abs));
    if(t>=30) {sumX+=raw[0];sumY+=raw[1];sumYaw+=raw[2];}
    facing=(facing+raw[2])%(2*Math.PI);
  }
  console.log(JSON.stringify({label,finite,meanLocalDelta:[sumX/60,sumY/60],meanYaw:sumYaw/60,maxAbs,ms:Math.round(performance.now()-t0)}));
}
