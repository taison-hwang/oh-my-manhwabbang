import '@testing-library/jest-dom/vitest'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { authStatus, ORIGIN } from '../../api/fixtures'
import { NOTIFICATIONS_POLL_MS, queryKeys } from '../../api/queries'
import type { AuthStatus, NotificationEntry } from '../../api/types'
import { resetBasePath } from '../../api/urls'
import { useUiStore } from '../../store/ui'
import { failUnhandled } from '../../test/msw'
import { formatDateTime } from './format'
import { NotificationBell } from './NotificationBell'

const server = setupServer()
beforeAll(() => {
  server.listen({ onUnhandledRequest: failUnhandled })
})
afterEach(() => {
  cleanup()
  server.resetHandlers()
  resetBasePath()
  vi.useRealTimers()
  setVisibility('visible')
})
afterAll(() => {
  server.close()
})
beforeEach(() => {
  useUiStore.setState({ signupFocus: null, overlays: [] })
})

const ME = 'boss-0001-config'
const T = 1_785_229_200

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
}

function Where() {
  return <span data-testid="where">{useLocation().pathname}</span>
}

function mount(opts: { unread?: number; signups?: boolean; mode?: AuthStatus['mode']; user?: boolean } = {}) {
  const { unread = 0, signups = true, mode = 'oidc', user = true } = opts
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(queryKeys.auth.status, {
    ...authStatus,
    authenticated: user,
    mode,
    ...(user ? { user: { sub: ME, is_admin: true, ...(signups ? { unread_notifications: unread } : {}) } } : {}),
  } satisfies AuthStatus)
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/series/s1']}>
        <Routes>
          <Route
            path="*"
            element={
              <>
                <NotificationBell />
                <Where />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return client
}

interface Served {
  gets: number
  seen: number[]
  hidden: number[]
}

function serve(list: () => NotificationEntry[]): Served {
  const served: Served = { gets: 0, seen: [], hidden: [] }
  let seenUpTo = 0
  const hidden = new Set<number>()
  server.use(
    http.get(`${ORIGIN}/api/notifications`, () => {
      served.gets++
      const rows = list()
        .filter((n) => !hidden.has(n.id))
        .map((n) => ({ ...n, seen: n.seen || n.id <= seenUpTo }))
      const unread = rows.filter((n) => !n.seen && (n.kind !== 'signup_received' || n.request_status === 'pending')).length
      return HttpResponse.json({ notifications: rows, unread })
    }),
    http.post(`${ORIGIN}/api/notifications/seen`, async ({ request }) => {
      const body = (await request.json()) as { up_to: number }
      served.seen.push(body.up_to)
      seenUpTo = Math.max(seenUpTo, body.up_to)
      return new HttpResponse(null, { status: 204 })
    }),
    http.delete(`${ORIGIN}/api/notifications/:id`, ({ params }) => {
      served.hidden.push(Number(params.id))
      hidden.add(Number(params.id))
      return new HttpResponse(null, { status: 204 })
    }),
  )
  return served
}

const received = (id: number, sub: string, over: Partial<NotificationEntry> = {}): NotificationEntry => ({
  id,
  kind: 'signup_received',
  sub,
  created_at: T + id,
  seen: false,
  request_status: 'pending',
  ...over,
})

describe('NotificationBell', () => {
  it('is absent and asks nothing with signup requests off, in password mode and without a session', () => {
    mount({ signups: false })
    mount({ mode: 'password', signups: false })
    mount({ user: false })
    expect(screen.queryByRole('button', { name: /^알림/ })).toBeNull()
  })

  it('draws no badge at 0, the number at 1–9 and 9+ from 10, and the count in its name', async () => {
    const rows: NotificationEntry[] = []
    serve(() => rows)
    mount({ unread: 0 })
    const bell = await screen.findByRole('button', { name: '알림' })
    expect(within(bell).queryByTestId('notification-badge')).toBeNull()
  })

  it.each([
    [3, '3', '알림 3개 읽지 않음'],
    [9, '9', '알림 9개 읽지 않음'],
    [10, '9+', '알림 10개 읽지 않음'],
    [12, '9+', '알림 12개 읽지 않음'],
  ])('with %i unread the badge reads %s', async (n, badge, name) => {
    serve(() => Array.from({ length: n }, (_, i) => received(i + 1, `sub-${String(i)}`)))
    mount({ unread: n })
    const bell = await screen.findByRole('button', { name })
    expect(within(bell).getByTestId('notification-badge')).toHaveTextContent(badge)
  })

  it('re-reads every 60 s while the tab is visible, never while hidden, and again on coming back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const served = serve(() => [])
    mount()
    await waitFor(() => {
      expect(served.gets).toBe(1)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(NOTIFICATIONS_POLL_MS)
    })
    await waitFor(() => {
      expect(served.gets).toBe(2)
    })
    act(() => {
      setVisibility('hidden')
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(NOTIFICATIONS_POLL_MS * 3)
    })
    expect(served.gets).toBe(2)
    act(() => {
      setVisibility('visible')
    })
    await waitFor(() => {
      expect(served.gets).toBe(3)
    })
  })

  it('opens newest first, marks what it shows as seen, and the badge goes to 0', async () => {
    const served = serve(() => [received(2, 'sub-new'), received(1, 'sub-old')])
    mount({ unread: 2 })
    fireEvent.click(await screen.findByRole('button', { name: '알림 2개 읽지 않음' }))
    const list = await screen.findByRole('list', { name: '알림 목록' })
    const items = within(list).getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('sub-new')
    expect(items[1]).toHaveTextContent('sub-old')
    await waitFor(() => {
      expect(served.seen).toEqual([2])
    })
    expect(await screen.findByRole('button', { name: '알림' })).toBeInTheDocument()
  })

  it('shows each kind and where the announced request stands', async () => {
    serve(() => [
      received(6, 'sub-pending'),
      received(5, 'sub-decided', { request_status: 'decided', action: 'approved', decided_by: 'admin-two', decided_at: T + 99 }),
      received(4, 'sub-rejected', { request_status: 'decided', action: 'rejected', decided_by: 'admin-two', decided_at: T + 99 }),
      received(3, 'sub-withdrawn', { request_status: 'withdrawn' }),
      received(2, 'sub-gone', { request_status: 'gone' }),
      { id: 1, kind: 'signup_approved', sub: ME, created_at: T, seen: false },
    ])
    mount({ unread: 2 })
    fireEvent.click(await screen.findByRole('button', { name: /^알림/ }))
    const rowOf = async (sub: string) => {
      const list = await screen.findByRole('list', { name: '알림 목록' })
      const li = within(list)
        .getAllByRole('listitem')
        .find((el) => (el.textContent ?? "").includes(sub))
      if (li === undefined) throw new Error(sub)
      return li
    }
    expect(await rowOf('sub-pending')).toHaveTextContent('가입 신청이 도착했습니다')
    expect(await rowOf('sub-pending')).toHaveTextContent('대기 중')
    expect(await rowOf('sub-pending')).toHaveTextContent(formatDateTime(T + 6))
    expect(await rowOf('sub-decided')).toHaveTextContent(`처리됨 — 승인 · admin-two · ${formatDateTime(T + 99)}`)
    expect(await rowOf('sub-rejected')).toHaveTextContent('처리됨 — 거절')
    expect(await rowOf('sub-withdrawn')).toHaveTextContent('신청자가 취소함')
    expect(await rowOf('sub-gone')).toHaveTextContent('이 신청은 더 이상 없습니다')
    expect(await rowOf(ME)).toHaveTextContent('이 서재 이용 신청이 승인되었습니다')
  })

  it('takes an admin from a 가입 신청 도착 to 설정 › 회원 with that request focused', async () => {
    serve(() => [received(1, 'sub-applicant')])
    mount({ unread: 1 })
    fireEvent.click(await screen.findByRole('button', { name: /^알림/ }))
    fireEvent.click(await screen.findByRole('button', { name: (n) => n.startsWith('가입 신청이 도착했습니다') && !n.endsWith('숨기기') }))
    expect(useUiStore.getState().overlays).toContain('settings')
    expect(useUiStore.getState().signupFocus).toEqual({ sub: 'sub-applicant', by: ME })
    expect(screen.queryByRole('list', { name: '알림 목록' })).toBeNull()
  })

  it("takes an applicant's 승인됨 to the library's first screen", async () => {
    serve(() => [{ id: 1, kind: 'signup_approved', sub: ME, created_at: T, seen: false }])
    mount({ unread: 1 })
    expect(screen.getByTestId('where')).toHaveTextContent('/series/s1')
    fireEvent.click(await screen.findByRole('button', { name: /^알림/ }))
    fireEvent.click(await screen.findByRole('button', { name: (n) => n.startsWith('이 서재 이용 신청이 승인되었습니다') && !n.endsWith('숨기기') }))
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/)
  })

  it('hides one row from this list only, by its own button', async () => {
    const served = serve(() => [received(2, 'sub-keep'), received(1, 'sub-hide')])
    mount({ unread: 2 })
    fireEvent.click(await screen.findByRole('button', { name: /^알림/ }))
    const list = await screen.findByRole('list', { name: '알림 목록' })
    const [, target] = within(list).getAllByRole('listitem')
    if (target === undefined) throw new Error('no second row')
    fireEvent.click(within(target).getByRole('button', { name: '가입 신청이 도착했습니다 sub-hide 숨기기' }))
    await waitFor(() => {
      expect(within(screen.getByRole('list', { name: '알림 목록' })).getAllByRole('listitem')).toHaveLength(1)
    })
    expect(served.hidden).toEqual([1])
    expect(screen.getByRole('list', { name: '알림 목록' })).toHaveTextContent('sub-keep')
  })

  it.each([
    { viewport: 360, iconRight: 212 },
    { viewport: 390, iconRight: 256 },
    { viewport: 1440, iconRight: 1300 },
  ])('keeps the list whole on screen at $viewport px with the icon ending at $iconRight', async ({ viewport, iconRight }) => {
    serve(() => [received(1, 'sub-one')])
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(viewport)
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(iconRight - 36, 8, 36, 36),
    )
    try {
      mount({ unread: 1 })
      fireEvent.click(await screen.findByRole('button', { name: '알림 1개 읽지 않음' }))
      const list = (await screen.findByRole('list', { name: '알림 목록' })).closest<HTMLElement>('.fixed')
      if (list === null) throw new Error('no list box')
      const left = parseFloat(list.style.left)
      const width = parseFloat(list.style.width)
      expect(left).toBeGreaterThanOrEqual(8)
      expect(left + width).toBeLessThanOrEqual(viewport - 8)
      expect(width).toBeLessThanOrEqual(352)
      expect(left + width).toBeLessThanOrEqual(Math.max(iconRight, width + 8))
    } finally {
      rect.mockRestore()
    }
  })

  it('reads 알림이 없습니다 when there is nothing', async () => {
    serve(() => [])
    mount()
    fireEvent.click(await screen.findByRole('button', { name: '알림' }))
    expect(await screen.findByText('알림이 없습니다')).toBeInTheDocument()
  })
})
