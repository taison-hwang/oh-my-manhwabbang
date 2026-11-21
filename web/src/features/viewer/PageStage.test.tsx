import '@testing-library/jest-dom/vitest'

import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { PageInfo } from '../../api/types'
import type { DisplayMode } from '../../store/viewer'
import { PageStage } from './PageStage'

/**
 * modern-web-guidance performance/optimize-image-priority: the page the reader
 * is looking at is the viewer's LCP image and is fetched at high priority —
 * at most the one or two on the stage, never the frames kept around it.
 */

const PAGE_COUNT = 20

function portraitPages(): PageInfo[] {
  return Array.from({ length: PAGE_COUNT }, (_, i) => ({
    n: i + 1,
    name: `${String(i + 1).padStart(3, '0')}.jpg`,
    ext: '.jpg',
    size: 1000,
    w: 800,
    h: 1200,
  }))
}

function renderStage(mode: DisplayMode, page: number) {
  return render(
    <PageStage
      bookId="aaaaaaaaaaaaaaaa"
      cv="1"
      pages={portraitPages()}
      page={page}
      pageCount={PAGE_COUNT}
      mode={mode}
      fit="contain"
      dir="ltr"
      measured={new Map()}
      onPageLoaded={vi.fn()}
      onPageFailed={vi.fn()}
      onScrollToPage={vi.fn()}
    />,
  )
}

function priorities(container: HTMLElement): Record<string, string | null> {
  const out: Record<string, string | null> = {}
  for (const img of container.querySelectorAll('img[data-role="page"]')) {
    out[img.getAttribute('data-page') ?? '?'] = img.getAttribute('fetchpriority')
  }
  return out
}

describe('page image fetch priority', () => {
  it('marks the single page on the stage high', () => {
    const { container } = renderStage('single', 5)
    expect(priorities(container)).toEqual({ '5': 'high' })
  })

  it('marks both pages of a spread high', () => {
    const { container } = renderStage('spread', 5)
    expect(priorities(container)).toEqual({ '5': 'high', '6': 'high' })
  })

  it('in 세로 marks only the current page high, not the rest of the window', () => {
    const { container } = renderStage('vertical', 5)
    const got = priorities(container)
    expect(Object.keys(got).length).toBeGreaterThan(1)
    expect(got['5']).toBe('high')
    for (const [page, value] of Object.entries(got)) {
      if (page !== '5') expect(value, `page ${page}`).toBeNull()
    }
  })

  it('renders the attribute without a React DOM warning', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    renderStage('spread', 5)
    expect(errors).not.toHaveBeenCalled()
  })
})
