import '@testing-library/jest-dom/vitest'

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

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

  it('posts only after beforeSubmit has settled', async () => {
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => undefined)
    let settle: () => void = () => undefined
    const beforeSubmit = vi.fn(() => new Promise<void>((resolve) => (settle = resolve)))
    render(<SidebarLogout rail={false} beforeSubmit={beforeSubmit} />)
    fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
    expect(beforeSubmit).toHaveBeenCalledOnce()
    expect(submit).not.toHaveBeenCalled()
    settle()
    await waitFor(() => {
      expect(submit).toHaveBeenCalledOnce()
    })
    submit.mockRestore()
  })
})
