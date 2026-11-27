import '@testing-library/jest-dom/vitest'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { authStatus } from '../../api/fixtures'
import type { AuthUser } from '../../api/types'
import { queryKeys, SAVE_PROGRESS_MUTATION_KEY } from '../../api/queries'
import { resetBasePath, setBasePath } from '../../api/urls'
import { settleMutations } from '../viewer/settleMutations'
import { useViewerKeys } from '../viewer/useViewerKeys'
import { ShellLogout, SidebarLogout } from './SidebarLogout'

afterEach(() => {
  resetBasePath()
})

/** Whether each form submit that reached the document had been held back by the component. */
function submitsPrevented(): boolean[] {
  const seen: boolean[] = []
  const record = (event: Event): void => {
    seen.push(event.defaultPrevented)
    event.preventDefault()
  }
  document.addEventListener('submit', record)
  afterCleanup.push(() => {
    document.removeEventListener('submit', record)
  })
  return seen
}
const afterCleanup: (() => void)[] = []
afterEach(() => {
  afterCleanup.splice(0).forEach((undo) => {
    undo()
  })
})

describe('SidebarLogout', () => {
  it('is a top-level urlencoded POST to the local logout', () => {
    setBasePath('/reader')
    render(<SidebarLogout rail={false} />)
    const form = screen.getByRole('button', { name: '로그아웃' }).closest('form')
    expect(form?.getAttribute('action')).toBe('/reader/api/auth/logout')
    expect(form?.method).toBe('post')
    expect(form?.enctype).toBe('application/x-www-form-urlencoded')
  })

  it('keeps its name in the icon rail', () => {
    render(<SidebarLogout rail={true} />)
    expect(screen.getByRole('button', { name: '로그아웃' })).toBeInTheDocument()
  })

  describe('with a write in flight', () => {
    type Result = 'settled' | 'timeout'
    const open = () => vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => undefined)
    const never = () => new Promise<Result>(() => undefined)

    it('with nothing to wait for (null) leaves the click to the form POST and keeps its label', () => {
      const beforeSubmit = vi.fn(() => null)
      render(<SidebarLogout rail={false} beforeSubmit={beforeSubmit} />)
      const prevented = submitsPrevented()
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      expect(beforeSubmit).toHaveBeenCalledOnce()
      expect(prevented).toEqual([false])
      expect(screen.getByRole('button', { name: '로그아웃' })).toBeInTheDocument()
    })

    it('posts at once when nothing is in flight', async () => {
      const submit = open()
      render(<SidebarLogout rail={false} beforeSubmit={() => Promise.resolve('settled')} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      await waitFor(() => {
        expect(submit).toHaveBeenCalledOnce()
      })
      submit.mockRestore()
    })

    it('says 저장 중… and posts only after the write has settled', async () => {
      const submit = open()
      let settle: (value: Result) => void = () => undefined
      render(<SidebarLogout rail={false} beforeSubmit={() => new Promise<Result>((resolve) => (settle = resolve))} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      const saving = screen.getByRole('button', { name: '저장 중…' })
      expect(saving, 'keeps the keyboard focus a disabled button would drop to the page').toBeEnabled()
      expect(saving).toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(saving)
      expect(submit, 'a second press while saving posts nothing').not.toHaveBeenCalled()
      expect(submit).not.toHaveBeenCalled()
      settle('settled')
      await waitFor(() => {
        expect(submit).toHaveBeenCalledOnce()
      })
      submit.mockRestore()
    })

    it('after the limit offers 저장 없이 로그아웃 and does not post by itself', async () => {
      const submit = open()
      const beforeSubmit = vi.fn<() => Promise<Result>>().mockResolvedValueOnce('timeout').mockReturnValue(never())
      render(<SidebarLogout rail={false} beforeSubmit={beforeSubmit} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      const leave = await screen.findByRole('button', { name: '저장 없이 로그아웃' })
      expect(leave).toBeEnabled()
      expect(screen.getByRole('status')).toHaveTextContent('읽은 위치 저장이 아직 끝나지 않았습니다')
      expect(submit, 'no POST without the reader choosing').not.toHaveBeenCalled()
      submit.mockRestore()
    })

    it('keeps waiting past the limit and posts when the write is done', async () => {
      const submit = open()
      const beforeSubmit = vi.fn<() => Promise<Result>>().mockResolvedValueOnce('timeout').mockResolvedValueOnce('settled')
      render(<SidebarLogout rail={false} beforeSubmit={beforeSubmit} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      await waitFor(() => {
        expect(submit).toHaveBeenCalledOnce()
      })
      expect(beforeSubmit).toHaveBeenCalledTimes(2)
      submit.mockRestore()
    })

    it('posts on a click of 저장 없이 로그아웃, and the late write does not post again', async () => {
      const submit = open()
      let settle: (value: Result) => void = () => undefined
      const beforeSubmit = vi
        .fn<() => Promise<Result>>()
        .mockResolvedValueOnce('timeout')
        .mockReturnValue(new Promise<Result>((resolve) => (settle = resolve)))
      render(<SidebarLogout rail={false} beforeSubmit={beforeSubmit} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      const leave = await screen.findByRole('button', { name: '저장 없이 로그아웃' })
      const posted = fireEvent.click(leave)
      expect(posted, 'the click is the form POST itself, not cancelled').toBe(true)
      settle('settled')
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(submit, 'the programmatic submit is not used for the click').not.toHaveBeenCalled()
      submit.mockRestore()
    })
  })


  describe('in the shell (ShellLogout)', () => {
    const inShell = (client: QueryClient) =>
      render(
        <QueryClientProvider client={client}>
          <ShellLogout rail={false} />
        </QueryClientProvider>,
      )

    it.each([
      ['nothing in flight', false],
      ['only a rescan in flight: it waits for page writes, nothing else', true],
    ] as const)('leaves the click to the form POST with %s, and never says 저장 중…', (_, rescan) => {
      const client = new QueryClient()
      if (rescan) {
        void client
          .getMutationCache()
          .build(client, { mutationFn: () => new Promise<void>(() => undefined) })
          .execute(undefined)
      }
      inShell(client)
      const prevented = submitsPrevented()
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      expect(prevented, 'one submit, not held back').toEqual([false])
      expect(screen.queryByRole('button', { name: '저장 중…' })).toBeNull()
      expect(screen.getByRole('button', { name: '로그아웃' })).not.toHaveAttribute('aria-disabled', 'true')
    })

    it.each(['lands', 'fails'] as const)('waits for the write left in flight, and posts once when it %s', async (end) => {
      vi.useFakeTimers()
      const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => undefined)
      try {
        const client = new QueryClient()
        let finish: () => void = () => undefined
        const write = client
          .getMutationCache()
          .build(client, {
            mutationKey: SAVE_PROGRESS_MUTATION_KEY,
            mutationFn: () =>
              new Promise<void>((resolve, reject) => (finish = end === 'lands' ? resolve : () => { reject(new Error('500')); })),
          })
          .execute(undefined)
          .catch(() => undefined)
        inShell(client)
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
        await act(async () => {
          await vi.advanceTimersByTimeAsync(5_000)
        })
        expect(screen.getByRole('button', { name: '저장 중…' })).toHaveAttribute('aria-disabled', 'true')
        expect(submit, 'nothing posted while the write is in flight').not.toHaveBeenCalled()
        finish()
        await write
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100)
        })
        expect(submit).toHaveBeenCalledOnce()
      } finally {
        submit.mockRestore()
        vi.useRealTimers()
      }
    })

    it('posts nothing when it unmounts while waiting, as the viewer’s does', async () => {
      vi.useFakeTimers()
      const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => undefined)
      try {
        const client = new QueryClient()
        let land: () => void = () => undefined
        const write = client
          .getMutationCache()
          .build(client, {
            mutationKey: SAVE_PROGRESS_MUTATION_KEY,
            mutationFn: () => new Promise<void>((resolve) => (land = resolve)),
          })
          .execute(undefined)
        const view = inShell(client)
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1_000)
        })
        expect(screen.getByRole('button', { name: '저장 중…' })).toBeInTheDocument()
        view.unmount()
        land()
        await write
        await act(async () => {
          await vi.advanceTimersByTimeAsync(31_000)
        })
        expect(submit).not.toHaveBeenCalled()
      } finally {
        submit.mockRestore()
        vi.useRealTimers()
      }
    })
  })

  it('waits past 60 s of no input without posting, then posts once when the write lands', async () => {
    vi.useFakeTimers()
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => undefined)
    try {
      const client = new QueryClient()
      let land: () => void = () => undefined
      const write = client
        .getMutationCache()
        .build(client, { mutationFn: () => new Promise<void>((resolve) => (land = resolve)) })
        .execute(undefined)
      render(<SidebarLogout rail={false} beforeSubmit={() => settleMutations(client)} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_100)
      })
      expect(screen.getByRole('button', { name: '저장 없이 로그아웃' })).toBeInTheDocument()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000)
      })
      expect(submit, 'nothing posted at 60 s').not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: '저장 없이 로그아웃' })).toBeInTheDocument()
      land()
      await write
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100)
      })
      expect(submit).toHaveBeenCalledOnce()
    } finally {
      submit.mockRestore()
      vi.useRealTimers()
    }
  })

  describe('in the viewer, whose Space turns the page', () => {
    function Viewer({ onNext, beforeSubmit }: { onNext: () => void; beforeSubmit: () => Promise<'settled' | 'timeout'> }) {
      useViewerKeys({
        dir: 'ltr',
        onNext,
        onPrev: () => undefined,
        onToggleStrip: () => undefined,
        onToggleFullscreen: () => undefined,
        onToggleChrome: () => undefined,
        onExit: () => undefined,
        onSetMode: () => undefined,
      })
      return <SidebarLogout rail={false} beforeSubmit={beforeSubmit} />
    }
    const keys = [
      { key: ' ', code: 'Space' },
      { key: 'Enter', code: 'Enter' },
    ]

    it.each(['로그아웃', '저장 중…', '저장 없이 로그아웃'])('Space and Enter on %s stay the button’s', async (name) => {
      const onNext = vi.fn()
      const beforeSubmit = vi
        .fn<() => Promise<'settled' | 'timeout'>>()
        .mockResolvedValueOnce(name === '저장 없이 로그아웃' ? 'timeout' : 'settled')
        .mockReturnValue(new Promise(() => undefined))
      if (name === '저장 중…') beforeSubmit.mockReset().mockReturnValue(new Promise(() => undefined))
      render(<Viewer onNext={onNext} beforeSubmit={beforeSubmit} />)
      if (name !== '로그아웃') fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      const button = await screen.findByRole('button', { name })
      button.focus()
      for (const key of keys) fireEvent.keyDown(button, key)
      expect(onNext, 'no page turn').not.toHaveBeenCalled()
    })

    it('leaves Space to the viewer when the button does not have the focus', () => {
      const onNext = vi.fn()
      render(<Viewer onNext={onNext} beforeSubmit={() => Promise.resolve('settled')} />)
      fireEvent.keyDown(document.body, { key: ' ', code: 'Space' })
      expect(onNext).toHaveBeenCalledOnce()
    })
  })
  describe('who is signed in (ShellLogout)', () => {
    const SUB = '01a173a5-7c1e-7d2a-9b11-0123456789ab'
    const signedIn = (rail: boolean, user: AuthUser | undefined) => {
      const client = new QueryClient()
      client.setQueryData(queryKeys.auth.status, {
        ...authStatus,
        authenticated: user !== undefined,
        mode: 'oidc',
        user,
      })
      render(
        <QueryClientProvider client={client}>
          <ShellLogout rail={rail} />
        </QueryClientProvider>,
      )
    }

    it.each([false, true])('sits above the logout with the session’s own id (admin: %s)', (isAdmin) => {
      signedIn(false, { sub: SUB, is_admin: isAdmin })
      const row = screen.getByTestId('self-row')
      expect(row.querySelector('[data-avatar]')).toHaveAttribute('aria-hidden', 'true')
      expect(row).toHaveTextContent('01a173a5…')
      fireEvent.click(screen.getByRole('button', { name: /전체 보기/ }))
      expect(screen.getByText(SUB).textContent).toBe(SUB)
      const logout = screen.getByRole('button', { name: '로그아웃' })
      expect(row.compareDocumentPosition(logout) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    it('in the rail is the picture alone, named with the whole id', () => {
      signedIn(true, { sub: SUB, is_admin: false })
      expect(screen.getByRole('img', { name: `사용자 ID ${SUB}` })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /전체 보기/ })).toBeNull()
    })

    it('names the session by its name, then its email, then the short id (E-80)', () => {
      signedIn(false, { sub: SUB, is_admin: false, name: '홍길동', email: 'hong@example.test' })
      expect(screen.getByTestId('self-name')).toHaveTextContent(/^홍길동$/)
      cleanup()
      signedIn(false, { sub: SUB, is_admin: false, email: 'hong@example.test' })
      expect(screen.getByTestId('self-name')).toHaveTextContent(/^hong@example\.test$/)
      cleanup()
      signedIn(false, { sub: SUB, is_admin: false })
      expect(screen.queryByTestId('self-name')).toBeNull()
      expect(screen.getByTestId('self-row')).toHaveTextContent('01a173a5…')
    })

    it('draws the session’s own picture, and keeps the whole id one click away', () => {
      signedIn(false, { sub: SUB, is_admin: false, name: '홍길동', avatar_url: '/api/auth/avatar' })
      const row = screen.getByTestId('self-row')
      expect(row.querySelector('img')).toHaveAttribute('src', '/api/auth/avatar')
      fireEvent.click(screen.getByRole('button', { name: /전체 보기/ }))
      expect(screen.getByText(SUB)).toBeInTheDocument()
    })

    it('prints a name as text, never as markup', () => {
      const name = '<img src=x onerror=alert(1)>'
      signedIn(false, { sub: SUB, is_admin: false, name })
      expect(screen.getByTestId('self-name').textContent).toBe(name)
      expect(screen.getByTestId('self-row').querySelector('img')).toBeNull()
    })

    it('in the rail puts the shown name into the picture’s accessible name', () => {
      signedIn(true, { sub: SUB, is_admin: false, name: '홍길동', avatar_url: '/api/auth/avatar' })
      expect(screen.getByRole('img', { name: `홍길동 · 사용자 ID ${SUB}` })).toBeInTheDocument()
      expect(screen.queryByTestId('self-name')).toBeNull()
    })

    describe('a tab put away and brought back (verify MB-4 #1)', () => {
      const setVisibility = (state: DocumentVisibilityState): void => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
        act(() => {
          document.dispatchEvent(new Event('visibilitychange'))
        })
      }
      afterEach(() => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
        vi.restoreAllMocks()
      })

      // Whoever renders last owns the query's fetcher, so the server is stubbed at fetch.
      const mountWith = (next: () => Promise<unknown>) => {
        vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
          next().then((body) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })),
        )
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        const alice = { sub: SUB, is_admin: true, name: '앨리스', avatar_url: '/api/auth/avatar' }
        client.setQueryData(queryKeys.auth.status, { ...authStatus, authenticated: true, mode: 'oidc', user: alice })
        render(
          <QueryClientProvider client={client}>
            <ShellLogout rail={false} />
          </QueryClientProvider>,
        )
      }

      it('withdraws the profile as the tab is hidden, and shows whoever the server now names', async () => {
        const BOB = '01b0b000-0000-7000-8000-00000000000b'
        let answer: (v: unknown) => void = () => undefined
        mountWith(() => new Promise((resolve) => (answer = resolve)))
        expect(screen.getByTestId('self-name')).toHaveTextContent('앨리스')
        setVisibility('hidden')
        const row = screen.getByTestId('self-row')
        expect(row).not.toHaveTextContent('앨리스')
        expect(row).not.toHaveTextContent('01a173a5')
        expect(row.querySelector('img')).toBeNull()
        setVisibility('visible')
        expect(screen.getByTestId('self-row'), 'still withdrawn until the answer comes').not.toHaveTextContent('앨리스')
        await act(async () => {
          answer({ ...authStatus, authenticated: true, mode: 'oidc', user: { sub: BOB, is_admin: false, name: '밥' } })
          await Promise.resolve()
        })
        expect(await screen.findByTestId('self-name')).toHaveTextContent('밥')
        expect(screen.getByTestId('self-row')).not.toHaveTextContent('앨리스')
      })

      it('an answer that lands after the tab was put away again does not bring the profile back', async () => {
        let answer: (v: unknown) => void = () => undefined
        mountWith(() => new Promise((resolve) => (answer = resolve)))
        setVisibility('hidden')
        setVisibility('visible')
        setVisibility('hidden')
        await act(async () => {
          answer({ ...authStatus, authenticated: true, mode: 'oidc', user: { sub: SUB, is_admin: true, name: '앨리스' } })
          await new Promise((r) => setTimeout(r, 0))
        })
        expect(screen.queryByTestId('self-name')).toBeNull()
      })

      const tell = async (news: unknown): Promise<void> => {
        const other = new BroadcastChannel('shelf.auth')
        other.postMessage(news)
        other.close()
        await act(async () => {
          await new Promise((r) => setTimeout(r, 20))
        })
      }

      it('another tab’s logout withdraws the profile and does not re-read before the POST can land', async () => {
        const next = vi.fn(() => new Promise<unknown>(() => undefined))
        mountWith(next)
        await tell({ kind: 'logout' })
        expect(screen.queryByTestId('self-name')).toBeNull()
        expect(screen.getByTestId('self-row')).not.toHaveTextContent('01a173a5')
        expect(next).not.toHaveBeenCalled()
      })

      it('another tab’s sign-in as someone else withdraws the profile until the re-read names them', async () => {
        const BOB = '01b0b000-0000-7000-8000-00000000000b'
        mountWith(() =>
          Promise.resolve({ ...authStatus, authenticated: true, mode: 'oidc', user: { sub: BOB, is_admin: false, name: '밥' } }),
        )
        await tell({ kind: 'signed-in', sub: BOB })
        expect(await screen.findByTestId('self-name')).toHaveTextContent('밥')
      })

      it('a logout from this tab tells the others, and this tab does not hear itself', async () => {
        const heard: unknown[] = []
        const other = new BroadcastChannel('shelf.auth')
        other.onmessage = (e: MessageEvent) => heard.push(e.data)
        const next = vi.fn(() => new Promise<unknown>(() => undefined))
        mountWith(next)
        fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
        await act(async () => {
          await new Promise((r) => setTimeout(r, 20))
        })
        other.close()
        expect(heard).toContainEqual({ kind: 'logout' })
        expect(screen.getByTestId('self-name'), 'its own news does not withdraw this tab').toHaveTextContent('앨리스')
      })

      it('ignores messages that are not auth news', async () => {
        const next = vi.fn(() => new Promise<unknown>(() => undefined))
        mountWith(next)
        await tell({ kind: 'something' })
        await tell('logout')
        expect(screen.getByTestId('self-name')).toHaveTextContent('앨리스')
        expect(next).not.toHaveBeenCalled()
      })

      it('stays withdrawn when the re-read fails', async () => {
        mountWith(() => Promise.reject(new Error('offline')))
        setVisibility('hidden')
        setVisibility('visible')
        await act(async () => {
          await new Promise((r) => setTimeout(r, 0))
        })
        expect(screen.queryByTestId('self-name')).toBeNull()
      })

      it('withdraws on pagehide, before the back/forward cache stores the page', () => {
        mountWith(() => new Promise(() => undefined))
        act(() => {
          window.dispatchEvent(new Event('pagehide'))
        })
        expect(screen.queryByTestId('self-name')).toBeNull()
      })
    })

    it('is absent without a signed-in user', () => {
      signedIn(false, undefined)
      expect(screen.queryByTestId('self-row')).toBeNull()
      expect(screen.getByRole('button', { name: '로그아웃' })).toBeInTheDocument()
    })
  })
})
