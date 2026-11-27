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
    expect(screen.getByText('abcdef01…')).toBeInTheDocument()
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
  it('shows the default picture beside the id', () => {
    mount(oidc)
    const panel = screen.getByTestId('account-panel')
    expect(panel.querySelector('[data-avatar]')).not.toBeNull()
  })
})

describe('AccountPanel display profile (E-80)', () => {
  it('shows the session’s own name and picture beside the id', () => {
    mount({ ...oidc, user: { sub: 'abcdef0123456789', is_admin: false, name: '홍길동', avatar_url: '/api/auth/avatar' } })
    const panel = screen.getByTestId('account-panel')
    expect(panel).toHaveTextContent('홍길동')
    expect(panel.querySelector('img')).toHaveAttribute('src', '/api/auth/avatar')
    expect(panel).toHaveTextContent('abcdef01…')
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
