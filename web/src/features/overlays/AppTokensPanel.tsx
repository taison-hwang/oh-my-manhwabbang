import { useEffect, useId, useRef, useState, type FormEvent } from 'react'

import { isApiError } from '../../api/errors'
import {
  appTokensOn,
  useAppTokens,
  useCachedAuthStatus,
  useCreateAppToken,
  useRevokeAppToken,
} from '../../api/queries'
import type { AppTokenEntry } from '../../api/types'
import { opdsCatalogUrl } from '../../api/urls'
import { Button } from '../../components/ds/Button'
import { Input } from '../../components/ds/Input'
import { formatDate } from '../../lib/format'

const MAX_NAME = 40
const BAD_NAME = `토큰 이름은 1~${String(MAX_NAME)}자로 적으세요.`
const FAILED = '요청을 처리하지 못했습니다. 잠시 뒤 다시 시도하세요.'

/** 403 is the auth host's to answer (ui-spec §8.7), so it stays silent here. */
function errorText(error: Error): string | null {
  if (!isApiError(error)) return '요청을 보내지 못했습니다.'
  if (error.status === 403) return null
  if (error.status === 400) return BAD_NAME
  if (error.reason === 'token_limit')
    return '토큰은 10개까지 만들 수 있습니다. 쓰지 않는 토큰을 폐기한 뒤 다시 만드세요.'
  if (error.reason === 'opds_disabled') return '이 서버에서 OPDS가 꺼져 있습니다.'
  if (error.status === 404) return '이미 폐기된 토큰입니다.'
  return FAILED
}

/**
 * The new token's value, seen here once. It takes the focus selected, so it can
 * be copied by hand where the browser gives no clipboard (plain http on a LAN).
 */
function NewToken({ value, onClose }: { value: string; onClose: () => void }) {
  const field = useRef<HTMLInputElement>(null)
  const [note, setNote] = useState('')
  useEffect(() => {
    field.current?.focus()
  }, [])

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value)
      setNote('복사했습니다')
    } catch {
      field.current?.focus()
      field.current?.select()
      setNote('선택해 두었습니다. 직접 복사하세요.')
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Input
        id="app-token-value"
        ref={field}
        label="토큰 값"
        value={value}
        readOnly
        autoComplete="off"
        spellCheck={false}
        onFocus={(e) => {
          e.target.select()
        }}
      />
      <p className="text-xs text-accent-text">이 값은 지금만 볼 수 있습니다. 닫으면 다시 볼 수 없습니다.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          onClick={() => {
            void copy()
          }}
        >
          복사
        </Button>
        <Button variant="secondary" onClick={onClose}>
          닫기
        </Button>
        <span role="status" className="text-xs text-ink-dim">
          {note}
        </span>
      </div>
    </div>
  )
}

interface TokenRowProps {
  token: AppTokenEntry
  busy: boolean
  onRevoke: (onRefused: () => void) => void
}

function TokenRow({ token, busy, onRevoke }: TokenRowProps) {
  const [confirming, setConfirming] = useState(false)
  const asked = useRef(false)
  const revoke = useRef<HTMLSpanElement>(null)

  // Each step unmounts the button that was pressed; without this the focus falls to the page.
  useEffect(() => {
    if (confirming || asked.current) revoke.current?.querySelector<HTMLElement>('[data-focus]')?.focus()
    asked.current = confirming
  }, [confirming])

  return (
    <li className="flex flex-wrap items-center gap-2 text-sm">
      <span className="break-all text-ink">{token.name}</span>
      <span className="text-xs text-ink-dim">{`${formatDate(token.created_at)}에 만듦`}</span>
      <span ref={revoke} className="ml-auto flex gap-2">
        {confirming ? (
          <>
            <Button
              variant="primary"
              aria-label={`${token.name} 폐기 확인`}
              disabled={busy}
              onClick={() => {
                onRevoke(() => {
                  setConfirming(false)
                })
              }}
            >
              폐기 확인
            </Button>
            <Button
              variant="ghost"
              data-focus
              disabled={busy}
              onClick={() => {
                setConfirming(false)
              }}
            >
              취소
            </Button>
          </>
        ) : (
          <Button
            variant="secondary"
            data-focus
            aria-label={`${token.name} 폐기`}
            onClick={() => {
              setConfirming(true)
            }}
          >
            폐기
          </Button>
        )}
      </span>
    </li>
  )
}

/** 설정 › 리더용 앱 토큰 (ui-spec §8.9, A-27): the caller's own tokens for OPDS readers. */
export function AppTokensPanel() {
  const enabled = appTokensOn(useCachedAuthStatus())
  const tokens = useAppTokens({ enabled })
  const create = useCreateAppToken()
  const revoke = useRevokeAppToken()
  const [name, setName] = useState('')
  const [value, setValue] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const closed = useRef(false)
  const errorId = useId()

  useEffect(() => {
    if (value === null && closed.current) nameField.current?.focus()
    closed.current = value !== null
  }, [value])

  if (!enabled) return null

  const fail = (error: Error): void => {
    setMessage(errorText(error))
  }

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const wanted = name.trim()
    if (wanted === '' || Array.from(wanted).length > MAX_NAME) {
      setMessage(BAD_NAME)
      return
    }
    setMessage(null)
    create.mutate(wanted, {
      onSuccess: (made) => {
        setValue(made.token)
        setName('')
        // The mutation would keep the value for as long as the panel is open.
        create.reset()
      },
      onError: fail,
    })
  }

  return (
    <section className="flex flex-col gap-3" data-testid="app-tokens-panel">
      <h3 ref={title} tabIndex={-1} className="h6">
        리더용 앱 토큰
      </h3>
      <p className="text-xs text-ink-dim">
        KOReader 같은 OPDS 리더가 비밀번호 대신 쓰는 값입니다. 이 서재를 읽는 일만 할 수 있습니다. 토큰은
        만료되지 않고, 로그아웃해도 계속 쓸 수 있습니다. 리더를 잃어버리면 그 토큰을 폐기하세요.
      </p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs text-ink-muted">
        <dt>피드 주소</dt>
        <dd>
          <code data-testid="opds-address" className="select-all break-all text-ink">
            {`${window.location.origin}${opdsCatalogUrl()}`}
          </code>
        </dd>
        <dt>사용자 이름</dt>
        <dd>아무 값이나 넣으세요. 비워 두면 안 됩니다.</dd>
        <dt>비밀번호</dt>
        <dd>여기서 만든 토큰</dd>
      </dl>

      {value === null ? (
        <form className="flex flex-wrap items-end gap-2" onSubmit={submit} noValidate>
          <Input
            id="app-token-name"
            ref={nameField}
            label="토큰 이름"
            placeholder="침실 리더"
            autoComplete="off"
            value={name}
            aria-describedby={message !== null ? errorId : undefined}
            onChange={(e) => {
              setName(e.target.value)
            }}
          />
          <Button type="submit" variant="primary" disabled={create.isPending}>
            만들기
          </Button>
        </form>
      ) : (
        <NewToken
          value={value}
          onClose={() => {
            setValue(null)
          }}
        />
      )}
      {message !== null && (
        <p id={errorId} role="alert" className="text-xs text-accent-text">
          {message}
        </p>
      )}

      {/* Beside a write's own reason a failed refresh would say the same thing twice. */}
      {tokens.isError && (tokens.data === undefined || message === null) && (
        <p role="alert" className="text-xs text-accent-text">
          토큰 목록을 불러오지 못했습니다.
        </p>
      )}
      {tokens.data?.tokens.length === 0 && <p className="text-xs text-ink-dim">만든 토큰이 없습니다.</p>}
      <ul className="flex flex-col gap-1" aria-label="앱 토큰 목록">
        {(tokens.data?.tokens ?? []).map((t) => (
          <TokenRow
            key={t.id}
            token={t}
            busy={revoke.isPending}
            onRevoke={(onRefused) => {
              setMessage(null)
              revoke.mutate(t.id, {
                onSuccess: () => {
                  title.current?.focus()
                },
                onError: (error) => {
                  fail(error)
                  onRefused()
                  if (isApiError(error) && error.status === 404) title.current?.focus()
                },
              })
            }}
          />
        ))}
      </ul>
    </section>
  )
}
