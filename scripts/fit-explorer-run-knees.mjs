// Fit a periodic knee prior from a CMU AMC file.
// Usage: node scripts/fit-explorer-run-knees.mjs 09_01.amc 10 95 53 141
import { readFileSync } from 'node:fs'

const [path, ...bounds] = process.argv.slice(2)
const [leftStart, leftEnd, rightStart, rightEnd] = bounds.map(Number)
if (!path || bounds.length !== 4 || !bounds.map(Number).every(Number.isFinite) ||
  leftEnd <= leftStart || rightEnd <= rightStart) {
  throw new Error('Provide an AMC file and left/right midstance start/end frames')
}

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

function sample(key, time) {
  const index = Math.floor(time), fraction = time - index
  const a = frames.get(index)?.[key], b = frames.get(index + 1)?.[key]
  if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error('Incomplete AMC cycle')
  return a * (1 - fraction) + b * fraction
}

const count = 128
const values = Array.from({ length: count }, (_, i) => {
  const phase = i / count
  const left = sample('ltibia', leftStart + (leftEnd - leftStart) * phase)
  const right = sample('rtibia', rightStart + (rightEnd - rightStart) * phase)
  return (left + right) * Math.PI / 360
})
const coefficients = [values.reduce((sum, v) => sum + v, 0) / count]
for (let harmonic = 1; harmonic <= 5; harmonic++) {
  coefficients.push(
    2 / count * values.reduce((sum, v, i) => sum + v * Math.cos(2 * Math.PI * harmonic * i / count), 0),
    2 / count * values.reduce((sum, v, i) => sum + v * Math.sin(2 * Math.PI * harmonic * i / count), 0),
  )
}
console.log(JSON.stringify(coefficients.map(value => +value.toFixed(9))))
