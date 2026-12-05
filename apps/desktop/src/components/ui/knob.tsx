import { useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { clamp, formatDb } from '../../lib/eq'
import { cn } from '../../lib/cn'

type KnobProps = {
  value: number
  min: number
  max: number
  step?: number
  defaultValue?: number
  onChange: (value: number) => void
  label: string
  disabled?: boolean
  size?: number
}

const SWEEP = 135

function polar(c: number, r: number, deg: number) {
  const rad = (deg * Math.PI) / 180
  return { x: c + r * Math.sin(rad), y: c - r * Math.cos(rad) }
}

function arc(c: number, r: number, from: number, to: number) {
  const [a, b] = from <= to ? [from, to] : [to, from]
  if (b - a < 0.01) return ''
  const start = polar(c, r, a)
  const end = polar(c, r, b)
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${b - a > 180 ? 1 : 0} 1 ${end.x} ${end.y}`
}

export function Knob({ value, min, max, step = 0.5, defaultValue = 0, onChange, label, disabled, size = 68 }: KnobProps) {
  const drag = useRef<{ y: number; value: number } | null>(null)

  const commit = (next: number) => {
    const snapped = clamp(Math.round(next / step) * step, min, max)
    if (snapped !== value) onChange(Number(snapped.toFixed(2)))
  }

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    e.currentTarget.focus()
    drag.current = { y: e.clientY, value }
  }

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    const delta = ((drag.current.y - e.clientY) / 160) * (max - min)
    commit(drag.current.value + delta)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return
    const map: Record<string, number> = {
      ArrowUp: value + step,
      ArrowRight: value + step,
      ArrowDown: value - step,
      ArrowLeft: value - step,
      Home: min,
      End: max,
    }
    if (e.key in map) {
      e.preventDefault()
      commit(map[e.key])
    }
  }

  const c = size / 2
  const angle = -SWEEP + ((value - min) / (max - min)) * SWEEP * 2
  const zero = -SWEEP + ((clamp(0, min, max) - min) / (max - min)) * SWEEP * 2
  const tipOuter = polar(c, size * 0.22, angle)
  const tipInner = polar(c, size * 0.1, angle)

  return (
    <div className="flex flex-col items-center gap-2">
      <span className="text-sm text-muted">{label}</span>
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={`${formatDb(value)} дБ`}
        aria-disabled={disabled || undefined}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onKeyDown={handleKeyDown}
        onDoubleClick={() => !disabled && commit(defaultValue)}
        onContextMenu={(e) => {
          e.preventDefault()
          if (!disabled) commit(defaultValue)
        }}
        title="Правый клик или двойной клик — сброс на 0"
        className={cn(
          'touch-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
          disabled ? 'cursor-not-allowed opacity-45' : 'cursor-ns-resize',
        )}
      >
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
          <path
            d={arc(c, c - 4, -SWEEP, SWEEP)}
            className="stroke-line"
            strokeWidth={4}
            fill="none"
            strokeDasharray="3 2"
          />
          <path
            d={arc(c, c - 4, zero, angle)}
            className="stroke-accent drop-shadow-[0_0_4px_rgb(169_155_255/0.8)]"
            strokeWidth={4}
            fill="none"
            strokeDasharray="3 2"
          />
          <circle cx={c} cy={c} r={size * 0.3} className="fill-raised stroke-line" strokeWidth={1} />
          <line
            x1={tipInner.x}
            y1={tipInner.y}
            x2={tipOuter.x}
            y2={tipOuter.y}
            className="stroke-accent-soft"
            strokeWidth={2.5}
            strokeLinecap="square"
          />
        </svg>
      </div>
      <span className={cn('font-pixel text-sm', value === 0 ? 'text-muted' : 'text-accent-soft')}>
        {formatDb(value)} дБ
      </span>
    </div>
  )
}
