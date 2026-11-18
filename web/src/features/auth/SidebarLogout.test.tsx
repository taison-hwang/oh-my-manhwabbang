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

  describe('with a write in flight', () => {
    const open = () => vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => undefined)

    it('posts only after beforeSubmit has settled', async () => {
      const submit = open()
      let settle: (value: 'settled') => void = () => undefined
      const beforeSubmit = vi.fn(() => new Promise<'settled'>((resolve) => (settle = resolve)))
      render(<SidebarLogout rail={false} beforeSubmit={beforeSubmit} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      expect(beforeSubmit).toHaveBeenCalledOnce()
      expect(submit).not.toHaveBeenCalled()
      settle('settled')
      await waitFor(() => {
        expect(submit).toHaveBeenCalledOnce()
      })
      submit.mockRestore()
    })

    it('tells the reader when the write outlasts the limit, and does not post', async () => {
      const submit = open()
      const beforeSubmit = vi
        .fn<() => Promise<'settled' | 'timeout'>>()
        .mockResolvedValueOnce('timeout')
        .mockReturnValue(new Promise(() => undefined))
      render(<SidebarLogout rail={false} beforeSubmit={beforeSubmit} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
      expect(submit, 'no POST without the reader choosing').not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: '계속 기다리기' })).toHaveFocus()
      submit.mockRestore()
    })

    it('keeps waiting by itself and posts the moment the write is done', async () => {
      const submit = open()
      const beforeSubmit = vi
        .fn<() => Promise<'settled' | 'timeout'>>()
        .mockResolvedValueOnce('timeout')
        .mockResolvedValueOnce('settled')
      render(<SidebarLogout rail={false} beforeSubmit={beforeSubmit} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      await waitFor(() => {
        expect(submit).toHaveBeenCalledOnce()
      })
      expect(beforeSubmit).toHaveBeenCalledTimes(2)
      submit.mockRestore()
    })

    it('hides the dialog on 계속 기다리기 and still posts when done', async () => {
      const submit = open()
      let settle: (value: 'settled') => void = () => undefined
      const beforeSubmit = vi
        .fn<() => Promise<'settled' | 'timeout'>>()
        .mockResolvedValueOnce('timeout')
        .mockReturnValue(new Promise((resolve) => (settle = resolve)))
      render(<SidebarLogout rail={false} beforeSubmit={beforeSubmit} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      fireEvent.click(await screen.findByRole('button', { name: '계속 기다리기' }))
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expect(submit).not.toHaveBeenCalled()
      settle('settled')
      await waitFor(() => {
        expect(submit).toHaveBeenCalledOnce()
      })
      submit.mockRestore()
    })

    it('posts on 저장 없이 로그아웃, once, and the late write does not post again', async () => {
      const submit = open()
      let settle: (value: 'settled') => void = () => undefined
      const beforeSubmit = vi
        .fn<() => Promise<'settled' | 'timeout'>>()
        .mockResolvedValueOnce('timeout')
        .mockReturnValue(new Promise((resolve) => (settle = resolve)))
      render(<SidebarLogout rail={false} beforeSubmit={beforeSubmit} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      const leave = await screen.findByRole('button', { name: '저장 없이 로그아웃' })
      expect(submit).not.toHaveBeenCalled()
      fireEvent.click(leave)
      expect(submit).toHaveBeenCalledOnce()
      settle('settled')
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(submit).toHaveBeenCalledOnce()
      submit.mockRestore()
    })
  })
})
