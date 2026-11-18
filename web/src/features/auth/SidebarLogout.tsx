import { LogOut } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'

import { authLogoutUrl } from '../../api/urls'
import { Button } from '../../components/ds/Button'

type Phase = 'idle' | 'saving' | 'stalled'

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
   * before the POST ends it. 'timeout' means it has not: the POST waits for the
   * reader to choose.
   */
  beforeSubmit?: () => Promise<'settled' | 'timeout'>
}) {
  const [phase, setPhase] = useState<Phase>('idle')
  const formRef = useRef<HTMLFormElement>(null)

  const settleThenSubmit = async (): Promise<void> => {
    if (beforeSubmit === undefined) return
    setPhase('saving')
    const result = await beforeSubmit()
    if (result === 'settled') formRef.current?.submit()
    else setPhase('stalled')
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    if (beforeSubmit === undefined) return
    event.preventDefault()
    void settleThenSubmit()
  }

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
      {phase === 'stalled' && (
        <div role="alertdialog" aria-label="읽은 위치 저장 지연" className="flex flex-col gap-1 text-sm">
          <span>읽은 위치 저장이 아직 끝나지 않았습니다.</span>
          <Button
            type="button"
            variant="primary"
            autoFocus
            onClick={() => {
              void settleThenSubmit()
            }}
          >
            계속 기다리기
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              formRef.current?.submit()
            }}
          >
            저장 없이 로그아웃
          </Button>
        </div>
      )}
    </form>
  )
}
