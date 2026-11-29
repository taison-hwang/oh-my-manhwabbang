import { useQueryClient } from '@tanstack/react-query'
import { LogOut } from 'lucide-react'
import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'

import { announceLogout, useCachedAuthStatus } from '../../api/queries'
import type { AuthUser } from '../../api/types'
import { authLogoutUrl } from '../../api/urls'
import { Avatar } from '../../components/ds/Avatar'
import { Button } from '../../components/ds/Button'
import { cn } from '../../lib/cn'
import { settleWrites, type Settled } from '../viewer/settleMutations'
import { NotificationBell } from '../signups/NotificationBell'
import { selfLabel } from './authFlow'

type Phase = 'idle' | 'saving' | 'stalled'

const LABEL: Readonly<Record<Phase, string>> = {
  idle: '로그아웃',
  saving: '저장 중…',
  stalled: '저장 중…',
}
const LEAVE = '저장 없이 로그아웃'

/**
 * The local logout, at the right of the header (MB-6) — the library's top bar
 * and the viewer's own. A top-level form POST: the answer is the server's
 * 로그아웃됨 page. The caller mounts it in oidc mode only.
 *
 * With `beforeSubmit` the button reads 저장 중… while the viewer's unsent page
 * lands (the POST ends the session that write needs), then the logout follows
 * by itself. The button keeps one width in every state, so the bar's first row
 * never moves (MB-6 r3): what the wait says, and the 저장 없이 로그아웃 offered
 * once it outlasts the limit, open in a notice under the bar. Only a click on
 * that one posts before the write is done; the wait goes on behind it.
 *
 * `compact` keeps the button to its icon below 1024px. Space and Enter on the
 * buttons are theirs: the viewer listens for Space on the window to turn the page.
 */
export function LogoutButton({
  compact,
  beforeSubmit,
}: {
  compact: boolean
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
    if (!leaving.current) formRef.current?.submit()
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    // At the press, not at the POST: the other tabs stop drawing this session while L-2 still waits (ruling 9b).
    announceLogout()
    if (beforeSubmit === undefined) return
    if (phase === 'stalled' && (event.nativeEvent as SubmitEvent).submitter?.dataset.leave !== undefined) {
      leaving.current = true
      return
    }
    if (phase !== 'idle') {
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

  return (
    <form
      ref={formRef}
      method="post"
      action={authLogoutUrl()}
      encType="application/x-www-form-urlencoded"
      onSubmit={onSubmit}
      className="flex-none"
    >
      <Button
        type="submit"
        variant="secondary"
        className={cn('gap-[7px] whitespace-nowrap text-sm', compact && 'max-lg:w-9 max-lg:px-0')}
        aria-label={LABEL[phase]}
        // aria-disabled, not disabled: a disabled button drops the keyboard focus to the page, where Space turns it.
        aria-disabled={phase !== 'idle'}
        aria-describedby={phase === 'idle' ? undefined : noticeId}
        onKeyDown={keepKey}
      >
        <LogOut size={14} aria-hidden={true} />
        {/* Both labels in one cell: the button is as wide as the wider in every state. */}
        <span className={cn('grid', compact && 'max-lg:sr-only')} aria-hidden={true}>
          {(['idle', 'saving'] as const).map((p) => (
            <span key={p} className={cn('[grid-area:1/1]', LABEL[p] !== LABEL[phase] && 'invisible')}>
              {LABEL[p]}
            </span>
          ))}
        </span>
      </Button>
      {/* Not positioned against the form: the bar is the containing block, so the notice opens
          under the whole bar, over the content, and covers none of the bar's controls. */}
      {phase !== 'idle' && (
        <div
          id={noticeId}
          role="status"
          className="absolute right-4 top-full z-10 mt-1 flex w-max max-w-[min(20rem,calc(100vw-2rem))] flex-col items-end gap-2 rounded-md bg-surface px-3 py-2 text-xs text-ink shadow-md"
        >
          <p>
            {phase === 'saving'
              ? '저장 중… 읽은 위치를 저장하면 로그아웃합니다.'
              : '읽은 위치 저장이 아직 끝나지 않았습니다. 끝나면 로그아웃합니다.'}
          </p>
          {phase === 'stalled' && (
            <Button
              type="submit"
              variant="secondary"
              className="text-sm"
              aria-label={LEAVE}
              data-leave=""
              onKeyDown={keepKey}
            >
              {LEAVE}
            </Button>
          )}
        </div>
      )}
    </form>
  )
}

/**
 * Who this session is and its logout, at the right of the header (MB-6, user
 * 2026-11-28): the picture, the name — else the email, else a state, never the
 * id — and the one logout. oidc mode only: password and no-auth modes draw
 * nothing, as before. The default `beforeSubmit` waits for the page write a
 * reader leaving the viewer for the library leaves in flight.
 */
export function HeaderAccount({ beforeSubmit }: { beforeSubmit?: () => Promise<Settled> | null }) {
  const client = useQueryClient()
  const status = useCachedAuthStatus()
  const wait = beforeSubmit ?? (() => settleWrites(client))
  if (status?.mode !== 'oidc' || status.user === undefined) return null
  // Keyed by sub, so nothing of the account before carries over — not its picture.
  // The notification icon goes right before the account (ui-spec §4.2 item 7, §8.8); it draws nothing unless signup requests are on.
  return (
    <>
      <NotificationBell />
      <SelfAccount
        key={status.user.sub}
        user={status.user}
        collected={status.profiles_collected === true}
        wait={wait}
      />
    </>
  )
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
      // Flex basis 0, no shrink, and a grid whose label track may fall to 0: the bar places
      // the picture and the logout first, and the label takes the room left over, ahead of the
      // bar's stretching element (its grow outweighs the rest's).
      // Below 768 the gaps are 4 px: a 360 px row has 76 px for the picture and the logout (ui-spec §8.7).
      className="grid max-w-max shrink-0 grow-[10000] basis-0 grid-cols-[auto_minmax(0,max-content)_auto] items-center gap-2 max-md:gap-x-1"
    >
      <Avatar sub={user.sub} src={user.avatar_url} />
      {/* Drawn as far as the row has room, then cut; the area's name always reads it whole. */}
      <span
        data-testid="self-name"
        className="min-w-0 max-w-[9rem] truncate text-sm text-ink lg:max-w-[14rem]"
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
