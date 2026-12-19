import { describe, expect, it } from 'vitest'

import { bookLevels, levelPages, pixelLevels, type Levels, type PageReading } from './pageLevels'

/** Grey pixels: `[value, count]` runs. */
function grey(...runs: [value: number, count: number][]): Uint8ClampedArray {
  const values = runs.flatMap(([value, count]) => Array.from({ length: count }, () => value))
  return new Uint8ClampedArray(values.flatMap((v) => [v, v, v, 255]))
}

describe('the levels one page reads (E-77 §1.2, §1.3)', () => {
  it('reads the ink and the paper of a faded page', () => {
    expect(pixelLevels(grey([32, 100], [224, 900]))).toEqual({ black: 32, white: 224 })
  })

  it('ignores the outer 0.5 % at each end, and no more', () => {
    expect(pixelLevels(grey([0, 4], [32, 100], [224, 892], [255, 4]))).toEqual({
      black: 32,
      white: 224,
    })
    expect(pixelLevels(grey([0, 6], [32, 100], [224, 888], [255, 6]))).toEqual({
      black: 0,
      white: 255,
    })
  })

  it('still ignores ink that is exactly 0.5 % of the page', () => {
    expect(pixelLevels(grey([0, 5], [32, 100], [224, 895]))).toEqual({ black: 32, white: 224 })
  })

  it('weighs the channels as luma, not as an average', () => {
    const green = [0, 255, 0, 255]
    const white = [255, 255, 255, 255]
    const blue = [0, 0, 255, 255]
    const page = (ink: number[]): Uint8ClampedArray =>
      new Uint8ClampedArray([
        ...Array.from({ length: 10 }, () => ink).flat(),
        ...Array.from({ length: 90 }, () => white).flat(),
      ])
    expect(pixelLevels(page(blue))).toEqual({ black: 18, white: 255 })
    expect(pixelLevels(page(green))).toBeNull()
  })

  it.each([
    ['all black', grey([0, 1000])],
    ['a dark gradient, 16 to 64', grey(...Array.from({ length: 49 }, (_, i): [number, number] => [16 + i, 20]))],
    ['a white balloon on black', grey([0, 920], [255, 80])],
  ])('leaves out a page with no paper: %s', (_name, pixels) => {
    expect(pixelLevels(pixels)).toBeNull()
  })

  it('leaves out a page with no ink: all white', () => {
    expect(pixelLevels(grey([255, 1000]))).toBeNull()
  })

  it('takes paper from 160 up', () => {
    expect(pixelLevels(grey([20, 500], [159, 500]))).toBeNull()
    expect(pixelLevels(grey([20, 500], [160, 500]))).toEqual({ black: 20, white: 192 })
  })

  it('takes ink up to 64, so the gain stays under 2', () => {
    expect(pixelLevels(grey([65, 100], [224, 900]))).toBeNull()
    const steepest = pixelLevels(grey([64, 100], [170, 900]))
    expect(steepest).toEqual({ black: 64, white: 192 })
    expect(255 / ((steepest?.white ?? 0) - (steepest?.black ?? 0))).toBeLessThan(2)
  })
})

describe('one value for the volume (E-77 §1.2)', () => {
  const at = (black: number, white = 230): Levels => ({ black, white })

  it('is the median of the pages that could be read', () => {
    expect(bookLevels([at(40), at(10), at(20)])).toEqual(at(20))
    expect(bookLevels([null, at(40), 'failed', at(10), at(20)])).toEqual(at(20))
  })

  it('takes the larger of the middle two when the count is even', () => {
    expect(bookLevels([at(10, 210), at(40, 250), at(20, 220), at(30, 240)])).toEqual(at(30, 240))
  })

  it('counts the pages that need nothing, so one faded page does not drag the volume', () => {
    expect(bookLevels([at(0, 255), at(0, 255), at(40, 210)])).toBeNull()
  })

  it('is nothing to fix at black 2 and white 253, and something just past either', () => {
    expect(bookLevels([at(2, 253)])).toBeNull()
    expect(bookLevels([at(3, 253)])).toEqual(at(3, 253))
    expect(bookLevels([at(2, 252)])).toEqual(at(2, 252))
  })

  it('is nothing when no page could be read', () => {
    const none: PageReading[] = [null, null, 'failed']
    expect(bookLevels(none)).toBeNull()
  })
})

describe('the pages the volume is judged by', () => {
  it('is the current page and the four after it, cut at the end of the volume', () => {
    expect(levelPages(3, 100)).toEqual([3, 4, 5, 6, 7])
    expect(levelPages(98, 100)).toEqual([98, 99, 100])
    expect(levelPages(100, 100)).toEqual([100])
  })
})
