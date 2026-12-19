import { PanelTop } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'

import { Button } from '../../components/ds/Button'
import { cn } from '../../lib/cn'
import { formatViewerCounter } from '../../lib/format'
import type { ReadingDirection } from '../../store/viewer'
import { isCorrected, useDisplayStore } from './displayCorrection'
import { DisplayCorrectionPanel } from './DisplayCorrectionPanel'
import { PageSlider } from './PageSlider'
import { ThumbnailStrip } from './ThumbnailStrip'

/**
 * The bottom overlay (ui-spec §6.7): counter · slider · `보정` · `썸네일 · T`.
 *
 * The thumbnail strip sits *inside* this bar, above the control row, so opening
 * it grows one surface rather than introducing a second floating panel; the
 * display-correction panel (E-77) opens in the same place, never with it. Same
 * opacity/`pointer-events` fade contract as the top bar — the bars are never
 * unmounted, which is what keeps the wake instant and stops the strip from
 * re-mounting (and re-requesting every visible thumbnail) on each mouse move.
 *
 * Like the top bar, it carries **no hover-hold handlers**: E-27's hold is one
 * rule on the viewer root now, and it recognises this surface — thumbnail strip
 * included — by `data-role`. See `trackChromeHover` in `ViewerPage`.
 */
export interface ViewerBottomBarProps {
  visible: boolean
  bookId: string
  cv: string | null
  page: number
  pageCount: number
  /** Both navigators in this bar run right-to-left in an R→L volume. */
  dir: ReadingDirection
  stripOpen: boolean
  /** Never true together with `stripOpen`. */
  displayOpen: boolean
  dragging: boolean
  dragPage: number | null
  onToggleStrip: () => void
  onToggleDisplay: () => void
  onOperateDisplay: () => void
  onFixLevels: () => void
  onDragStart: (page: number) => void
  onDrag: (page: number) => void
  onCommit: (page: number) => void
  onJump: (page: number) => void
}

/** Whether the focus is on the page slider. */
function inSlider(node: Element | null): boolean {
  return node?.closest('[data-role="page-slider"]') != null
}

export function ViewerBottomBar({
  visible,
  bookId,
  cv,
  page,
  pageCount,
  dir,
  stripOpen,
  displayOpen,
  dragging,
  dragPage,
  onToggleStrip,
  onToggleDisplay,
  onOperateDisplay,
  onFixLevels,
  onDragStart,
  onDrag,
  onCommit,
  onJump,
}: ViewerBottomBarProps) {
  const corrected = useDisplayStore((s) => isCorrected(s.correction))
  const peek = useDisplayStore((s) => s.peek)
  const barRef = useRef<HTMLDivElement | null>(null)
  // E-62 §2.1: hidden, the bar is `inert` — out of the Tab order and the
  // accessibility tree, not merely transparent and unclickable. A DOM attribute
  // rather than a prop: React 18.3 drops `inert={true}` and @types/react 18 does
  // not declare it. A layout effect, so the attribute is in place before the
  // frame that hides the bar is painted.
  useLayoutEffect(() => {
    barRef.current?.toggleAttribute('inert', !visible)
  }, [visible])

  // E-62 holds the chrome up while the keyboard focus is in it. A 다음 권 that
  // cannot be opened (`pages: []`) arrives without a `close()`, so the slider
  // can hold the focus at the moment it turns disabled — and a disabled control
  // loses it to `body`: out of the bar, the hold let go, the next Tab back at
  // the top of the page. **The focus goes to the next control in the bar, 썸네일
  // · T, instead.**
  //
  // Read during the render rather than after the commit: this render runs
  // before the DOM changes, while the slider is still enabled and focused.
  // After the commit the blur is the engine's to schedule — Chromium 156 waits
  // for the next frame, and nothing promises every engine waits that long.
  // Hidden, the bar is inert and keeps out of it: `ViewerPage`'s landing puts
  // that focus on the root (E-62 §2.5).
  const sliderStrandsFocus = visible && pageCount <= 0 && inSlider(document.activeElement)
  useLayoutEffect(() => {
    if (!sliderStrandsFocus) return
    barRef.current
      ?.querySelector<HTMLElement>('[data-role="strip-toggle"]')
      ?.focus({ preventScroll: true })
  }, [sliderStrandsFocus])

  return (
    <div
      ref={barRef}
      data-role="viewer-bottom-bar"
      data-visible={visible ? 'true' : 'false'}
      className={cn(
        // `z-chrome` puts both bars above the end-of-volume scrim, which is
        // later in the DOM and would otherwise paint over them — see the note
        // on `NextVolumeCard` in `ViewerPage`.
        'z-chrome border-t-2 border-neutral-800 bg-bg transition-opacity',
        // See the note on the top bar: awake it is in the column, asleep it is
        // an overlay (E-27).
        visible
          ? 'relative order-last flex-none opacity-100'
          : 'pointer-events-none absolute inset-x-0 bottom-0 opacity-0',
      )}
      style={{ transitionDuration: 'var(--chrome-fade)' }}
    >
      {stripOpen && (
        <ThumbnailStrip
          bookId={bookId}
          cv={cv}
          pageCount={pageCount}
          current={page}
          dir={dir}
          onJump={onJump}
        />
      )}

      {displayOpen && (
        <DisplayCorrectionPanel onOperate={onOperateDisplay} onFixLevels={onFixLevels} />
      )}

      {/* Below 768 the slider takes a row of its own: beside the counter and two
          buttons it would be crushed to a few pixels of travel. */}
      <div className="flex flex-wrap items-center gap-4 px-4 pb-3 pt-2">
        {/* Empty while there are no pages — an error screen, or a detail still
            on the wire — because `pageCount` is then the closed store's 0 and
            the counter read `1 / 0`: the quiet counter's rule, suppressed
            wherever it would lie (ui-spec §6.1). Emptied rather than removed,
            so the 84px box holds the slider and 썸네일 · T where a book puts
            them instead of shifting them left until one arrives. */}
        <span
          data-role="page-counter"
          className="min-w-[84px] text-base tabular-nums tracking-[.04em] text-ink"
        >
          {pageCount > 0 && formatViewerCounter(page, pageCount)}
        </span>

        <div className="flex flex-1 max-md:order-first max-md:basis-full">
          <PageSlider
            bookId={bookId}
            cv={cv}
            page={page}
            pageCount={pageCount}
            dir={dir}
            dragging={dragging}
            dragPage={dragPage}
            onDragStart={onDragStart}
            onDrag={onDrag}
            onCommit={onCommit}
          />
        </div>

        <Button
          variant="secondary"
          data-role="display-toggle"
          aria-expanded={displayOpen}
          className={cn('text-sm', corrected && 'text-on-control-accent')}
          onClick={onToggleDisplay}
        >
          {!corrected ? '보정' : peek ? '보정 · 원본 보는 중' : '보정 켜짐'}
        </Button>

        <Button
          variant="secondary"
          data-role="strip-toggle"
          aria-pressed={stripOpen}
          // `--on-control-accent` for the pressed state, and no border at all.
          //
          // The ground moved (E-36 §4 / E-42): this label is no longer ink on
          // the bar's `--color-bg`, it is ink on the button's own **cream**
          // fill, which is absolute and stays cream inside `data-theme="dark"`.
          // The old choice here — `--accent-text` over `--color-accent-400`,
          // 6.22 vs 3.76 as ink on the dark bar — was decided against a ground
          // this button no longer has: `--accent-text` is a pale teal in the dark
          // theme and **1.65:1** on cream, so the pressed state would have
          // erased its own label. `--on-control-accent` is the absolute accent
          // ink for that fill — 7.06 washed — and is the same ink
          // `.btn-secondary:hover` swaps to, so pressed and hovered agree.
          //
          // `border-neutral-700` is gone with it: `.btn` has `border: 0` now,
          // and a colour utility for a border that does not exist is a hairline
          // waiting to come back the day someone restores the border.
          className={cn('gap-[7px] text-sm', stripOpen && 'text-on-control-accent')}
          onClick={onToggleStrip}
        >
          <PanelTop size={13} aria-hidden={true} />
          썸네일 · T
        </Button>
      </div>
    </div>
  )
}
