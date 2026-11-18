import { LogOut } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'

import { authLogoutUrl } from '../../api/urls'
import { Button } from '../../components/ds/Button'

type Phase = 'idle' | 'saving' | 'stalled' | 'leaving'

/**
 * The local logout where it can be found without opening 설정 — the sidebar, one
 * click from the library and two from the viewer (via 라이브러리). Same top-level
 * form POST as AccountPanel's: the answer is the server's 로그아웃됨 page. The caller
 * mounts it in oidc mode only.
 */
export function SidebarLogout({
  rail,
  beforeSubmit,
}: {
  rail: boolean
  /**
   * What the session still has to authorise (the viewer's unsent page) must land
   * before the POST ends it. 'timeout' means it has not yet: the reader is told,
   * and the wait goes on until they choose to leave without it.
   */
  beforeSubmit?: () => Promise<'settled' | 'timeout'>
}) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [dismissed, setDismissed] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const leaving = useRef(false)

  const settleThenSubmit = async (): Promise<void> => {
    if (beforeSubmit === undefined) return
    setPhase('saving')
    let result = await beforeSubmit()
    while (result === 'timeout' && !leaving.current) {
      setPhase('stalled')
      result = await beforeSubmit()
    }
    if (result === 'settled' && !leaving.current) formRef.current?.submit()
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    if (beforeSubmit === undefined) return
    event.preventDefault()
    void settleThenSubmit()
  }

  const stalled = phase === 'stalled' && !dismissed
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
        aria-label="로그아웃"
        disabled={phase !== 'idle'}
      >
        <LogOut size={rail ? 16 : 14} aria-hidden={true} />
        {!rail && (phase === 'idle' ? '로그아웃' : '저장 중…')}
      </Button>
      {stalled &&
        // Outside the form's bar: the viewer's top bar fades out and goes inert on its own.
        createPortal(
          <div
            role="alertdialog"
            aria-label="읽은 위치 저장 지연"
            className="fixed inset-x-4 bottom-4 z-overlay mx-auto flex max-w-sm flex-col gap-2 rounded-md bg-bg p-4 text-sm text-ink shadow-lg"
          >
            <span>읽은 위치 저장이 아직 끝나지 않았습니다. 끝나면 로그아웃합니다.</span>
            <Button
              type="button"
              variant="primary"
              autoFocus
              onClick={() => {
                setDismissed(true)
              }}
            >
              계속 기다리기
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                leaving.current = true
                setPhase('leaving')
                formRef.current?.submit()
              }}
            >
              저장 없이 로그아웃
            </Button>
          </div>,
          document.body,
        )}
    </form>
  )
}
