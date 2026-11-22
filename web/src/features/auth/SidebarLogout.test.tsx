import '@testing-library/jest-dom/vitest'

import { QueryClient } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { resetBasePath, setBasePath } from '../../api/urls'
import { settleMutations } from '../viewer/settleMutations'
import { useViewerKeys } from '../viewer/useViewerKeys'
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
      const saving = screen.getByRole('button', { name: '저장 중…' })
      expect(saving, 'keeps the keyboard focus a disabled button would drop to the page').toBeEnabled()
      expect(saving).toHaveAttribute('aria-disabled', 'true')
      fireEvent.click(saving)
      expect(submit, 'a second press while saving posts nothing').not.toHaveBeenCalled()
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
      expect(screen.getByRole('status')).toHaveTextContent('읽은 위치 저장이 아직 끝나지 않았습니다')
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

  it('waits past 60 s of no input without posting, then posts once when the write lands', async () => {
    vi.useFakeTimers()
    const submit = vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => undefined)
    try {
      const client = new QueryClient()
      let land: () => void = () => undefined
      const write = client
        .getMutationCache()
        .build(client, { mutationFn: () => new Promise<void>((resolve) => (land = resolve)) })
        .execute(undefined)
      render(<SidebarLogout rail={false} beforeSubmit={() => settleMutations(client)} />)
      fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_100)
      })
      expect(screen.getByRole('button', { name: '저장 없이 로그아웃' })).toBeInTheDocument()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000)
      })
      expect(submit, 'nothing posted at 60 s').not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: '저장 없이 로그아웃' })).toBeInTheDocument()
      land()
      await write
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100)
      })
      expect(submit).toHaveBeenCalledOnce()
    } finally {
      submit.mockRestore()
      vi.useRealTimers()
    }
  })

  describe('in the viewer, whose Space turns the page', () => {
    function Viewer({ onNext, beforeSubmit }: { onNext: () => void; beforeSubmit: () => Promise<'settled' | 'timeout'> }) {
      useViewerKeys({
        dir: 'ltr',
        onNext,
        onPrev: () => undefined,
        onToggleStrip: () => undefined,
        onToggleFullscreen: () => undefined,
        onToggleChrome: () => undefined,
        onExit: () => undefined,
        onSetMode: () => undefined,
      })
      return <SidebarLogout rail={false} beforeSubmit={beforeSubmit} />
    }
    const keys = [
      { key: ' ', code: 'Space' },
      { key: 'Enter', code: 'Enter' },
    ]

    it.each(['로그아웃', '저장 중…', '저장 없이 로그아웃'])('Space and Enter on %s stay the button’s', async (name) => {
      const onNext = vi.fn()
      const beforeSubmit = vi
        .fn<() => Promise<'settled' | 'timeout'>>()
        .mockResolvedValueOnce(name === '저장 없이 로그아웃' ? 'timeout' : 'settled')
        .mockReturnValue(new Promise(() => undefined))
      if (name === '저장 중…') beforeSubmit.mockReset().mockReturnValue(new Promise(() => undefined))
      render(<Viewer onNext={onNext} beforeSubmit={beforeSubmit} />)
      if (name !== '로그아웃') fireEvent.click(screen.getByRole('button', { name: '로그아웃' }))
      const button = await screen.findByRole('button', { name })
      button.focus()
      for (const key of keys) fireEvent.keyDown(button, key)
      expect(onNext, 'no page turn').not.toHaveBeenCalled()
    })

    it('leaves Space to the viewer when the button does not have the focus', () => {
      const onNext = vi.fn()
      render(<Viewer onNext={onNext} beforeSubmit={() => Promise.resolve('settled')} />)
      fireEvent.keyDown(document.body, { key: ' ', code: 'Space' })
      expect(onNext).toHaveBeenCalledOnce()
    })
  })
})
