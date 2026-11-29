import '@testing-library/jest-dom/vitest'

/**
 * The query-layer policies of WP-06 acceptance 4, tested against MSW:
 * 1 s scan polling that stops at idle, `202` → `Retry-After` retries capped at 10,
 * `409 stale_version` → invalidate the book and retry once, `401` → the auth status
 * flips, and a 1 s-debounced, idempotent progress write.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, renderHook, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { listSeries } from './client'
import { isApiError, isAuthError } from './errors'
import {
  authStatus,
  BOOK_COVER_CV,
  BOOK_CV,
  BOOK_ID,
  bookDetail,
  bookPrefs,
  bookSummary,
  brokenBookSummary,
  cacheUsage,
  continueResponse,
  COVER_CV,
  errorEnvelope,
  ORIGIN,
  progress,
  progressExport,
  rootEntry,
  rootsResponse,
  scanLogResponse,
  scanStatusIdle,
  scanStatusRunning,
  SERIES_ID,
  seriesDetail,
  seriesListResponse,
  seriesSummary,
  settings,
} from './fixtures'
import {
  NOTIFICATIONS_POLL_MS,
  MAX_IMAGE_ATTEMPTS,
  queryKeys,
  SCAN_POLL_MS,
  resetSessionWatchForTests,
  useAuthStatus,
  SESSION_CHECK_FIRST_MS,
  SESSION_CHECK_MAX_MS,
  useSessionView,
  useBook,
  useBookCoverImage,
  useCacheUsage,
  useCancelScan,
  useContinue,
  useCoverImage,
  useCreateRoot,
  useDeleteProgress,
  useDeleteRoot,
  useExportProgress,
  useImportProgress,
  usePageThumbImage,
  usePurgeCache,
  useRescanSeries,
  useResetBookCover,
  useRoots,
  useSaveProgress,
  SAVE_PROGRESS_MUTATION_KEY,
  useScanLog,
  useScanStatus,
  useSeries,
  useSeriesList,
  useSeriesListInfinite,
  useScanCompletionRefresh,
  useSetBookCover,
  useSetPrefs,
  useSetSeriesDirection,
  useSettings,
  useStartScan,
} from './queries'
import { useSettingsWriter } from './settingsWriter'
import type { ScanStatus, SeriesDetail, SettingsUpdate } from './types'
import { bookCoverUrl, resetBasePath } from './urls'
import { createCoverMock, failUnhandled, type CoverMock } from '../test/msw'
import { NotificationBell } from '../features/signups/NotificationBell'

const server = setupServer()

beforeAll(() => {
  server.listen({ onUnhandledRequest: failUnhandled })
})
afterEach(() => {
  server.resetHandlers()
  resetBasePath()
})
afterAll(() => {
  server.close()
})

function makeClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
}

function makeWrapper(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }
}

// ---------------------------------------------------------------------------
// Query keys
// ---------------------------------------------------------------------------

describe('query keys (impl-plan §5.3)', () => {
  it('are exported arrays with a stable prefix per resource', () => {
    expect(queryKeys.roots).toEqual(['roots'])
    expect(queryKeys.series.detail(SERIES_ID)).toEqual(['series', 'detail', SERIES_ID])
    expect(queryKeys.series.list({ sort: 'name' })).toEqual(['series', 'list', { sort: 'name' }])
    expect(queryKeys.books.detail(BOOK_ID)).toEqual(['books', 'detail', BOOK_ID])
    expect(queryKeys.scan.status).toEqual(['scan', 'status'])
    expect(queryKeys.image.cover(SERIES_ID, 400, COVER_CV)).toEqual([
      'image',
      'cover',
      SERIES_ID,
      400,
      COVER_CV,
    ])
  })
})

// ---------------------------------------------------------------------------
// useSeriesList
// ---------------------------------------------------------------------------

describe('useSeriesList', () => {
  it('forwards its params to the request and returns the page', async () => {
    let seenQuery = ''
    server.use(
      http.get(`${ORIGIN}/api/series`, ({ request }) => {
        seenQuery = new URL(request.url).search
        return HttpResponse.json(seriesListResponse)
      }),
    )
    const client = makeClient()
    const { result } = renderHook(
      () => useSeriesList({ root: ['mangga'], progress: 'reading', sort: 'recent' }),
      { wrapper: makeWrapper(client) },
    )

    await waitFor(() => {
      expect(result.current.data).toBeDefined()
    })
    expect(result.current.data?.total).toBe(10)
    const params = new URLSearchParams(seenQuery)
    expect(params.getAll('root')).toEqual(['mangga'])
    expect(params.get('progress')).toBe('reading')
    expect(params.get('sort')).toBe('recent')
  })
})

describe('useSeriesListInfinite (FR-LIB-007)', () => {
  it('pages by offset until total is reached', async () => {
    server.use(
      http.get(`${ORIGIN}/api/series`, ({ request }) => {
        const offset = Number(new URL(request.url).searchParams.get('offset') ?? '0')
        return HttpResponse.json({
          items: offset === 0 ? [seriesSummary] : [{ ...seriesSummary, id: 'secondpage22222' }],
          total: 2,
          offset,
          limit: 1,
        })
      }),
    )
    const client = makeClient()
    const { result } = renderHook(() => useSeriesListInfinite({ limit: 1 }), {
      wrapper: makeWrapper(client),
    })

    await waitFor(() => {
      expect(result.current.data?.pages).toHaveLength(1)
    })
    expect(result.current.hasNextPage).toBe(true)

    await result.current.fetchNextPage()

    await waitFor(() => {
      expect(result.current.data?.pages).toHaveLength(2)
    })
    expect(result.current.data?.pages[1]?.offset).toBe(1)
    expect(result.current.hasNextPage).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Read hooks
// ---------------------------------------------------------------------------

describe('read hooks resolve their endpoint', () => {
  it('useRoots / useSeries / useBook / useContinue / useSettings / useCacheUsage / useScanLog', async () => {
    server.use(
      http.get(`${ORIGIN}/api/roots`, () => HttpResponse.json(rootsResponse)),
      http.get(`${ORIGIN}/api/series/${SERIES_ID}`, () => HttpResponse.json(seriesDetail)),
      http.get(`${ORIGIN}/api/books/${BOOK_ID}`, () => HttpResponse.json(bookDetail)),
      http.get(`${ORIGIN}/api/continue`, () => HttpResponse.json(continueResponse)),
      http.get(`${ORIGIN}/api/settings`, () => HttpResponse.json(settings)),
      http.get(`${ORIGIN}/api/cache/usage`, () => HttpResponse.json(cacheUsage)),
      http.get(`${ORIGIN}/api/scan/log`, () => HttpResponse.json(scanLogResponse)),
    )
    const client = makeClient()
    const { result } = renderHook(
      () => ({
        roots: useRoots(),
        series: useSeries(SERIES_ID),
        book: useBook(BOOK_ID),
        continueReading: useContinue(20),
        settings: useSettings(),
        cache: useCacheUsage(),
        log: useScanLog({ limit: 200 }),
      }),
      { wrapper: makeWrapper(client) },
    )

    await waitFor(() => {
      expect(result.current.log.data).toBeDefined()
    })
    expect(result.current.roots.data?.items).toHaveLength(1)
    expect(result.current.series.data?.books).toHaveLength(2)
    expect(result.current.book.data?.pages).toHaveLength(3)
    expect(result.current.continueReading.data?.items[0]?.series_id).toBe(SERIES_ID)
    expect(result.current.settings.data?.library_view).toBe('grid')
    expect(result.current.cache.data?.total_bytes).toBe(285_000_000)
    expect(result.current.log.data?.items[0]?.level).toBe('warn')
  })

  it('does not fetch while disabled', async () => {
    let requests = 0
    server.use(
      http.get(`${ORIGIN}/api/roots`, () => {
        requests += 1
        return HttpResponse.json(rootsResponse)
      }),
    )
    const client = makeClient()
    renderHook(() => useRoots({ enabled: false }), { wrapper: makeWrapper(client) })
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(requests).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// Scan polling (C-11 / FR-IDX-004)
// ---------------------------------------------------------------------------

describe('useScanStatus polling', () => {
  it(`polls every ${String(SCAN_POLL_MS)} ms while state !== "idle" and stops once idle`, async () => {
    let requests = 0
    server.use(
      http.get(`${ORIGIN}/api/scan/status`, () => {
        requests += 1
        return HttpResponse.json(requests < 3 ? scanStatusRunning : scanStatusIdle)
      }),
    )
    const client = makeClient()
    const { result } = renderHook(() => useScanStatus(), { wrapper: makeWrapper(client) })

    await waitFor(
      () => {
        expect(result.current.data?.state).toBe('idle')
      },
      { timeout: 5_000 },
    )
    // Two running answers, then idle: the interval fired, so it polled.
    expect(requests).toBe(3)

    const settled = requests
    await new Promise((resolve) => setTimeout(resolve, SCAN_POLL_MS * 2))
    expect(requests).toBe(settled)
  }, 12_000)
})

// ---------------------------------------------------------------------------
// Refreshing the library when a run ends (FR-IDX-004)
// ---------------------------------------------------------------------------

/**
 * The gap this closes: **nothing** watched the `non-idle → idle` edge.
 *
 * `useStartScan` invalidates `['scan','status']`, which only re-arms the poll;
 * the poll writes the status into the cache and stops. Every other cache entry
 * a scan can change — the series lists, the root rows' counts and
 * `last_scan_*`, 이어보기, and the scan log — kept whatever it held *before* the
 * run. The log is the sharpest case: `useScanLog` has no `refetchInterval` and
 * its key is `['scan','log',params]`, which `['scan','status']` does not match,
 * so the panel the user opens to watch the scan never moved at all.
 *
 * Two properties are asserted, and the second is the one a naive
 * `state === 'idle'` check gets wrong: it must fire **once per completed run**,
 * and it must **not** fire on mount against a server that was already idle —
 * which is every cold start.
 */
describe('useScanCompletionRefresh (FR-IDX-004)', () => {
  /** Serves `GET /api/scan/status` from a script; later calls repeat the last. */
  function serveScanStatus(pages: ScanStatus[]): void {
    let calls = 0
    server.use(
      http.get(`${ORIGIN}/api/scan/status`, () => {
        const body = pages[Math.min(calls, pages.length - 1)] ?? scanStatusIdle
        calls += 1
        return HttpResponse.json(body)
      }),
    )
  }

  /**
   * The query keys `invalidateQueries` was called with, as JSON, in order.
   *
   * Structurally typed rather than `ReturnType<typeof vi.spyOn>`: the spy's own
   * type is generic over `InvalidateQueryFilters` and does not unify with the
   * bare `MockInstance` that expression produces.
   */
  function invalidatedKeys(spy: { mock: { calls: readonly unknown[][] } }): string[] {
    return spy.mock.calls.map((call) => {
      const filters: unknown = call[0]
      const key: unknown =
        typeof filters === 'object' && filters !== null
          ? (filters as { queryKey?: unknown }).queryKey
          : undefined
      return JSON.stringify(key)
    })
  }

  function mount(client: QueryClient) {
    return renderHook(
      () => {
        const status = useScanStatus()
        useScanCompletionRefresh(status.data)
        return status
      },
      { wrapper: makeWrapper(client) },
    )
  }

  it('invalidates the series, roots, continue and log caches exactly once per run', async () => {
    serveScanStatus([
      scanStatusRunning,
      scanStatusRunning,
      scanStatusIdle,
      // A **fourth**, *different* idle page, and it is load-bearing. TanStack
      // Query's structural sharing hands back the previous object when the
      // payload is deeply equal, so re-fetching a byte-identical idle status
      // does not change the reference and the effect never re-runs — which
      // means "fires once" would be proved by React, not by the hook, and a
      // mutant that never advances its remembered state survives. Measured:
      // with `previous.current = before ?? status.state` this test passed.
      // One changed field forces the second observation the guard must absorb.
      { ...scanStatusIdle, elapsed_ms: 33_000 },
    ])
    const client = makeClient()
    const spy = vi.spyOn(client, 'invalidateQueries')
    const { result } = mount(client)

    await waitFor(
      () => {
        expect(result.current.data?.state).toBe('idle')
      },
      { timeout: 6_000 },
    )
    await waitFor(() => {
      expect(invalidatedKeys(spy)).toHaveLength(4)
    })

    // The four caches a scan can change, and no others. `settings` is absent
    // because a scan writes none of it, and `image` because a regenerated cover
    // arrives as a new `cover_cv` inside the series payload — which is already
    // being refetched — so its key turns over on its own.
    expect(invalidatedKeys(spy)).toEqual([
      JSON.stringify(queryKeys.series.all),
      JSON.stringify(queryKeys.roots),
      JSON.stringify(queryKeys.continueReading.all),
      JSON.stringify(queryKeys.scan.logs),
    ])
    // `['scan','status']` is not one of them: invalidating it would restart the
    // poll it was just switched off by.
    expect(invalidatedKeys(spy)).not.toContain(JSON.stringify(queryKeys.scan.status))
    // And the log prefix is the one that actually matches a `useScanLog` key.
    expect(queryKeys.scan.log({ limit: 200 }).slice(0, 2)).toEqual([...queryKeys.scan.logs])

    // Once, not once per observation: the status is read again and answers a
    // *different* idle payload, so the effect really does re-run — and the
    // guard absorbs it.
    await client.refetchQueries({ queryKey: queryKeys.scan.status })
    await waitFor(() => {
      expect(result.current.data?.elapsed_ms).toBe(33_000)
    })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(invalidatedKeys(spy)).toHaveLength(4)
    spy.mockRestore()
  }, 15_000)

  it('does not fire on mount when the server was already idle', async () => {
    // The case that makes "previously observed" a *three*-valued question. A
    // hook that only tested `state === 'idle'` would refetch the whole library
    // on every page load, and would look correct in a test that only ever
    // started from a running server.
    serveScanStatus([scanStatusIdle])
    const client = makeClient()
    const spy = vi.spyOn(client, 'invalidateQueries')
    const { result } = mount(client)

    await waitFor(() => {
      expect(result.current.data?.state).toBe('idle')
    })
    await new Promise((resolve) => setTimeout(resolve, SCAN_POLL_MS + 100))
    expect(invalidatedKeys(spy)).toEqual([])
    spy.mockRestore()
  }, 10_000)

  it('does not fire while the run is still going', async () => {
    // The pages **differ**, for the same structural-sharing reason as above: a
    // run that reports byte-identical progress twice hands the effect the same
    // object and never re-runs it, so this would pass against a hook with no
    // `state` test in it at all. Measured: deleting the `state !== 'idle'`
    // guard left the single-page version of this test green.
    serveScanStatus([
      scanStatusRunning,
      { ...scanStatusRunning, done: 72, elapsed_ms: 21_000 },
    ])
    const client = makeClient()
    const spy = vi.spyOn(client, 'invalidateQueries')
    const { result } = mount(client)

    await waitFor(() => {
      expect(result.current.data?.state).toBe('indexing')
    })
    // Poll on, and land on the second page: the run has moved and not finished.
    await waitFor(
      () => {
        expect(result.current.data?.done).toBe(72)
      },
      { timeout: 4_000 },
    )
    await new Promise((resolve) => setTimeout(resolve, SCAN_POLL_MS))
    expect(result.current.data?.state).toBe('indexing')
    expect(invalidatedKeys(spy)).toEqual([])
    spy.mockRestore()
  }, 15_000)
})

// ---------------------------------------------------------------------------
// 202 covers and thumbnails (impl-plan §4 rule 3)
// ---------------------------------------------------------------------------

describe('queued images', () => {
  it('reports "queued" on 202 and becomes "ready" after the retry', async () => {
    let requests = 0
    server.use(
      http.get(`${ORIGIN}/api/series/${SERIES_ID}/cover`, () => {
        requests += 1
        return requests < 3
          ? new HttpResponse(null, { status: 202, headers: { 'Retry-After': '0' } })
          : new HttpResponse('jpegbytes', { headers: { 'Content-Type': 'image/jpeg' } })
      }),
    )
    const client = makeClient()
    const seen: string[] = []
    const { result } = renderHook(
      () => {
        const state = useCoverImage(SERIES_ID, { w: 400, v: COVER_CV })
        seen.push(state.status)
        return state
      },
      { wrapper: makeWrapper(client) },
    )

    await waitFor(() => {
      expect(result.current.status).toBe('ready')
    })
    // The queued state is observable — it is what drives the skeleton, not an error.
    expect(seen).toContain('queued')
    expect(seen.indexOf('queued')).toBeLessThan(seen.lastIndexOf('ready'))
    expect(result.current.url).toBe(
      `/api/series/${SERIES_ID}/cover?w=400&v=${COVER_CV}`,
    )
    expect(requests).toBe(3)
  })

  it(`gives up after ${String(MAX_IMAGE_ATTEMPTS)} attempts and falls back to the placeholder`, async () => {
    let requests = 0
    server.use(
      http.get(`${ORIGIN}/api/series/${SERIES_ID}/cover`, () => {
        requests += 1
        return new HttpResponse(null, { status: 202, headers: { 'Retry-After': '0' } })
      }),
    )
    const client = makeClient()
    const { result } = renderHook(
      () => useCoverImage(SERIES_ID, { w: 240, v: COVER_CV }),
      { wrapper: makeWrapper(client) },
    )

    await waitFor(
      () => {
        expect(result.current.status).toBe('unavailable')
      },
      { timeout: 5_000 },
    )
    expect(requests).toBe(MAX_IMAGE_ATTEMPTS)
    // A 202 is not a contract error, so nothing is surfaced to the UI as one.
    expect(result.current.error).toBeNull()
  })

  it('surfaces 404 as unavailable without retrying (a series with no cover)', async () => {
    let requests = 0
    server.use(
      http.get(`${ORIGIN}/api/series/${SERIES_ID}/cover`, () => {
        requests += 1
        return HttpResponse.json(errorEnvelope('not_found', 'no cover'), { status: 404 })
      }),
    )
    const client = makeClient()
    const { result } = renderHook(
      () => useCoverImage(SERIES_ID, { w: 120, v: null }),
      { wrapper: makeWrapper(client) },
    )

    await waitFor(() => {
      expect(result.current.status).toBe('unavailable')
    })
    expect(requests).toBe(1)
    expect(result.current.error?.code).toBe('not_found')
  })
})

// ---------------------------------------------------------------------------
// 409 stale_version
// ---------------------------------------------------------------------------

describe('stale_version handling', () => {
  it('invalidates the book query and retries exactly once', async () => {
    let requests = 0
    server.use(
      http.get(`${ORIGIN}/api/books/${BOOK_ID}/thumbs/7`, () => {
        requests += 1
        return HttpResponse.json(
          errorEnvelope('stale_version', 'content version changed', { cv: 'freshcv123456789' }),
          { status: 409 },
        )
      }),
    )
    const client = makeClient()
    client.setQueryData(queryKeys.books.detail(BOOK_ID), bookDetail)

    const { result } = renderHook(
      () => usePageThumbImage(BOOK_ID, 7, { w: 120, v: BOOK_CV }),
      { wrapper: makeWrapper(client) },
    )

    await waitFor(
      () => {
        expect(result.current.status).toBe('unavailable')
      },
      { timeout: 5_000 },
    )
    expect(requests).toBe(2)
    expect(result.current.error?.code).toBe('stale_version')
    expect(result.current.error?.staleVersion).toBe('freshcv123456789')
    expect(client.getQueryState(queryKeys.books.detail(BOOK_ID))?.isInvalidated).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 401 → login screen
// ---------------------------------------------------------------------------

describe('unauthorized handling', () => {
  it('re-reads the auth status after any 401, so the shell can show the login screen', async () => {
    let statusRequests = 0
    server.use(
      http.get(`${ORIGIN}/api/auth/status`, () => {
        statusRequests += 1
        return HttpResponse.json(
          statusRequests === 1 ? { auth_required: true, authenticated: true } : authStatus,
        )
      }),
      http.get(`${ORIGIN}/api/series`, () =>
        HttpResponse.json(errorEnvelope('unauthorized', 'session expired'), { status: 401 }),
      ),
    )
    const client = makeClient()
    const { result } = renderHook(() => useAuthStatus(), { wrapper: makeWrapper(client) })

    await waitFor(() => {
      expect(result.current.data?.authenticated).toBe(true)
    })

    // Any other request expiring the session must flip the shell.
    await listSeries().catch(() => undefined)

    await waitFor(() => {
      expect(result.current.data?.authenticated).toBe(false)
    })
    expect(result.current.data?.auth_required).toBe(true)
    expect(statusRequests).toBe(2)
  })
})

// ---------------------------------------------------------------------------
// Progress (FR-STT-001, FR-VWR-009)
// ---------------------------------------------------------------------------

describe('useSaveProgress', () => {
  it('debounces a burst of page turns into one idempotent write', async () => {
    const bodies: unknown[] = []
    server.use(
      http.put(`${ORIGIN}/api/books/${BOOK_ID}/progress`, async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ ...progress, last_page: 45 })
      }),
    )
    const client = makeClient()
    client.setQueryData(queryKeys.books.detail(BOOK_ID), bookDetail)
    const { result } = renderHook(() => useSaveProgress(BOOK_ID, { debounceMs: 20 }), {
      wrapper: makeWrapper(client),
    })

    result.current.save(43)
    result.current.save(44)
    result.current.save(45)

    await waitFor(() => {
      expect(bodies).toHaveLength(1)
    })
    expect(bodies[0]).toEqual({ page: 45 })

    // The book already in cache is patched, so the viewer sees its own write.
    await waitFor(() => {
      expect(
        client.getQueryData<typeof bookDetail>(queryKeys.books.detail(BOOK_ID))?.progress
          ?.last_page,
      ).toBe(45)
    })
  })

  it('flush() writes immediately — for unmount and visibilitychange', async () => {
    const bodies: unknown[] = []
    server.use(
      http.put(`${ORIGIN}/api/books/${BOOK_ID}/progress`, async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json(progress)
      }),
    )
    const client = makeClient()
    const { result } = renderHook(
      () => useSaveProgress(BOOK_ID, { debounceMs: 60_000 }),
      { wrapper: makeWrapper(client) },
    )

    result.current.save(187, true)
    result.current.flush()

    await waitFor(() => {
      expect(bodies).toHaveLength(1)
    })
    expect(bodies[0]).toEqual({ page: 187, completed: true })

    // Nothing is pending any more, so a second flush is a no-op.
    result.current.flush()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(bodies).toHaveLength(1)
  })

  it('marks the write in flight with SAVE_PROGRESS_MUTATION_KEY, and only it', async () => {
    let answer: () => void = () => undefined
    server.use(
      http.put(`${ORIGIN}/api/books/${BOOK_ID}/progress`, async () => {
        await new Promise<void>((resolve) => (answer = resolve))
        return HttpResponse.json(progress)
      }),
    )
    const client = makeClient()
    void client.getMutationCache().build(client, { mutationFn: () => new Promise<void>(() => undefined) }).execute(undefined)
    const { result } = renderHook(() => useSaveProgress(BOOK_ID, { debounceMs: 60_000 }), {
      wrapper: makeWrapper(client),
    })
    result.current.save(9)
    result.current.flush()
    await waitFor(() => {
      expect(client.isMutating({ mutationKey: SAVE_PROGRESS_MUTATION_KEY })).toBe(1)
    })
    expect(client.isMutating(), 'the unkeyed one is counted only without the key').toBe(2)
    answer()
    await waitFor(() => {
      expect(client.isMutating({ mutationKey: SAVE_PROGRESS_MUTATION_KEY })).toBe(0)
    })
  })

  it('lands a pending write on the book it was made for when bid changes (FR-VWR-010)', async () => {
    // "다음 권" only changes the :bid route param, so React Router v7 keeps the viewer
    // mounted. A debounced page from book A must never be written to book B.
    const NEXT_BOOK_ID = 'zzq81kdmp3v7hs2e'
    const writes: { bid: string; body: unknown }[] = []
    server.use(
      http.put(`${ORIGIN}/api/books/:bid/progress`, async ({ params, request }) => {
        writes.push({ bid: String(params.bid), body: await request.json() })
        return HttpResponse.json({ ...progress, book_id: String(params.bid), last_page: 500 })
      }),
    )
    const client = makeClient()
    const { result, rerender } = renderHook(
      ({ bid }: { bid: string }) => useSaveProgress(bid, { debounceMs: 60_000 }),
      { wrapper: makeWrapper(client), initialProps: { bid: BOOK_ID } },
    )

    result.current.save(500)
    rerender({ bid: NEXT_BOOK_ID })

    await waitFor(() => {
      expect(writes).toHaveLength(1)
    })
    expect(writes[0]).toEqual({ bid: BOOK_ID, body: { page: 500 } })

    // The next book's own write goes to the next book, and only there.
    result.current.save(1)
    result.current.flush()

    await waitFor(() => {
      expect(writes).toHaveLength(2)
    })
    expect(writes[1]).toEqual({ bid: NEXT_BOOK_ID, body: { page: 1 } })
    expect(client.getQueryData(queryKeys.books.detail(BOOK_ID))).toBeUndefined()
  })

  it('patches the cache of the book the write was addressed to', async () => {
    const OTHER_BOOK_ID = 'kk40wr9tzc1lb6xd'
    server.use(
      http.put(`${ORIGIN}/api/books/:bid/progress`, ({ params }) =>
        HttpResponse.json({ ...progress, book_id: String(params.bid), last_page: 77 }),
      ),
    )
    const client = makeClient()
    client.setQueryData(queryKeys.books.detail(BOOK_ID), bookDetail)
    client.setQueryData(queryKeys.books.detail(OTHER_BOOK_ID), {
      ...bookDetail,
      id: OTHER_BOOK_ID,
    })
    const { result, rerender } = renderHook(
      ({ bid }: { bid: string }) => useSaveProgress(bid, { debounceMs: 60_000 }),
      { wrapper: makeWrapper(client), initialProps: { bid: BOOK_ID } },
    )

    result.current.save(77)
    rerender({ bid: OTHER_BOOK_ID })

    await waitFor(() => {
      expect(
        client.getQueryData<typeof bookDetail>(queryKeys.books.detail(BOOK_ID))?.progress
          ?.last_page,
      ).toBe(77)
    })
    expect(
      client.getQueryData<typeof bookDetail>(queryKeys.books.detail(OTHER_BOOK_ID))?.progress
        ?.last_page,
    ).toBe(bookDetail.progress?.last_page)
  })

  it('refuses a 0 or negative page — there is no page 0', () => {
    const client = makeClient()
    const { result } = renderHook(() => useSaveProgress(BOOK_ID, { debounceMs: 5 }), {
      wrapper: makeWrapper(client),
    })
    expect(() => {
      result.current.save(0)
    }).toThrow(RangeError)
  })
})

// ---------------------------------------------------------------------------
// Mutations that must re-arm other queries
// ---------------------------------------------------------------------------

describe('mutations invalidate what they change', () => {
  it('rescanning a series re-arms the scan status poll', async () => {
    server.use(
      http.post(`${ORIGIN}/api/series/${SERIES_ID}/rescan`, () =>
        HttpResponse.json({ run_id: 'run-9' }, { status: 202 }),
      ),
    )
    const client = makeClient()
    client.setQueryData(queryKeys.scan.status, scanStatusIdle)
    const { result } = renderHook(() => useRescanSeries(), { wrapper: makeWrapper(client) })

    result.current.mutate(SERIES_ID)

    await waitFor(() => {
      expect(result.current.data?.run_id).toBe('run-9')
    })
    expect(client.getQueryState(queryKeys.scan.status)?.isInvalidated).toBe(true)
  })

  it('starting and cancelling a scan both re-arm the status poll', async () => {
    server.use(
      http.post(`${ORIGIN}/api/scan`, () => HttpResponse.json({ run_id: 'run-3' }, { status: 202 })),
      http.post(`${ORIGIN}/api/scan/cancel`, () => new HttpResponse(null, { status: 204 })),
    )
    const client = makeClient()
    client.setQueryData(queryKeys.scan.status, scanStatusIdle)
    const { result } = renderHook(
      () => ({ start: useStartScan(), cancel: useCancelScan() }),
      { wrapper: makeWrapper(client) },
    )

    result.current.start.mutate({ full: true })
    await waitFor(() => {
      expect(result.current.start.data?.run_id).toBe('run-3')
    })
    expect(client.getQueryState(queryKeys.scan.status)?.isInvalidated).toBe(true)

    client.setQueryData(queryKeys.scan.status, scanStatusRunning)
    result.current.cancel.mutate()
    await waitFor(() => {
      expect(result.current.cancel.isSuccess).toBe(true)
    })
    expect(client.getQueryState(queryKeys.scan.status)?.isInvalidated).toBe(true)
  })

  it('saving settings shows the change at once, then replaces the cache with the server answer', async () => {
    // The ordering rules are `settingsWriter.test.tsx`'s; this is the wire.
    server.use(
      http.put(`${ORIGIN}/api/settings`, async ({ request }) =>
        HttpResponse.json({ ...settings, ...((await request.json()) as SettingsUpdate), prefetch: 11 }),
      ),
    )
    const client = makeClient()
    client.setQueryData(queryKeys.settings, settings)
    const { result } = renderHook(() => useSettingsWriter(), { wrapper: makeWrapper(client) })

    act(() => {
      result.current({ theme: 'dark' })
    })
    expect(client.getQueryData<typeof settings>(queryKeys.settings)?.theme).toBe('dark')

    await waitFor(() => {
      expect(client.getQueryData<typeof settings>(queryKeys.settings)?.prefetch).toBe(11)
    })
    expect(client.getQueryData<typeof settings>(queryKeys.settings)?.theme).toBe('dark')
  })

  it('setting per-book prefs patches both the prefs key and the book detail (FR-VWR-002)', async () => {
    const updated = { ...bookPrefs, reading_direction: 'ltr' as const }
    server.use(
      http.put(`${ORIGIN}/api/books/${BOOK_ID}/prefs`, () => HttpResponse.json(updated)),
    )
    const client = makeClient()
    client.setQueryData(queryKeys.books.detail(BOOK_ID), bookDetail)
    const { result } = renderHook(() => useSetPrefs(BOOK_ID), { wrapper: makeWrapper(client) })

    result.current.mutate({ reading_direction: 'ltr' })

    await waitFor(() => {
      expect(client.getQueryData<typeof bookPrefs>(queryKeys.books.prefs(BOOK_ID))).toEqual(updated)
    })
    expect(
      client.getQueryData<typeof bookDetail>(queryKeys.books.detail(BOOK_ID))?.prefs
        .reading_direction,
    ).toBe('ltr')
  })

  it('marking a book unread invalidates the book, its series and 이어보기 (FR-VWR-012)', async () => {
    server.use(
      http.delete(
        `${ORIGIN}/api/books/${BOOK_ID}/progress`,
        () => new HttpResponse(null, { status: 204 }),
      ),
    )
    const client = makeClient()
    client.setQueryData(queryKeys.books.detail(BOOK_ID), bookDetail)
    client.setQueryData(queryKeys.series.detail(SERIES_ID), seriesDetail)
    client.setQueryData(queryKeys.continueReading.list(20), continueResponse)
    const { result } = renderHook(() => useDeleteProgress(), { wrapper: makeWrapper(client) })

    result.current.mutate(BOOK_ID)

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true)
    })
    expect(client.getQueryState(queryKeys.books.detail(BOOK_ID))?.isInvalidated).toBe(true)
    expect(client.getQueryState(queryKeys.series.detail(SERIES_ID))?.isInvalidated).toBe(true)
    expect(client.getQueryState(queryKeys.continueReading.list(20))?.isInvalidated).toBe(true)
  })

  it('purging the cache invalidates cache usage and every image', async () => {
    server.use(
      http.delete(`${ORIGIN}/api/cache`, () =>
        HttpResponse.json({ deleted_files: 10, freed_bytes: 1_024 }),
      ),
    )
    const client = makeClient()
    client.setQueryData(queryKeys.cache.usage, { total_bytes: 1 })
    client.setQueryData(queryKeys.image.cover(SERIES_ID, 400, COVER_CV), '/x')
    const { result } = renderHook(() => usePurgeCache(), { wrapper: makeWrapper(client) })

    result.current.mutate('all')

    await waitFor(() => {
      expect(result.current.data?.deleted_files).toBe(10)
    })
    expect(client.getQueryState(queryKeys.cache.usage)?.isInvalidated).toBe(true)
    expect(
      client.getQueryState(queryKeys.image.cover(SERIES_ID, 400, COVER_CV))?.isInvalidated,
    ).toBe(true)
  })

  /**
   * Amendment A-11 (ruling E-26). Both verbs change two server-side facts, so
   * both invalidate two queries:
   *
   *  * `roots` — the list itself. R2 makes `POST` produce a `pending` row and R1
   *    makes `DELETE` drop the row immediately, so in both cases the correct
   *    list is the one the server will answer with, never one assembled here.
   *  * `settings` — `server.config_changed_on_disk` is **always** true after a
   *    successful write (arch §7.8), and it is what drives the restart notice.
   *    A mutation that refreshed only the list would leave the screen telling
   *    the user nothing had changed on disk.
   */
  it('adding a root re-reads the roots list and the settings that describe the file', async () => {
    server.use(
      http.post(`${ORIGIN}/api/roots`, () => HttpResponse.json(rootEntry, { status: 201 })),
    )
    const client = makeClient()
    client.setQueryData(queryKeys.roots, rootsResponse)
    client.setQueryData(queryKeys.settings, settings)
    const { result } = renderHook(() => useCreateRoot(), { wrapper: makeWrapper(client) })

    result.current.mutate({ path: '/srv/media/manga' })

    await waitFor(() => {
      expect(result.current.data?.name).toBe(rootEntry.name)
    })
    expect(client.getQueryState(queryKeys.roots)?.isInvalidated).toBe(true)
    expect(client.getQueryState(queryKeys.settings)?.isInvalidated).toBe(true)
  })

  it('removing a root re-reads the same two queries', async () => {
    server.use(
      http.delete(`${ORIGIN}/api/roots/:name`, () => new HttpResponse(null, { status: 204 })),
    )
    const client = makeClient()
    client.setQueryData(queryKeys.roots, rootsResponse)
    client.setQueryData(queryKeys.settings, settings)
    const { result } = renderHook(() => useDeleteRoot(), { wrapper: makeWrapper(client) })

    result.current.mutate('lanovel')

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true)
    })
    expect(client.getQueryState(queryKeys.roots)?.isInvalidated).toBe(true)
    expect(client.getQueryState(queryKeys.settings)?.isInvalidated).toBe(true)
  })

  /**
   * A `403` must **not** reach `isAuthError` (ruling E-17): no login lifts a
   * refusal that lives in a YAML key, and sending an already-authenticated user
   * — or a user of the default password-less server (ruling E-8) — to a login
   * screen for it is the defect A-11 added the code to avoid.
   */
  it('surfaces a gated write as forbidden, and never as an auth failure', async () => {
    server.use(
      http.post(`${ORIGIN}/api/roots`, () =>
        HttpResponse.json(
          errorEnvelope('forbidden', 'root editing is disabled', { reason: 'disabled' }),
          { status: 403 },
        ),
      ),
    )
    const client = makeClient()
    client.setQueryData(queryKeys.auth.status, authStatus)
    // `useAuthStatus` is mounted because its effect is what installs the 401 →
    // invalidate listener; without it nothing could invalidate the status and the
    // last assertion would hold whatever a 403 did. Disabled, so an invalidation
    // stays visible as `isInvalidated` instead of being cleared by a refetch.
    const { result } = renderHook(
      () => ({ auth: useAuthStatus({ enabled: false }), create: useCreateRoot() }),
      { wrapper: makeWrapper(client) },
    )

    result.current.create.mutate({ path: '/srv/media/manga' })

    await waitFor(() => {
      expect(result.current.create.isError).toBe(true)
    })
    const error = result.current.create.error
    expect(isApiError(error)).toBe(true)
    expect(isApiError(error) ? error.code : null).toBe('forbidden')
    expect(isApiError(error) ? error.status : null).toBe(403)
    expect(isAuthError(error)).toBe(false)
    expect(client.getQueryState(queryKeys.auth.status)?.isInvalidated).toBe(false)

    // Positive control, same harness: a 401 from the same endpoint *does* mark the
    // status stale, so the assertion above is one that can fail.
    server.use(
      http.post(`${ORIGIN}/api/roots`, () =>
        HttpResponse.json(errorEnvelope('unauthorized', 'authentication required'), {
          status: 401,
        }),
      ),
    )
    result.current.create.mutate({ path: '/srv/media/manga' })

    await waitFor(() => {
      expect(isAuthError(result.current.create.error)).toBe(true)
    })
    expect(client.getQueryState(queryKeys.auth.status)?.isInvalidated).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// §7.11 Progress export / import (FR-STT-004, ruling E-68)
// ---------------------------------------------------------------------------

describe('progress export and import (FR-STT-004, ruling E-68)', () => {
  it('exports through GET /api/progress/export and changes no cached query', async () => {
    server.use(http.get(`${ORIGIN}/api/progress/export`, () => HttpResponse.json(progressExport)))
    const client = makeClient()
    client.setQueryData(queryKeys.books.detail(BOOK_ID), bookDetail)
    const { result } = renderHook(() => useExportProgress(), { wrapper: makeWrapper(client) })

    result.current.mutate()

    await waitFor(() => {
      expect(result.current.data).toEqual(progressExport)
    })
    expect(client.getQueryState(queryKeys.books.detail(BOOK_ID))?.isInvalidated).toBe(false)
  })

  it('posts the document as the body and passes the strategy through to the query string', async () => {
    const seen: { strategy: string | null; body: unknown }[] = []
    server.use(
      http.post(`${ORIGIN}/api/progress/import`, async ({ request }) => {
        seen.push({
          strategy: new URL(request.url).searchParams.get('strategy'),
          body: await request.json(),
        })
        return HttpResponse.json({ imported: 1, skipped: 0, conflicts: 0 })
      }),
    )
    const client = makeClient()
    const { result } = renderHook(() => useImportProgress(), { wrapper: makeWrapper(client) })

    result.current.mutate({ payload: progressExport, strategy: 'replace' })
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true)
    })
    result.current.mutate({ payload: progressExport })
    await waitFor(() => {
      expect(seen).toHaveLength(2)
    })

    expect(seen).toEqual([
      { strategy: 'replace', body: progressExport },
      { strategy: null, body: progressExport },
    ])
  })

  /**
   * An import rewrites progress rows (book detail, the series' read counts,
   * 이어보기) and per-book prefs (`books.prefs`), so all three families go
   * stale on success (ui-spec §8.6 item 4).
   */
  it('a successful import invalidates books, series and 이어보기', async () => {
    server.use(
      http.post(`${ORIGIN}/api/progress/import`, () =>
        HttpResponse.json({ imported: 1, skipped: 0, conflicts: 1 }),
      ),
    )
    const client = makeClient()
    client.setQueryData(queryKeys.books.detail(BOOK_ID), bookDetail)
    client.setQueryData(queryKeys.books.prefs(BOOK_ID), bookPrefs)
    client.setQueryData(queryKeys.series.detail(SERIES_ID), seriesDetail)
    client.setQueryData(queryKeys.continueReading.list(20), continueResponse)
    client.setQueryData(queryKeys.cache.usage, cacheUsage)
    const { result } = renderHook(() => useImportProgress(), { wrapper: makeWrapper(client) })

    result.current.mutate({ payload: progressExport })

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true)
    })
    expect(client.getQueryState(queryKeys.books.detail(BOOK_ID))?.isInvalidated).toBe(true)
    expect(client.getQueryState(queryKeys.books.prefs(BOOK_ID))?.isInvalidated).toBe(true)
    expect(client.getQueryState(queryKeys.series.detail(SERIES_ID))?.isInvalidated).toBe(true)
    expect(client.getQueryState(queryKeys.continueReading.list(20))?.isInvalidated).toBe(true)
    // An import writes no cache entry.
    expect(client.getQueryState(queryKeys.cache.usage)?.isInvalidated).toBe(false)
  })

  /**
   * The test above seeds entries no screen watches, so it cannot tell "go
   * stale" from "go stale and refetch now". Here a screen has all three open,
   * and each must ask the server again (ui-spec §8.6 item 4: "a screen that has
   * them open refetches").
   */
  it('a successful import refetches the books, series and 이어보기 a screen has open', async () => {
    const gets = { series: 0, book: 0, continueReading: 0 }
    server.use(
      http.get(`${ORIGIN}/api/series/${SERIES_ID}`, () => {
        gets.series++
        return HttpResponse.json(seriesDetail)
      }),
      http.get(`${ORIGIN}/api/books/${BOOK_ID}`, () => {
        gets.book++
        return HttpResponse.json(bookDetail)
      }),
      http.get(`${ORIGIN}/api/continue`, () => {
        gets.continueReading++
        return HttpResponse.json(continueResponse)
      }),
      http.post(`${ORIGIN}/api/progress/import`, () =>
        HttpResponse.json({ imported: 1, skipped: 0, conflicts: 1 }),
      ),
    )
    const client = makeClient()
    const { result } = renderHook(
      () => ({
        series: useSeries(SERIES_ID),
        book: useBook(BOOK_ID),
        continueReading: useContinue(20),
        importer: useImportProgress(),
      }),
      { wrapper: makeWrapper(client) },
    )
    await waitFor(() => {
      expect(result.current.series.isSuccess).toBe(true)
      expect(result.current.book.isSuccess).toBe(true)
      expect(result.current.continueReading.isSuccess).toBe(true)
    })
    expect(gets).toEqual({ series: 1, book: 1, continueReading: 1 })

    result.current.importer.mutate({ payload: progressExport })

    await waitFor(() => {
      expect(gets).toEqual({ series: 2, book: 2, continueReading: 2 })
    })
  })

  it('a refused import invalidates nothing — it is one transaction', async () => {
    server.use(
      http.post(`${ORIGIN}/api/progress/import`, () =>
        HttpResponse.json(errorEnvelope('bad_request', 'unknown field "note"', { field: 'note' }), {
          status: 400,
        }),
      ),
    )
    const client = makeClient()
    client.setQueryData(queryKeys.books.detail(BOOK_ID), bookDetail)
    client.setQueryData(queryKeys.series.detail(SERIES_ID), seriesDetail)
    client.setQueryData(queryKeys.continueReading.list(20), continueResponse)
    const { result } = renderHook(() => useImportProgress(), { wrapper: makeWrapper(client) })

    result.current.mutate({ payload: progressExport })

    await waitFor(() => {
      expect(result.current.isError).toBe(true)
    })
    expect(client.getQueryState(queryKeys.books.detail(BOOK_ID))?.isInvalidated).toBe(false)
    expect(client.getQueryState(queryKeys.series.detail(SERIES_ID))?.isInvalidated).toBe(false)
    expect(client.getQueryState(queryKeys.continueReading.list(20))?.isInvalidated).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Ruling E-69 — the book cover image, its two writes, and the series direction
// ---------------------------------------------------------------------------

describe('useBookCoverImage (E-69 §2.6 — the series cover’s answers, on the book)', () => {
  const coverPath = `${ORIGIN}/api/books/${BOOK_ID}/cover`

  it('reports "queued" on 202 and becomes "ready" at the versioned cover url', async () => {
    let requests = 0
    const asked: string[] = []
    server.use(
      http.get(coverPath, ({ request }) => {
        requests += 1
        asked.push(new URL(request.url).search)
        return requests < 3
          ? new HttpResponse(null, { status: 202, headers: { 'Retry-After': '0' } })
          : new HttpResponse('jpegbytes', { headers: { 'Content-Type': 'image/jpeg' } })
      }),
    )
    const seen: string[] = []
    const { result } = renderHook(
      () => {
        const state = useBookCoverImage(BOOK_ID, { w: 400, v: BOOK_COVER_CV })
        seen.push(state.status)
        return state
      },
      { wrapper: makeWrapper(makeClient()) },
    )
    await waitFor(() => {
      expect(result.current.status).toBe('ready')
    })
    expect(seen).toContain('queued')
    expect(result.current.url).toBe(`/api/books/${BOOK_ID}/cover?w=400&v=${BOOK_COVER_CV}`)
    expect(requests).toBe(3)
    expect(new Set(asked)).toEqual(new Set([`?w=400&v=${BOOK_COVER_CV}`]))
  })

  it('surfaces 404 as unavailable without retrying', async () => {
    let requests = 0
    server.use(
      http.get(coverPath, () => {
        requests += 1
        return HttpResponse.json(errorEnvelope('not_found', 'no book'), { status: 404 })
      }),
    )
    const { result } = renderHook(() => useBookCoverImage(BOOK_ID, { w: 120, v: BOOK_COVER_CV }), {
      wrapper: makeWrapper(makeClient()),
    })
    await waitFor(() => {
      expect(result.current.status).toBe('unavailable')
    })
    expect(requests).toBe(1)
    expect(result.current.error?.code).toBe('not_found')
  })

  it('surfaces 422 as unavailable without retrying — the striped placeholder stays', async () => {
    let requests = 0
    server.use(
      http.get(coverPath, () => {
        requests += 1
        return HttpResponse.json(errorEnvelope('thumb_unavailable', 'cannot decode', { reason: 'x' }), {
          status: 422,
        })
      }),
    )
    const { result } = renderHook(() => useBookCoverImage(BOOK_ID, { w: 120, v: BOOK_COVER_CV }), {
      wrapper: makeWrapper(makeClient()),
    })
    await waitFor(() => {
      expect(result.current.status).toBe('unavailable')
    })
    expect(requests).toBe(1)
    expect(result.current.error?.code).toBe('thumb_unavailable')
  })

  /**
   * A stale `cover_cv` is re-read from wherever it came from. It turns over on
   * changes this tab did not make — a global direction change, another browser's
   * edit (E-69 §2.7) — so retrying the same url alone could never recover.
   */
  it('on 409 stale_version re-reads the book and its series, then retries exactly once', async () => {
    let requests = 0
    server.use(
      http.get(coverPath, () => {
        requests += 1
        return HttpResponse.json(
          errorEnvelope('stale_version', 'cover changed', { cv: 'freshcover000001' }),
          { status: 409 },
        )
      }),
    )
    const client = makeClient()
    client.setQueryData(queryKeys.books.detail(BOOK_ID), bookDetail)
    client.setQueryData(queryKeys.series.detail(SERIES_ID), seriesDetail)
    const { result } = renderHook(
      () => useBookCoverImage(BOOK_ID, { w: 400, v: BOOK_COVER_CV, seriesId: SERIES_ID }),
      { wrapper: makeWrapper(client) },
    )
    await waitFor(
      () => {
        expect(result.current.status).toBe('unavailable')
      },
      { timeout: 5_000 },
    )
    expect(requests).toBe(2)
    expect(result.current.error?.code).toBe('stale_version')
    expect(client.getQueryState(queryKeys.books.detail(BOOK_ID))?.isInvalidated).toBe(true)
    expect(client.getQueryState(queryKeys.series.detail(SERIES_ID))?.isInvalidated).toBe(true)
  })

  /**
   * The re-read a `409` asks for has to **start after** the `409`. One already on the
   * wire began before it and may answer the very version the server just refused:
   * joining it lands that version again, the retry is refused on it too, and the
   * cover stays on the placeholder with nothing left to re-read the book.
   */
  it('on 409 while the book’s re-read is already out, reads the book once more after it and shows the new version', async () => {
    const OLD = BOOK_COVER_CV
    const NEW = 'freshcover000001'
    let current = OLD
    let bookGets = 0
    let changed = (): void => undefined
    const change = new Promise<void>((resolve) => {
      changed = resolve
    })
    let release = (): void => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const asked: (string | null)[] = []
    server.use(
      http.get(`${ORIGIN}/api/books/${BOOK_ID}`, async () => {
        bookGets += 1
        // Answered as the server stood when it was asked…
        const answer = { ...bookDetail, cover_cv: current }
        if (bookGets === 1) {
          // …and only then did the cover change (another browser chose one).
          current = NEW
          changed()
          await held
        }
        return HttpResponse.json(answer)
      }),
      http.get(coverPath, async ({ request }) => {
        await change
        const v = new URL(request.url).searchParams.get('v')
        asked.push(v)
        if (v !== current) {
          return HttpResponse.json(errorEnvelope('stale_version', 'cover changed', { cv: current }), {
            status: 409,
          })
        }
        return new HttpResponse('jpegbytes', { headers: { 'Content-Type': 'image/jpeg' } })
      }),
    )
    const client = makeClient()
    // Cached and stale (`staleTime` 0): the mount re-reads the book — that is the read on the wire.
    client.setQueryData(queryKeys.books.detail(BOOK_ID), { ...bookDetail, cover_cv: OLD })
    const { result } = renderHook(
      () => {
        const book = useBook(BOOK_ID)
        return useBookCoverImage(BOOK_ID, { w: 400, v: book.data?.cover_cv ?? null })
      },
      { wrapper: makeWrapper(client) },
    )
    // Both of the cover's attempts are refused while that first read is still out.
    await waitFor(
      () => {
        expect(asked).toEqual([OLD, OLD])
      },
      { timeout: 5_000 },
    )
    release()
    await waitFor(
      () => {
        expect(result.current).toMatchObject({
          status: 'ready',
          url: bookCoverUrl(BOOK_ID, { w: 400, v: NEW }),
        })
      },
      { timeout: 5_000 },
    )
    // The read that was out, and one after it.
    expect(bookGets).toBe(2)
   }, 15_000)

  it('does not ask while disabled — a volume that cannot be opened', async () => {
    let requests = 0
    server.use(
      http.get(coverPath, () => {
        requests += 1
        return new HttpResponse('jpegbytes', { headers: { 'Content-Type': 'image/jpeg' } })
      }),
    )
    const { result } = renderHook(
      () => useBookCoverImage(BOOK_ID, { w: 400, v: BOOK_COVER_CV, enabled: false }),
      { wrapper: makeWrapper(makeClient()) },
    )
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(requests).toBe(0)
    expect(result.current.status).toBe('loading')
  })
})

/** Seeds one entry per family E-69 §2.8 names, plus one it does not. */
function seedCoverFamilies(client: QueryClient): void {
  client.setQueryData(queryKeys.books.detail(BOOK_ID), bookDetail)
  client.setQueryData(queryKeys.books.prefs(BOOK_ID), bookPrefs)
  client.setQueryData(queryKeys.series.detail(SERIES_ID), seriesDetail)
  client.setQueryData(queryKeys.series.list({}), seriesListResponse)
  client.setQueryData(queryKeys.continueReading.list(20), continueResponse)
  client.setQueryData(queryKeys.cache.usage, cacheUsage)
}

function expectCoverFamiliesInvalidated(client: QueryClient, invalidated: boolean): void {
  const state = (key: readonly unknown[]) => client.getQueryState(key)?.isInvalidated
  expect(state(queryKeys.books.detail(BOOK_ID)), 'books.detail').toBe(invalidated)
  expect(state(queryKeys.books.prefs(BOOK_ID)), 'books.prefs').toBe(invalidated)
  expect(state(queryKeys.series.detail(SERIES_ID)), 'series.detail').toBe(invalidated)
  expect(state(queryKeys.series.list({})), 'series.list').toBe(invalidated)
  expect(state(queryKeys.continueReading.list(20)), 'continue').toBe(invalidated)
  // Nothing about the cache's size changed.
  expect(state(queryKeys.cache.usage), 'cache.usage').toBe(false)
}

describe('choosing and resetting a book cover (E-69 §2.8)', () => {
  const cover = { page: 3, x: 0.5, y: 0.125, w: 0.375, h: 0.75 }

  it('useSetBookCover PUTs the region and invalidates books, series and 이어보기', async () => {
    const bodies: unknown[] = []
    server.use(
      http.put(`${ORIGIN}/api/books/${BOOK_ID}/cover`, async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ cover_cv: 'c0ffee00b00c0002', cover })
      }),
    )
    const client = makeClient()
    seedCoverFamilies(client)
    const { result } = renderHook(() => useSetBookCover(BOOK_ID), { wrapper: makeWrapper(client) })

    result.current.mutate(cover)

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true)
    })
    expect(bodies).toEqual([cover])
    expect(result.current.data).toEqual({ cover_cv: 'c0ffee00b00c0002', cover })
    expectCoverFamiliesInvalidated(client, true)
  })

  it('useResetBookCover DELETEs and invalidates the same three families', async () => {
    let deletes = 0
    server.use(
      http.delete(`${ORIGIN}/api/books/${BOOK_ID}/cover`, () => {
        deletes += 1
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const client = makeClient()
    seedCoverFamilies(client)
    const { result } = renderHook(() => useResetBookCover(BOOK_ID), { wrapper: makeWrapper(client) })

    result.current.mutate()

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true)
    })
    expect(deletes).toBe(1)
    expectCoverFamiliesInvalidated(client, true)
  })

  it('a refused region invalidates nothing', async () => {
    server.use(
      http.put(`${ORIGIN}/api/books/${BOOK_ID}/cover`, () =>
        HttpResponse.json(errorEnvelope('bad_request', 'w out of range'), { status: 400 }),
      ),
    )
    const client = makeClient()
    seedCoverFamilies(client)
    const { result } = renderHook(() => useSetBookCover(BOOK_ID), { wrapper: makeWrapper(client) })

    result.current.mutate({ ...cover, w: 0.6 })

    await waitFor(() => {
      expect(result.current.isError).toBe(true)
    })
    expectCoverFamiliesInvalidated(client, false)
  })

  it('a cover the screen has open is fetched again under its new cover_cv', async () => {
    let cv = BOOK_COVER_CV
    const covers: string[] = []
    server.use(
      http.get(`${ORIGIN}/api/series/${SERIES_ID}`, () =>
        HttpResponse.json({ ...seriesDetail, books: [{ ...bookSummary, cover_cv: cv }] }),
      ),
      http.get(`${ORIGIN}/api/books/${BOOK_ID}/cover`, ({ request }) => {
        covers.push(new URL(request.url).searchParams.get('v') ?? '')
        return new HttpResponse('jpegbytes', { headers: { 'Content-Type': 'image/jpeg' } })
      }),
      http.put(`${ORIGIN}/api/books/${BOOK_ID}/cover`, () => {
        cv = 'c0ffee00b00c0002'
        return HttpResponse.json({ cover_cv: cv, cover })
      }),
    )
    const client = makeClient()
    const { result } = renderHook(
      () => {
        const series = useSeries(SERIES_ID)
        const v = series.data?.books[0]?.cover_cv ?? null
        return {
          series,
          image: useBookCoverImage(BOOK_ID, { w: 400, v, enabled: v !== null }),
          setCover: useSetBookCover(BOOK_ID),
        }
      },
      { wrapper: makeWrapper(client) },
    )
    await waitFor(() => {
      expect(result.current.image.status).toBe('ready')
    })
    result.current.setCover.mutate(cover)
    await waitFor(() => {
      expect(result.current.image.url).toBe(`/api/books/${BOOK_ID}/cover?w=400&v=c0ffee00b00c0002`)
      expect(result.current.image.status).toBe('ready')
    })
    expect(covers).toEqual([BOOK_COVER_CV, 'c0ffee00b00c0002'])
  })
})

/**
 * E-69 §2.8's dialog has both writes — 표지로 지정 and 기본 표지로 되돌리기 — on one
 * book. Two mutations without a shared scope are two independent requests: a
 * DELETE sent while the PUT is still on its way can be applied first, and the
 * PUT then lands last — the reader asked for the default cover and got the
 * region back.
 */
describe('choosing and resetting one book’s cover go in the order they were asked (E-69 §2.8)', () => {
  const cover = { page: 3, x: 0.5, y: 0.125, w: 0.375, h: 0.75 }
  const OTHER_BOOK = 'otherbook2222222'

  /** The mock, behind a gate that holds a `PUT` before the server applies it. */
  function heldCoverServer(): { mock: CoverMock; order: string[]; release: () => void } {
    const mock = createCoverMock(ORIGIN, {
      books: [bookSummary, { ...bookSummary, id: OTHER_BOOK, cover_cv: 'b0000000000000a9' }],
    })
    let release = (): void => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const order: string[] = []
    server.use(
      // Both fall through to the mock once they return nothing.
      http.put(`${ORIGIN}/api/books/:bid/cover`, async ({ params }) => {
        order.push(`PUT ${String(params.bid)}`)
        await held
      }),
      http.delete(`${ORIGIN}/api/books/:bid/cover`, ({ params }) => {
        order.push(`DELETE ${String(params.bid)}`)
      }),
      ...mock.handlers,
    )
    return { mock, order, release }
  }

  it('a reset asked for while the choice is on its way waits for it, so the book ends on the default cover', async () => {
    const { mock, order, release } = heldCoverServer()
    const { result } = renderHook(
      () => ({ set: useSetBookCover(BOOK_ID), reset: useResetBookCover(BOOK_ID) }),
      { wrapper: makeWrapper(makeClient()) },
    )

    result.current.set.mutate(cover)
    result.current.reset.mutate()
    await waitFor(() => {
      expect(order).toEqual([`PUT ${BOOK_ID}`])
    })
    await new Promise((resolve) => setTimeout(resolve, 30))
    // Queued behind the PUT, not beside it.
    expect(order).toEqual([`PUT ${BOOK_ID}`])
    release()

    await waitFor(() => {
      expect(result.current.reset.isSuccess).toBe(true)
    })
    expect(result.current.set.isSuccess).toBe(true)
    expect(order).toEqual([`PUT ${BOOK_ID}`, `DELETE ${BOOK_ID}`])
    expect(mock.covers.get(BOOK_ID)).toBeNull()
    expect(mock.coverCvOf(BOOK_ID)).toBe(bookSummary.cover_cv)
  })

  it('another book’s write does not wait for this one — the queue is per book', async () => {
    const { mock, order, release } = heldCoverServer()
    const { result } = renderHook(
      () => ({ set: useSetBookCover(BOOK_ID), resetOther: useResetBookCover(OTHER_BOOK) }),
      { wrapper: makeWrapper(makeClient()) },
    )

    result.current.set.mutate(cover)
    result.current.resetOther.mutate()
    await waitFor(() => {
      expect(result.current.resetOther.isSuccess).toBe(true)
    })
    expect(order).toEqual([`PUT ${BOOK_ID}`, `DELETE ${OTHER_BOOK}`])
    release()
    await waitFor(() => {
      expect(result.current.set.isSuccess).toBe(true)
    })
    expect(mock.covers.get(BOOK_ID)).toEqual(cover)
  })
})

describe('useSetSeriesDirection (E-69 §2.3)', () => {
  const twoBooks: SeriesDetail = { ...seriesDetail, books: [bookSummary, brokenBookSummary] }

  it('PUTs {reading_direction}, writes the answer into the series detail, and invalidates what it moves', async () => {
    const bodies: unknown[] = []
    server.use(
      http.put(`${ORIGIN}/api/series/${SERIES_ID}/prefs`, async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ reading_direction: 'rtl' })
      }),
    )
    const client = makeClient()
    seedCoverFamilies(client)
    client.setQueryData(queryKeys.series.detail(SERIES_ID), twoBooks)
    client.setQueryData(queryKeys.books.prefs(brokenBookSummary.id), bookPrefs)
    const { result } = renderHook(() => useSetSeriesDirection(), { wrapper: makeWrapper(client) })

    result.current.mutate({ sid: SERIES_ID, reading_direction: 'rtl' })

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true)
    })
    expect(bodies).toEqual([{ reading_direction: 'rtl' }])
    // The `.seg` reads this; it must not wait for the refetch to show the choice.
    expect(client.getQueryData<SeriesDetail>(queryKeys.series.detail(SERIES_ID))?.reading_direction).toBe(
      'rtl',
    )
    // Every book of the series now opens on another effective direction (§2.3)…
    expect(client.getQueryState(queryKeys.books.prefs(brokenBookSummary.id))?.isInvalidated).toBe(true)
    // …and every cover_cv without a chosen region turned over (§2.7).
    expectCoverFamiliesInvalidated(client, true)
  })

  it('takes the server’s answer, not the request, as the new value', async () => {
    server.use(
      http.put(`${ORIGIN}/api/series/${SERIES_ID}/prefs`, () => HttpResponse.json({ reading_direction: null })),
    )
    const client = makeClient()
    client.setQueryData(queryKeys.series.detail(SERIES_ID), { ...twoBooks, reading_direction: 'ltr' })
    const { result } = renderHook(() => useSetSeriesDirection(), { wrapper: makeWrapper(client) })

    result.current.mutate({ sid: SERIES_ID, reading_direction: 'rtl' })

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true)
    })
    expect(client.getQueryData<SeriesDetail>(queryKeys.series.detail(SERIES_ID))?.reading_direction).toBeNull()
  })

  it('a refused write changes nothing', async () => {
    server.use(
      http.put(`${ORIGIN}/api/series/${SERIES_ID}/prefs`, () =>
        HttpResponse.json(errorEnvelope('not_found', 'no series'), { status: 404 }),
      ),
    )
    const client = makeClient()
    seedCoverFamilies(client)
    const { result } = renderHook(() => useSetSeriesDirection(), { wrapper: makeWrapper(client) })

    result.current.mutate({ sid: SERIES_ID, reading_direction: 'rtl' })

    await waitFor(() => {
      expect(result.current.isError).toBe(true)
    })
    expect(client.getQueryData<SeriesDetail>(queryKeys.series.detail(SERIES_ID))?.reading_direction).toBeNull()
    expectCoverFamiliesInvalidated(client, false)
  })

  it('writes one series at a time, in the order they were asked for', async () => {
    const order: string[] = []
    let releaseFirst = (): void => undefined
    const firstHeld = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    server.use(
      http.put(`${ORIGIN}/api/series/${SERIES_ID}/prefs`, async ({ request }) => {
        const body = (await request.json()) as { reading_direction: string }
        order.push(`start ${body.reading_direction}`)
        if (body.reading_direction === 'rtl') await firstHeld
        order.push(`end ${body.reading_direction}`)
        return HttpResponse.json(body)
      }),
    )
    const client = makeClient()
    client.setQueryData(queryKeys.series.detail(SERIES_ID), twoBooks)
    const { result } = renderHook(() => useSetSeriesDirection(), { wrapper: makeWrapper(client) })

    result.current.mutate({ sid: SERIES_ID, reading_direction: 'rtl' })
    result.current.mutate({ sid: SERIES_ID, reading_direction: 'ltr' })
    await new Promise((resolve) => setTimeout(resolve, 30))
    releaseFirst()

    await waitFor(() => {
      expect(order).toEqual(['start rtl', 'end rtl', 'start ltr', 'end ltr'])
    })
    await waitFor(() => {
      expect(client.getQueryData<SeriesDetail>(queryKeys.series.detail(SERIES_ID))?.reading_direction).toBe(
        'ltr',
      )
    })
  })
})

// ---------------------------------------------------------------------------
// One session per tab (MB-4 r2 9a-9d, 20-22)
// ---------------------------------------------------------------------------

describe('installSessionWatch + useSessionView', () => {
  const ALICE = { sub: 'sub-alice-0001', is_admin: true, name: '앨리스' }
  const BOB = { sub: 'sub-bob-0002', is_admin: false, name: '밥' }
  const oidcAs = (user: typeof ALICE | typeof BOB | null): Record<string, unknown> => ({
    ...authStatus,
    mode: 'oidc',
    auth_required: true,
    authenticated: user !== null,
    ...(user === null ? {} : { user }),
  })

  let answer: () => Record<string, unknown> = () => oidcAs(ALICE)
  let reads: number[] = []
  const serve = (next: () => Record<string, unknown>): void => {
    answer = next
    reads = []
    server.use(
      http.get(`${ORIGIN}/api/auth/status`, () => {
        reads.push(Date.now())
        return HttpResponse.json(answer())
      }),
    )
  }
  let left = 0

  function Harness() {
    const auth = useAuthStatus()
    const view = useSessionView()
    if (view !== 'current') return <p data-testid={view} />
    return <p data-testid="who">{auth.data?.user?.name ?? 'nobody'}</p>
  }

  const tell = async (news: unknown): Promise<void> => {
    const other = new BroadcastChannel('shelf.auth')
    other.postMessage(news)
    other.close()
    // setImmediate: some cases fake setTimeout, and a channel delivers on a later turn.
    await act(async () => {
      for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r))
    })
  }

  const drawn: string[] = []
  const mount = async (first: Record<string, unknown>) => {
    left = 0
    resetSessionWatchForTests(() => {
      left += 1
    })
    drawn.length = 0
    serve(() => first)
    const client = makeClient()
    client.setQueryData(['someone-elses', 'reading'], 'alice’s shelf')
    const view = render(
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>,
    )
    const observer = new MutationObserver(() => drawn.push(view.container.innerHTML))
    observer.observe(view.container, { subtree: true, childList: true, characterData: true, attributes: true })
    await screen.findByText('앨리스')
    drawn.length = 0
    reads = []
    return { client }
  }
  const aliceDrawn = (): string[] => drawn.filter((d) => d.includes('앨리스'))

  afterEach(() => {
    vi.useRealTimers()
    resetSessionWatchForTests()
  })

  it('another tab’s logout: at once only the notice state, the whole cache dropped', async () => {
    const { client } = await mount(oidcAs(ALICE))
    await tell({ kind: 'logout' })
    expect(screen.getByTestId('logging-out')).toBeInTheDocument()
    expect(client.getQueryData(['someone-elses', 'reading']), 'everything drawn from the session is gone').toBeUndefined()
  })

  it('SG-19: a logout elsewhere drops the notification icon and its list, and stops reading them', async () => {
    left = 0
    resetSessionWatchForTests(() => {
      left += 1
    })
    const withSignups = { ...ALICE, unread_notifications: 1 }
    serve(() => oidcAs(withSignups as typeof ALICE))
    let notificationReads = 0
    server.use(
      http.get(`${ORIGIN}/api/notifications`, () => {
        notificationReads++
        return HttpResponse.json({
          notifications: [{ id: 1, kind: 'signup_received', sub: 'sub-applicant', created_at: 1, seen: false, request_status: 'pending' }],
          unread: 1,
        })
      }),
    )
    function WithBell() {
      useAuthStatus()
      const view = useSessionView()
      if (view !== 'current') return <p data-testid={view} />
      return <NotificationBell />
    }
    const client = makeClient()
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <WithBell />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    await screen.findByRole('button', { name: '알림 1개 읽지 않음' })
    await waitFor(() => {
      expect(notificationReads).toBe(1)
    })
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'Date'], shouldAdvanceTime: true })
    await tell({ kind: 'logout' })
    expect(screen.queryByRole('button', { name: /^알림/ })).toBeNull()
    expect(client.getQueryData(queryKeys.notifications)).toBeUndefined()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(NOTIFICATIONS_POLL_MS * 3)
    })
    expect(notificationReads, 'no notification read while the session is unsettled').toBe(1)
  })

  it('while the server keeps naming the account before, it never draws again — no count or time limit (3rd verdict #1)', async () => {
    await mount(oidcAs(ALICE))
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'], shouldAdvanceTime: true })
    serve(() => oidcAs(ALICE))
    await tell({ kind: 'logout' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000)
    })
    expect(reads.length, 'kept asking').toBeGreaterThan(25)
    expect(screen.getByTestId('logging-out')).toBeInTheDocument()
    expect(aliceDrawn()).toEqual([])
    expect(left).toBe(0)
  })

  it('the re-read interval grows from 250 ms to at most 5 s (ruling 22)', async () => {
    await mount(oidcAs(ALICE))
    vi.useFakeTimers({ toFake: ['setTimeout', 'Date'], shouldAdvanceTime: false })
    serve(() => oidcAs(ALICE))
    await tell({ kind: 'logout' })
    for (let i = 0; i < 60; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250)
      })
    }
    const gaps = reads.slice(1).map((t, i) => t - (reads[i] ?? t))
    expect(gaps.length).toBeGreaterThan(5)
    expect(gaps[0]).toBeGreaterThanOrEqual(SESSION_CHECK_FIRST_MS)
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]).toBeGreaterThanOrEqual(gaps[i - 1] ?? 0)
    expect(Math.max(...gaps)).toBeLessThanOrEqual(SESSION_CHECK_MAX_MS + 250)
    expect(gaps).toContain(SESSION_CHECK_MAX_MS)
  })

  it('once the server names no one, it goes to the sign-in page and draws nothing on the way', async () => {
    await mount(oidcAs(ALICE))
    let n = 0
    serve(() => (++n < 3 ? oidcAs(ALICE) : oidcAs(null)))
    await tell({ kind: 'logout' })
    await waitFor(() => {
      expect(left).toBe(1)
    })
    expect(screen.getByTestId('logging-out')).toBeInTheDocument()
    expect(aliceDrawn()).toEqual([])
  })

  it('once the server names someone else, it draws as them (a live tab, whenever the switch lands — 20 (다))', async () => {
    await mount(oidcAs(ALICE))
    let n = 0
    serve(() => (++n < 3 ? oidcAs(ALICE) : oidcAs(BOB)))
    await tell({ kind: 'logout' })
    expect(await screen.findByText('밥', {}, { timeout: 3_000 })).toBeInTheDocument()
    expect(aliceDrawn()).toEqual([])
    expect(left).toBe(0)
  })

  it('a sign-in by someone else while waiting asks at once; the same account’s does not redraw', async () => {
    await mount(oidcAs(ALICE))
    vi.useFakeTimers({ toFake: ['setTimeout'], shouldAdvanceTime: true })
    serve(() => oidcAs(ALICE))
    await tell({ kind: 'logout' })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })
    await tell({ kind: 'signed-in', sub: ALICE.sub })
    expect(screen.getByTestId('logging-out')).toBeInTheDocument()
    serve(() => oidcAs(BOB))
    await tell({ kind: 'signed-in', sub: BOB.sub })
    expect(reads.length, 'asked without waiting out the interval').toBeGreaterThanOrEqual(1)
    expect(await screen.findByText('밥')).toBeInTheDocument()
    expect(aliceDrawn()).toEqual([])
  })

  it('what was fetched while the session settled is dropped before drawing again', async () => {
    const { client } = await mount(oidcAs(ALICE))
    let n = 0
    serve(() => {
      if (++n === 1) {
        client.setQueryData(['fetched', 'while settling'], 'alice’s again')
        return oidcAs(ALICE)
      }
      return oidcAs(BOB)
    })
    await tell({ kind: 'logout' })
    expect(await screen.findByText('밥', {}, { timeout: 2_000 })).toBeInTheDocument()
    expect(client.getQueryData(['fetched', 'while settling'])).toBeUndefined()
  })

  it('another tab’s sign-in as someone else redraws as them, never as the account before', async () => {
    await mount(oidcAs(ALICE))
    serve(() => oidcAs(BOB))
    await tell({ kind: 'signed-in', sub: BOB.sub })
    expect(await screen.findByText('밥')).toBeInTheDocument()
    expect(aliceDrawn()).toEqual([])
  })

  it('another tab signing in as the same account changes nothing and asks nothing', async () => {
    await mount(oidcAs(ALICE))
    await tell({ kind: 'signed-in', sub: ALICE.sub })
    expect(screen.getByText('앨리스')).toBeInTheDocument()
    expect(reads).toEqual([])
    expect(drawn).toEqual([])
  })

  it('a page stored by the back/forward cache stops drawing first, and re-reads when it is shown again', async () => {
    await mount(oidcAs(ALICE))
    serve(() => oidcAs(BOB))
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    })
    expect(screen.getByTestId('rereading')).toBeInTheDocument()
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })
    expect(await screen.findByText('밥')).toBeInTheDocument()
  })

  it('restored with no session, it goes to the sign-in page', async () => {
    await mount(oidcAs(ALICE))
    serve(() => oidcAs(null))
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })
    await waitFor(() => {
      expect(left).toBe(1)
    })
    expect(aliceDrawn()).toEqual([])
  })

  it('a navigation away (not into the cache) leaves the page as it is', async () => {
    await mount(oidcAs(ALICE))
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
    })
    expect(screen.getByText('앨리스')).toBeInTheDocument()
  })

  it('a frozen tab stops drawing, and re-reads when it resumes', async () => {
    await mount(oidcAs(ALICE))
    serve(() => oidcAs(BOB))
    act(() => {
      document.dispatchEvent(new Event('freeze'))
    })
    expect(screen.getByTestId('rereading')).toBeInTheDocument()
    act(() => {
      document.dispatchEvent(new Event('resume'))
    })
    expect(await screen.findByText('밥')).toBeInTheDocument()
  })

  it('back in view, it checks quietly and drops only when the server names someone else', async () => {
    await mount(oidcAs(ALICE))
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await waitFor(() => {
      expect(reads.length).toBe(1)
    })
    expect(drawn, 'same account: no blank frame').toEqual([])
    serve(() => oidcAs(BOB))
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(await screen.findByText('밥')).toBeInTheDocument()
  })

  it('ignores messages that are not auth news', async () => {
    await mount(oidcAs(ALICE))
    await tell({ kind: 'something' })
    await tell('logout')
    expect(screen.getByText('앨리스')).toBeInTheDocument()
    expect(drawn).toEqual([])
  })

  for (const mode of ['password', 'none'] as const) {
    it(`is not installed in ${mode} mode: no re-read, no notice (ruling 22)`, async () => {
      resetSessionWatchForTests()
      serve(() => ({ ...authStatus, mode, auth_required: mode === 'password', authenticated: true }))
      render(
        <QueryClientProvider client={makeClient()}>
          <Harness />
        </QueryClientProvider>,
      )
      await screen.findByText('nobody')
      reads = []
      await tell({ kind: 'logout' })
      act(() => {
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
        document.dispatchEvent(new Event('freeze'))
        document.dispatchEvent(new Event('visibilitychange'))
      })
      expect(screen.getByText('nobody')).toBeInTheDocument()
      expect(reads).toEqual([])
    })
  }
})
