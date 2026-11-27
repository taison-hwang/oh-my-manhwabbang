import { useId, useState } from 'react'

import { announceLogout, useCachedAuthStatus } from '../../api/queries'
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

/**
 * 계정 — who is signed in and the two logouts of E-74 §2.12. Both are top-level form
 * POSTs: 모든 서비스에서 로그아웃 answers with a 302 to another origin, which `fetch`
 * cannot follow into a page. Shown in oidc mode only.
 */
export function AccountPanel() {
  const status = useCachedAuthStatus()
  if (status?.mode !== 'oidc' || status.user === undefined) return null
  const { user } = status
  const shown = displayName(user)
  // Status has no collection flag; a server that collects nothing sends none of these.
  const hasProfile = user.email !== undefined || user.name !== undefined || user.avatar_url !== undefined

  return (
    <section className="flex flex-col gap-2" data-testid="account-panel">
      <h3 className="h6">계정</h3>
      <p className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
        <Avatar key={user.sub} sub={user.sub} src={user.avatar_url} />
        {shown !== null && <span className="min-w-0 break-all text-ink">{shown}</span>}
        <SubId sub={user.sub} />
        {user.is_admin && <span>관리자</span>}
        {(user.login_provider !== undefined || hasProfile) && (
          <span className="basis-full" data-testid="account-provider">{`로그인 제공자 ${user.login_provider ?? '확인 불가'}`}</span>
        )}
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
