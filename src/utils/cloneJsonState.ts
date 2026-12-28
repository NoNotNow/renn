/** Copy only values that can be exported as JSON. Reject lossy or unsafe state. */
export function cloneJsonState<T>(value: T): T | null {
  try {
    const encoded = JSON.stringify(value, (key, item: unknown) => {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') throw new Error('Unsafe key')
      if (typeof item === 'function' || typeof item === 'symbol' || typeof item === 'bigint') throw new Error('Unsupported value')
      if (typeof item === 'number' && !Number.isFinite(item)) throw new Error('Non-finite number')
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const prototype = Object.getPrototypeOf(item)
        if (prototype !== Object.prototype && prototype !== null) throw new Error('Unsupported object')
      }
      return item
    })
    return encoded === undefined ? null : JSON.parse(encoded) as T
  } catch {
    return null
  }
}
