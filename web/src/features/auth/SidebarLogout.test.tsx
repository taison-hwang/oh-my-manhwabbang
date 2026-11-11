import '@testing-library/jest-dom/vitest'

import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { resetBasePath, setBasePath } from '../../api/urls'
import { SidebarLogout } from './SidebarLogout'

afterEach(() => {
  resetBasePath()
})

describe('SidebarLogout', () => {
  it('is a top-level urlencoded POST to the local logout', () => {
    setBasePath('/reader')
    render(<SidebarLogout rail={false} />)
    const form = screen.getByRole('button', { name: '로그아웃' }).closest('form')
    expect(form?.getAttribute('action')).toBe('/reader/api/auth/logout')
    expect(form?.method).toBe('post')
    expect(form?.enctype).toBe('application/x-www-form-urlencoded')
  })

  it('keeps its name in the icon rail', () => {
    render(<SidebarLogout rail={true} />)
    expect(screen.getByRole('button', { name: '로그아웃' })).toBeInTheDocument()
  })
})
