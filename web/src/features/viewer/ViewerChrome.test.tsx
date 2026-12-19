import '@testing-library/jest-dom/vitest'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import type { BookSummary } from '../../api/types'
import { NextVolumeCard } from './NextVolumeCard'
import { PageSlider } from './PageSlider'
import { ThumbnailCell } from './ThumbnailCell'
import { ViewerBottomBar } from './ViewerBottomBar'
import { OVERRIDE_CHIP_LABEL, ViewerTopBar } from './ViewerTopBar'

/**
 * The viewer chrome's **paint**, as distinct from its behaviour.
 *
 * `ViewerPage.test.tsx` drives this chrome end to end against MSW and asserts
 * what it *does*; nothing anywhere asserted what it *is*, and that gap is how
 * the override chip shipped at 2.83:1 through a review and a green suite. Each
 * assertion below is a case where the wrong value is not a different look but an
 * invisible or unreadable control:
 *
 *  - the override chip in outline form is `#EC3013` on `#263B38` — **2.83:1**,
 *    at 11px uppercase, which is worse than the 3.76 E-32 §4 already refused for
 *    this exact chip;
 *  - the current thumbnail and the drag preview marked in `--color-accent` are
 *    a deep teal at ~1.2:1 against the dark strip they sit in, i.e. the reader's
 *    own place in the book is the one cell that cannot be picked out.
 *
 * **The assertions are on class lists and token names, never on resolved
 * colours.** This suite runs with `css: false`, so `getComputedStyle` returns
 * the same empty string for `border-hot` and `border-accent` and a test that
 * compared colours would pass for either. The class list is real DOM state.
 */

function wrap(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>
}

function renderTopBar(overrides: Partial<Parameters<typeof ViewerTopBar>[0]> = {}) {
  return render(
    wrap(
      <ViewerTopBar
        visible
        seriesName="[만화] 몬스터 1~18"
        bookName="01권.zip"
        mode="single"
        dir="rtl"
        fit="width"
        isOverride={true}
        onBack={vi.fn()}
        onLibrary={vi.fn()}
        onResetPrefs={vi.fn()}
        onModeChange={vi.fn()}
        onDirChange={vi.fn()}
        onFitChange={vi.fn()}
        {...overrides}
      />,
    ),
  )
}

describe('the E-33 override chip is filled, not outlined (E-32 §4 contrast)', () => {
  it('paints --color-hot as its ground and --on-hot as its ink', () => {
    renderTopBar()
    const chip = screen.getByRole('button', { name: OVERRIDE_CHIP_LABEL })

    expect(chip).toHaveClass('bg-hot', 'text-on-hot')

    // The shipped outline form, asserted absent: a transparent ground puts the
    // hot marker on the viewer's #263B38 as *text*, which is the 2.83:1 fail.
    expect(chip.classList.contains('bg-transparent')).toBe(false)
    expect(chip.classList.contains('text-hot')).toBe(false)

    // …and not smuggled back in as an inline style either, which is how it was
    // written the first time (the token had not landed yet).
    expect(chip.style.backgroundColor).toBe('')
    expect(chip.style.color).toBe('')
    expect(chip.style.borderColor).toBe('')
  })

  it('is not rendered at all when the volume has no override', () => {
    renderTopBar({ isOverride: false })
    expect(screen.queryByRole('button', { name: OVERRIDE_CHIP_LABEL })).toBeNull()
  })
})

/**
 * The viewer had no heading at all (10-23 accessibility audit #5): a screen
 * reader's heading list was empty on the screen a reader spends the most time
 * in. The series and the volume are what the screen is, so the pair is its one
 * level-1 heading. A `role`, not an `<h1>`: base.css styles `h1` at 42px with the
 * heading face and weight, which the volume's name would inherit.
 */
describe('the viewer title is the screen’s heading (a11y audit #5)', () => {
  it('names the series and the volume as one level-1 heading', () => {
    renderTopBar()
    const heading = screen.getByRole('heading', { level: 1 })

    expect(heading).toHaveTextContent('[만화] 몬스터 1~18')
    expect(heading).toHaveTextContent('01권.zip')
    expect(screen.getAllByRole('heading')).toHaveLength(1)
  })
})

describe('E-32 §1 — the "current" markers are --color-hot', () => {
  it('marks the current thumbnail, and only the current one', () => {
    const { container, unmount } = render(
      wrap(<ThumbnailCell bookId="b1" page={7} cv={null} current onJump={vi.fn()} />),
    )
    const current = container.querySelector('[data-role="thumb"]')
    expect(current).toHaveClass('border-hot')
    expect(current?.classList.contains('border-accent')).toBe(false)
    unmount()

    const { container: idle } = render(
      wrap(<ThumbnailCell bookId="b1" page={8} cv={null} current={false} onJump={vi.fn()} />),
    )
    const other = idle.querySelector('[data-role="thumb"]')
    expect(other?.classList.contains('border-hot')).toBe(false)
  })

  it('marks the slider drag preview', () => {
    const { container } = render(
      wrap(
        <PageSlider
          bookId="b1"
          cv={null}
          page={110}
          pageCount={362}
          dir="ltr"
          dragging
          dragPage={110}
          onDragStart={vi.fn()}
          onDrag={vi.fn()}
          onCommit={vi.fn()}
        />,
      ),
    )
    const preview = container.querySelector('[data-role="slider-preview"]')
    expect(preview).toHaveClass('border-hot')
    expect(preview?.classList.contains('border-accent')).toBe(false)
  })

  /**
   * The track and the drag preview both follow the reading direction.
   *
   * `dir` on the input is what mirrors the track, and the engine — not jsdom —
   * does the mirroring, so what is asserted here is that the attribute reaches
   * the element. The preview is the half jsdom *can* judge: it is positioned by
   * a `left` percentage this component computes, so an unmirrored preview would
   * sit on the opposite side of the track from the thumb it labels.
   */
  it('mirrors the track and the drag preview in R→L (page 1 at the right)', () => {
    const slider = (dir: 'ltr' | 'rtl') =>
      render(
        wrap(
          <PageSlider
            bookId="b1"
            cv={null}
            page={174}
            pageCount={184}
            dir={dir}
            dragging
            dragPage={174}
            onDragStart={vi.fn()}
            onDrag={vi.fn()}
            onCommit={vi.fn()}
          />,
        ),
      )

    const ltr = slider('ltr')
    const ltrInput = ltr.container.querySelector('input[type="range"]')
    expect(ltrInput).toHaveAttribute('dir', 'ltr')
    const ltrLeft = ltr.container.querySelector<HTMLElement>('[data-role="slider-preview"]')?.style
      .left
    ltr.unmount()

    const rtl = slider('rtl')
    const rtlInput = rtl.container.querySelector('input[type="range"]')
    expect(rtlInput).toHaveAttribute('dir', 'rtl')
    // The value the engine mirrors is untouched: it still names the real page,
    // which is what `aria-valuetext` and the commit handlers report.
    expect(rtlInput).toHaveValue('174')
    const rtlLeft = rtl.container.querySelector<HTMLElement>('[data-role="slider-preview"]')?.style
      .left

    // 174 of 184 is (173/183) = 94.54% along the track, so the mirror is 5.46%.
    // Both are pinned, not just their sum: two wrong percentages can still add
    // to 100, and "near the end" is the half of the claim the reader sees.
    const ltrPct = Number.parseFloat(ltrLeft ?? '')
    const rtlPct = Number.parseFloat(rtlLeft ?? '')
    expect(ltrPct).toBeCloseTo(94.54, 1)
    expect(rtlPct).toBeCloseTo(5.46, 1)
    expect(ltrPct + rtlPct).toBeCloseTo(100, 6)
  })
})

const NEXT_VOLUME: BookSummary = {
  id: 'b2',
  series_id: 's1',
  name: '02권.zip',
  path: '만화/몬스터/02권.zip',
  kind: 'zip',
  ord: 1,
  page_count: 198,
  total_bytes: 84_000_000,
  file_size: 84_000_000,
  mtime: 1_700_000_000,
  cv: 'v1',
  status: 'ok',
  error: null,
  progress: null,
  cover_cv: 'cv1',
  cover: null,
}

describe('the next-volume card’s title (open item `o`, ui-spec §6.5)', () => {
  /**
   * 700, not 800.
   *
   * The Claude Design v2 prototype paints this one line
   * `font-family:var(--font-heading);font-weight:700;font-size:20px;
   * line-height:1.15`, and it is the only 헤딩 in the app that is not extrabold.
   * The previous session recorded the change and could not make it — the file
   * was outside its file list — so the card shipped at 800 against a prototype
   * that says 700. `font-extrabold` is asserted *absent* as well, because
   * Tailwind emits both weights and a class list carrying the two would resolve
   * by source order rather than by intent.
   */
  it('is font-bold, the prototype’s 700, and not font-extrabold', () => {
    const { container } = render(
      <NextVolumeCard
        nextBook={NEXT_VOLUME}
        completed={false}
        appTheme="light"
        onNext={vi.fn()}
        onBackToSeries={vi.fn()}
        onToggleCompleted={vi.fn()}
        onDismiss={vi.fn()}
      />,
    )
    const title = screen.getByText('02권.zip')

    expect(title).toHaveClass('font-heading', 'text-h4', 'font-bold')
    expect(title.classList.contains('font-extrabold')).toBe(false)
    // …and not smuggled back in inline, which is how the weight would most
    // easily come back without touching the class list this test reads.
    expect(title.style.fontWeight).toBe('')

    // The card itself is still there and still the app theme's surface: a
    // `getByText` that matched some other node would otherwise pass quietly.
    expect(container.querySelector('[data-role="next-volume-card"]')).toContainElement(title)
  })

  /**
   * The scrim dismisses; the card does not.
   *
   * Both halves matter. Without the second, a scrim that dismissed on any click
   * inside it would take 다음 권 읽기 away from the reader between `mousedown` and
   * the button's own handler — and the test for the first half alone cannot see
   * that, because it never clicks the card.
   */
  it('dismisses on a click outside, and not on a click on the card', async () => {
    const onDismiss = vi.fn()
    const onNext = vi.fn()
    const { container } = render(
      <NextVolumeCard
        nextBook={NEXT_VOLUME}
        completed={false}
        appTheme="light"
        onNext={onNext}
        onBackToSeries={vi.fn()}
        onToggleCompleted={vi.fn()}
        onDismiss={onDismiss}
      />,
    )
    const user = userEvent.setup()
    const scrim = container.querySelector('[data-role="next-volume-scrim"]')
    const card = container.querySelector('[data-role="next-volume-card"]')
    expect(scrim).not.toBeNull()
    expect(card).not.toBeNull()

    await user.click(card as HTMLElement)
    expect(onDismiss, 'a click on the card is not a click outside it').not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: '다음 권 읽기' }))
    expect(onNext).toHaveBeenCalledTimes(1)
    expect(onDismiss, 'nor is a click on one of its buttons').not.toHaveBeenCalled()

    await user.click(scrim as HTMLElement)
    expect(onDismiss).toHaveBeenCalledTimes(1)
  })
})

/**
 * **A hidden bar is `inert` (E-62 §2.1)** — out of the Tab order and the
 * accessibility tree, not merely transparent and unclickable.
 *
 * Set as a DOM attribute rather than a prop: React 18.3 drops `inert={true}`
 * (it is not in its attribute list until 19) and `@types/react` 18 does not
 * declare it, so a prop would type-check nowhere and render nothing. Asserted
 * across a re-render both ways, because the attribute is React-unmanaged and
 * nothing but the bar's own effect will take it off again.
 */
describe('a hidden chrome bar is inert (E-62)', () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })

  const topBar = (visible: boolean) => (
    <QueryClientProvider client={client}>
      <ViewerTopBar
        visible={visible}
        seriesName="[만화] 몬스터 1~18"
        bookName="01권.zip"
        mode="single"
        dir="rtl"
        fit="width"
        isOverride={false}
        onBack={vi.fn()}
        onLibrary={vi.fn()}
        onResetPrefs={vi.fn()}
        onModeChange={vi.fn()}
        onDirChange={vi.fn()}
        onFitChange={vi.fn()}
      />
    </QueryClientProvider>
  )

  const bottomBar = (visible: boolean) => (
    <QueryClientProvider client={client}>
      <ViewerBottomBar
        visible={visible}
        bookId="b1"
        cv={null}
        page={3}
        pageCount={10}
        dir="ltr"
        stripOpen={false}
        dragging={false}
        dragPage={null}
        displayOpen={false}
        onToggleStrip={vi.fn()}
        onToggleDisplay={vi.fn()}
        onOperateDisplay={vi.fn()}
        onFixLevels={vi.fn()}
        onDragStart={vi.fn()}
        onDrag={vi.fn()}
        onCommit={vi.fn()}
        onJump={vi.fn()}
      />
    </QueryClientProvider>
  )

  it.each([
    { role: 'viewer-top-bar', ui: topBar },
    { role: 'viewer-bottom-bar', ui: bottomBar },
  ])('$role is inert exactly while it is hidden', ({ role, ui }) => {
    const { container, rerender } = render(ui(false))
    const bar = container.querySelector(`[data-role="${role}"]`)
    expect(bar).toHaveAttribute('inert')

    rerender(ui(true))
    expect(bar).not.toHaveAttribute('inert')

    rerender(ui(false))
    expect(bar).toHaveAttribute('inert')
  })

  it.each([
    { role: 'viewer-top-bar', ui: topBar },
    { role: 'viewer-bottom-bar', ui: bottomBar },
  ])('$role mounts visible without it', ({ role, ui }) => {
    const { container } = render(ui(true))
    expect(container.querySelector(`[data-role="${role}"]`)).not.toHaveAttribute('inert')
  })
})

describe('the account slot (L-1)', () => {
  it('shows what the caller gives it, and nothing when it gives nothing', () => {
    const { unmount } = renderTopBar({ account: <button type="button">로그아웃</button> })
    expect(screen.getByRole('button', { name: '로그아웃' })).toBeInTheDocument()
    unmount()
    renderTopBar()
    expect(screen.queryByRole('button', { name: '로그아웃' })).toBeNull()
  })
})
