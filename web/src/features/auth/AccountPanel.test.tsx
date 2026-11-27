import '@testing-library/jest-dom/vitest'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { authStatus } from '../../api/fixtures'
import { queryKeys } from '../../api/queries'
import type { AuthStatus } from '../../api/types'
import { resetBasePath, setBasePath } from '../../api/urls'
import { AccountPanel, SubId } from './AccountPanel'

afterEach(() => {
  resetBasePath()
})

const oidc: AuthStatus = {
  ...authStatus,
  authenticated: true,
  mode: 'oidc',
  end_session_available: true,
  user: { sub: 'abcdef0123456789', is_admin: false },
}

function mount(status: AuthStatus) {
  const client = new QueryClient()
  client.setQueryData(queryKeys.auth.status, status)
  render(
    <QueryClientProvider client={client}>
      <AccountPanel />
    </QueryClientProvider>,
  )
}

function formOf(name: string): HTMLFormElement {
  const form = screen.getByRole('button', { name }).closest('form')
  if (form === null) throw new Error('no form')
  return form
}

describe('AccountPanel', () => {
  it('two logout forms: top-level urlencoded POSTs', () => {
    setBasePath('/reader')
    mount(oidc)
    const one = formOf('로그아웃')
    expect(one.getAttribute('action')).toBe('/reader/api/auth/logout')
    expect(one.method).toBe('post')
    expect(one.enctype).toBe('application/x-www-form-urlencoded')
    const two = formOf('모든 서비스에서 로그아웃')
    expect(two.getAttribute('action')).toBe('/reader/api/auth/oidc/end-session')
    expect(two.method).toBe('post')
    expect(two.enctype).toBe('application/x-www-form-urlencoded')
    expect(screen.queryByText('abcdef01…')).toBeNull()
  })

  it('no second button without end_session_available', () => {
    mount({ ...oidc, end_session_available: false })
    expect(screen.getByRole('button', { name: '로그아웃' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '모든 서비스에서 로그아웃' })).toBeNull()
  })

  it('renders nothing outside oidc mode', () => {
    mount({ auth_required: true, authenticated: true, mode: 'password', end_session_available: false })
    expect(screen.queryByTestId('account-panel')).toBeNull()
  })
})

describe('SubId', () => {
  const SUB = '01a173a5-7c1e-7d2a-9b11-0123456789ab'

  it('opens the whole id from the keyboard and says so to assistive technology', async () => {
    const user = userEvent.setup()
    render(<SubId sub={SUB} />)
    const toggle = screen.getByRole('button', { name: /전체 보기/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(SUB)).toBeNull()
    toggle.focus()
    await user.keyboard('{Enter}')
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(SUB).textContent).toBe(SUB)
    await user.keyboard(' ')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(SUB)).toBeNull()
  })

  it('copies the whole id and says it did', async () => {
    const user = userEvent.setup()
    render(<SubId sub={SUB} copy />)
    await user.click(screen.getByRole('button', { name: /복사/ }))
    expect(await navigator.clipboard.readText()).toBe(SUB)
    expect(screen.getByRole('status')).toHaveTextContent('복사했습니다')
  })

  it('without a clipboard, opens the whole id to select instead of failing', async () => {
    const user = userEvent.setup()
    const writeText = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockRejectedValue(new DOMException('denied', 'NotAllowedError'))
    render(<SubId sub={SUB} copy />)
    await user.click(screen.getByRole('button', { name: /복사/ }))
    expect(writeText).toHaveBeenCalledWith(SUB)
    expect(await screen.findByText(SUB)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /전체 보기/ })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('status')).toHaveTextContent('선택해 복사')
    writeText.mockRestore()
  })

  it('shows nothing to copy when not asked to', () => {
    render(<SubId sub={SUB} />)
    expect(screen.queryByRole('button', { name: /복사/ })).toBeNull()
  })
})

describe('AccountPanel identity', () => {
  it('shows the default picture', () => {
    mount(oidc)
    const panel = screen.getByTestId('account-panel')
    expect(panel.querySelector('[data-avatar]')).not.toBeNull()
  })
})

describe('AccountPanel display profile (E-80)', () => {
  it('shows the session’s own name and picture, and no id', () => {
    mount({ ...oidc, user: { sub: 'abcdef0123456789', is_admin: false, name: '홍길동', avatar_url: '/api/auth/avatar' } })
    const panel = screen.getByTestId('account-panel')
    expect(panel).toHaveTextContent('홍길동')
    expect(panel.querySelector('img')).toHaveAttribute('src', '/api/auth/avatar')
    expect(panel).not.toHaveTextContent('abcdef01')
  })

  it('shows the provider of this sign-in as text when the server names one', () => {
    mount({ ...oidc, user: { sub: 'abcdef0123456789', is_admin: false, login_provider: 'google' } })
    expect(screen.getByTestId('account-provider')).toHaveTextContent(/^로그인 제공자 google$/)
  })

  it('never reads the provider as markup', () => {
    mount({ ...oidc, user: { sub: 'abcdef0123456789', is_admin: false, login_provider: '<b>x</b>' } })
    const line = screen.getByTestId('account-provider')
    expect(line).toHaveTextContent(/^로그인 제공자 <b>x<\/b>$/)
    expect(line.querySelector('b')).toBeNull()
  })

  it('reads 확인 불가 when the server sent a profile but no provider', () => {
    for (const user of [
      { name: '홍길동' },
      { email: 'hong@example.test' },
      { avatar_url: '/api/auth/avatar' },
    ]) {
      mount({ ...oidc, user: { sub: 'abcdef0123456789', is_admin: false, ...user } })
      expect(screen.getByTestId('account-provider')).toHaveTextContent(/^로그인 제공자 확인 불가$/)
      cleanup()
    }
  })

  it('has no provider line without any profile — what a server that collects nothing sends', () => {
    mount(oidc)
    expect(screen.queryByTestId('account-provider')).toBeNull()
    expect(screen.getByTestId('account-panel')).not.toHaveTextContent('로그인 제공자')
  })
})

describe('AccountPanel without the id on show (MB-6, user 2026-11-28)', () => {
  const SUB = 'abcdef0123456789'
  const named = (el: HTMLElement): string =>
    [el, ...el.querySelectorAll('*')]
      .flatMap((n) => [n.getAttribute('aria-label') ?? '', n.getAttribute('title') ?? ''])
      .concat(el.textContent ?? '')
      .join('\n')

  it('opens with neither the id nor its start anywhere, and a closed 사용자 ID 보기', () => {
    mount({ ...oidc, user: { sub: SUB, is_admin: false, name: '홍길동', email: 'hong@example.test' } })
    const panel = screen.getByTestId('account-panel')
    expect(named(panel)).not.toContain(SUB.slice(0, 8))
    const reveal = screen.getByRole('button', { name: '사용자 ID 보기' })
    expect(reveal).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: /복사/ })).toBeNull()
  })

  it('shows the whole id and its copy only after 사용자 ID 보기', async () => {
    const user = userEvent.setup()
    mount({ ...oidc, user: { sub: SUB, is_admin: false } })
    await user.click(screen.getByRole('button', { name: '사용자 ID 보기' }))
    expect(screen.getByRole('button', { name: '사용자 ID 보기' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(SUB).textContent).toBe(SUB)
    await user.click(screen.getByRole('button', { name: '사용자 ID 복사' }))
    expect(await navigator.clipboard.readText()).toBe(SUB)
  })

  it('shows the name and the email, each as text', () => {
    mount({ ...oidc, user: { sub: SUB, is_admin: false, name: '<b>홍</b>', email: 'hong@example.test' } })
    expect(screen.getByTestId('account-name')).toHaveTextContent(/^<b>홍<\/b>$/)
    expect(screen.getByTestId('account-email')).toHaveTextContent(/^hong@example\.test$/)
    expect(screen.getByTestId('account-panel').querySelector('b')).toBeNull()
  })

  it('an email alone is the name line', () => {
    mount({ ...oidc, user: { sub: SUB, is_admin: false, email: 'hong@example.test' } })
    expect(screen.getByTestId('account-name')).toHaveTextContent(/^hong@example\.test$/)
    expect(screen.queryByTestId('account-email')).toBeNull()
  })

  it('collection on, nothing for this account: 계정 정보 확인 필요 and the way to fix it', () => {
    mount({ ...oidc, profiles_collected: true, user: { sub: SUB, is_admin: false } })
    expect(screen.getByTestId('account-name')).toHaveTextContent(/^계정 정보 확인 필요$/)
    expect(screen.getByTestId('account-panel')).toHaveTextContent('다시 로그인하면 이름·이메일이 표시됩니다.')
  })

  it('collection off: 로그인됨, and no hint', () => {
    mount({ ...oidc, user: { sub: SUB, is_admin: false } })
    expect(screen.getByTestId('account-name')).toHaveTextContent(/^로그인됨$/)
    expect(screen.getByTestId('account-panel')).not.toHaveTextContent('다시 로그인하면')
  })
})
