import '@testing-library/jest-dom/vitest'

import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { authStatus, ORIGIN } from '../../api/fixtures'
import { queryKeys } from '../../api/queries'
import type { AppTokenEntry, AuthStatus } from '../../api/types'
import { resetBasePath, setBasePath } from '../../api/urls'
import { formatDate } from '../../lib/format'
import { failUnhandled } from '../../test/msw'
import { AppTokensPanel } from './AppTokensPanel'

const server = setupServer()
beforeAll(() => {
  server.listen({ onUnhandledRequest: failUnhandled })
})
afterEach(() => {
  server.resetHandlers()
  resetBasePath()
  vi.restoreAllMocks()
  onlineManager.setOnline(true)
})
afterAll(() => {
  server.close()
})

const URL_ = `${ORIGIN}/api/app-tokens`
const VALUE = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE'
const on: AuthStatus = {
  ...authStatus,
  authenticated: true,
  mode: 'oidc',
  app_tokens: true,
  user: { sub: 'reader-1', is_admin: false },
}

let tokens: AppTokenEntry[]
let requests: string[]
beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  tokens = [
    { id: 7, name: '거실 태블릿', created_at: 1_700_100_000 },
    { id: 3, name: '침실 리더', created_at: 1_700_000_000 },
  ]
  requests = []
})

/** A server that keeps `tokens` the way the real one does. */
function serve() {
  server.use(
    http.get(URL_, () => {
      requests.push('GET')
      return HttpResponse.json({ tokens })
    }),
    http.post(URL_, async ({ request }) => {
      const { name } = (await request.json()) as { name: string }
      requests.push(`POST ${name}`)
      const entry = { id: 9, name, created_at: 1_700_200_000 }
      tokens = [entry, ...tokens]
      return HttpResponse.json({ ...entry, token: VALUE }, { status: 201 })
    }),
    http.delete(`${URL_}/:id`, ({ params }) => {
      requests.push(`DELETE ${String(params.id)}`)
      tokens = tokens.filter((t) => t.id !== Number(params.id))
      return new HttpResponse(null, { status: 204 })
    }),
  )
}

const refuse = (status: number, code: string, reason?: string) => () =>
  HttpResponse.json(
    { error: { code, message: `server text ${VALUE}`, detail: reason === undefined ? {} : { reason } } },
    { status },
  )

function mount(status: AuthStatus = on) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(queryKeys.auth.status, status)
  const view = render(
    <QueryClientProvider client={client}>
      <AppTokensPanel />
    </QueryClientProvider>,
  )
  return { client, ...view }
}

const nameField = () => screen.getByLabelText('토큰 이름')
const valueField = () => screen.getByLabelText<HTMLInputElement>('토큰 값')

async function create(user: ReturnType<typeof userEvent.setup>, name = '새 리더') {
  await screen.findByText('침실 리더')
  await user.type(nameField(), name)
  await user.click(screen.getByRole('button', { name: '만들기' }))
  await screen.findByLabelText('토큰 값')
}

describe('AppTokensPanel: where it shows', () => {
  it.each<[string, AuthStatus]>([
    ['oidc with the catalogue off', { ...authStatus, authenticated: true, mode: 'oidc', user: { sub: 'reader-1', is_admin: true } }],
    ['password mode', { ...authStatus, authenticated: true, mode: 'password' }],
    ['no authentication', { ...authStatus, auth_required: false, mode: 'none' }],
  ])('%s: nothing is drawn and nothing is asked', async (_, status) => {
    serve()
    const { container } = mount(status)
    await Promise.resolve()
    expect(container).toBeEmptyDOMElement()
    expect(requests).toEqual([])
  })

  it('a member who is not an administrator sees the names and when they were made', async () => {
    serve()
    mount()
    const rows = await within(await screen.findByRole('list', { name: '앱 토큰 목록' })).findAllByRole('listitem')
    expect(rows.map((r) => r.textContent)).toEqual([
      `거실 태블릿${formatDate(1_700_100_000)}에 만듦폐기`,
      `침실 리더${formatDate(1_700_000_000)}에 만듦폐기`,
    ])
  })
})

describe('AppTokensPanel: what to put in the reader', () => {
  it.each([
    ['', '/opds/v1.2/catalog'],
    ['/reader', '/reader/opds/v1.2/catalog'],
  ])('base path "%s": the address is this server’s', async (base, path) => {
    setBasePath(base)
    server.use(http.get(`${ORIGIN}${base}/api/app-tokens`, () => HttpResponse.json({ tokens: [] })))
    mount()
    expect(await screen.findByTestId('opds-address')).toHaveTextContent(`${window.location.origin}${path}`)
    expect(await screen.findByText('만든 토큰이 없습니다.')).toBeInTheDocument()
  })

  it('says it does not expire, outlives a logout, and what goes in each field', async () => {
    serve()
    mount()
    const panel = await screen.findByTestId('app-tokens-panel')
    for (const words of ['만료되지 않고', '로그아웃해도', '잃어버리면', '아무 값이나 넣으세요. 비워 두면 안 됩니다.', '여기서 만든 토큰'])
      expect(panel).toHaveTextContent(words)
  })
})

describe('AppTokensPanel: the value is seen once', () => {
  it('shows it after the create, focused and selected, and drops it on 닫기', async () => {
    serve()
    const user = userEvent.setup()
    const { client } = mount()
    await create(user, '  새 리더 ')
    expect(requests).toContain('POST 새 리더')
    const field = valueField()
    expect(field).toHaveValue(VALUE)
    expect(field).toHaveAttribute('readonly')
    expect(field).toHaveFocus()
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, VALUE.length])
    expect(screen.getByTestId('app-tokens-panel')).toHaveTextContent('닫으면 다시 볼 수 없습니다')
    expect(screen.queryByLabelText('토큰 이름')).toBeNull()
    expect(await screen.findByText('새 리더')).toBeInTheDocument()

    const kept = JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage), window.location.href])
    expect(kept).not.toContain(VALUE)
    expect(JSON.stringify(client.getQueryCache().getAll().map((q) => q.state.data))).not.toContain(VALUE)

    await user.click(screen.getByRole('button', { name: '닫기' }))
    expect(document.body.innerHTML).not.toContain(VALUE)
    expect(nameField()).toHaveValue('')
    expect(nameField()).toHaveFocus()
    await waitFor(() => {
      expect(JSON.stringify(client.getMutationCache().getAll().map((m) => m.state.data))).not.toContain(VALUE)
    })
  })

  it('is gone after the panel is closed and opened again', async () => {
    serve()
    const user = userEvent.setup()
    const { client, unmount } = mount()
    await create(user)
    unmount()
    await waitFor(() => {
      expect(JSON.stringify(client.getMutationCache().getAll().map((m) => m.state.data))).not.toContain(VALUE)
    })
    render(
      <QueryClientProvider client={client}>
        <AppTokensPanel />
      </QueryClientProvider>,
    )
    expect(await screen.findByText('새 리더')).toBeInTheDocument()
    expect(screen.queryByLabelText('토큰 값')).toBeNull()
  })

  it('복사 puts it on the clipboard and says so', async () => {
    serve()
    const user = userEvent.setup()
    mount()
    await create(user)
    await user.click(screen.getByRole('button', { name: '복사' }))
    expect(await navigator.clipboard.readText()).toBe(VALUE)
    expect(screen.getByRole('status')).toHaveTextContent('복사했습니다')
  })

  it.each(['absent', 'refusing'])('with the clipboard %s, 복사 selects the value to copy by hand', async (how) => {
    serve()
    const user = userEvent.setup()
    mount()
    await create(user)
    vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue(
      (how === 'absent' ? undefined : { writeText: () => Promise.reject(new Error('denied')) }) as unknown as Clipboard,
    )
    await user.click(screen.getByRole('button', { name: '복사' }))
    expect(await screen.findByText('선택해 두었습니다. 직접 복사하세요.')).toBeInTheDocument()
    const field = valueField()
    expect(field).toHaveFocus()
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, VALUE.length])
  })
})

describe('AppTokensPanel: refusals keep the typed name', () => {
  it.each([
    ['ten tokens already', refuse(409, 'conflict', 'token_limit'), '10개까지'],
    ['a name the server refuses', refuse(400, 'bad_request'), '1~40자'],
    ['the catalogue turned off since', refuse(404, 'not_found', 'opds_disabled'), 'OPDS가 꺼져'],
    ['a server error', refuse(500, 'internal'), '처리하지 못했습니다'],
    ['no connection', () => HttpResponse.error(), '보내지 못했습니다'],
  ])('%s', async (_, answer, words) => {
    serve()
    server.use(http.post(URL_, answer))
    const user = userEvent.setup()
    mount()
    await screen.findByText('침실 리더')
    await user.type(nameField(), '새 리더{Enter}')
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(words)
    expect(alert).not.toHaveTextContent(VALUE)
    expect(nameField()).toHaveValue('새 리더')
    expect(screen.queryByLabelText('토큰 값')).toBeNull()
  })

  it('without a connection, says so once and keeps the list it has', async () => {
    serve()
    const user = userEvent.setup()
    mount()
    await screen.findByText('침실 리더')
    server.use(
      http.post(URL_, () => HttpResponse.error()),
      // Answered at once: a dropped connection is retried for seconds before the list fails.
      http.get(URL_, refuse(404, 'not_found', 'opds_disabled')),
    )
    await user.type(nameField(), '새 리더{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('보내지 못했습니다')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.getByText('침실 리더')).toBeInTheDocument()
  })

  it.each([
    ['empty', '   '],
    ['41 characters', '가'.repeat(41)],
  ])('%s is refused before any POST', async (_, name) => {
    serve()
    const user = userEvent.setup()
    mount()
    await screen.findByText('침실 리더')
    await user.type(nameField(), name)
    await user.click(screen.getByRole('button', { name: '만들기' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('1~40자')
    expect(requests.filter((r) => r.startsWith('POST'))).toEqual([])
  })

  it('a list that cannot be read says so instead of looking empty', async () => {
    server.use(http.get(URL_, refuse(404, 'not_found', 'opds_disabled')))
    mount()
    expect(await screen.findByRole('alert')).toHaveTextContent('목록을 불러오지 못했습니다')
    expect(screen.queryByText('만든 토큰이 없습니다.')).toBeNull()
  })
})

describe('AppTokensPanel: a browser that says it is offline', () => {
  // Held writes would be sent on reconnecting, after 취소 or with the dialog closed.
  it('sends the create at once and shows its answer', async () => {
    serve()
    const user = userEvent.setup()
    mount()
    await screen.findByText('침실 리더')
    onlineManager.setOnline(false)
    await user.type(nameField(), '새 리더{Enter}')
    expect(await screen.findByLabelText('토큰 값')).toHaveValue(VALUE)
    expect(requests).toContain('POST 새 리더')
  })

  it('sends the 폐기 at once, and 취소 cannot be pressed while it is under way', async () => {
    serve()
    let answer: () => void = () => undefined
    server.use(
      http.delete(`${URL_}/:id`, async ({ params }) => {
        requests.push(`DELETE ${String(params.id)}`)
        await new Promise<void>((resolve) => {
          answer = resolve
        })
        tokens = tokens.filter((t) => t.id !== Number(params.id))
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const user = userEvent.setup()
    mount()
    await screen.findByText('침실 리더')
    onlineManager.setOnline(false)
    const li = within(screen.getByText('침실 리더').closest('li') as HTMLElement)
    await user.click(li.getByRole('button', { name: '침실 리더 폐기' }))
    await user.click(li.getByRole('button', { name: '침실 리더 폐기 확인' }))
    await waitFor(() => {
      expect(requests).toContain('DELETE 3')
    })
    expect(li.getByRole('button', { name: '취소' })).toBeDisabled()
    onlineManager.setOnline(true)
    answer()
    await waitFor(() => {
      expect(screen.queryByText('침실 리더')).toBeNull()
    })
  })
})

describe('AppTokensPanel: the list after a write', () => {
  it('is read again once the browser is back online', async () => {
    serve()
    const user = userEvent.setup()
    mount()
    await screen.findByText('침실 리더')
    onlineManager.setOnline(false)
    await user.type(nameField(), '새 리더{Enter}')
    await screen.findByLabelText('토큰 값')
    expect(screen.queryByText('새 리더')).toBeNull()
    onlineManager.setOnline(true)
    expect(await screen.findByText('새 리더')).toBeInTheDocument()
  })

  it('that cannot be read after a write that worked says so, beside the rows it has', async () => {
    serve()
    const user = userEvent.setup()
    mount()
    await screen.findByText('침실 리더')
    server.use(http.get(URL_, refuse(404, 'not_found', 'opds_disabled')))
    await user.type(nameField(), '새 리더{Enter}')
    await screen.findByLabelText('토큰 값')
    expect(await screen.findByRole('alert')).toHaveTextContent('목록을 불러오지 못했습니다')
    expect(screen.getByText('침실 리더')).toBeInTheDocument()
  })
})

describe('AppTokensPanel: 폐기', () => {
  const row = (name: string) => {
    const li = screen.getByText(name).closest('li')
    if (li === null) throw new Error(`no row ${name}`)
    return within(li)
  }

  it('asks once more, by keyboard alone, then deletes that one and keeps the focus', async () => {
    serve()
    const user = userEvent.setup()
    mount()
    await screen.findByText('침실 리더')
    const button = row('침실 리더').getByRole('button', { name: '침실 리더 폐기' })
    button.focus()
    await user.keyboard('{Enter}')
    expect(row('침실 리더').getByRole('button', { name: '취소' })).toHaveFocus()
    expect(requests.filter((r) => r.startsWith('DELETE'))).toEqual([])
    await user.keyboard('{Enter}')
    expect(row('침실 리더').getByRole('button', { name: '침실 리더 폐기' })).toHaveFocus()

    await user.keyboard('{Enter}')
    await user.tab({ shift: true })
    expect(row('침실 리더').getByRole('button', { name: '침실 리더 폐기 확인' })).toHaveFocus()
    await user.keyboard('{Enter}')
    await waitFor(() => {
      expect(screen.queryByText('침실 리더')).toBeNull()
    })
    expect(requests.filter((r) => r.startsWith('DELETE'))).toEqual(['DELETE 3'])
    expect(screen.getByText('거실 태블릿')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '리더용 앱 토큰' })).toHaveFocus()
  })

  it('one already revoked elsewhere goes from the list and the focus goes to the title', async () => {
    serve()
    server.use(
      http.delete(`${URL_}/:id`, ({ params }) => {
        tokens = tokens.filter((t) => t.id !== Number(params.id))
        return refuse(404, 'not_found')()
      }),
    )
    const user = userEvent.setup()
    mount()
    await screen.findByText('침실 리더')
    await user.click(row('침실 리더').getByRole('button', { name: '침실 리더 폐기' }))
    await user.click(row('침실 리더').getByRole('button', { name: '침실 리더 폐기 확인' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('이미 폐기된 토큰입니다')
    expect(screen.queryByText('침실 리더')).toBeNull()
    expect(screen.getByRole('heading', { name: '리더용 앱 토큰' })).toHaveFocus()
  })

  it('a refused 폐기 says why and leaves the row', async () => {
    serve()
    server.use(http.delete(`${URL_}/:id`, refuse(500, 'internal')))
    const user = userEvent.setup()
    mount()
    await screen.findByText('침실 리더')
    await user.click(row('침실 리더').getByRole('button', { name: '침실 리더 폐기' }))
    await user.click(row('침실 리더').getByRole('button', { name: '침실 리더 폐기 확인' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('처리하지 못했습니다')
    expect(row('침실 리더').getByRole('button', { name: '침실 리더 폐기' })).toHaveFocus()
  })
})
