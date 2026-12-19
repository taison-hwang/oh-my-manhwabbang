import { Button } from '../../components/ds/Button'
import {
  MAX_PERCENT,
  MIN_PERCENT,
  isCorrected,
  selectDisplayStatus,
  useDisplayStore,
} from './displayCorrection'

export interface DisplayCorrectionPanelProps {
  /** Any control in here was worked: the bar must not fade from under the finger. */
  onOperate: () => void
  onFixLevels: () => void
}

const SLIDERS = [
  { field: 'brightness', label: '밝기' },
  { field: 'contrast', label: '대비' },
] as const

/** 표시 보정 (E-77): one block in the bottom bar, in the thumbnail strip's place. */
export function DisplayCorrectionPanel({ onOperate, onFixLevels }: DisplayCorrectionPanelProps) {
  const correction = useDisplayStore((s) => s.correction)
  const peek = useDisplayStore((s) => s.peek)
  const status = useDisplayStore(selectDisplayStatus)
  const adjust = useDisplayStore((s) => s.adjust)
  const togglePeek = useDisplayStore((s) => s.togglePeek)
  const reset = useDisplayStore((s) => s.reset)

  return (
    <div
      data-role="display-panel"
      role="group"
      aria-label="표시 보정"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-3"
      onChange={onOperate}
      onClick={onOperate}
    >
      {SLIDERS.map(({ field, label }) => (
        <div key={field} className="flex min-w-[200px] flex-1 items-center gap-3 text-sm text-ink">
          <span aria-hidden="true" className="flex-none">
            {label}
          </span>
          <input
            type="range"
            min={MIN_PERCENT}
            max={MAX_PERCENT}
            step={5}
            value={correction[field]}
            aria-label={label}
            aria-valuetext={`${String(correction[field])}%`}
            className="on-dark min-w-0 cursor-pointer"
            onChange={(event) => {
              adjust({ [field]: Number(event.target.value) })
            }}
          />
          <span aria-hidden="true" className="min-w-[40px] flex-none text-right tabular-nums">
            {correction[field]}%
          </span>
        </div>
      ))}
      <Button variant="secondary" className="text-sm" onClick={onFixLevels}>
        자동 레벨
      </Button>
      <Button
        variant="secondary"
        aria-pressed={peek}
        // Not `disabled`: a disabled button drops the focus it holds out of the bar.
        aria-disabled={!isCorrected(correction)}
        className="text-sm"
        onClick={togglePeek}
      >
        원본 보기
      </Button>
      <Button variant="secondary" className="text-sm" onClick={reset}>
        초기화
      </Button>
      {status !== null && (
        <span data-role="display-status" className="text-sm text-ink">
          {status}
        </span>
      )}
    </div>
  )
}
