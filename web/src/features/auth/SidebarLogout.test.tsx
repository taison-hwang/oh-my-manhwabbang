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
    type Result = 'settled' | 'timeout'
    const open = () => vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => undefined)
    const never = () => new Promise<Result>(() => undefined)

    it('posts at once when nothing is in flight', async () => {
      const submit = open()
      render(<SidebarLogout rail={false} beforeSubmit={() => Promise.resolve('settled')} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      await waitFor(() => {
        expect(submit).toHaveBeenCalledOnce()
      })
      submit.mockRestore()
    })

    it('says 저장 중… and posts only after the write has settled', async () => {
      const submit = open()
      let settle: (value: Result) => void = () => undefined
      render(<SidebarLogout rail={false} beforeSubmit={() => new Promise<Result>((resolve) => (settle = resolve))} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      expect(screen.getByRole('button', { name: '저장 중…' })).toBeDisabled()
      expect(submit).not.toHaveBeenCalled()
      settle('settled')
      await waitFor(() => {
        expect(submit).toHaveBeenCalledOnce()
      })
      submit.mockRestore()
    })

    it('after the limit offers 저장 없이 로그아웃 and does not post by itself', async () => {
      const submit = open()
      const beforeSubmit = vi.fn<() => Promise<Result>>().mockResolvedValueOnce('timeout').mockReturnValue(never())
      render(<SidebarLogout rail={false} beforeSubmit={beforeSubmit} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      const leave = await screen.findByRole('button', { name: '저장 없이 로그아웃' })
      expect(leave).toBeEnabled()
      expect(submit, 'no POST without the reader choosing').not.toHaveBeenCalled()
      submit.mockRestore()
    })

    it('keeps waiting past the limit and posts when the write is done', async () => {
      const submit = open()
      const beforeSubmit = vi.fn<() => Promise<Result>>().mockResolvedValueOnce('timeout').mockResolvedValueOnce('settled')
      render(<SidebarLogout rail={false} beforeSubmit={beforeSubmit} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      await waitFor(() => {
        expect(submit).toHaveBeenCalledOnce()
      })
      expect(beforeSubmit).toHaveBeenCalledTimes(2)
      submit.mockRestore()
    })

    it('posts on a click of 저장 없이 로그아웃, and the late write does not post again', async () => {
      const submit = open()
      let settle: (value: Result) => void = () => undefined
      const beforeSubmit = vi
        .fn<() => Promise<Result>>()
        .mockResolvedValueOnce('timeout')
        .mockReturnValue(new Promise<Result>((resolve) => (settle = resolve)))
      render(<SidebarLogout rail={false} beforeSubmit={beforeSubmit} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      const leave = await screen.findByRole('button', { name: '저장 없이 로그아웃' })
      const posted = fireEvent.click(leave)
      expect(posted, 'the click is the form POST itself, not cancelled').toBe(true)
      settle('settled')
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(submit, 'the programmatic submit is not used for the click').not.toHaveBeenCalled()
      submit.mockRestore()
    })
  })
})
