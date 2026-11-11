import { useState, type FormEvent } from 'react'

import {
  useAddMember,
  useCachedAuthStatus,
  useMembers,
  useRemoveMember,
  useSetMemberAdmin,
} from '../../api/queries'
import { isApiError } from '../../api/errors'
import type { MemberAuditEntry, MemberEntry } from '../../api/types'
import { Button } from '../../components/ds/Button'
import { Input } from '../../components/ds/Input'
import { formatDate } from '../../lib/format'
import { shortSub } from '../auth/authFlow'

/**
 * 회원 — the allow list of `auth.mode: oidc`, managed in the app (ruling E-79). Shown to
 * administrators of an oidc server only. A write that needs a fresh sign-in answers
 * `reauth_required`; the page-wide auth host takes the user through it and the typed
 * values are kept in sessionStorage so the add can be pressed again afterwards.
 */
const DRAFT_KEY = 'shelf.members.draft'

interface Draft {
  sub: string
  note: string
}

function readDraft(): Draft {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_KEY)
    if (raw !== null) {
      const d = JSON.parse(raw) as Partial<Draft>
      return {
        sub: typeof d.sub === 'string' ? d.sub : '',
        note: typeof d.note === 'string' ? d.note : '',
      }
    }
  } catch {
    // Storage can be closed or hold something else; an empty form is the safe answer.
  }
  return { sub: '', note: '' }
}

function writeDraft(draft: Draft | null): void {
  try {
    if (draft === null || (draft.sub === '' && draft.note === ''))
      window.sessionStorage.removeItem(DRAFT_KEY)
    else window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
  } catch {
    // The draft is a convenience.
  }
}

const REASON_TEXT: Readonly<Record<string, string>> = {
  already_member: '이미 회원입니다.',
  bootstrap_admin: '설정 파일에 적힌 사용자는 여기서 바꿀 수 없습니다.',
  self: '자기 자신은 제거하거나 관리자에서 내릴 수 없습니다.',
}

/** reauth and admin_only are answered by the auth host's own notice, so they stay silent here. */
function errorText(error: Error): string | null {
  if (!isApiError(error)) return '요청을 보내지 못했습니다.'
  if (error.status === 403) return null
  if (error.status === 400)
    return '사용자 ID(영문·숫자·-_.:, 128자 이하)와 메모(40자 이하)를 확인하세요.'
  if (error.status === 404) return '이미 목록에 없습니다.'
  const reason = error.reason
  return (reason !== null ? REASON_TEXT[reason] : undefined) ?? '요청을 처리하지 못했습니다.'
}

const ACTION_TEXT: Readonly<Record<MemberAuditEntry['action'], string>> = {
  add: '추가',
  remove: '제거',
  grant_admin: '관리자 지정',
  revoke_admin: '관리자 해제',
}

export function MembersPanel() {
  const status = useCachedAuthStatus()
  const enabled = status?.mode === 'oidc' && status.user?.is_admin === true
  const members = useMembers({ enabled })
  const add = useAddMember()
  const remove = useRemoveMember()
  const setAdmin = useSetMemberAdmin()
  const [draft, setDraft] = useState<Draft>(readDraft)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  if (!enabled) return null
  const me = status.user?.sub

  const fail = (error: Error): void => {
    setMessage(errorText(error))
  }

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const next = { sub: draft.sub.trim(), note: draft.note.trim() }
    setMessage(null)
    writeDraft(next)
    add.mutate(next, {
      onSuccess: () => {
        setDraft({ sub: '', note: '' })
        writeDraft(null)
      },
      onError: fail,
    })
  }

  const rows: readonly MemberEntry[] = members.data?.members ?? []
  const canManageAdmins = members.data?.can_manage_admins === true

  return (
    <section className="flex flex-col gap-3" data-testid="members-panel">
      <h3 className="h6">회원</h3>
      <p className="text-xs text-ink-dim">
        이 서재에 들어올 수 있는 사용자입니다. 추가·제거는 바로 적용되며 서버를 다시 켤 필요가
        없습니다.
      </p>

      <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
        <Input
          id="member-sub"
          label="사용자 ID"
          value={draft.sub}
          maxLength={128}
          required
          onChange={(e) => {
            setDraft({ ...draft, sub: e.target.value })
          }}
        />
        <Input
          id="member-note"
          label="메모"
          value={draft.note}
          maxLength={40}
          onChange={(e) => {
            setDraft({ ...draft, note: e.target.value })
          }}
        />
        <Button type="submit" variant="primary" disabled={add.isPending || draft.sub.trim() === ''}>
          추가
        </Button>
      </form>
      {message !== null && (
        <p role="alert" className="text-xs text-accent-text">
          {message}
        </p>
      )}

      <ul className="flex flex-col gap-1" aria-label="회원 목록">
        {rows.map((m) => (
          <li key={m.sub} className="flex flex-wrap items-center gap-2 text-sm">
            <span title={m.sub} className="tabular-nums">
              {shortSub(m.sub)}
            </span>
            {m.note !== '' && <span className="text-ink-muted">{m.note}</span>}
            <span className="text-xs text-ink-dim">
              {m.role === 'admin' ? '관리자' : '회원'}
              {m.source === 'config' && ' · 설정 파일'}
            </span>
            {m.source === 'app' && m.sub !== me && (
              <span className="ml-auto flex gap-2">
                {canManageAdmins && (
                  <Button
                    variant="secondary"
                    disabled={setAdmin.isPending}
                    onClick={() => {
                      setMessage(null)
                      setAdmin.mutate({ sub: m.sub, admin: m.role !== 'admin' }, { onError: fail })
                    }}
                  >
                    {m.role === 'admin' ? '관리자 해제' : '관리자 지정'}
                  </Button>
                )}
                {confirming === m.sub ? (
                  <>
                    <Button
                      variant="primary"
                      disabled={remove.isPending}
                      onClick={() => {
                        setMessage(null)
                        setConfirming(null)
                        remove.mutate(m.sub, { onError: fail })
                      }}
                    >
                      제거 확인
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setConfirming(null)
                      }}
                    >
                      취소
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setConfirming(m.sub)
                    }}
                  >
                    제거
                  </Button>
                )}
              </span>
            )}
          </li>
        ))}
      </ul>

      <details>
        <summary className="cursor-pointer text-xs text-ink-muted">최근 변경 기록</summary>
        <ul className="mt-1 flex flex-col gap-[2px]" aria-label="변경 기록">
          {(members.data?.audit ?? []).map((a, i) => (
            <li key={`${String(a.at)}-${String(i)}`} className="text-xs text-ink-dim">
              {`${formatDate(a.at)} · ${shortSub(a.actor)} → ${ACTION_TEXT[a.action]} ${shortSub(a.target)}`}
            </li>
          ))}
        </ul>
      </details>
    </section>
  )
}
