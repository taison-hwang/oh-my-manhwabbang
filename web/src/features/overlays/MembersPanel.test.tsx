import '@testing-library/jest-dom/vitest'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { authStatus, ORIGIN } from '../../api/fixtures'
import { queryKeys } from '../../api/queries'
import type { AuthStatus, MembersResponse } from '../../api/types'
import { resetBasePath } from '../../api/urls'
import { failUnhandled } from '../../test/msw'
import { MembersPanel } from './MembersPanel'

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
  sessionStorage.clear()
})

const list = (over: Partial<MembersResponse> = {}): MembersResponse => ({
  members: [
    { sub: 'boss-0001-config', note: '', role: 'admin', source: 'config' },
    {
      sub: 'sibling-0001-app',
      note: '동생',
      role: 'member',
      source: 'app',
      added_at: 1_700_000_000,
      added_by: 'boss-0001-config',
    },
  ],
  audit: [
    { at: 1_700_000_000, actor: 'boss-0001-config', action: 'add', target: 'sibling-0001-app' },
  ],
  can_manage_admins: true,
  ...over,
})

function mount(user: { sub: string; is_admin: boolean } | null, mode: AuthStatus['mode'] = 'oidc') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  if (user !== null) {
    client.setQueryData(queryKeys.auth.status, { ...authStatus, authenticated: true, mode, user })
  }
  render(
    <QueryClientProvider client={client}>
      <MembersPanel />
    </QueryClientProvider>,
  )
}

describe('MembersPanel', () => {
  it('is absent for a non-admin and outside oidc mode, and asks the server for nothing', () => {
    mount({ sub: 'x', is_admin: false })
    expect(screen.queryByTestId('members-panel')).toBeNull()
  })

  it('is absent in password mode', () => {
    mount({ sub: 'x', is_admin: true }, 'password')
    expect(screen.queryByTestId('members-panel')).toBeNull()
  })

  it('lists members, marks configured rows and offers changes only on app rows', async () => {
    server.use(http.get(`${ORIGIN}/api/members`, () => HttpResponse.json(list())))
    mount({ sub: 'boss-0001-config', is_admin: true })
    expect(await screen.findByText('동생')).toBeInTheDocument()
    expect(screen.getByText(/설정 파일/)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: '제거' })).toHaveLength(1)
    expect(screen.getByRole('button', { name: '관리자 지정' })).toBeInTheDocument()
    expect(screen.getByText(/→ 추가/)).toBeInTheDocument()
  })

  it('hides the admin switch from an administrator who is not a configured one', async () => {
    server.use(
      http.get(`${ORIGIN}/api/members`, () =>
        HttpResponse.json(list({ can_manage_admins: false })),
      ),
    )
    mount({ sub: 'deputy', is_admin: true })
    await screen.findByText('동생')
    expect(screen.queryByRole('button', { name: /관리자 (지정|해제)/ })).toBeNull()
  })

  it('adds a member and keeps the typed values when the server asks for a re-sign-in', async () => {
    let posts = 0
    server.use(
      http.get(`${ORIGIN}/api/members`, () => HttpResponse.json(list())),
      http.post(`${ORIGIN}/api/members`, () => {
        posts += 1
        return posts === 1
          ? HttpResponse.json(
              {
                error: {
                  code: 'forbidden',
                  message: 'sign in again',
                  detail: { reason: 'reauth_required' },
                },
              },
              { status: 403 },
            )
          : HttpResponse.json(
              { sub: 'new-1', note: 'n', role: 'member', source: 'app' },
              { status: 201 },
            )
      }),
    )
    const user = userEvent.setup()
    mount({ sub: 'boss-0001-config', is_admin: true })
    await screen.findByText('동생')
    await user.type(screen.getByLabelText('사용자 ID'), 'new-1')
    await user.type(screen.getByLabelText('메모'), 'n')
    await user.click(screen.getByRole('button', { name: '추가' }))
    await waitFor(() => {
      expect(posts).toBe(1)
    })
    expect(JSON.parse(sessionStorage.getItem('shelf.members.draft') ?? '{}')).toEqual({
      sub: 'new-1',
      note: 'n',
    })

    await user.click(screen.getByRole('button', { name: '추가' }))
    await waitFor(() => {
      expect(screen.getByLabelText('사용자 ID')).toHaveValue('')
    })
    expect(sessionStorage.getItem('shelf.members.draft')).toBeNull()
  })

  it('confirms before removing, then sends the DELETE', async () => {
    let deleted = ''
    server.use(
      http.get(`${ORIGIN}/api/members`, () => HttpResponse.json(list())),
      http.delete(`${ORIGIN}/api/members/:sub`, ({ params }) => {
        deleted = String(params.sub)
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const user = userEvent.setup()
    mount({ sub: 'boss-0001-config', is_admin: true })
    await user.click(await screen.findByRole('button', { name: '제거' }))
    expect(deleted).toBe('')
    await user.click(screen.getByRole('button', { name: '제거 확인' }))
    await waitFor(() => {
      expect(deleted).toBe('sibling-0001-app')
    })
  })

  it('says why a configured row cannot be changed (409 bootstrap_admin)', async () => {
    server.use(
      http.get(`${ORIGIN}/api/members`, () => HttpResponse.json(list())),
      http.patch(`${ORIGIN}/api/members/:sub`, () =>
        HttpResponse.json(
          { error: { code: 'conflict', message: 'x', detail: { reason: 'bootstrap_admin' } } },
          { status: 409 },
        ),
      ),
    )
    const user = userEvent.setup()
    mount({ sub: 'boss-0001-config', is_admin: true })
    await user.click(await screen.findByRole('button', { name: '관리자 지정' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('설정 파일에 적힌 사용자')
  })
})
