/** The black and white points of the automatic levels (E-77 §1). */

export interface Levels {
  black: number
  white: number
}

/** `null`: the page has no paper or no ink, so it says nothing about the volume. */
export type PageReading = Levels | null | 'failed'

/** Past this the darkest pixels are a picture's, not ink's. */
export const MAX_BLACK = 64
/** With `MAX_BLACK`, keeps the gain under 2. */
export const MIN_WHITE = 192
const CLIP = 0.005
const PAPER_QUANTILE = 0.9
const MIN_PAPER = 160
const SAMPLE_SIDE = 256
const PAGES_READ = 5

/** The current page and the ones the default prefetch already holds. */
export function levelPages(page: number, pageCount: number): number[] {
  return Array.from({ length: PAGES_READ }, (_, i) => page + i).filter((n) => n <= pageCount)
}

function quantile(histogram: Uint32Array, total: number, q: number): number {
  let seen = 0
  return histogram.findIndex((count) => (seen += count) > total * q)
}

/** `pixels` is RGBA, as `getImageData` returns it. */
export function pixelLevels(pixels: Uint8ClampedArray): Levels | null {
  const luma = new Uint32Array(256)
  for (let i = 0; i < pixels.length; i += 4) {
    const [r = 0, g = 0, b = 0] = [pixels[i], pixels[i + 1], pixels[i + 2]]
    const y = (r * 54 + g * 183 + b * 19) >> 8
    luma[y] = (luma[y] ?? 0) + 1
  }
  const total = pixels.length / 4
  if (quantile(luma, total, PAPER_QUANTILE) < MIN_PAPER) return null
  const black = quantile(luma, total, CLIP)
  if (black > MAX_BLACK) return null
  return { black, white: Math.max(MIN_WHITE, quantile(luma, total, 1 - CLIP)) }
}

function upperMedian(values: number[]): number {
  return values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0
}

/** One pair for the whole volume; `null` when there is nothing to fix. */
export function bookLevels(readings: readonly PageReading[]): Levels | null {
  const read = readings.filter((reading) => reading !== null && reading !== 'failed')
  if (read.length === 0) return null
  const black = upperMedian(read.map((levels) => levels.black))
  const white = upperMedian(read.map((levels) => levels.white))
  return black <= 2 && white >= 253 ? null : { black, white }
}

export async function measurePage(url: string): Promise<PageReading> {
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const scale = Math.min(1, SAMPLE_SIDE / Math.max(image.naturalWidth, image.naturalHeight))
    const width = Math.max(1, Math.round(image.naturalWidth * scale))
    const height = Math.max(1, Math.round(image.naturalHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (context === null) return 'failed'
    // Averaging greys out thin ink lines and reads the black point up to 32 too high.
    context.imageSmoothingEnabled = false
    context.drawImage(image, 0, 0, width, height)
    return pixelLevels(context.getImageData(0, 0, width, height).data)
  } catch {
    return 'failed'
  }
}
