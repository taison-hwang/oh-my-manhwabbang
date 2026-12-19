import '@testing-library/jest-dom/vitest'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { authStatus } from '../../api/fixtures'
import type { AuthStatus, AuthUser } from '../../api/types'
import { queryKeys, SAVE_PROGRESS_MUTATION_KEY } from '../../api/queries'
import { resetBasePath, setBasePath } from '../../api/urls'
import { settleMutations } from '../viewer/settleMutations'
import { useViewerKeys } from '../viewer/useViewerKeys'
import { HeaderAccount, LogoutButton } from './LogoutButton'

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

describe('LogoutButton', () => {
  it('is a top-level urlencoded POST to the local logout', () => {
    setBasePath('/reader')
    render(<LogoutButton compact={false} />)
    const form = screen.getByRole('button', { name: '로그아웃' }).closest('form')
    expect(form?.getAttribute('action')).toBe('/reader/api/auth/logout')
    expect(form?.method).toBe('post')
    expect(form?.enctype).toBe('application/x-www-form-urlencoded')
  })

  it('keeps its name when it is the icon alone', () => {
    render(<LogoutButton compact={true} />)
    expect(screen.getByRole('button', { name: '로그아웃' })).toBeInTheDocument()
  })

  describe('with a write in flight', () => {
    type Result = 'settled' | 'timeout'
    const open = () => vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => undefined)
    const never = () => new Promise<Result>(() => undefined)

    it('with nothing to wait for (null) leaves the click to the form POST and keeps its label', () => {
      const beforeSubmit = vi.fn(() => null)
      render(<LogoutButton compact={false} beforeSubmit={beforeSubmit} />)
      const prevented = submitsPrevented()
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      expect(beforeSubmit).toHaveBeenCalledOnce()
      expect(prevented).toEqual([false])
      expect(screen.getByRole('button', { name: '로그아웃' })).toBeInTheDocument()
    })

    it('posts at once when nothing is in flight', async () => {
      const submit = open()
      render(<LogoutButton compact={false} beforeSubmit={() => Promise.resolve('settled')} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      await waitFor(() => {
        expect(submit).toHaveBeenCalledOnce()
      })
      submit.mockRestore()
    })

    it('says 저장 중… and posts only after the write has settled', async () => {
      const submit = open()
      let settle: (value: Result) => void = () => undefined
      render(<LogoutButton compact={false} beforeSubmit={() => new Promise<Result>((resolve) => (settle = resolve))} />)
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

    it('tells the other tabs at the press, while 저장 중… still waits and before any POST (MB-4 9b)', async () => {
      const submit = open()
      const heard: unknown[] = []
      const other = new BroadcastChannel('shelf.auth')
      other.onmessage = (e: MessageEvent) => heard.push(e.data)
      render(<LogoutButton compact={false} beforeSubmit={() => new Promise<Result>(() => undefined)} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      expect(screen.getByRole('button', { name: '저장 중…' })).toBeInTheDocument()
      await waitFor(() => {
        expect(heard).toContainEqual({ kind: 'logout' })
      })
      expect(submit).not.toHaveBeenCalled()
      other.close()
      submit.mockRestore()
    })

    it('after the limit offers 저장 없이 로그아웃 and does not post by itself', async () => {
      const submit = open()
      const beforeSubmit = vi.fn<() => Promise<Result>>().mockResolvedValueOnce('timeout').mockReturnValue(never())
      render(<LogoutButton compact={false} beforeSubmit={beforeSubmit} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      const leave = await screen.findByRole('button', { name: '저장 없이 로그아웃' })
      expect(leave).toBeEnabled()
      expect(screen.getByRole('status')).toHaveTextContent('읽은 위치 저장이 아직 끝나지 않았습니다')
      expect(submit, 'no POST without the reader choosing').not.toHaveBeenCalled()
      submit.mockRestore()
    })

    it('after the limit the bar button still reads 저장 중… and 저장 없이 로그아웃 lives in the notice under the bar (MB-6 r3)', async () => {
      const submit = open()
      const beforeSubmit = vi.fn<() => Promise<Result>>().mockResolvedValueOnce('timeout').mockReturnValue(never())
      render(<LogoutButton compact={false} beforeSubmit={beforeSubmit} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      const leave = await screen.findByRole('button', { name: '저장 없이 로그아웃' })
      expect(screen.getByRole('status')).toContainElement(leave)
      const held = screen.getByRole('button', { name: '저장 중…' })
      expect(held).toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(held)
      expect(submit, 'the held button does not post').not.toHaveBeenCalled()
      submit.mockRestore()
    })

    it('says 저장 중… in the notice under the bar while the write lands, even with the icon-only button', async () => {
      const beforeSubmit = vi.fn<() => Promise<Result>>().mockReturnValue(never())
      render(<LogoutButton compact beforeSubmit={beforeSubmit} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      expect(await screen.findByRole('status')).toHaveTextContent('저장 중…')
    })

    it('keeps waiting past the limit and posts when the write is done', async () => {
      const submit = open()
      const beforeSubmit = vi.fn<() => Promise<Result>>().mockResolvedValueOnce('timeout').mockResolvedValueOnce('settled')
      render(<LogoutButton compact={false} beforeSubmit={beforeSubmit} />)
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
      render(<LogoutButton compact={false} beforeSubmit={beforeSubmit} />)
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


  describe('in the shell (HeaderAccount)', () => {
    const inShell = (client: QueryClient) => {
      client.setQueryData(queryKeys.auth.status, {
        ...authStatus,
        authenticated: true,
        mode: 'oidc',
        user: { sub: 'sub-x', is_admin: false, name: '홍길동' },
      })
      return render(
        <QueryClientProvider client={client}>
          <HeaderAccount />
        </QueryClientProvider>,
      )
    }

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
      render(<LogoutButton compact={false} beforeSubmit={() => settleMutations(client)} />)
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
        onTogglePeek: () => undefined,
        onExit: () => undefined,
        onSetMode: () => undefined,
      })
      return <LogoutButton compact={false} beforeSubmit={beforeSubmit} />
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
  describe('who is signed in, at the header’s right (HeaderAccount, MB-6)', () => {
    const SUB = '01a173a5-7c1e-7d2a-9b11-0123456789ab'
    const signedIn = (user: AuthUser | undefined, extra: Partial<AuthStatus> = {}) => {
      const client = new QueryClient()
      client.setQueryData(queryKeys.auth.status, {
        ...authStatus,
        authenticated: user !== undefined,
        mode: 'oidc',
        user,
        ...extra,
      })
      return render(
        <QueryClientProvider client={client}>
          <HeaderAccount />
        </QueryClientProvider>,
      )
    }
    /** Every string the area shows or names: text, title, aria-label, aria-describedby targets. */
    const everything = (area: HTMLElement): string => {
      const parts = [area.textContent ?? '']
      for (const el of [area, ...area.querySelectorAll('*')]) {
        for (const a of ['title', 'aria-label', 'alt']) parts.push(el.getAttribute(a) ?? '')
        for (const id of (el.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean)) {
          parts.push(document.getElementById(id)?.textContent ?? '')
        }
      }
      return parts.join('\n')
    }
    const noSub = (area: HTMLElement) => {
      const all = everything(area)
      expect(all).not.toContain(SUB)
      expect(all).not.toContain(SUB.slice(0, 8))
    }

    it.each([false, true])('is the picture, the name and the one logout, in that order (admin: %s)', (isAdmin) => {
      signedIn({ sub: SUB, is_admin: isAdmin, name: '홍길동' })
      const area = screen.getByTestId('header-account')
      const picture = area.querySelector('[data-avatar]')
      const name = screen.getByTestId('self-name')
      const logout = screen.getByRole('button', { name: '로그아웃' })
      expect(picture).not.toBeNull()
      expect(picture?.compareDocumentPosition(name) ?? 0 & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(name.compareDocumentPosition(logout) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(screen.getAllByRole('button')).toHaveLength(1)
      noSub(area)
    })

    it('draws no notification icon with signup requests off (A-25 field absent)', () => {
      signedIn({ sub: SUB, is_admin: true, name: '홍길동' })
      expect(screen.queryByRole('button', { name: /^알림/ })).toBeNull()
    })

    it('puts the notification icon right before the account with signup requests on', () => {
      const client = new QueryClient()
      client.setQueryData(queryKeys.auth.status, {
        ...authStatus,
        authenticated: true,
        mode: 'oidc',
        user: { sub: SUB, is_admin: true, name: '홍길동', unread_notifications: 2 },
      })
      // The icon's own reads are NotificationBell.test's; here it only has to be placed.
      vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ notifications: [], unread: 2 })))
      afterCleanup.push(() => {
        vi.unstubAllGlobals()
      })
      render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <HeaderAccount />
          </MemoryRouter>
        </QueryClientProvider>,
      )
      const bell = screen.getByRole('button', { name: '알림 2개 읽지 않음' })
      const area = screen.getByTestId('header-account')
      expect(bell.compareDocumentPosition(area) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(area.contains(bell)).toBe(false)
    })

    it('names the session by its name, else its email, and never by its id', () => {
      signedIn({ sub: SUB, is_admin: false, name: '홍길동', email: 'hong@example.test' }, { profiles_collected: true })
      expect(screen.getByTestId('self-name')).toHaveTextContent(/^홍길동$/)
      noSub(screen.getByTestId('header-account'))
      cleanup()
      signedIn({ sub: SUB, is_admin: false, email: 'hong@example.test' }, { profiles_collected: true })
      expect(screen.getByTestId('self-name')).toHaveTextContent(/^hong@example\.test$/)
      noSub(screen.getByTestId('header-account'))
    })

    it('with collection on and nothing for this account, says so and how to fix it — no id', () => {
      signedIn({ sub: SUB, is_admin: false }, { profiles_collected: true })
      const area = screen.getByTestId('header-account')
      expect(screen.getByTestId('self-name')).toHaveTextContent(/^계정 정보 확인 필요$/)
      expect(area).toHaveAccessibleDescription('다시 로그인하면 이름·이메일이 표시됩니다.')
      noSub(area)
    })

    it('with collection off, says 로그인됨 and nothing more — no id', () => {
      signedIn({ sub: SUB, is_admin: false })
      const area = screen.getByTestId('header-account')
      expect(screen.getByTestId('self-name')).toHaveTextContent(/^로그인됨$/)
      expect(area).not.toHaveAccessibleDescription()
      noSub(area)
    })

    it('reads the shown name as the area’s name, so a narrow header that hides it still says it', () => {
      signedIn({ sub: SUB, is_admin: false, email: 'hong@example.test' })
      expect(screen.getByRole('group', { name: '계정 hong@example.test' })).toBe(screen.getByTestId('header-account'))
    })

    it('draws the session’s own picture in the default’s box', () => {
      signedIn({ sub: SUB, is_admin: false, name: '홍길동', avatar_url: '/api/auth/avatar' })
      const area = screen.getByTestId('header-account')
      expect(area.querySelector('[data-avatar]')).toHaveAttribute('aria-hidden', 'true')
      expect(area.querySelector('[data-avatar] img')).toHaveAttribute('src', '/api/auth/avatar')
    })

    it('prints a name as text, never as markup', () => {
      const name = '<img src=x onerror=alert(1)>'
      signedIn({ sub: SUB, is_admin: false, name })
      expect(screen.getByTestId('self-name').textContent).toBe(name)
      expect(screen.getByTestId('header-account').querySelector('img')).toBeNull()
    })

    it('a logout from this tab tells the others (MB-4)', async () => {
      const heard: unknown[] = []
      const other = new BroadcastChannel('shelf.auth')
      other.onmessage = (e: MessageEvent) => heard.push(e.data)
      signedIn({ sub: SUB, is_admin: false })
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20))
      })
      other.close()
      expect(heard).toContainEqual({ kind: 'logout' })
    })

    it('draws nothing without a signed-in oidc user, and nothing in no-auth mode', () => {
      signedIn(undefined)
      expect(screen.queryByTestId('header-account')).toBeNull()
      cleanup()
      signedIn(undefined, { mode: 'none', auth_required: false })
      expect(screen.queryByTestId('header-account')).toBeNull()
      expect(screen.queryByRole('button')).toBeNull()
    })

    it('draws nothing in password mode, as before', () => {
      signedIn(undefined, { mode: 'password', auth_required: true, authenticated: true })
      expect(screen.queryByTestId('header-account')).toBeNull()
      expect(screen.queryByRole('button')).toBeNull()
    })
  })
})
