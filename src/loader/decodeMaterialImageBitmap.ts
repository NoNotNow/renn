/**
 * ImageBitmap uploads ignore Texture.flipY. Decode in the orientation used
 * by Three.js's default image textures so both loading paths match TextureLoader.
 */
export function decodeMaterialImageBitmap(blob: Blob): Promise<ImageBitmap> {
  return createImageBitmap(blob, { colorSpaceConversion: 'none', imageOrientation: 'flipY' })
}
