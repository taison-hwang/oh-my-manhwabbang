import {
  ArrowLeft,
  ChevronsDown,
  Columns2,
  File,
  Image as ImageIcon,
  Library,
  Maximize,
  MoveHorizontal,
  MoveVertical,
} from 'lucide-react'
import { useLayoutEffect, useRef, type ReactNode } from 'react'

import { Button } from '../../components/ds/Button'
import { Seg, type SegOption } from '../../components/ds/Seg'
import { cn } from '../../lib/cn'
import { textLang } from '../../lib/textLang'
import type { DisplayMode, FitMode, ReadingDirection } from '../../store/viewer'

/**
 * The top overlay (ui-spec §6.6).
 *
 * Fades on **opacity**, never `display:none`: the bar stays mounted so the wake
 * is a 180 ms fade rather than a reflow of three segmented controls on every
 * mouse move. `pointer-events` is what turns it off for the pointer, and
 * `inert` (E-62) for the keyboard and the accessibility tree.
 *
 * **No hover-hold handlers here.** E-27's "a pointer resting in the chrome pins
 * it open" used to be `onMouseEnter`/`onMouseLeave` on this element, and that
 * only ever worked when the reader *crossed* into the bar: React synthesises
 * those two from `mouseover`/`mouseout` and drops the pair when a bar lights up
 * underneath a pointer that has not moved, which is exactly what waking from a
 * screen-edge strip does. The rule now lives once, on the viewer root, as a
 * `pointerover`/`pointerout` question about what is under the pointer — see the
 * long note on `trackChromeHover` in `ViewerPage`. This bar's only part in it is
 * its `data-role`, which is how the rule recognises it.
 *
 * ## Narrow viewports: the bar **wraps**
 *
 * All three groups are always inline, at every width, and the bar is allowed to
 * become two or three rows tall. Measured against the design prototype:
 * 55 px at 1440, 103 px at 900, 151 px at 500.
 *
 * This replaces a `⋯` bottom sheet that used to hold 맞춤 below 1024 and all
 * three groups below 768. The sheet answered a real problem — the captured
 * breakage in `viewer-overlay-400-broken.png`, where the groups overflowed and
 * their labels broke vertically — but it answered it by hiding the controls
 * behind a second press, and it cost three further mechanisms to keep upright:
 * the chrome had to be pinned while the sheet was open, the sheet had to be
 * closed when the chrome went anyway, and neither bar was allowed a `z-index`
 * because a stacking context would trap the sheet's escape hatch inside it.
 *
 * Two rules make the sheet unnecessary. `flex-wrap` on the bar, and
 * `flex-none whitespace-nowrap` on each `.seg` — a group moves to the next row
 * **whole** or not at all, which is exactly the breakage the capture shows. And
 * because the awake bar is *in the flex column* (E-27), a bar that grows to
 * three rows shrinks the stage to fit rather than covering the page with it.
 *
 * Dropping the sheet is what lets both bars carry `z-chrome`, which is what
 * keeps them above the end-of-volume scrim — see `ViewerPage`.
 */
export interface ViewerTopBarProps {
  visible: boolean
  seriesName: string
  bookName: string
  mode: DisplayMode
  dir: ReadingDirection
  fit: FitMode
  /** `BookPrefs.is_override` — this volume carries settings of its own (E-33 §3). */
  isOverride: boolean
  onCover?: (() => void) | undefined
  onBack: () => void
  /** E-34: back to the library, keeping the sidebar filter and the search. */
  onLibrary: () => void
  /** Clears the per-book override (E-33 §3). */
  onResetPrefs: () => void
  onModeChange: (mode: DisplayMode) => void
  onDirChange: (dir: ReadingDirection) => void
  onFitChange: (fit: FitMode) => void
  /** Who is signed in and the logout, at the right end as in the library's top bar (MB-6). */
  account?: ReactNode
}

/** E-33 §3: the product is 권 단위, so the chip says 권 — not the prototype's 시리즈. */
export const OVERRIDE_CHIP_LABEL = '이 권 전용 설정'

/** C-1: the wire value is `spread`; the Korean label stays 양면. */
const MODE_OPTIONS: readonly SegOption<DisplayMode>[] = [
  { value: 'single', label: '단면', icon: <File size={13} /> },
  { value: 'spread', label: '양면', icon: <Columns2 size={13} /> },
  { value: 'vertical', label: '세로', icon: <ChevronsDown size={13} /> },
]

const DIR_OPTIONS: readonly SegOption<ReadingDirection>[] = [
  { value: 'ltr', label: 'L→R' },
  { value: 'rtl', label: 'R→L' },
]

/**
 * 네 종 — 너비 · 높이 · 화면 · 원본 (ruling **E-44**, prd FR-VWR-005 restored).
 *
 * E-44 overturns **E-27 §1**, and only that clause: E-27 cut 화면 from this
 * array and paired the cut with a coercion in the store's open path (since
 * removed) that opened a book stored at `contain` on 높이.
 * The two halves only ever made sense together — the coercion existed solely so
 * that no reader could be parked on a fit whose button did not exist — so they
 * come back out together. With the button restored, the coercion is the thing
 * that would strand a reader: it would silently refuse the fit they chose last
 * time, on a segment that is sitting right there showing 높이 instead.
 *
 * Nothing below this line ever moved. `contain` stayed a legal wire value end
 * to end (`FIT_MODES`, `web/src/api/types.ts:63`; the Go DTO enum; `user.db`),
 * and the geometry stayed implemented — `stageScrollsY`, `stageStyle`,
 * `pageFrameStyle`, `pageFitStyle` and `verticalPageHeight` all still answer for
 * it (`web/src/features/viewer/fit.ts:159`). E-27 deleted one array entry and a
 * branch; that is all E-44 has to put back.
 *
 * **화면 sits third, between 높이 and 원본** — E-44 §1's UI row, restated in
 * ui-spec §6.6's control table. Order is not cosmetic: `Seg` is one tab stop
 * whose ←/→ walk the radios in DOM order, moving the selection as they move the
 * focus. Nothing here implements that — `Seg` has no keydown handler anywhere;
 * it gets ←/→ "for free" (`web/src/components/ds/Seg.tsx:8-9`) because every
 * option's input shares one `useId()` as its `name`
 * (`web/src/components/ds/Seg.tsx:50`, `:65`), which makes the four a single
 * native radio group. So the sequence *is* the keyboard mapping, which is
 * why `ViewerPage.test.tsx` pins all four **in order** — and why inserting 화면
 * in the middle rather than at the end is a real change to how a keyboard
 * reader gets to 원본 (see `applyFit` in `ViewerPage`).
 *
 * **This is not `FIT_MODES`' order, and the difference is not a bug.**
 * `FIT_MODES` is the wire enum — `contain` *last*, where arch-backend §7
 * appends it, pinned by `web/src/api/types.test.ts:47`. This array is the row a
 * reader sees, `contain` third, pinned by `ViewerPage.test.tsx`. Two orderings
 * of the same four values, each answering to a different authority; neither may
 * be sorted to match the other. Aligning the first would edit a frozen
 * contract; aligning the second would remap the arrow keys.
 *
 * Do not "correct" this against the artefacts in the repo — **they are the old
 * position, not a contradiction.** 화면 used to sit *fourth*, and everything
 * here captured before E-27 still says so: the three files in
 * `docs/ui-html/…프로토타입.zip` (2026-07-28) emit `fitW · fitH · fitO · fitS`,
 * `docs/ui-shots/viewer-overlay-visible-1440.png` reads 너비 · 높이 · 원본 · 화면
 * left to right, and design.md 화면 3 lists 맞춤(너비 / 높이 / 원본 / 화면). The
 * live design project moved it when it restored it: fetched 2026-08-09, its fit
 * `.seg` emits `isFitW · isFitH · isFitS · isFitO`, which is where E-44 §1 gets
 * third from. So the repo's copies are stale twice over — first for deleting
 * the option, now for its place — and a diff against them silently remaps the
 * arrow keys. Moving 화면 back to fourth needs a ruling, not a capture.
 *
 * C-2: the wire value is `contain` and the label is 화면. There is no `screen`;
 * the prototype's `fitS`/`screen` is a string-table key and stays outside.
 */
const FIT_OPTIONS: readonly SegOption<FitMode>[] = [
  { value: 'width', label: '너비', icon: <MoveHorizontal size={13} /> },
  { value: 'height', label: '높이', icon: <MoveVertical size={13} /> },
  { value: 'contain', label: '화면', icon: <Maximize size={13} /> },
  { value: 'original', label: '원본', icon: <ImageIcon size={13} /> },
]

/**
 * `flex-none whitespace-nowrap` keeps a group from being squeezed into two
 * lines by the wrapping bar — it moves to the next row whole or not at all.
 * That is the whole of it now: **no colour**.
 *
 * ui-spec §6.6's "viewer chrome borders are neutral-700, not the divider" was
 * true of a `.seg` that was a bordered box with a 1px rule between options.
 * E-36 §5.3 / E-42 removed both — the track is a cream well (`--control-well`)
 * with an inset shadow, and the `.seg-opt + .seg-opt` divider rule is deleted
 * — so `border-neutral-700` and `[&_.seg-opt+.seg-opt]:border-l-neutral-700`
 * were colouring borders that no longer exist. A `border-*` utility outlives
 * its reason silently, because Tailwind's utilities land after
 * `@layer components` and win: left in place they would have painted a stray
 * dark hairline on the new cream control.
 */
const SEG_CLASS = 'flex-none whitespace-nowrap'

// With an account (MB-6 r3), as in the library's bar: the rest of the bar wraps inside itself and
// the account never wraps, so it holds the first row's right end in every state. The rest asks for
// 뒤로, 라이브러리 and (from 1140 px) the view controls in one row; the title asks for nothing and
// takes what the account's label leaves. Below 1140 the bar is a grid — 뒤로, 라이브러리, the title, the
// account on the first row, the account's label sized before the title, the controls on the rows
// below, as wide as the bar.
const ACCOUNT_BAR =
  'items-start [@media_not_all_and_(min-width:1140px)]:grid [@media_not_all_and_(min-width:1140px)]:grid-cols-[auto_auto_minmax(0,1fr)_auto] [@media_not_all_and_(min-width:1140px)]:[&>[data-testid=header-account]]:col-[-2/-1] [@media_not_all_and_(min-width:1140px)]:[&>[data-testid=header-account]]:row-start-1'
const ACCOUNT_REST = 'flex grow flex-wrap items-center gap-3 [@media_not_all_and_(min-width:1140px)]:contents'
const ACCOUNT_NAV = 'flex grow items-center gap-3 [&>button]:flex-none [&>button]:whitespace-nowrap [@media_not_all_and_(min-width:1140px)]:contents'
const ACCOUNT_CONTROLS = 'flex flex-wrap items-center gap-3 [@media_not_all_and_(min-width:1140px)]:col-span-full min-[1140px]:ml-auto'

export function ViewerTopBar({
  visible,
  seriesName,
  bookName,
  mode,
  dir,
  fit,
  isOverride,
  onCover,
  onBack,
  onLibrary,
  onResetPrefs,
  onModeChange,
  onDirChange,
  onFitChange,
  account,
}: ViewerTopBarProps) {
  const barRef = useRef<HTMLDivElement | null>(null)
  // E-62 §2.1: hidden, the bar is `inert` — out of the Tab order and the
  // accessibility tree, not merely transparent and unclickable. A DOM attribute
  // rather than a prop: React 18.3 drops `inert={true}` and @types/react 18 does
  // not declare it. A layout effect, so the attribute is in place before the
  // frame that hides the bar is painted.
  useLayoutEffect(() => {
    barRef.current?.toggleAttribute('inert', !visible)
  }, [visible])

  const modeSeg = (
    <Seg
      aria-label="표시 모드"
      className={SEG_CLASS}
      value={mode}
      options={MODE_OPTIONS}
      onChange={onModeChange}
    />
  )
  const dirSeg = (
    <Seg
      aria-label="읽기 방향"
      className={SEG_CLASS}
      value={dir}
      options={DIR_OPTIONS}
      onChange={onDirChange}
    />
  )
  const fitSeg = (
    <Seg
      aria-label="맞춤"
      className={SEG_CLASS}
      value={fit}
      options={FIT_OPTIONS}
      onChange={onFitChange}
    />
  )

  return (
    <div
      ref={barRef}
      data-role="viewer-top-bar"
      data-visible={visible ? 'true' : 'false'}
      className={cn(
        'z-chrome flex gap-3 border-b-2 border-neutral-800 bg-bg px-4 py-2 transition-opacity',
        account === undefined ? 'flex-wrap items-center' : ACCOUNT_BAR,
        // E-27: an awake bar is *in the column*, so the stage shrinks to fit
        // beside it instead of being covered by it — including when it has
        // wrapped to three rows. Asleep it goes back to being an overlay, so a
        // chromeless viewer is the full height of the screen and the layout
        // does not depend on an invisible box.
        visible
          ? 'relative order-first flex-none opacity-100'
          : 'pointer-events-none absolute inset-x-0 top-0 opacity-0',
      )}
      style={{ transitionDuration: 'var(--chrome-fade)' }}
    >
      {/* With an account: the rest (navigation, the view controls) and the account, as in the
          library's bar (MB-6, ui-spec §8.7). Without one the groups are `contents`. */}
      <div className={account === undefined ? 'contents' : ACCOUNT_REST}>
        <div className={account === undefined ? 'contents' : ACCOUNT_NAV}>
          {/* No `border-*` here (E-42): `.btn-secondary` is a raised cream pill,
              and a border utility would be painted over it by a later layer. */}
          <Button
            variant="secondary"
            className="gap-[7px] text-sm"
            onClick={onBack}
          >
            <ArrowLeft size={13} aria-hidden={true} />
            뒤로
          </Button>

          {/* E-34. A second destination, beside 뒤로 rather than instead of it:
              뒤로 is the volume list this book came from, this is the whole shelf.
              What it must *not* do is arrive there having reset the reader's view —
              see `goLibrary` in `ViewerPage`. */}
          <Button
            variant="secondary"
            data-role="viewer-library"
            className="gap-[7px] text-sm"
            onClick={onLibrary}
          >
            <Library size={13} aria-hidden={true} />
            라이브러리
          </Button>

          {/* The screen's one level-1 heading — the viewer had none (10-23 a11y
              audit #5). A role rather than an <h1>: base.css styles `h1` (42px,
              heading face and weight) and the volume name would inherit it. */}
          <div className={cn('flex min-w-0 flex-col', account !== undefined && 'w-0 grow [@media_not_all_and_(min-width:1140px)]:w-auto')} role="heading" aria-level={1}>
            {/* E-32: 800 → 700. Styled as a card title, not a display heading. */}
            <span
              className="truncate font-heading text-base font-bold text-ink"
              lang={textLang(seriesName)}
            >
              {seriesName}
            </span>
            {/* `--ink-faint`, not `--color-neutral-500`. The ramps are a
                theme-invariant absolute lightness scale (ui-spec §1.4), and this bar
                is `--color-bg` inside `data-theme="dark"`: neutral-500 is 4.34 there
                and 4.02 once the bar carries the paper grain, on the volume's own
                name at 12px. `--ink-faint` is the same lightness band as a semantic
                token — 6.28 dry, 5.76 washed. (Both washed figures moved at E-43,
                which doubled `--paper-intensity`; the token itself was lifted two
                steps in the same ruling.) */}
            <span className="truncate text-xs text-ink-faint">{bookName}</span>
          </div>
        </div>

        <div className={account === undefined ? 'contents' : ACCOUNT_CONTROLS}>
          {account === undefined && <div className="flex-1" />}

          {/* E-33 §3. The server has always sent `BookPrefs.is_override` and no UI
              had ever read it: a volume could be sitting on a direction, a mode and
              a fit of its own with nothing on screen saying so, and no way back to
              the global defaults short of matching them by hand on three segmented
              controls.

              It is a button because it *does* something — one press clears all
              three (`onResetPrefs`).

              ## It is **filled**, not outlined — and that is an AA fix

              It shipped as `color: --color-hot` on a transparent ground because the
              token had not landed yet and an inline hex was not an option. That is
              `--color-hot` on the viewer's ground: **2.83:1**, at 11px uppercase.
              Worse than the 3.76 that E-32 §4 already rejected for this very chip,
              and the ruling's remedy there was "adjust the foreground", which is
              what `--on-hot` is: **4.9988** on the hot marker — the ceiling, since
              E-35 moved it to pure black; this line said 4.55 for the shipped ink it
              replaced. E-43 then lifted this chip out of the paper wash, because at
              `--paper-intensity: 1` even the ceiling washes to 4.46 and there is no
              darker ink to reach for (`base.css`, the note above `.dialog-backdrop`
              in the texture block). Light ink cannot get
              there at all — even pure white is 4.20 on the hot marker, which is
              why the foreground is dark.

              Both colours are Tailwind utilities now (`bg-hot` / `text-on-hot`,
              tailwind.config.ts), so nothing here is spelled inline any more. */}
          {isOverride && (
            <button
              type="button"
              data-role="viewer-override-chip"
              className="flex-none whitespace-nowrap rounded-md bg-hot px-[7px] py-[3px] text-2xs uppercase tracking-[.08em] text-on-hot"
              onClick={onResetPrefs}
            >
              {OVERRIDE_CHIP_LABEL}
            </button>
          )}

          {onCover !== undefined && (
            <Button variant="secondary" onClick={onCover}>
              표지로
            </Button>
          )}
          {modeSeg}
          {dirSeg}
          {fitSeg}
        </div>
      </div>
      {/* The right end, as in the library's top bar (MB-6). */}
      {account}
    </div>
  )
}
