import { useEffect, useRef, useState } from 'react'

import { isApiError } from '../../api/errors'
import {
  signupRequestsOn,
  useCachedAuthStatus,
  useClearSignupRejection,
  useDecideSignup,
  useSignups,
} from '../../api/queries'
import type { SignupEntry } from '../../api/types'
import { Avatar } from '../../components/ds/Avatar'
import { Button } from '../../components/ds/Button'
import { useUiStore } from '../../store/ui'
import { formatDateTime } from './format'

const GONE = '이 신청은 더 이상 없습니다'

/** reauth and admin_only are the auth host's to answer (§8.7), so they stay silent here. */
function errorText(error: Error): string | null {
  if (!isApiError(error)) return '요청을 보내지 못했습니다.'
  if (error.status === 403) return null
  if (error.status === 404) return `${GONE}.`
  if (error.reason === 'already_decided') return '다른 관리자가 이미 처리했습니다.'
  if (error.reason === 'not_rejected') return '이미 거절 상태가 아닙니다.'
  return '요청을 처리하지 못했습니다.'
}

function WholeSub({ sub }: { sub: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <>
      <code className="select-all break-all text-xs">{sub}</code>
      <Button
        variant="ghost"
        className="text-xs"
        aria-label={`${sub} 복사`}
        onClick={() => {
          navigator.clipboard.writeText(sub).then(
            () => {
              setCopied(true)
            },
            () => undefined,
          )
        }}
      >
        복사
      </Button>
      <span role="status" className="text-xs text-ink-dim">
        {copied ? '복사했습니다' : ''}
      </span>
    </>
  )
}

/** Spec §4.1: what uni-auth gave, with each missing value's stand-in. */
function Applicant({ entry }: { entry: SignupEntry }) {
  const email = entry.email ?? ''
  const name = entry.name ?? ''
  if (email === '' && name === '') {
    return <span className="text-xs text-ink-dim">uni-auth가 이메일·이름을 주지 않았습니다</span>
  }
  return (
    <>
      <span data-testid="signup-name" className="break-all text-ink">
        {name !== '' ? name : email !== '' ? email : '이름 없음'}
      </span>
      <span data-testid="signup-email" className="break-all text-xs text-ink-dim">
        {email === '' ? '이메일 없음' : `${email}${entry.email_verified === true ? '' : ' (확인되지 않은 주소)'}`}
      </span>
    </>
  )
}

/**
 * 설정 › 회원 › 가입 신청 (ui-spec §8.8): pending requests first, then recently
 * decided ones. Admins of an oidc server with signup requests on only.
 */
export function SignupsPanel() {
  const status = useCachedAuthStatus()
  const me = status?.user?.sub
  const enabled = signupRequestsOn(status) && status?.user?.is_admin === true
  const signups = useSignups({ enabled })
  const decide = useDecideSignup()
  const clear = useClearSignupRejection()
  const focus = useUiStore((s) => s.signupFocus)
  const [message, setMessage] = useState<string | null>(null)
  const focusedRow = useRef<HTMLLIElement>(null)
  const focusSub = focus !== null && focus.by === me ? focus.sub : null

  const rows = signups.data?.signups ?? []
  const ordered = [...rows.filter((r) => r.state === 'pending'), ...rows.filter((r) => r.state !== 'pending')]
  const focusGone = focusSub !== null && signups.data !== undefined && !rows.some((r) => r.sub === focusSub)

  useEffect(() => {
    // jsdom has no scrollIntoView.
    const row: Partial<Pick<HTMLElement, 'scrollIntoView'>> | null = focusedRow.current
    row?.scrollIntoView?.({ block: 'nearest' })
  }, [focusSub, signups.data])

  if (!enabled) return null

  const fail = (error: Error): void => {
    setMessage(errorText(error))
  }

  return (
    <section className="flex flex-col gap-2" data-testid="signups-panel" aria-labelledby="signups-title">
      <h4 id="signups-title" className="text-sm font-medium">
        가입 신청
      </h4>
      {focusGone && (
        <p role="status" className="text-xs text-ink-muted">
          {GONE}
        </p>
      )}
      {message !== null && (
        <p role="alert" className="text-xs text-accent-text">
          {message}
        </p>
      )}
      {signups.data !== undefined && ordered.length === 0 && <p className="text-xs text-ink-dim">신청이 없습니다</p>}
      <ul className="flex flex-col gap-1" aria-label="가입 신청 목록">
        {ordered.map((r) => {
          const focused = r.sub === focusSub
          return (
            <li
              key={r.sub}
              ref={focused ? focusedRow : undefined}
              aria-current={focused ? 'true' : undefined}
              className={`flex flex-wrap items-center gap-2 rounded-md text-sm ${focused ? 'ring-2 ring-accent-300 p-1' : ''}`}
            >
              {r.state === 'pending' ? (
                <>
                  <Avatar sub={r.sub} src={r.avatar_url} />
                  <Applicant entry={r} />
                  <WholeSub sub={r.sub} />
                  <span className="text-xs text-ink-dim">{`신청 ${formatDateTime(r.requested_at)}`}</span>
                  <span className="ml-auto flex gap-2">
                    <Button
                      variant="primary"
                      disabled={decide.isPending}
                      onClick={() => {
                        setMessage(null)
                        decide.mutate({ sub: r.sub, decision: 'approve' }, { onError: fail })
                      }}
                    >
                      승인
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={decide.isPending}
                      onClick={() => {
                        setMessage(null)
                        decide.mutate({ sub: r.sub, decision: 'reject' }, { onError: fail })
                      }}
                    >
                      거절
                    </Button>
                  </span>
                </>
              ) : (
                <>
                  <WholeSub sub={r.sub} />
                  <span className="text-xs text-ink-dim">
                    {[
                      r.state === 'approved' ? '승인됨' : '거절됨',
                      r.decided_by ?? '',
                      r.decided_at === undefined ? '' : formatDateTime(r.decided_at),
                    ]
                      .filter((part) => part !== '')
                      .join(' · ')}
                  </span>
                  {r.state === 'rejected' && (
                    <Button
                      variant="secondary"
                      className="ml-auto"
                      disabled={clear.isPending}
                      onClick={() => {
                        setMessage(null)
                        clear.mutate(r.sub, { onError: fail })
                      }}
                    >
                      거절 해제
                    </Button>
                  )}
                </>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
