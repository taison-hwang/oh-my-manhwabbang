import { Bell } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'

import {
  signupRequestsOn,
  useCachedAuthStatus,
  useHideNotification,
  useMarkNotificationsSeen,
  useNotifications,
} from '../../api/queries'
import type { NotificationEntry } from '../../api/types'
import { Button } from '../../components/ds/Button'
import { useUiStore } from '../../store/ui'
import { formatDateTime } from './format'

const KIND_TEXT: Readonly<Record<NotificationEntry['kind'], string>> = {
  signup_received: '가입 신청이 도착했습니다',
  signup_approved: '이 서재 이용 신청이 승인되었습니다',
  signup_rejected: '이 서재 이용 신청이 거절되었습니다',
}

/** ui-spec §8.8: where a 가입 신청 도착's request stands now. */
function requestState(n: NotificationEntry): string | null {
  switch (n.request_status) {
    case 'pending':
      return '대기 중'
    case 'decided':
      return [
        `처리됨 — ${n.action === 'approved' ? '승인' : '거절'}`,
        n.decided_by ?? '',
        n.decided_at === undefined ? '' : formatDateTime(n.decided_at),
      ]
        .filter((part) => part !== '')
        .join(' · ')
    case 'withdrawn':
      return '신청자가 취소함'
    case 'gone':
      return '이 신청은 더 이상 없습니다'
    default:
      return null
  }
}

const LIST_MAX_PX = 352
const EDGE_PX = 8

function badgeText(count: number): string {
  return count >= 10 ? '9+' : String(count)
}

/**
 * The notification icon and its list (ui-spec §8.8), right before the account
 * area of the library's and the viewer's top bar. oidc servers with signup
 * requests on only (A-25); the session watch drops it with the rest of a
 * session's values (§8.7).
 */
export function NotificationBell() {
  const status = useCachedAuthStatus()
  const user = status?.user
  if (!signupRequestsOn(status) || user === undefined) return null
  // Keyed by sub: nothing of the account before carries over.
  return <NotificationsButton key={user.sub} me={user.sub} first={user.unread_notifications ?? 0} />
}

function NotificationsButton({ me, first }: { me: string; first: number }) {
  const notifications = useNotifications()
  const seen = useMarkNotificationsSeen()
  const hide = useHideNotification()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [place, setPlace] = useState<CSSProperties>({})
  const anchor = useRef<HTMLDivElement>(null)
  const listId = useId()

  // The bar is a stacking context level with the content's sticky rows, so the list is
  // portalled to the body and placed under the icon, above the content and the viewer.
  useLayoutEffect(() => {
    if (!open) return undefined
    const follow = (): void => {
      const box = anchor.current?.getBoundingClientRect()
      if (box === undefined) return
      // Right-aligned under the icon, but on a phone the account area to its right
      // leaves too little room, so the list slides back inside the viewport.
      const width = Math.min(LIST_MAX_PX, window.innerWidth - 2 * EDGE_PX)
      const left = Math.max(EDGE_PX, Math.min(box.right - width, window.innerWidth - EDGE_PX - width))
      setPlace({ top: box.bottom + 4, left, width })
    }
    follow()
    window.addEventListener('resize', follow)
    return () => {
      window.removeEventListener('resize', follow)
    }
  }, [open])
  const count = notifications.data?.unread ?? first

  const markShown = (rows: readonly NotificationEntry[]): void => {
    const unseen = rows.filter((n) => !n.seen)
    if (unseen.length === 0) return
    seen.mutate(Math.max(...rows.map((n) => n.id)))
  }

  const toggle = (): void => {
    if (open) {
      setOpen(false)
      return
    }
    setOpen(true)
    void notifications.refetch().then((r) => {
      markShown(r.data?.notifications ?? [])
    })
  }

  const select = (n: NotificationEntry): void => {
    if (n.kind === 'signup_received') {
      setOpen(false)
      useUiStore.getState().setSignupFocus({ sub: n.sub, by: me })
      useUiStore.getState().openOverlay('settings')
    } else if (n.kind === 'signup_approved') {
      setOpen(false)
      void navigate('/')
    }
  }

  const closeOnEscape = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    setOpen(false)
  }

  const rows = notifications.data?.notifications ?? []

  return (
    <div ref={anchor} className="relative flex-none" onKeyDown={closeOnEscape}>
      <Button
        variant="ghost"
        className="relative w-9 px-0"
        aria-label={count > 0 ? `알림 ${String(count)}개 읽지 않음` : '알림'}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={toggle}
      >
        <Bell size={16} aria-hidden={true} />
        {count > 0 && (
          <span
            data-testid="notification-badge"
            aria-hidden={true}
            className="absolute -right-1 -top-1 min-w-[1.1rem] rounded-full bg-accent px-1 text-[10px] leading-[1.1rem] text-white"
          >
            {badgeText(count)}
          </span>
        )}
      </Button>
      {open &&
        createPortal(
          <div
            id={listId}
            style={place}
            className="fixed z-overlay rounded-md bg-surface p-2 text-sm text-ink shadow-md"
          >
            {notifications.data !== undefined && rows.length === 0 ? (
              <p className="p-2 text-xs text-ink-dim">알림이 없습니다</p>
            ) : (
              <ul aria-label="알림 목록" className="flex max-h-[60vh] flex-col gap-1 overflow-y-auto">
                {rows.map((n) => {
                  const text = KIND_TEXT[n.kind]
                  const state = requestState(n)
                  const body = (
                    <span className="flex min-w-0 flex-col items-start gap-[2px] text-left">
                      <span>{text}</span>
                      <code className="break-all text-xs">{n.sub}</code>
                      {state !== null && <span className="text-xs text-ink-muted">{state}</span>}
                      <span className="text-xs text-ink-dim">{formatDateTime(n.created_at)}</span>
                    </span>
                  )
                  return (
                    <li key={n.id} className="flex items-start gap-1 rounded-md p-1">
                      {n.kind === 'signup_rejected' ? (
                        <div className="min-w-0 flex-1 p-1">{body}</div>
                      ) : (
                        <button
                          type="button"
                          className="min-w-0 flex-1 rounded-md p-1 hover:bg-accent-100"
                          onClick={() => {
                            select(n)
                          }}
                        >
                          {body}
                        </button>
                      )}
                      <Button
                        variant="ghost"
                        className="flex-none text-xs"
                        aria-label={`${text} ${n.sub} 숨기기`}
                        disabled={hide.isPending}
                        onClick={() => {
                          hide.mutate(n.id)
                        }}
                      >
                        숨기기
                      </Button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>,
          document.body,
        )}
    </div>
  )
}
