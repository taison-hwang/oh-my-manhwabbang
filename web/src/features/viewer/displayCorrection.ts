import { create } from 'zustand'

import { pageUrl } from '../../api/urls'
import { MAX_BLACK, MIN_WHITE, bookLevels, levelPages, measurePage, type Levels } from './pageLevels'

/**
 * Display correction (E-77): brightness, contrast and automatic levels drawn over
 * the page by the browser. The server's bytes are never touched, and the setting
 * stays in this browser, per volume.
 */
export interface Correction {
  /** Percent, `MIN_PERCENT`..`MAX_PERCENT`. */
  brightness: number
  contrast: number
  levels: Levels | null
}

export const MIN_PERCENT = 50
export const MAX_PERCENT = 150
export const NEUTRAL: Correction = { brightness: 100, contrast: 100, levels: null }

export const DISPLAY_STORAGE_KEY = 'shelf.display'
export const MAX_DISPLAY_BOOKS = 500

/** The stage sets it and every page image reads it, so a change re-renders no page. */
export const PAGE_FILTER_VAR = '--page-filter'

export function isCorrected(c: Correction): boolean {
  return c.brightness !== 100 || c.contrast !== 100 || c.levels !== null
}

export function displayFilter({ brightness, contrast, levels }: Correction): string {
  const steps: string[] = []
  if (levels !== null) {
    // (in - black) / (white - black), split over the two functions CSS has.
    const gain = 255 / (levels.white - levels.black)
    const c = 1 + (2 * levels.black * gain) / 255
    steps.push(`brightness(${(gain / c).toFixed(4)})`, `contrast(${c.toFixed(4)})`)
  }
  if (brightness !== 100) steps.push(`brightness(${String(brightness / 100)})`)
  if (contrast !== 100) steps.push(`contrast(${String(contrast / 100)})`)
  return steps.length === 0 ? 'none' : steps.join(' ')
}

// ---------------------------------------------------------------------------
// Storage: the volumes corrected, the one changed last at the end
// ---------------------------------------------------------------------------

interface Entry extends Correction {
  id: string
}

function within(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && value >= min && value <= max
}

function parseLevels(raw: unknown): Levels | null | undefined {
  if (raw === null) return null
  if (typeof raw !== 'object') return undefined
  const { black, white } = raw as Record<string, unknown>
  return within(black, 0, MAX_BLACK) && within(white, MIN_WHITE, 255) ? { black, white } : undefined
}

function parseEntry(raw: unknown): Entry | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { id, brightness, contrast, levels: rawLevels } = raw as Record<string, unknown>
  const levels = parseLevels(rawLevels)
  if (
    typeof id !== 'string' ||
    !within(brightness, MIN_PERCENT, MAX_PERCENT) ||
    !within(contrast, MIN_PERCENT, MAX_PERCENT) ||
    levels === undefined
  ) {
    return null
  }
  return { id, brightness, contrast, levels }
}

function readEntries(): Entry[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(DISPLAY_STORAGE_KEY) ?? '[]')
    return Array.isArray(raw) ? raw.map(parseEntry).filter((entry) => entry !== null) : []
  } catch {
    return []
  }
}

function save(id: string, correction: Correction): void {
  const entries = readEntries().filter((entry) => entry.id !== id)
  if (isCorrected(correction)) entries.push({ id, ...correction })
  try {
    if (entries.length === 0) localStorage.removeItem(DISPLAY_STORAGE_KEY)
    else localStorage.setItem(DISPLAY_STORAGE_KEY, JSON.stringify(entries.slice(-MAX_DISPLAY_BOOKS)))
  } catch {
    // Private mode or a full quota: the setting lasts as long as the volume is open.
  }
}

// ---------------------------------------------------------------------------
// The open volume
// ---------------------------------------------------------------------------

/** What the last press of 자동 레벨 or 초기화 has to say. */
type Notice = 'measuring' | 'nothing' | 'failed' | 'reset'

export interface DisplayState {
  bookId: string
  correction: Correction
  /** 원본 보기. Never stored. */
  peek: boolean
  notice: Notice | null
  open: (bookId: string) => void
  adjust: (change: Partial<Correction>) => void
  fixLevels: (cv: string | null, page: number, pageCount: number) => Promise<void>
  togglePeek: () => void
  reset: () => void
}

/** Bumped by whatever makes a reading still under way unwanted. */
let reading = 0

export const useDisplayStore = create<DisplayState>()((set, get) => ({
  bookId: '',
  correction: NEUTRAL,
  peek: false,
  notice: null,

  open: (bookId) => {
    reading++
    const entry = readEntries().find(({ id }) => id === bookId)
    const correction =
      entry === undefined
        ? NEUTRAL
        : { brightness: entry.brightness, contrast: entry.contrast, levels: entry.levels }
    set({ bookId, correction, peek: false, notice: null })
  },

  adjust: (change) => {
    const correction = { ...get().correction, ...change }
    set({ correction, peek: false, notice: null })
    save(get().bookId, correction)
  },

  fixLevels: async (cv, page, pageCount) => {
    const mine = ++reading
    const { bookId } = get()
    set({ notice: 'measuring' })
    const readings = await Promise.all(
      levelPages(page, pageCount).map((n) => measurePage(pageUrl(bookId, n, { v: cv }))),
    )
    if (mine !== reading) return
    const levels = bookLevels(readings)
    if (levels !== null) get().adjust({ levels })
    else set({ notice: readings.every((r) => r === 'failed') ? 'failed' : 'nothing' })
  },

  togglePeek: () => {
    if (isCorrected(get().correction)) set((s) => ({ peek: !s.peek, notice: null }))
  },

  reset: () => {
    reading++
    set({ correction: NEUTRAL, peek: false, notice: 'reset' })
    save(get().bookId, NEUTRAL)
  },
}))

export function selectPageFilter(s: DisplayState): string {
  return s.peek ? 'none' : displayFilter(s.correction)
}

const NOTICES: Record<Notice, string> = {
  measuring: '자동 레벨을 계산하고 있습니다',
  nothing: '자동 레벨로 고칠 것이 없습니다',
  failed: '페이지를 읽지 못해 자동 레벨을 계산하지 못했습니다',
  reset: '표시 보정을 껐습니다',
}

/** The one line the panel shows and the viewer's live region reads out. */
export function selectDisplayStatus(s: DisplayState): string | null {
  if (s.notice !== null) return NOTICES[s.notice]
  if (!isCorrected(s.correction)) return null
  if (s.peek) return '원본을 보고 있습니다'
  return s.correction.levels === null ? '표시 보정 적용 중' : '표시 보정 적용 중 · 자동 레벨 포함'
}
