import { useQueryClient } from '@tanstack/react-query'
import { LogOut } from 'lucide-react'
import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'

import { useCachedAuthStatus } from '../../api/queries'
import type { AuthUser } from '../../api/types'
import { authLogoutUrl } from '../../api/urls'
import { Avatar } from '../../components/ds/Avatar'
import { Button } from '../../components/ds/Button'
import { settleWrites, type Settled } from '../viewer/settleMutations'
import { announceLogout, SubId, useSelfConfirmed } from './AccountPanel'
import { displayName } from './authFlow'

type Phase = 'idle' | 'saving' | 'stalled'

const LABEL: Readonly<Record<Phase, string>> = {
  idle: '로그아웃',
  saving: '저장 중…',
  stalled: '저장 없이 로그아웃',
}

/**
 * The local logout where it can be found without opening 설정 — the sidebar, one
 * click from the library and two from the viewer (via 라이브러리). Same top-level
 * form POST as AccountPanel's: the answer is the server's 로그아웃됨 page. The caller
 * mounts it in oidc mode only.
 *
 * With `beforeSubmit` the one button carries the state, with no dialog to place:
 * 저장 중… while the viewer's unsent page lands (the POST ends the session that
 * write needs), then the logout follows by itself. If the wait outlasts the
 * limit the same button reads 저장 없이 로그아웃 under a notice, and only a click
 * on it posts before the write is done; the wait goes on behind it.
 *
 * Space and Enter on the button are the button's: the viewer listens for Space
 * on the window to turn the page.
 */
export function SidebarLogout({
  rail,
  beforeSubmit,
}: {
  rail: boolean
  /** `null`: nothing to wait for, and the click is the POST as it is without one. */
  beforeSubmit?: () => Promise<Settled> | null
}) {
  const [phase, setPhase] = useState<Phase>('idle')
  const formRef = useRef<HTMLFormElement>(null)
  const leaving = useRef(false)

  const settleThenSubmit = async (wait: Promise<Settled>): Promise<void> => {
    setPhase('saving')
    let result = await wait
    while (result === 'timeout' && !leaving.current) {
      setPhase('stalled')
      result = (await beforeSubmit?.()) ?? 'settled'
    }
    if (!leaving.current) {
      announceLogout()
      formRef.current?.submit()
    }
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    if (beforeSubmit === undefined) {
      announceLogout()
      return
    }
    if (phase === 'stalled') {
      leaving.current = true
      announceLogout()
      return
    }
    if (phase === 'saving') {
      event.preventDefault()
      return
    }
    const wait = beforeSubmit()
    if (wait === null) {
      announceLogout()
      return
    }
    event.preventDefault()
    void settleThenSubmit(wait)
  }

  const keepKey = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === ' ' || event.key === 'Enter') event.stopPropagation()
  }

  const noticeId = useId()

  return (
    <form
      ref={formRef}
      method="post"
      action={authLogoutUrl()}
      encType="application/x-www-form-urlencoded"
      onSubmit={onSubmit}
    >
      <Button
        type="submit"
        variant="secondary"
        icon={rail}
        className={rail ? 'text-sm' : 'w-full justify-start gap-[7px] text-sm'}
        aria-label={LABEL[phase]}
        // aria-disabled, not disabled: a disabled button drops the keyboard focus to the page, where Space turns it.
        aria-disabled={phase === 'saving'}
        aria-describedby={phase === 'stalled' ? noticeId : undefined}
        onKeyDown={keepKey}
      >
        <LogOut size={rail ? 16 : 14} aria-hidden={true} />
        {!rail && LABEL[phase]}
      </Button>
      {phase === 'stalled' && (
        <p id={noticeId} role="status" className="text-xs text-ink">
          읽은 위치 저장이 아직 끝나지 않았습니다. 끝나면 로그아웃합니다.
        </p>
      )}
    </form>
  )
}

/**
 * The sidebar's logout. A reader who leaves the viewer for the library leaves
 * its last page write in flight, and the POST ends the session that write
 * needs, so this one waits for it as the viewer's does.
 */
export function ShellLogout({ rail }: { rail: boolean }) {
  const client = useQueryClient()
  const user = useCachedAuthStatus()?.user
  const confirmed = useSelfConfirmed()
  return (
    <div className="flex flex-col gap-2">
      {user !== undefined && (confirmed ? <SelfRow key={user.sub} user={user} rail={rail} /> : <PendingRow rail={rail} />)}
      <SidebarLogout rail={rail} beforeSubmit={() => settleWrites(client)} />
    </div>
  )
}

/** The self row's place while the tab re-reads who is signed in: no one's name, picture or id. */
function PendingRow({ rail }: { rail: boolean }) {
  return (
    <div data-testid="self-row" aria-busy={true} className={rail ? 'flex justify-center' : 'flex min-h-6 items-center gap-2'}>
      <Avatar sub="" />
    </div>
  )
}

/**
 * Who this session is — the session's own user from /api/auth/status, nobody
 * else's. Keyed by sub, so a picture from the account before never carries over.
 */
function SelfRow({ user, rail }: { user: AuthUser; rail: boolean }) {
  const { sub } = user
  const shown = displayName(user)
  if (rail) {
    return (
      <div data-testid="self-row" className="flex justify-center">
        <Avatar
          sub={sub}
          src={user.avatar_url}
          label={shown === null ? `사용자 ID ${sub}` : `${shown} · 사용자 ID ${sub}`}
        />
      </div>
    )
  }
  return (
    <div data-testid="self-row" className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-ink-muted">
      <Avatar sub={sub} src={user.avatar_url} />
      {shown !== null && (
        <span data-testid="self-name" className="min-w-0 grow basis-0 truncate text-ink" title={shown}>
          {shown}
        </span>
      )}
      <SubId sub={sub} />
    </div>
  )
}
