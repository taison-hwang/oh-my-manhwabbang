import '@testing-library/jest-dom/vitest'

import { render, screen } from '@testing-library/react'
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
