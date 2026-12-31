import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { clamp } from '../../lib/eq'
import { useT } from '../../lib/i18n'
import { cn } from '../../lib/cn'

type VerticalSliderProps = {
  value: number
  min: number
  max: number
  step?: number
  defaultValue?: number
  onChange: (value: number) => void
  label: string
  valueText?: string
  bipolar?: boolean
  disabled?: boolean
  className?: string
}

export function VerticalSlider({
  value,
  min,
  max,
  step = 0.5,
  defaultValue = 0,
  onChange,
  label,
  valueText,
  bipolar = false,
  disabled = false,
  className,
}: VerticalSliderProps) {
  const t = useT()
  const trackRef = useRef<HTMLDivElement>(null)

  const commit = (next: number) => {
    const snapped = clamp(Math.round(next / step) * step, min, max)
    if (snapped !== value) onChange(Number(snapped.toFixed(2)))
  }

  const fromPointer = (clientY: number) => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect) return
    const t = 1 - (clientY - rect.top) / rect.height
    commit(min + clamp(t, 0, 1) * (max - min))
  }

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    e.currentTarget.focus()
    fromPointer(e.clientY)
  }

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) fromPointer(e.clientY)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return
    const big = (max - min) / 8
    const actions: Record<string, number> = {
      ArrowUp: value + step,
      ArrowRight: value + step,
      ArrowDown: value - step,
      ArrowLeft: value - step,
      PageUp: value + big,
      PageDown: value - big,
      Home: max,
      End: min,
    }
    if (e.key in actions) {
      e.preventDefault()
      commit(actions[e.key])
    }
  }

  const pct = ((value - min) / (max - min)) * 100
  const anchor = bipolar ? ((0 - min) / (max - min)) * 100 : 0
  const fillBottom = Math.min(pct, anchor)
  const fillHeight = Math.abs(pct - anchor)

  return (
    <div
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText}
      aria-orientation="vertical"
      aria-disabled={disabled || undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onKeyDown={handleKeyDown}
      onDoubleClick={() => !disabled && commit(defaultValue)}
      onContextMenu={(e) => {
        e.preventDefault()
        if (!disabled) commit(defaultValue)
      }}
      title={t('Правый клик или двойной клик — сброс', 'Right-click or double-click to reset')}
      className={cn(
        'group flex h-full w-9 touch-none justify-center rounded-md py-2 outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
        disabled ? 'cursor-not-allowed opacity-45' : 'cursor-ns-resize',
        className,
      )}
    >
      <div ref={trackRef} className="relative h-full w-full">
        <div className="absolute inset-y-0 left-1/2 w-1 -translate-x-1/2 bg-base ring-1 ring-line" />
        {bipolar && (
          <div className="absolute left-1/2 h-px w-5 -translate-x-1/2 bg-muted/50" style={{ bottom: `${anchor}%` }} />
        )}
        <div
          className="absolute left-1/2 w-1 -translate-x-1/2 bg-gradient-to-t from-accent-deep to-accent shadow-[0_0_8px] shadow-accent/60"
          style={{ bottom: `${fillBottom}%`, height: `${fillHeight}%` }}
        />
        <div
          className="absolute left-1/2 flex h-3.5 w-8 -translate-x-1/2 translate-y-1/2 items-center justify-center rounded-[2px] border border-line bg-raised shadow-[2px_2px_0_0] shadow-accent-deep/70 transition-[border-color,box-shadow] duration-150 group-hover:border-accent/60 group-hover:shadow-accent-deep group-focus-visible:border-accent"
          style={{ bottom: `${pct}%` }}
        >
          <div className="h-0.5 w-4 bg-accent" />
        </div>
      </div>
    </div>
  )
}
