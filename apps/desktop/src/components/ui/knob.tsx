import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import { clamp, formatDb } from '../../lib/eq'
import { cn } from '../../lib/cn'

type KnobProps = {
  value: number
  min: number
  max: number
  step?: number
  defaultValue?: number
  onChange: (value: number) => void
  onReset?: () => void
  formatValue?: (value: number) => string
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
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${b - a > 180 ? 1 : 0} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`
}

export function Knob({
  value,
  min,
  max,
  step = 0.5,
  defaultValue = 0,
  onChange,
  onReset,
  formatValue,
  label,
  disabled,
  size = 72,
}: KnobProps) {
  const drag = useRef<{ x: number; y: number; value: number } | null>(null)
  const knobRef = useRef<HTMLDivElement>(null)
  const latestRef = useRef({ value, step, min, max, disabled, onChange })
  latestRef.current = { value, step, min, max, disabled, onChange }

  const commit = (next: number) => {
    const snapped = clamp(Math.round(next / step) * step, min, max)
    if (snapped !== value) onChange(Number(snapped.toFixed(2)))
  }

  useEffect(() => {
    const el = knobRef.current
    if (!el) return
    const onNativeWheel = (e: globalThis.WheelEvent) => {
      const { value: v, step: s, min: mn, max: mx, disabled: dis, onChange: emit } = latestRef.current
      if (dis) return
      e.preventDefault()
      e.stopPropagation()
      const next = v + (e.deltaY < 0 ? s : -s)
      const snapped = clamp(Math.round(next / s) * s, mn, mx)
      if (snapped !== v) emit(Number(snapped.toFixed(2)))
    }
    el.addEventListener('wheel', onNativeWheel, { passive: false })
    return () => el.removeEventListener('wheel', onNativeWheel)
  }, [])

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    e.currentTarget.focus()
    drag.current = { x: e.clientX, y: e.clientY, value }
  }

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    const dx = e.clientX - drag.current.x
    const dy = drag.current.y - e.clientY
    const delta = ((dx + dy) / 150) * (max - min)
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
  const trackR = c - 5
  const norm = (value - min) / (max - min)
  const angle = -SWEEP + norm * SWEEP * 2
  const zeroNorm = (clamp(0, min, max) - min) / (max - min)
  const zeroAngle = -SWEEP + zeroNorm * SWEEP * 2
  const zeroMarkOuter = polar(c, trackR + 3, zeroAngle)
  const zeroMarkInner = polar(c, trackR - 3, zeroAngle)
  const tipOuter = polar(c, size * 0.25, angle)
  const tipInner = polar(c, size * 0.1, angle)

  return (
    <div className="flex w-[84px] shrink-0 flex-col items-center gap-2">
      <span className="whitespace-nowrap text-sm text-muted">{label}</span>
      <div
        ref={knobRef}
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
        onDoubleClick={() => {
          if (disabled) return
          if (onReset) onReset()
          else commit(defaultValue)
        }}
        onContextMenu={(e) => {
          e.preventDefault()
          if (disabled) return
          if (onReset) onReset()
          else commit(defaultValue)
        }}
        title="Тяните вверх/вправо или крутите колесо. ПКМ / двойной клик — сброс на 0"
        className={cn(
          'select-none touch-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
          disabled ? 'cursor-not-allowed opacity-45' : 'cursor-grab active:cursor-grabbing',
        )}
      >
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="overflow-visible" aria-hidden="true">
          <path
            d={arc(c, trackR, -SWEEP, SWEEP)}
            className="stroke-line"
            strokeWidth={4}
            strokeLinecap="round"
            fill="none"
          />
          <line
            x1={zeroMarkInner.x}
            y1={zeroMarkInner.y}
            x2={zeroMarkOuter.x}
            y2={zeroMarkOuter.y}
            className="stroke-muted/60"
            strokeWidth={1.5}
          />
          {Math.abs(angle - zeroAngle) >= 0.5 && (
            <path
              d={arc(c, trackR, zeroAngle, angle)}
              className="stroke-accent"
              strokeWidth={4}
              strokeLinecap="round"
              fill="none"
              style={{ filter: 'drop-shadow(0 0 4px color-mix(in srgb, var(--color-accent) 70%, transparent))' }}
            />
          )}
          <circle cx={c} cy={c} r={size * 0.31} className="fill-raised stroke-line" strokeWidth={1.5} />
          <line
            x1={tipInner.x}
            y1={tipInner.y}
            x2={tipOuter.x}
            y2={tipOuter.y}
            className="stroke-accent-soft"
            strokeWidth={2.5}
            strokeLinecap="round"
          />
        </svg>
      </div>
      <span
        className={cn(
          'min-w-[68px] whitespace-nowrap text-center font-pixel text-sm tabular-nums',
          value === 0 ? 'text-muted' : 'text-accent-soft',
        )}
      >
        {formatValue ? formatValue(value) : `${formatDb(value)} дБ`}
      </span>
    </div>
  )
}
