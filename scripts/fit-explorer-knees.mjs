// Fit the CMU 07_01 single-axis tibia channels. Usage: node scripts/fit-explorer-knees.mjs /path/to/07_01.amc
import { readFileSync } from 'node:fs'
const path = process.argv[2]
if (!path) throw new Error('Provide CMU 07_01.amc')
const frames = new Map()
let frame
for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
  if (/^\d+$/.test(line.trim())) {
    frame = {}; frames.set(Number(line.trim()), frame)
  } else {
    const match = line.match(/^([lr]tibia)\s+([-+.\deE]+)/)
    if (frame && match) frame[match[1]] = Number(match[2])
  }
}
function sample(key, t) {
  const n = Math.floor(t), w = t - n
  const a = frames.get(n)?.[key], b = frames.get(n+1)?.[key]
  if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error('Incomplete 07_01 motion')
  return a*(1-w) + b*w
}
const count = 128
const values = Array.from({length: count}, (_, i) =>
  (sample('ltibia', 91+130*i/count) + sample('rtibia', 26+130*i/count)) * Math.PI / 360)
const coefficients = [values.reduce((a,b) => a+b, 0)/count]
for (let k=1; k<=5; k++) {
  coefficients.push(2/count * values.reduce((s,v,i) => s+v*Math.cos(2*Math.PI*k*i/count), 0))
  coefficients.push(2/count * values.reduce((s,v,i) => s+v*Math.sin(2*Math.PI*k*i/count), 0))
}
console.log(JSON.stringify(coefficients.map(n => +n.toFixed(9))))
