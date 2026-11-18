import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { useViewerKeys } from './useViewerKeys'

function Host({ onNext }: { onNext: () => void }) {
  useViewerKeys({
    dir: 'ltr',
    onNext,
    onPrev: vi.fn(),
    onToggleStrip: vi.fn(),
    onToggleFullscreen: vi.fn(),
    onToggleChrome: vi.fn(),
    onExit: vi.fn(),
    onSetMode: vi.fn(),
  })
  return (
    <div>
      <button type="button" data-testid="plain">
        plain
      </button>
      <div role="alertdialog">
        <button type="button" data-testid="in-dialog">
          wait
        </button>
      </div>
    </div>
  )
}

describe('useViewerKeys and an alert dialog', () => {
  it('leaves Space on a dialog button to the dialog', () => {
    const onNext = vi.fn()
    const { getByTestId } = render(<Host onNext={onNext} />)
    const press = fireEvent.keyDown(getByTestId('in-dialog'), { key: ' ' })
    expect(onNext).not.toHaveBeenCalled()
    expect(press, 'not cancelled: the button keeps its own click').toBe(true)
  })

  it('still turns the page on Space elsewhere', () => {
    const onNext = vi.fn()
    const { getByTestId } = render(<Host onNext={onNext} />)
    fireEvent.keyDown(getByTestId('plain'), { key: ' ' })
    expect(onNext).toHaveBeenCalledOnce()
  })
})
