import { LogOut } from 'lucide-react'
import { useRef, useState, type FormEvent } from 'react'

import { authLogoutUrl } from '../../api/urls'
import { Button } from '../../components/ds/Button'

type Phase = 'idle' | 'saving' | 'stalled'

const LABEL: Readonly<Record<Phase, string>> = {
  idle: '로그아웃',
  saving: '저장 중…',
  stalled: '저장 없이 로그아웃',
}

/**
 * The local logout where it can be found without opening 설정 — the sidebar, one
 * click from the library and two from the viewer (via 라이브러리). Same top-level
 * form POST as AccountPanel's: the answer is the server's 로그아웃됨 page. The caller
 * mounts it in oidc mode only.
 *
 * With `beforeSubmit` the one button carries the state, with no dialog to place:
 * 저장 중… while the viewer's unsent page lands (the POST ends the session that
 * write needs), then the logout follows by itself. If the wait outlasts the
 * limit the same button reads 저장 없이 로그아웃, and only a click on it posts
 * before the write is done; the wait goes on behind it.
 */
export function SidebarLogout({
  rail,
  beforeSubmit,
}: {
  rail: boolean
  beforeSubmit?: () => Promise<'settled' | 'timeout'>
}) {
  const [phase, setPhase] = useState<Phase>('idle')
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
    if (!leaving.current) formRef.current?.submit()
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    if (beforeSubmit === undefined) return
    if (phase === 'stalled') {
      leaving.current = true
      return
    }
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
        aria-label={LABEL[phase]}
        disabled={phase === 'saving'}
      >
        <LogOut size={rail ? 16 : 14} aria-hidden={true} />
        {!rail && LABEL[phase]}
      </Button>
    </form>
  )
}
