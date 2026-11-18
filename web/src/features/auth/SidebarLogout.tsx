import { LogOut } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import { authLogoutUrl } from '../../api/urls'
import { Button } from '../../components/ds/Button'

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
  /** Settles what the session still has to authorise (the viewer's unsent page) before the POST ends it. */
  beforeSubmit?: () => Promise<void>
}) {
  const [saving, setSaving] = useState(false)
  const onSubmit = (event: FormEvent<HTMLFormElement>): void => {
    if (beforeSubmit === undefined) return
    event.preventDefault()
    const form = event.currentTarget
    setSaving(true)
    void beforeSubmit().finally(() => {
      form.submit()
    })
  }
  return (
    <form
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
        disabled={saving}
      >
        <LogOut size={rail ? 16 : 14} aria-hidden={true} />
        {!rail && (saving ? '저장 중…' : '로그아웃')}
      </Button>
    </form>
  )
}
