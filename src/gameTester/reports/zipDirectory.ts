interface ZipEntry {
  size: number
  method: number
  dataStart: number
  compressed: number
}

/** Check the ZIP directory before invoking JSZip so duplicates, unsafe original names,
 * unsupported ZIP64/multidisk archives and excessive declared sizes are rejected up front. */
export function inspectZipDirectory(bytes: Uint8Array, options: {
  maxFiles: number
  maxFileBytes: number
  maxTotalBytes: number
  safePath: (path: string) => boolean
  invalid: (message: string) => never
}): Map<string, ZipEntry> {
  const { maxFiles, maxFileBytes, maxTotalBytes, safePath, invalid } = options
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let eocd = -1
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50 && offset + 22 + view.getUint16(offset + 20, true) === bytes.length) { eocd = offset; break }
  }
  if (eocd < 0) invalid('ZIP directory is missing')
  const count = view.getUint16(eocd + 10, true)
  const centralSize = view.getUint32(eocd + 12, true)
  const centralOffset = view.getUint32(eocd + 16, true)
  if (count > maxFiles || centralOffset + centralSize !== eocd || view.getUint16(eocd + 4, true) !== 0 ||
    view.getUint16(eocd + 6, true) !== 0 || view.getUint16(eocd + 8, true) !== count) invalid('unsupported or oversized ZIP directory')
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  const entries = new Map<string, ZipEntry>()
  const seen = new Set<string>()
  const localRanges: { start: number; end: number }[] = []
  let offset = centralOffset
  let total = 0
  for (let i = 0; i < count; i++) {
    if (offset + 46 > eocd || view.getUint32(offset, true) !== 0x02014b50) invalid('corrupt ZIP directory entry')
    const flags = view.getUint16(offset + 8, true)
    const method = view.getUint16(offset + 10, true)
    const compressed = view.getUint32(offset + 20, true)
    const size = view.getUint32(offset + 24, true)
    const nameLength = view.getUint16(offset + 28, true)
    const extraLength = view.getUint16(offset + 30, true)
    const commentLength = view.getUint16(offset + 32, true)
    const localOffset = view.getUint32(offset + 42, true)
    const next = offset + 46 + nameLength + extraLength + commentLength
    if (next > eocd || flags & 1 || (method !== 0 && method !== 8) || (method === 0 && compressed !== size) || size > maxFileBytes || view.getUint16(offset + 34, true) !== 0) invalid('unsupported ZIP entry or size')
    const path = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength))
    if (!safePath(path) || seen.has(path)) invalid(`unsafe or duplicate ZIP path ${path}`)
    seen.add(path)
    const dir = path.endsWith('/')
    // Reject links/special Unix files and nonempty directories. Local extraction must
    // never materialize them, even though browser ZIP reading has no filesystem target.
    const unixType = (view.getUint32(offset + 38, true) >>> 16) & 0xf000
    if ((unixType !== 0 && unixType !== 0x8000 && !(dir && unixType === 0x4000)) || (dir && size !== 0)) invalid('unsupported ZIP file type')
    if (localOffset + 30 > centralOffset || view.getUint32(localOffset, true) !== 0x04034b50) invalid('bad local ZIP header')
    const localNameLength = view.getUint16(localOffset + 26, true)
    const localExtraLength = view.getUint16(localOffset + 28, true)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    if (dataStart + compressed > centralOffset || view.getUint16(localOffset + 8, true) !== method ||
      (view.getUint16(localOffset + 6, true) & 1) !== 0 || decoder.decode(bytes.subarray(localOffset + 30, localOffset + 30 + localNameLength)) !== path) invalid('local ZIP entry disagrees with directory')
    localRanges.push({ start: localOffset, end: dataStart + compressed })
    total += size
    if (total > maxTotalBytes) invalid('uncompressed report exceeds size limit')
    if (!dir) entries.set(path, { size, method, dataStart, compressed })
    offset = next
  }
  if (offset !== eocd) invalid('ZIP directory length mismatch')
  localRanges.sort((a, b) => a.start - b.start)
  for (let i = 1; i < localRanges.length; i++) if (localRanges[i]!.start < localRanges[i - 1]!.end) invalid('overlapping ZIP entries')
  return entries
}

