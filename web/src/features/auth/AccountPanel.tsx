import { useEffect, useId, useState } from 'react'
import { flushSync } from 'react-dom'
import { useQueryClient } from '@tanstack/react-query'

import { getAuthStatus } from '../../api/client'
import { queryKeys, useCachedAuthStatus } from '../../api/queries'
import { authEndSessionUrl, authLogoutUrl } from '../../api/urls'
import { Avatar } from '../../components/ds/Avatar'
import { Button } from '../../components/ds/Button'
import { VisuallyHidden } from '../../components/ds/VisuallyHidden'
import { displayName, shortSub } from './authFlow'

type CopyNote = 'none' | 'copied' | 'manual'

const COPY_NOTE: Readonly<Record<CopyNote, string>> = {
  none: '',
  copied: '복사했습니다',
  manual: '아래 ID를 선택해 복사하세요',
}

/**
 * A sub shortened, with the whole of it one press away — keyboard and touch
 * alike, since a hover title is out of reach of both. Rendered as siblings so
 * the whole id can take a line of its own in the caller's wrapping row.
 */
export function SubId({ sub, copy = false }: { sub: string; copy?: boolean }) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState<CopyNote>('none')
  const fullId = useId()
  const short = shortSub(sub)

  const copyWhole = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(sub)
      setNote('copied')
    } catch {
      // No clipboard (insecure context, permission refused): the id itself is the fallback.
      setOpen(true)
      setNote('manual')
    }
  }

  return (
    <>
      <button
        type="button"
        className="tabular-nums underline decoration-dotted underline-offset-2"
        aria-expanded={open}
        aria-controls={open ? fullId : undefined}
        onClick={() => {
          setOpen(!open)
        }}
      >
        <VisuallyHidden>사용자 ID 전체 보기: </VisuallyHidden>
        <span>{short}</span>
      </button>
      {copy && (
        <Button
          variant="ghost"
          className="text-xs"
          aria-label={`ID ${short} 복사`}
          onClick={() => {
            void copyWhole()
          }}
        >
          복사
        </Button>
      )}
      {copy && (
        <span role="status" className="text-xs text-ink-dim">
          {COPY_NOTE[note]}
        </span>
      )}
      {open && (
        <code id={fullId} className="basis-full select-all break-all text-xs">
          {sub}
        </code>
      )}
    </>
  )
}

const AUTH_CHANNEL = 'shelf.auth'

type AuthNews = { kind: 'logout' } | { kind: 'signed-in'; sub: string }

function isAuthNews(data: unknown): data is AuthNews {
  if (typeof data !== 'object' || data === null) return false
  const d = data as { kind?: unknown; sub?: unknown }
  return d.kind === 'logout' || (d.kind === 'signed-in' && typeof d.sub === 'string')
}

let shared: BroadcastChannel | null | undefined

/** One channel per document: a channel never receives its own messages, so the tab hears only the others. */
function authChannel(): BroadcastChannel | null {
  if (shared === undefined) shared = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(AUTH_CHANNEL)
  return shared
}

function announce(news: AuthNews): void {
  authChannel()?.postMessage(news)
}

/** Tells this browser's other tabs that this one is logging out (both logout forms call it on submit). */
export function announceLogout(): void {
  announce({ kind: 'logout' })
}

let announcedSub: string | null = null

/**
 * Whether the signed-in user this tab holds is known to be current. Another tab
 * can log out or sign another account in while this one sits there holding the
 * old answer — put away (another tab in front, the back/forward cache) or side by
 * side in a second window. So the profile is withdrawn as the tab is hidden —
 * flushed, so a cached page is stored without it — or as another tab announces a
 * logout, and shown again only once /api/auth/status has been re-read: on the
 * tab's return, or when another tab announces a sign-in.
 */
export function useSelfConfirmed(): boolean {
  const client = useQueryClient()
  const sub = useCachedAuthStatus()?.user?.sub
  const [confirmed, setConfirmed] = useState(true)
  useEffect(() => {
    if (sub === undefined || sub === announcedSub) return
    announcedSub = sub
    announce({ kind: 'signed-in', sub })
  }, [sub])
  useEffect(() => {
    let round = 0
    const withdraw = (): void => {
      round += 1
      flushSync(() => {
        setConfirmed(false)
      })
    }
    const recheck = (): void => {
      const mine = ++round
      client
        .fetchQuery({ queryKey: queryKeys.auth.status, queryFn: ({ signal }) => getAuthStatus({ signal }), staleTime: 0 })
        .then(
          () => {
            if (mine === round) setConfirmed(true)
          },
          () => undefined,
        )
    }
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') withdraw()
      else recheck()
    }
    const onPageShow = (event: PageTransitionEvent): void => {
      if (event.persisted) recheck()
    }
    const channel = authChannel()
    const onNews = (event: MessageEvent): void => {
      const news: unknown = event.data
      if (!isAuthNews(news)) return
      // A logout is announced before its POST lands, so re-reading now could still name the old account.
      if (news.kind === 'logout') {
        withdraw()
        return
      }
      if (news.sub !== client.getQueryData<{ user?: { sub: string } }>(queryKeys.auth.status)?.user?.sub) withdraw()
      recheck()
    }
    channel?.addEventListener('message', onNews)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', withdraw)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      channel?.removeEventListener('message', onNews)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', withdraw)
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [client])
  return confirmed
}

/**
 * 계정 — who is signed in and the two logouts of E-74 §2.12. Both are top-level form
 * POSTs: 모든 서비스에서 로그아웃 answers with a 302 to another origin, which `fetch`
 * cannot follow into a page. Shown in oidc mode only.
 */
export function AccountPanel() {
  const status = useCachedAuthStatus()
  const confirmed = useSelfConfirmed()
  if (status?.mode !== 'oidc' || status.user === undefined) return null
  const { user } = status
  const shown = displayName(user)

  return (
    <section className="flex flex-col gap-2" data-testid="account-panel">
      <h3 className="h6">계정</h3>
      <p className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
        <Avatar key={user.sub} sub={confirmed ? user.sub : ''} src={confirmed ? user.avatar_url : undefined} />
        {confirmed && shown !== null && <span className="min-w-0 break-all text-ink">{shown}</span>}
        {confirmed && <SubId sub={user.sub} />}
        {user.is_admin && <span>관리자</span>}
      </p>
      <div className="flex flex-wrap gap-2">
        <form method="post" action={authLogoutUrl()} encType="application/x-www-form-urlencoded" onSubmit={announceLogout}>
          <Button type="submit" variant="secondary">
            로그아웃
          </Button>
        </form>
        {status.end_session_available && (
          <form
            method="post"
            action={authEndSessionUrl()}
            encType="application/x-www-form-urlencoded"
            onSubmit={announceLogout}
          >
            <Button type="submit" variant="secondary">
              모든 서비스에서 로그아웃
            </Button>
          </form>
        )}
      </div>
    </section>
  )
}
