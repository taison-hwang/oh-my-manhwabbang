import '@testing-library/jest-dom/vitest'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { authStatus, ORIGIN } from '../../api/fixtures'
import { queryKeys } from '../../api/queries'
import type { AuthStatus, SignupEntry } from '../../api/types'
import { resetBasePath } from '../../api/urls'
import { useUiStore } from '../../store/ui'
import { failUnhandled } from '../../test/msw'
import { formatDateTime } from './format'
import { SignupsPanel } from './SignupsPanel'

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
beforeEach(() => {
  useUiStore.setState({ signupFocus: null })
})

const ADMIN = 'boss-0001-config'
const T = 1_785_229_200

const pending = (sub: string, over: Partial<SignupEntry> = {}): SignupEntry => ({ sub, state: 'pending', requested_at: T, ...over })

function mount(opts: { admin?: boolean; signups?: boolean; mode?: AuthStatus['mode'] } = {}) {
  const { admin = true, signups = true, mode = 'oidc' } = opts
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(queryKeys.auth.status, {
    ...authStatus,
    authenticated: true,
    mode,
    user: { sub: ADMIN, is_admin: admin, ...(signups ? { unread_notifications: 0 } : {}) },
  } satisfies AuthStatus)
  render(
    <QueryClientProvider client={client}>
      <SignupsPanel />
    </QueryClientProvider>,
  )
  return client
}

function serve(rows: () => SignupEntry[]) {
  const calls: string[] = []
  server.use(
    http.get(`${ORIGIN}/api/signups`, () => {
      calls.push('GET')
      return HttpResponse.json({ signups: rows() })
    }),
  )
  return calls
}

const rowOf = async (sub: string): Promise<HTMLElement> => {
  const code = await screen.findByText(sub, { selector: 'code' })
  const li = code.closest('li')
  if (li === null) throw new Error(`no row for ${sub}`)
  return li
}

describe('SignupsPanel', () => {
  it('is absent and asks nothing with signup requests off, for a non-admin, and outside oidc mode', () => {
    mount({ signups: false })
    mount({ admin: false })
    mount({ mode: 'password' })
    expect(screen.queryByTestId('signups-panel')).toBeNull()
  })

  it('shows a pending request as spec §4.1 says, every fallback included, and names as text', async () => {
    serve(() => [
      pending('sub-full', { email: 'a@example.test', email_verified: true, name: '<b>앨리스</b>', avatar_url: '/api/signups/sub-full/avatar' }),
      pending('sub-unverified', { email: 'u@example.test', email_verified: false, name: '유' }),
      pending('sub-email-only', { email: 'e@example.test', email_verified: true }),
      pending('sub-name-only', { name: '이름만' }),
      pending('sub-nothing'),
    ])
    mount()
    const full = await rowOf('sub-full')
    expect(within(full).getByTestId('signup-name')).toHaveTextContent('<b>앨리스</b>')
    expect(full.querySelector('b')).toBeNull()
    expect(within(full).getByTestId('signup-email')).toHaveTextContent(/^a@example\.test$/)
    expect(full.querySelector('img')).toHaveAttribute('src', '/api/signups/sub-full/avatar')
    expect(within(full).getByText(`신청 ${formatDateTime(T)}`)).toBeInTheDocument()
    expect(within(full).getByRole('button', { name: '승인' })).toBeInTheDocument()
    expect(within(full).getByRole('button', { name: '거절' })).toBeInTheDocument()
    expect(within(full).getByRole('button', { name: 'sub-full 복사' })).toBeInTheDocument()

    expect(within(await rowOf('sub-unverified')).getByTestId('signup-email')).toHaveTextContent('u@example.test (확인되지 않은 주소)')
    const emailOnly = await rowOf('sub-email-only')
    expect(within(emailOnly).getByTestId('signup-name')).toHaveTextContent('e@example.test')
    const nameOnly = await rowOf('sub-name-only')
    expect(within(nameOnly).getByTestId('signup-email')).toHaveTextContent('이메일 없음')
    const nothing = await rowOf('sub-nothing')
    expect(within(nothing).getByText('uni-auth가 이메일·이름을 주지 않았습니다')).toBeInTheDocument()
    expect(within(nothing).queryByTestId('signup-email')).toBeNull()
    expect(nothing.querySelector('img')).toBeNull()
  })

  it('lists pending requests first, and a decided row carries no profile — only sub, result, decider and time', async () => {
    serve(() => [
      { sub: 'sub-approved', state: 'approved', requested_at: T, decided_at: T + 60, decided_by: 'admin-two', email: 'leak@example.test', name: '새면 안 됨' },
      pending('sub-wait'),
      { sub: 'sub-rejected', state: 'rejected', requested_at: T, decided_at: T + 120, decided_by: 'admin-two' },
    ])
    mount()
    await rowOf('sub-wait')
    const subs = screen.getAllByText(/^sub-/, { selector: 'code' }).map((c) => c.textContent)
    expect(subs[0]).toBe('sub-wait')
    const approved = await rowOf('sub-approved')
    expect(approved).toHaveTextContent('승인됨')
    expect(approved).toHaveTextContent('admin-two')
    expect(approved).toHaveTextContent(formatDateTime(T + 60))
    expect(approved).not.toHaveTextContent('leak@example.test')
    expect(approved).not.toHaveTextContent('새면 안 됨')
    expect(within(approved).queryByRole('button', { name: /승인|거절/ })).toBeNull()
    const rejected = await rowOf('sub-rejected')
    expect(rejected).toHaveTextContent('거절됨')
    expect(within(rejected).getByRole('button', { name: '거절 해제' })).toBeInTheDocument()
  })

  it('approves, rejects and lifts a rejection on that row, then re-reads the list', async () => {
    let rows: SignupEntry[] = [pending('sub-a'), pending('sub-b'), { sub: 'sub-c', state: 'rejected', requested_at: T, decided_at: T, decided_by: ADMIN }]
    const calls = serve(() => rows)
    const sent: string[] = []
    server.use(
      http.post(`${ORIGIN}/api/signups/:sub/:decision`, ({ params }) => {
        sent.push(`${String(params.decision)} ${String(params.sub)}`)
        const state = params.decision === 'approve' ? 'approved' : 'rejected'
        rows = rows.map((r) => (r.sub === params.sub ? { sub: r.sub, state, requested_at: T, decided_at: T, decided_by: ADMIN } : r))
        return HttpResponse.json(rows.find((r) => r.sub === params.sub))
      }),
      http.delete(`${ORIGIN}/api/signups/:sub`, ({ params }) => {
        sent.push(`clear ${String(params.sub)}`)
        rows = rows.filter((r) => r.sub !== params.sub)
        return new HttpResponse(null, { status: 204 })
      }),
      http.get(`${ORIGIN}/api/members`, () => HttpResponse.json({ members: [], audit: [], can_manage_admins: true })),
      http.get(`${ORIGIN}/api/notifications`, () => HttpResponse.json({ notifications: [], unread: 0 })),
    )
    mount()
    const user = userEvent.setup()
    await user.click(within(await rowOf('sub-a')).getByRole('button', { name: '승인' }))
    await waitFor(() => {
      expect(screen.getByText('sub-a', { selector: 'code' }).closest('li')).toHaveTextContent('승인됨')
    })
    await user.click(within(await rowOf('sub-b')).getByRole('button', { name: '거절' }))
    await waitFor(() => {
      expect(screen.getByText('sub-b', { selector: 'code' }).closest('li')).toHaveTextContent('거절됨')
    })
    await user.click(within(await rowOf('sub-c')).getByRole('button', { name: '거절 해제' }))
    await waitFor(() => {
      expect(screen.queryByText('sub-c', { selector: 'code' })).toBeNull()
    })
    expect(sent).toEqual(['approve sub-a', 'reject sub-b', 'clear sub-c'])
    expect(calls.length).toBeGreaterThanOrEqual(4)
  })

  it('turns a request another admin decided first (409) read-only after re-reading', async () => {
    let rows: SignupEntry[] = [pending('sub-race')]
    serve(() => rows)
    server.use(
      http.post(`${ORIGIN}/api/signups/:sub/approve`, () => {
        rows = [{ sub: 'sub-race', state: 'rejected', requested_at: T, decided_at: T, decided_by: 'admin-two' }]
        return HttpResponse.json(
          { error: { code: 'conflict', message: 'decided', detail: { reason: 'already_decided' } } },
          { status: 409 },
        )
      }),
      http.get(`${ORIGIN}/api/members`, () => HttpResponse.json({ members: [], audit: [], can_manage_admins: true })),
      http.get(`${ORIGIN}/api/notifications`, () => HttpResponse.json({ notifications: [], unread: 0 })),
    )
    mount()
    const user = userEvent.setup()
    await user.click(within(await rowOf('sub-race')).getByRole('button', { name: '승인' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('다른 관리자가 이미 처리했습니다')
    await waitFor(() => {
      expect(screen.getByText('sub-race', { selector: 'code' }).closest('li')).toHaveTextContent('거절됨')
    })
    expect(within(await rowOf('sub-race')).queryByRole('button', { name: '승인' })).toBeNull()
  })

  it('highlights the request a notification opened, and says so when it is gone', async () => {
    serve(() => [pending('sub-x'), { sub: 'sub-done', state: 'approved', requested_at: T, decided_at: T, decided_by: ADMIN }])
    useUiStore.setState({ signupFocus: { sub: 'sub-done', by: ADMIN } })
    mount()
    expect(await rowOf('sub-done')).toHaveAttribute('aria-current', 'true')
    expect(await rowOf('sub-x')).not.toHaveAttribute('aria-current')
  })

  it('says a focused request is gone, and ignores a focus another account set', async () => {
    serve(() => [pending('sub-x')])
    useUiStore.setState({ signupFocus: { sub: 'sub-gone', by: ADMIN } })
    mount()
    expect(await screen.findByText('이 신청은 더 이상 없습니다')).toBeInTheDocument()
  })

  it('ignores a focus another account set', async () => {
    serve(() => [pending('sub-x')])
    useUiStore.setState({ signupFocus: { sub: 'sub-x', by: 'someone-else' } })
    mount()
    expect(await rowOf('sub-x')).not.toHaveAttribute('aria-current')
    expect(screen.queryByText('이 신청은 더 이상 없습니다')).toBeNull()
  })
})
