import { useQueryClient } from '@tanstack/react-query'
import { LogOut } from 'lucide-react'
import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'

import { announceLogout, useCachedAuthStatus } from '../../api/queries'
import type { AuthUser } from '../../api/types'
import { logout } from '../../api/client'
import { authLogoutUrl, getBasePath } from '../../api/urls'
import { Avatar } from '../../components/ds/Avatar'
import { Button } from '../../components/ds/Button'
import { cn } from '../../lib/cn'
import { settleWrites, type Settled } from '../viewer/settleMutations'
import { selfLabel } from './authFlow'

type Phase = 'idle' | 'saving' | 'stalled'

const LABEL: Readonly<Record<Phase, string>> = {
  idle: '로그아웃',
  saving: '저장 중…',
  stalled: '저장 없이 로그아웃',
}

/**
 * The local logout, at the right of the header (MB-6) — the library's top bar
 * and the viewer's own. In oidc mode a top-level form POST: the answer is the
 * server's 로그아웃됨 page. Password mode answers a POST with 204, which would
 * leave a form navigation on the page it came from, so there it is a request
 * followed by a fresh load of the app, which then shows its login screen.
 *
 * With `beforeSubmit` the one button carries the state, with no dialog to place:
 * 저장 중… while the viewer's unsent page lands (the POST ends the session that
 * write needs), then the logout follows by itself. If the wait outlasts the
 * limit the same button reads 저장 없이 로그아웃 under a notice, and only a click
 * on it posts before the write is done; the wait goes on behind it.
 *
 * `compact` keeps the idle button to its icon below 768px; the waiting states
 * always say what they are. Space and Enter on the button are the button's:
 * the viewer listens for Space on the window to turn the page.
 */
export function LogoutButton({
  compact,
  beforeSubmit,
  mode = 'oidc',
}: {
  compact: boolean
  /** `null`: nothing to wait for, and the click is the POST as it is without one. */
  beforeSubmit?: () => Promise<Settled> | null
  mode?: 'oidc' | 'password'
}) {
  const [phase, setPhase] = useState<Phase>('idle')
  const formRef = useRef<HTMLFormElement>(null)
  const leaving = useRef(false)

  const signOut = async (): Promise<void> => {
    leaving.current = true
    await logout().catch(() => undefined)
    window.location.assign(`${getBasePath()}/`)
  }

  const settleThenSubmit = async (wait: Promise<Settled>): Promise<void> => {
    setPhase('saving')
    let result = await wait
    while (result === 'timeout' && !leaving.current) {
      setPhase('stalled')
      result = (await beforeSubmit?.()) ?? 'settled'
    }
    if (leaving.current) return
    if (mode === 'password') void signOut()
    else formRef.current?.submit()
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    if (mode === 'password') {
      event.preventDefault()
      if (phase === 'saving' || leaving.current) return
      const wait = phase === 'stalled' ? null : (beforeSubmit?.() ?? null)
      if (wait === null) void signOut()
      else void settleThenSubmit(wait)
      return
    }
    // At the press, not at the POST: the other tabs stop drawing this session while L-2 still waits (ruling 9b).
    announceLogout()
    if (beforeSubmit === undefined) return
    if (phase === 'stalled') {
      leaving.current = true
      return
    }
    if (phase === 'saving') {
      event.preventDefault()
      return
    }
    const wait = beforeSubmit()
    if (wait === null) return
    event.preventDefault()
    void settleThenSubmit(wait)
  }

  const keepKey = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === ' ' || event.key === 'Enter') event.stopPropagation()
  }

  const noticeId = useId()
  const iconOnly = compact && phase === 'idle'

  return (
    <form
      ref={formRef}
      method="post"
      action={authLogoutUrl()}
      encType="application/x-www-form-urlencoded"
      onSubmit={onSubmit}
      className="relative flex-none"
    >
      <Button
        type="submit"
        variant="secondary"
        className={cn('gap-[7px] whitespace-nowrap text-sm', iconOnly && 'max-md:px-0')}
        aria-label={LABEL[phase]}
        // aria-disabled, not disabled: a disabled button drops the keyboard focus to the page, where Space turns it.
        aria-disabled={phase === 'saving'}
        aria-describedby={phase === 'stalled' ? noticeId : undefined}
        onKeyDown={keepKey}
      >
        <LogOut size={14} aria-hidden={true} />
        <span className={iconOnly ? 'max-md:sr-only' : undefined}>{LABEL[phase]}</span>
      </Button>
      {/* Over the content below rather than in the bar, so the notice moves nothing in it. */}
      {phase === 'stalled' && (
        <p
          id={noticeId}
          role="status"
          className="absolute right-0 top-full z-10 mt-1 w-max max-w-[min(20rem,calc(100vw-2rem))] rounded-md bg-surface px-3 py-2 text-xs text-ink shadow-md"
        >
          읽은 위치 저장이 아직 끝나지 않았습니다. 끝나면 로그아웃합니다.
        </p>
      )}
    </form>
  )
}

/**
 * Who this session is and its logout, at the right of the header (MB-6, user
 * 2026-11-28): the picture, the name — else the email, else a state, never the
 * id — and the one logout. Password mode has no profile, so it is the logout
 * alone; no-auth mode draws nothing. The default `beforeSubmit` waits for the
 * page write a reader leaving the viewer for the library leaves in flight.
 */
export function HeaderAccount({ beforeSubmit }: { beforeSubmit?: () => Promise<Settled> | null }) {
  const client = useQueryClient()
  const status = useCachedAuthStatus()
  const wait = beforeSubmit ?? (() => settleWrites(client))
  if (status?.mode === 'password' && status.authenticated) {
    return (
      <div data-testid="header-account" className="flex flex-none items-center">
        <LogoutButton compact beforeSubmit={wait} mode="password" />
      </div>
    )
  }
  if (status?.mode !== 'oidc' || status.user === undefined) return null
  // Keyed by sub, so nothing of the account before carries over — not its picture.
  return <SelfAccount key={status.user.sub} user={status.user} collected={status.profiles_collected === true} wait={wait} />
}

function SelfAccount({
  user,
  collected,
  wait,
}: {
  user: AuthUser
  collected: boolean
  wait: () => Promise<Settled> | null
}) {
  const label = selfLabel(user, collected)
  const hintId = useId()
  return (
    <div
      data-testid="header-account"
      role="group"
      aria-label={`계정 ${label.text}`}
      aria-describedby={label.hint === undefined ? undefined : hintId}
      className="flex min-w-0 items-center gap-2"
    >
      <Avatar sub={user.sub} src={user.avatar_url} />
      {/* Below 768 the name is read, not drawn: the picture and the logout keep their room. */}
      <span
        data-testid="self-name"
        className="min-w-0 truncate text-sm text-ink max-md:sr-only md:max-w-[9rem] lg:max-w-[14rem]"
        title={label.hint === undefined ? label.text : `${label.text} — ${label.hint}`}
      >
        {label.text}
      </span>
      {label.hint !== undefined && (
        <span id={hintId} hidden>
          {label.hint}
        </span>
      )}
      <LogoutButton compact beforeSubmit={wait} />
    </div>
  )
}
