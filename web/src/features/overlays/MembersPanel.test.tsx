import '@testing-library/jest-dom/vitest'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { authStatus, ORIGIN } from '../../api/fixtures'
import { queryKeys } from '../../api/queries'
import type { AuthStatus, MembersResponse } from '../../api/types'
import { resetBasePath } from '../../api/urls'
import { failUnhandled } from '../../test/msw'
import { formatDate } from '../../lib/format'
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

describe('MembersPanel rows', () => {
  it('gives every row a picture, the whole id behind a press, and a copy of it', async () => {
    server.use(http.get(`${ORIGIN}/api/members`, () => HttpResponse.json(list())))
    const user = userEvent.setup()
    mount({ sub: 'boss-0001-config', is_admin: true })
    await screen.findByText('동생')
    const rows = within(screen.getByRole('list', { name: '회원 목록' })).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row.querySelector('[data-avatar]')).not.toBeNull()
    const sibling = rows[1]
    if (sibling === undefined) throw new Error('no second row')
    await user.click(within(sibling).getByRole('button', { name: /전체 보기/ }))
    expect(within(sibling).getByText('sibling-0001-app').textContent).toBe('sibling-0001-app')
    await user.click(within(sibling).getByRole('button', { name: /복사/ }))
    expect(await navigator.clipboard.readText()).toBe('sibling-0001-app')
    expect(within(sibling).getByRole('status')).toHaveTextContent('복사했습니다')
  })

  it('says where each row came from: when and by whom for an app row, the file for a configured one', async () => {
    server.use(http.get(`${ORIGIN}/api/members`, () => HttpResponse.json(list())))
    mount({ sub: 'boss-0001-config', is_admin: true })
    await screen.findByText('동생')
    const [boss, sibling] = within(screen.getByRole('list', { name: '회원 목록' })).getAllByRole('listitem')
    expect(sibling).toHaveTextContent('앱에서 추가')
    expect(sibling).toHaveTextContent(formatDate(1_700_000_000))
    expect(sibling).toHaveTextContent('추가한 사람 boss-000…')
    expect(boss).toHaveTextContent('관리자')
    expect(boss).toHaveTextContent('설정 파일에 적혀 있어 추가 시각이 없습니다')
  })
})

describe('MembersPanel add form', () => {
  const posted: unknown[] = []
  beforeEach(() => {
    posted.length = 0
    server.use(
      http.get(`${ORIGIN}/api/members`, () => HttpResponse.json(list())),
      http.post(`${ORIGIN}/api/members`, async ({ request }) => {
        const body = (await request.json()) as { sub: string; note: string }
        posted.push(body)
        return HttpResponse.json({ ...body, role: 'member', source: 'app' }, { status: 201 })
      }),
    )
  })

  async function ready() {
    mount({ sub: 'boss-0001-config', is_admin: true })
    await screen.findByText('동생')
    return userEvent.setup()
  }

  it('says what the 사용자 ID is and where to find it, and what the note is for', async () => {
    await ready()
    const guide = screen.getByTestId('member-guide')
    expect(guide).toHaveTextContent('사용자 ID')
    expect(guide).toHaveTextContent('들어올 수 없습니다')
    expect(guide).toHaveTextContent('메모')
    expect(screen.getByLabelText('사용자 ID').getAttribute('aria-describedby')).toContain(guide.id)
  })

  it.each(['button', 'enter in 메모'] as const)('an empty id by %s is the app’s words beside the field, and no POST', async (how) => {
    const user = await ready()
    const field = screen.getByLabelText('사용자 ID')
    if (how === 'button') await user.click(screen.getByRole('button', { name: '추가' }))
    else await user.type(screen.getByLabelText('메모'), '누나{Enter}')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('사용자 ID를 입력하세요')
    expect(field.getAttribute('aria-describedby')).toContain(alert.id)
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field.closest('form')).toHaveAttribute('novalidate')
    expect(posted).toEqual([])
  })

  it.each([
    ['a character outside the rule', 'abc/def', '', '영문·숫자와 - _ . :'],
    ['a space inside', 'abc def', '', '영문·숫자와 - _ . :'],
    ['129 characters', 'a'.repeat(129), '', '128자 이하'],
    ['a 41-character note', 'abc', 'x'.repeat(41), '40자 이하'],
    ['a BOM the server does not trim', '\uFEFFabc', '', '영문·숫자와 - _ . :'],
  ])('%s is refused before any POST, naming the rule', async (_, sub, note, words) => {
    const user = await ready()
    fireEvent.change(screen.getByLabelText('사용자 ID'), { target: { value: sub } })
    fireEvent.change(screen.getByLabelText('메모'), { target: { value: note } })
    await user.click(screen.getByRole('button', { name: '추가' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(words)
    expect(posted).toEqual([])
  })

  it.each([
    ['spaces and a line break around it', '  new-1\n', 'new-1'],
    ['a NEL the server trims as well', '\u0085new-1\u3000', 'new-1'],
    ['exactly 128 characters', 'a'.repeat(128), 'a'.repeat(128)],
  ])('sends %s as the server will read it', async (_, sub, sent) => {
    const user = await ready()
    fireEvent.change(screen.getByLabelText('사용자 ID'), { target: { value: sub } })
    fireEvent.change(screen.getByLabelText('메모'), { target: { value: ' 😀'.repeat(20) } })
    await user.click(screen.getByRole('button', { name: '추가' }))
    await waitFor(() => {
      expect(posted).toEqual([{ sub: sent, note: ' 😀'.repeat(20).trim() }])
    })
    await waitFor(() => {
      expect(screen.getByLabelText('사용자 ID')).toHaveValue('')
    })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('clears the message once the id is fixed', async () => {
    const user = await ready()
    await user.click(screen.getByRole('button', { name: '추가' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    await user.type(screen.getByLabelText('사용자 ID'), 'ok-1')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
