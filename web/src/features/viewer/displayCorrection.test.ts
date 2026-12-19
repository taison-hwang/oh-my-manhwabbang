import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DISPLAY_STORAGE_KEY,
  MAX_DISPLAY_BOOKS,
  NEUTRAL,
  displayFilter,
  isCorrected,
  useDisplayStore,
} from './displayCorrection'
import { measurePage, type PageReading } from './pageLevels'

vi.mock(import('./pageLevels'), async (original) => ({
  ...(await original()),
  measurePage: vi.fn(),
}))
const measure = vi.mocked(measurePage)

const store = () => useDisplayStore.getState()
const stored = (): unknown => JSON.parse(localStorage.getItem(DISPLAY_STORAGE_KEY) ?? 'null')
const faded = { black: 32, white: 224 }

beforeEach(() => {
  localStorage.clear()
  measure.mockReset()
  store().open('a')
})

/** What CSS `brightness()`/`contrast()` do to one channel, clamped after each step. */
function render(filter: string, value: number): number {
  let x = value / 255
  for (const [, name, amount] of filter.matchAll(/(brightness|contrast)\(([\d.]+)\)/g)) {
    const k = Number(amount)
    x = name === 'brightness' ? x * k : (x - 0.5) * k + 0.5
    x = Math.min(1, Math.max(0, x))
  }
  return x * 255
}

describe('the filter', () => {
  it('is none while nothing is corrected', () => {
    expect(displayFilter(NEUTRAL)).toBe('none')
  })

  it('stretches the ink to black and the paper to white', () => {
    const filter = displayFilter({ ...NEUTRAL, levels: faded })
    expect(render(filter, 32)).toBeCloseTo(0, 0)
    expect(render(filter, 128)).toBeCloseTo(127.5, 0)
    expect(render(filter, 224)).toBeCloseTo(255, 0)
  })

  it('applies the levels first, then the brightness, then the contrast', () => {
    const filter = displayFilter({ brightness: 120, contrast: 130, levels: faded })
    expect(filter).toMatch(/^brightness\(\S+\) contrast\(\S+\) brightness\(1\.2\) contrast\(1\.3\)$/)
    expect(displayFilter({ ...NEUTRAL, brightness: 50 })).toBe('brightness(0.5)')
    expect(displayFilter({ ...NEUTRAL, contrast: 150 })).toBe('contrast(1.5)')
  })
})

describe('the setting belongs to one volume, in this browser', () => {
  it('starts off, and is off again for another volume', () => {
    expect(isCorrected(store().correction)).toBe(false)
    store().adjust({ brightness: 120 })
    store().open('b')
    expect(store().correction).toEqual(NEUTRAL)
    store().open('a')
    expect(store().correction).toEqual({ ...NEUTRAL, brightness: 120 })
  })

  it('reset turns it off and removes the stored entry, leaving the others', () => {
    store().adjust({ brightness: 120 })
    store().open('b')
    store().adjust({ contrast: 80 })
    store().reset()
    expect(store().correction).toEqual(NEUTRAL)
    expect(stored()).toEqual([{ id: 'a', brightness: 120, contrast: 100, levels: null }])
    store().open('a')
    store().reset()
    expect(localStorage.getItem(DISPLAY_STORAGE_KEY)).toBeNull()
  })

  it('keeps no entry for a volume brought back to neutral by hand', () => {
    store().adjust({ brightness: 120 })
    store().adjust({ brightness: 100 })
    expect(localStorage.getItem(DISPLAY_STORAGE_KEY)).toBeNull()
  })

  it('drops the volume changed longest ago past 500', () => {
    for (let i = 0; i < MAX_DISPLAY_BOOKS; i++) {
      store().open(`v${String(i)}`)
      store().adjust({ brightness: 120 })
    }
    store().open('v0')
    store().adjust({ brightness: 130 })
    store().open('one-more')
    store().adjust({ brightness: 120 })
    expect(stored()).toHaveLength(500)
    store().open('v0')
    expect(store().correction.brightness).toBe(130)
    store().open('v1')
    expect(store().correction).toEqual(NEUTRAL)
  })
})

describe('what is stored is not trusted', () => {
  it.each(['{', 'null', '7', '{"a":1}', '[null,3,"x",[]]'])('opens over %s', (raw) => {
    localStorage.setItem(DISPLAY_STORAGE_KEY, raw)
    store().open('a')
    expect(store().correction).toEqual(NEUTRAL)
  })

  const good = { id: 'a', brightness: 120, contrast: 100, levels: null }
  it.each([
    ['brightness out of range', { ...good, brightness: 151 }],
    ['brightness not a number', { ...good, brightness: '120' }],
    ['contrast out of range', { ...good, contrast: 49 }],
    ['contrast missing', { id: 'a', brightness: 120, levels: null }],
    ['levels missing', { id: 'a', brightness: 120, contrast: 100 }],
    ['black past 64', { ...good, levels: { black: 65, white: 224 } }],
    ['black below 0', { ...good, levels: { black: -1, white: 224 } }],
    ['white under 192', { ...good, levels: { black: 10, white: 191 } }],
    ['white past 255', { ...good, levels: { black: 10, white: 256 } }],
  ])('drops an entry with %s and keeps the rest', (_name, bad) => {
    localStorage.setItem(DISPLAY_STORAGE_KEY, JSON.stringify([bad, { ...good, id: 'b' }]))
    store().open('a')
    expect(store().correction).toEqual(NEUTRAL)
    store().open('b')
    expect(store().correction.brightness).toBe(120)
  })

  it('takes the ends of every range', () => {
    const edge = { brightness: 50, contrast: 150, levels: { black: 64, white: 192 } }
    localStorage.setItem(DISPLAY_STORAGE_KEY, JSON.stringify([{ id: 'a', ...edge }]))
    store().open('a')
    expect(store().correction).toEqual(edge)
  })

  it('still corrects when storage refuses to be read or written', () => {
    const refuse = () => {
      throw new DOMException('denied', 'SecurityError')
    }
    const spies = (['getItem', 'setItem', 'removeItem'] as const).map((name) =>
      vi.spyOn(Storage.prototype, name).mockImplementation(refuse),
    )
    try {
      store().open('a')
      store().adjust({ brightness: 120 })
      expect(store().correction.brightness).toBe(120)
      store().reset()
      expect(store().correction).toEqual(NEUTRAL)
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
  })
})

describe('원본 보기', () => {
  it('does nothing while nothing is corrected', () => {
    store().togglePeek()
    expect(store().peek).toBe(false)
  })

  it('is let go by an adjustment, a reset and another volume, and is not stored', () => {
    store().adjust({ brightness: 120 })
    store().togglePeek()
    expect(store().peek).toBe(true)
    store().adjust({ brightness: 125 })
    expect(store().peek).toBe(false)
    store().togglePeek()
    store().open('a')
    expect(store().peek).toBe(false)
    expect(store().correction.brightness).toBe(125)
    store().togglePeek()
    store().reset()
    expect(store().peek).toBe(false)
  })
})

describe('자동 레벨', () => {
  it('fixes the median of the current page and the next four, keeping the rest', async () => {
    store().adjust({ brightness: 120 })
    measure.mockResolvedValue(faded)
    await store().fixLevels('cv1', 3, 100)
    expect(measure.mock.calls.map(([url]) => url)).toEqual(
      [3, 4, 5, 6, 7].map((n) => `/api/books/a/pages/${String(n)}?v=cv1`),
    )
    expect(store().correction).toEqual({ brightness: 120, contrast: 100, levels: faded })
    store().open('a')
    expect(store().correction.levels).toEqual(faded)
  })

  it('changes nothing and says so when no page gives it anything to fix', async () => {
    store().adjust({ brightness: 120 })
    measure.mockResolvedValue(null)
    await store().fixLevels(null, 1, 10)
    expect(store().notice).toBe('nothing')
    expect(store().correction).toEqual({ ...NEUTRAL, brightness: 120 })
  })

  it('tells pages that did not load from pages with nothing to fix', async () => {
    measure.mockResolvedValue('failed')
    await store().fixLevels(null, 1, 10)
    expect(store().notice).toBe('failed')
  })

  it.each([
    ['a reset', () => { store().reset() }],
    ['another volume', () => { store().open('b') }],
  ])('a reading that lands after %s is dropped', async (_name, interrupt) => {
    const answers: ((reading: PageReading) => void)[] = []
    measure.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    const pending = store().fixLevels(null, 1, 10)
    expect(store().notice).toBe('measuring')
    interrupt()
    for (const answer of answers) answer(faded)
    await pending
    expect(store().correction).toEqual(NEUTRAL)
    expect(localStorage.getItem(DISPLAY_STORAGE_KEY)).toBeNull()
  })
})
