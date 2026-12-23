// Run with node scripts/bench-stage-wasm.mjs
// Compare batched dot products (signed forward speed, src/utils/vec3.ts).
// Tiny embedded Wasm module uses f64 loads and arithmetic. No compiler required.
import { performance } from 'node:perf_hooks'

const leb = n => { const b = []; do { let v = n & 127; n >>>= 7; b.push(v | (n ? 128 : 0)) } while (n); return b }
const str = s => [...leb(s.length), ...Buffer.from(s)]
const section = (id, bytes) => [id, ...leb(bytes.length), ...bytes]
const get = n => [0x20, n]
const constant = n => [0x41, ...leb(n)]
// kernel(input byte offset, output byte offset, count), local 3 = index
const address = (stride, offset = 0) => [
  ...get(0), ...get(3), ...constant(stride), 0x6c, 0x6a,
  ...(offset ? [...constant(offset), 0x6a] : []),
]
const load = offset => [...address(48, offset), 0x2b, 3, 0]
const body = [
  1, 1, 0x7f, // one i32 local
  0x02, 0x40, 0x03, 0x40, // block, loop
  ...get(3), ...get(2), 0x4f, 0x0d, 1, // exit if index >= count
  ...get(1), ...get(3), ...constant(8), 0x6c, 0x6a,
  ...load(0), ...load(24), 0xa2,
  ...load(8), ...load(32), 0xa2, 0xa0,
  ...load(16), ...load(40), 0xa2, 0xa0,
  0x39, 3, 0, // f64.store
  ...get(3), ...constant(1), 0x6a, 0x21, 3,
  0x0c, 0, 0x0b, 0x0b, 0x0b,
]
const bytes = Uint8Array.from([
  0, 97, 115, 109, 1, 0, 0, 0,
  ...section(1, [1, 0x60, 3, 0x7f, 0x7f, 0x7f, 0]),
  ...section(3, [1, 0]),
  ...section(5, [1, 0, 1]),
  ...section(7, [2, ...str('memory'), 2, 0, ...str('kernel'), 0, 0]),
  ...section(10, [1, ...leb(body.length), ...body]),
])
const compileStart = performance.now()
const { instance } = await WebAssembly.instantiate(bytes)
const compileMs = performance.now() - compileStart
const { memory, kernel } = instance.exports

function jsKernel(input, output, n) {
  for (let i = 0; i < n; i++) {
    const j = i * 6
    output[i] = input[j] * input[j + 3] + input[j + 1] * input[j + 4] + input[j + 2] * input[j + 5]
  }
}
function measure(fn, repetitions) {
  for (let i = 0; i < Math.min(repetitions, 1000); i++) fn()
  const samples = []
  for (let s = 0; s < 5; s++) {
    const start = performance.now()
    for (let i = 0; i < repetitions; i++) fn()
    samples.push((performance.now() - start) * 1000 / repetitions)
  }
  return samples.sort((a, b) => a - b)[2].toFixed(3)
}
console.log('Wasm instantiate ms:', compileMs.toFixed(3))
console.log('Median microseconds per batch across 5 samples')
const rows = []
for (const n of [1, 16, 256, 4096, 65536]) {
  const size = n * 7 * 8
  if (memory.buffer.byteLength < size) memory.grow(Math.ceil((size - memory.buffer.byteLength) / 65536))
  const input = Float64Array.from({ length: n * 6 }, (_, i) => Math.sin(i * 0.13))
  const expected = new Float64Array(n)
  const wasmInput = new Float64Array(memory.buffer, 0, n * 6)
  const wasmOutput = new Float64Array(memory.buffer, n * 48, n)
  wasmInput.set(input)
  jsKernel(input, expected, n)
  kernel(0, n * 48, n)
  for (let i = 0; i < n; i++) {
    if (Math.abs(expected[i] - wasmOutput[i]) > 1e-12 || !Number.isFinite(wasmOutput[i])) {
      throw new Error('Mismatch at ' + i)
    }
  }
  const reps = Math.max(20, Math.min(100000, Math.floor(2000000 / n)))
  const copied = new Float64Array(n)
  rows.push({
    n, reps,
    js: measure(() => jsKernel(input, expected, n), reps),
    wasm: measure(() => kernel(0, n * 48, n), reps),
    copy: measure(() => { wasmInput.set(input); copied.set(wasmOutput) }, reps),
    wasmWithCopy: measure(() => { wasmInput.set(input); kernel(0, n * 48, n); copied.set(wasmOutput) }, reps),
  })
}
console.table(rows)
