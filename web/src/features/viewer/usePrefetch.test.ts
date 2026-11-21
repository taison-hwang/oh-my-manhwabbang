import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { usePrefetch } from './usePrefetch'

/**
 * modern-web-guidance performance/optimize-image-priority: warming the pages
 * ahead must not compete with the page on the stage, so every prefetch image
 * asks for low priority.
 */
describe('usePrefetch fetch priority', () => {
  it('requests every prefetched page at low priority', () => {
    const made: HTMLImageElement[] = []
    renderHook(() => {
      usePrefetch({
        bookId: 'aaaaaaaaaaaaaaaa',
        cv: '1',
        page: 5,
        pageCount: 20,
        shownCount: 1,
        count: 4,
        createImage: () => {
          const image = document.createElement('img')
          made.push(image)
          return image
        },
      })
    })
    expect(made).toHaveLength(5)
    for (const image of made) expect(image.fetchPriority).toBe('low')
  })
})
