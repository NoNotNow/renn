/** Canonical MIME types and their preferred filename extension, followed by accepted aliases. */
const formats = [
  { mime: 'image/png', extensions: ['png'] },
  { mime: 'image/jpeg', extensions: ['jpg', 'jpeg'], aliases: ['image/jpg'] },
  { mime: 'image/gif', extensions: ['gif'] },
  { mime: 'image/webp', extensions: ['webp'] },
  { mime: 'image/bmp', extensions: ['bmp'] },
  { mime: 'model/gltf-binary', extensions: ['glb'], aliases: ['application/octet-stream', 'model/glb'] },
  { mime: 'model/gltf+json', extensions: ['gltf'] },
  { mime: 'audio/mpeg', extensions: ['mp3', 'mpeg'], aliases: ['audio/mp3'] },
  { mime: 'audio/wav', extensions: ['wav'], aliases: ['audio/x-wav', 'audio/wave', 'audio/vnd.wave'] },
  { mime: 'audio/ogg', extensions: ['ogg'] },
  { mime: 'audio/mp4', extensions: ['m4a'], aliases: ['audio/x-m4a', 'audio/m4a'] },
  { mime: 'audio/aac', extensions: ['aac'], aliases: ['audio/x-aac'] },
  { mime: 'audio/flac', extensions: ['flac'], aliases: ['audio/x-flac'] },
  { mime: 'video/mp4', extensions: ['mp4', 'm4v'], aliases: ['video/x-m4v'] },
  { mime: 'video/webm', extensions: ['webm'] },
  { mime: 'video/quicktime', extensions: ['mov', 'qt'] },
  { mime: 'video/ogg', extensions: ['ogv'] },
  { mime: 'video/x-msvideo', extensions: ['avi'], aliases: ['video/avi'] },
  { mime: 'video/x-matroska', extensions: ['mkv'] },
  { mime: 'video/x-ms-wmv', extensions: ['wmv'] },
]

export function assetExtensionForMime(mime: string): string | undefined {
  const base = mime.split(';', 1)[0].trim().toLowerCase()
  return formats.find(format => format.mime === base || format.aliases?.includes(base))?.extensions[0]
}

export function assetMimeForExtension(extension: string): string | undefined {
  return formats.find(format => format.extensions.includes(extension))?.mime
}
