import '@testing-library/jest-dom/vitest'

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { AVATAR_TONES, Avatar, avatarTone } from './Avatar'

const A = '01a173a5-7c1e-7d2a-9b11-000000000001'
const B = '01a0e8f2-1111-7222-8333-000000000002'

describe('Avatar (default picture)', () => {
  it('picks the same tone for the same sub every time, from the fixed token set', () => {
    expect(avatarTone(A)).toBe(avatarTone(A))
    expect(AVATAR_TONES).toContain(avatarTone(A))
    expect(AVATAR_TONES).toContain(avatarTone(B))
  })

  it('spreads subs that share their first characters over more than one tone', () => {
    const tones = new Set(
      Array.from({ length: 32 }, (_, i) => avatarTone(`01a173a5-0000-7000-8000-${String(i).padStart(12, '0')}`)),
    )
    expect(tones.size).toBeGreaterThan(1)
  })

  it('renders the same picture for the same sub wherever it is drawn', () => {
    render(
      <>
        <Avatar sub={A} />
        <Avatar sub={A} />
      </>,
    )
    const [first, second] = document.querySelectorAll('[data-avatar]')
    expect(first?.className).toBe(second?.className)
    expect(first?.className).toContain(avatarTone(A))
  })

  it('draws no letters and asks for no image', () => {
    render(<Avatar sub={A} />)
    const el = document.querySelector('[data-avatar]')
    expect(el?.textContent).toBe('')
    expect(document.querySelector('img')).toBeNull()
  })

  it('is hidden from assistive technology beside a name, and named when it stands alone', () => {
    const { unmount } = render(<Avatar sub={A} />)
    expect(document.querySelector('[data-avatar]')).toHaveAttribute('aria-hidden', 'true')
    unmount()
    render(<Avatar sub={A} label={`사용자 ID ${A}`} />)
    expect(screen.getByRole('img', { name: `사용자 ID ${A}` })).toBeInTheDocument()
  })
})

describe('Avatar (stored picture, ruling E-80)', () => {
  const box = (): Element | null => document.querySelector('[data-avatar]')

  it('draws the same-origin picture inside the same box as the default', () => {
    const { unmount } = render(<Avatar sub={A} />)
    const plain = box()?.className
    unmount()
    render(<Avatar sub={A} src="/api/auth/avatar" />)
    const img = box()?.querySelector('img')
    expect(img).toHaveAttribute('src', '/api/auth/avatar')
    expect(img).toHaveAttribute('alt', '')
    expect(box()?.className).toBe(plain)
  })

  it('keeps the picture invisible until it has loaded, so a failure never shows a broken image', () => {
    render(<Avatar sub={A} src="/api/auth/avatar" />)
    const img = box()?.querySelector('img')
    expect(img?.className).toContain('opacity-0')
    if (img) fireEvent.load(img)
    expect(img?.className).not.toContain('opacity-0')
  })

  it('falls back to the default picture when the request fails', () => {
    render(<Avatar sub={A} src="/api/members/x/avatar" />)
    const img = box()?.querySelector('img')
    if (img) fireEvent.error(img)
    expect(box()?.querySelector('img')).toBeNull()
    expect(box()?.querySelector('svg')).not.toBeNull()
  })

  it('tries again when the address changes after a failure', () => {
    const { rerender } = render(<Avatar sub={A} src="/api/members/a/avatar" />)
    const img = box()?.querySelector('img')
    if (img) fireEvent.error(img)
    rerender(<Avatar sub={B} src="/api/members/b/avatar" />)
    expect(box()?.querySelector('img')).toHaveAttribute('src', '/api/members/b/avatar')
  })

  it('never loads an address that is not a same-origin path', () => {
    for (const src of ['https://cdn.example/a.jpg', '//cdn.example/a.jpg', 'javascript:alert(1)', 'data:image/png,x', '/\\cdn.example']) {
      const { unmount } = render(<Avatar sub={A} src={src} />)
      expect(document.querySelector('img'), src).toBeNull()
      unmount()
    }
  })

  it('names the picture once, on the box, when it stands alone', () => {
    render(<Avatar sub={A} src="/api/auth/avatar" label="홍길동" />)
    expect(screen.getAllByRole('img', { name: '홍길동' })).toHaveLength(1)
  })
})
