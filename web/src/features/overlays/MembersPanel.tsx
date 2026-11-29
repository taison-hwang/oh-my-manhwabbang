import { useId, useState, type FormEvent } from 'react'

import {
  useAddMember,
  useCachedAuthStatus,
  useMembers,
  useRemoveMember,
  useSetMemberAdmin,
} from '../../api/queries'
import { isApiError } from '../../api/errors'
import type { MemberAuditEntry, MemberEntry } from '../../api/types'
import { Avatar } from '../../components/ds/Avatar'
import { Button } from '../../components/ds/Button'
import { Input } from '../../components/ds/Input'
import { formatDate } from '../../lib/format'
import { SubId } from '../auth/AccountPanel'
import { displayName, shortSub } from '../auth/authFlow'
import { SignupsPanel } from '../signups/SignupsPanel'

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

/**
 * The server's input rule (internal/userdata/members.go ValidMemberSub, MaxSubLen,
 * MaxNoteLen; member-management.md), checked here so a refusal names the rule
 * before anything is sent. The trim is Go's strings.TrimSpace set, not
 * String.prototype.trim: the two differ on U+0085 and U+FEFF, and the form must
 * send what the server would have accepted.
 */
const MAX_SUB = 128
const MAX_NOTE = 40
const GO_SPACE = '[\\t\\n\\v\\f\\r \\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000]'
const GO_TRIM = new RegExp(`^${GO_SPACE}+|${GO_SPACE}+$`, 'gu')
const SUB_CHARS = /^[A-Za-z0-9\-_.:]+$/

function trimLikeServer(value: string): string {
  return value.replace(GO_TRIM, '')
}

type SubProblem = 'empty' | 'chars' | 'long'

const SUB_PROBLEM: Readonly<Record<SubProblem, string>> = {
  empty: "사용자 ID를 입력하세요. 추가할 사람의 '들어올 수 없습니다' 화면에 보이는 값입니다.",
  chars: '사용자 ID에는 영문·숫자와 - _ . : 만 쓸 수 있습니다(띄어쓰기 없음).',
  long: `사용자 ID는 ${String(MAX_SUB)}자 이하입니다.`,
}
const NOTE_TOO_LONG = `메모는 ${String(MAX_NOTE)}자 이하입니다.`

function subProblem(sub: string): SubProblem | null {
  if (sub === '') return 'empty'
  if (!SUB_CHARS.test(sub)) return 'chars'
  if (sub.length > MAX_SUB) return 'long'
  return null
}

interface Problems {
  sub: SubProblem | null
  noteTooLong: boolean
}

function problemsOf(draft: Draft): Problems {
  return {
    sub: subProblem(trimLikeServer(draft.sub)),
    noteTooLong: Array.from(trimLikeServer(draft.note)).length > MAX_NOTE,
  }
}

function origin(m: MemberEntry): string {
  if (m.source === 'config') return '설정 파일에 적혀 있어 추가 시각이 없습니다'
  const parts = ['앱에서 추가']
  if (m.added_at !== undefined) parts.push(formatDate(m.added_at))
  if (m.added_by !== undefined) parts.push(`추가한 사람 ${shortSub(m.added_by)}`)
  return parts.join(' · ')
}

/**
 * Ruling E-80, collection on: what the server knows of a member. A row with no
 * `profile_updated_at` has no profile yet, which only a sign-in can fill; the
 * provider is unknown whenever the last sign-in's userinfo named none.
 */
function ProfileLine({ member }: { member: MemberEntry }) {
  const provider = (
    <span data-testid="member-provider">
      {`로그인 제공자 ${member.login_provider ?? '확인 불가'}`}
    </span>
  )
  if (member.profile_updated_at === undefined) {
    return (
      <span className="flex basis-full flex-wrap gap-x-2 text-xs text-ink-dim">
        <span data-testid="member-unknown">이메일·이름 확인 불가 — 이 회원이 다음에 로그인하면 채워집니다</span>
        {provider}
      </span>
    )
  }
  return (
    <span className="flex basis-full flex-wrap gap-x-2 text-xs text-ink-dim">
      <span data-testid="member-email" className="break-all">
        {member.email === undefined || member.email === ''
          ? '이메일 없음'
          : `${member.email}${member.email_verified === true ? '' : ' (확인되지 않은 주소)'}`}
      </span>
      {provider}
    </span>
  )
}

const ACTION_TEXT: Readonly<Record<MemberAuditEntry['action'], string>> = {
  add: '추가',
  remove: '제거',
  grant_admin: '관리자 지정',
  revoke_admin: '관리자 해제',
  approve_signup: '가입 승인',
  reject_signup: '가입 거절',
  clear_signup_rejection: '거절 해제',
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
  const [checked, setChecked] = useState(false)
  const guideId = useId()
  const subErrorId = useId()
  const noteErrorId = useId()
  if (!enabled) return null
  const me = status.user?.sub
  const collected = members.data?.profiles_collected === true

  const fail = (error: Error): void => {
    setMessage(errorText(error))
  }

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    setMessage(null)
    const found = problemsOf(draft)
    if (found.sub !== null || found.noteTooLong) {
      setChecked(true)
      return
    }
    setChecked(false)
    const next = { sub: trimLikeServer(draft.sub), note: trimLikeServer(draft.note) }
    writeDraft(next)
    add.mutate(next, {
      onSuccess: () => {
        setDraft({ sub: '', note: '' })
        writeDraft(null)
      },
      onError: fail,
    })
  }

  const problems: Problems = checked ? problemsOf(draft) : { sub: null, noteTooLong: false }
  const rows: readonly MemberEntry[] = members.data?.members ?? []
  const canManageAdmins = members.data?.can_manage_admins === true

  return (
    <section className="flex flex-col gap-3" data-testid="members-panel">
      <h3 className="h6">회원</h3>
      <p className="text-xs text-ink-dim">
        이 서재에 들어올 수 있는 사용자입니다. 추가·제거는 바로 적용되며 서버를 다시 켤 필요가
        없습니다.
      </p>

      {/* Self-hides unless signup requests are on (A-25). */}
      <SignupsPanel />

      <p id={guideId} data-testid="member-guide" className="text-xs text-ink-muted">
        사용자 ID는 로그인 계정마다 정해진 값입니다. 추가할 사람이 이 서재에 로그인하면 &lsquo;이
        서재에 들어올 수 없습니다&rsquo; 화면에 사용자 ID가 보입니다. 그 값을 그대로 받아 붙여
        넣으세요. 메모에는 누구인지 알아볼 이름을 적습니다.
      </p>
      <form className="flex flex-wrap items-end gap-2" onSubmit={submit} noValidate>
        <Input
          id="member-sub"
          label="사용자 ID"
          value={draft.sub}
          aria-invalid={problems.sub !== null}
          aria-describedby={problems.sub !== null ? `${guideId} ${subErrorId}` : guideId}
          onChange={(e) => {
            setDraft({ ...draft, sub: e.target.value })
          }}
        />
        <Input
          id="member-note"
          label="메모"
          value={draft.note}
          aria-invalid={problems.noteTooLong}
          aria-describedby={problems.noteTooLong ? noteErrorId : undefined}
          onChange={(e) => {
            setDraft({ ...draft, note: e.target.value })
          }}
        />
        <Button type="submit" variant="primary" disabled={add.isPending}>
          추가
        </Button>
      </form>
      {problems.sub !== null && (
        <p id={subErrorId} role="alert" className="text-xs text-accent-text">
          {SUB_PROBLEM[problems.sub]}
        </p>
      )}
      {problems.noteTooLong && (
        <p id={noteErrorId} role="alert" className="text-xs text-accent-text">
          {NOTE_TOO_LONG}
        </p>
      )}
      {message !== null && (
        <p role="alert" className="text-xs text-accent-text">
          {message}
        </p>
      )}

      <ul className="flex flex-col gap-1" aria-label="회원 목록">
        {rows.map((m) => (
          <li key={m.sub} className="flex flex-wrap items-center gap-2 text-sm">
            <Avatar sub={m.sub} src={m.avatar_url} />
            {collected && displayName(m) !== null && (
              <span data-testid="member-name" className="break-all text-ink">
                {displayName(m)}
              </span>
            )}
            <SubId sub={m.sub} copy />
            {m.note !== '' && <span className="text-ink-muted">{m.note}</span>}
            {collected && <ProfileLine member={m} />}
            <span className="text-xs text-ink-dim">
              {`${m.role === 'admin' ? '관리자' : '회원'} · ${origin(m)}`}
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
