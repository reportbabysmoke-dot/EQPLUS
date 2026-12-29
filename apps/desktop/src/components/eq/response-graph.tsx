import { useMemo, useRef, useState, type PointerEvent } from 'react'
import { BAND_FREQS, BAND_LIMIT, buildFilters, clamp, formatDb, formatFreq, responseDb, type EqSettings } from '../../lib/eq'
import { cn } from '../../lib/cn'
import { useT } from '../../lib/i18n'

const MIN_F = 20
const MAX_F = 20000
const RANGE = 20
const W = 1000
const H = 300
const SAMPLES = 220

const xOf = (f: number) => Math.log10(f / MIN_F) / Math.log10(MAX_F / MIN_F)
const yOf = (db: number) => (RANGE - clamp(db, -(RANGE - 0.8), RANGE - 0.8)) / (2 * RANGE)

const MINOR_GRID = [30, 40, 60, 70, 80, 90, 300, 400, 600, 700, 800, 900, 3000, 4000, 6000, 7000, 8000, 9000]
const MAJOR_GRID = [50, 100, 200, 500, 1000, 2000, 5000, 10000]
const FREQ_LABELS = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]
const DB_LINES = [12, 6, 0, -6, -12]

type ResponseGraphProps = {
  settings: EqSettings
  enabled: boolean
  onBandChange?: (index: number, value: number) => void
  className?: string
}

export function ResponseGraph({ settings, enabled, onBandChange, className }: ResponseGraphProps) {
  const t = useT()
  const plotRef = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState<number | null>(null)
  const filters = useMemo(() => buildFilters(settings), [settings])

  const { line, area } = useMemo(() => {
    const pts: string[] = []
    for (let i = 0; i <= SAMPLES; i++) {
      const f = MIN_F * (MAX_F / MIN_F) ** (i / SAMPLES)
      pts.push(`${(xOf(f) * W).toFixed(1)},${(yOf(responseDb(filters, f)) * H).toFixed(1)}`)
    }
    const d = `M${pts.join(' L')}`
    const zero = yOf(0) * H
    return { line: d, area: `${d} L${W},${zero} L0,${zero} Z` }
  }, [filters])

  const dbFromPointer = (clientY: number) => {
    const rect = plotRef.current?.getBoundingClientRect()
    if (!rect) return 0
    const db = RANGE - ((clientY - rect.top) / rect.height) * 2 * RANGE
    return clamp(Math.round(db * 2) / 2, -BAND_LIMIT, BAND_LIMIT)
  }

  const handleDotDown = (index: number) => (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    setDragging(index)
  }
  const handleDotMove = (index: number) => (e: PointerEvent<HTMLDivElement>) => {
    if (dragging === index && onBandChange) onBandChange(index, dbFromPointer(e.clientY))
  }

  return (
    <div className={cn('grid grid-cols-[2.25rem_1fr] grid-rows-[1fr_1.5rem]', className)}>
      <div className="relative" aria-hidden="true">
        {DB_LINES.map((db) => (
          <span
            key={db}
            className="absolute right-2 -translate-y-1/2 font-mono text-xs tabular-nums text-muted"
            style={{ top: `${yOf(db) * 100}%` }}
          >
            {db > 0 ? `+${db}` : db}
          </span>
        ))}
      </div>

      <div ref={plotRef} className="relative overflow-hidden rounded-sm border border-line bg-base">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="absolute inset-0 size-full"
          role="img"
          aria-label={enabled ? 'Frequency response curve' : 'Frequency response curve (bypassed)'}
        >
          {MINOR_GRID.map((f) => (
            <line key={f} x1={xOf(f) * W} x2={xOf(f) * W} y1={0} y2={H} className="stroke-line/50" vectorEffect="non-scaling-stroke" />
          ))}
          {MAJOR_GRID.map((f) => (
            <line key={f} x1={xOf(f) * W} x2={xOf(f) * W} y1={0} y2={H} className="stroke-line" vectorEffect="non-scaling-stroke" />
          ))}
          {DB_LINES.map((db) => (
            <line
              key={db}
              x1={0}
              x2={W}
              y1={yOf(db) * H}
              y2={yOf(db) * H}
              className={db === 0 ? 'stroke-muted/50' : 'stroke-line'}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <defs>
            <linearGradient id="eq-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0.32" />
              <stop offset="50%" stopColor="var(--color-accent)" stopOpacity="0.06" />
              <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0.32" />
            </linearGradient>
          </defs>
          {enabled ? (
            <>
              <path d={area} fill="url(#eq-area)" />
              <path
                d={line}
                className="fill-none stroke-accent/40"
                strokeWidth={7}
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
                style={{ filter: 'blur(4px)' }}
              />
              <path d={line} className="fill-none stroke-accent-soft" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
            </>
          ) : (
            <>
              <path d={line} className="fill-none stroke-muted/40" strokeWidth={1.5} strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
              <line x1={0} x2={W} y1={yOf(0) * H} y2={yOf(0) * H} className="stroke-fg/70" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            </>
          )}
        </svg>

        {onBandChange &&
          BAND_FREQS.map((f, i) => {
            const value = settings.bands[i]
            return (
              <div
                key={f}
                aria-hidden="true"
                onPointerDown={enabled ? handleDotDown(i) : undefined}
                onPointerMove={handleDotMove(i)}
                onPointerUp={() => setDragging(null)}
                onPointerCancel={() => setDragging(null)}
                className={cn(
                  'absolute flex size-5 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center',
                  enabled ? 'cursor-ns-resize' : 'pointer-events-none opacity-30',
                )}
                style={{ left: `${xOf(f) * 100}%`, top: `${yOf(value) * 100}%` }}
              >
                <span
                  className={cn(
                    'size-2.5 border-2 border-accent bg-base transition-[transform,background-color] duration-150 hover:scale-125',
                    dragging === i && 'scale-150 animate-node-pulse bg-accent',
                  )}
                />
                {dragging === i && (
                  <span
                    className={cn(
                      'pointer-events-none absolute z-20 whitespace-nowrap rounded-sm border border-accent/50 bg-raised px-2 py-0.5 font-pixel text-xs text-fg shadow-[2px_2px_0_0] shadow-accent-deep',
                      yOf(value) < 0.28 ? 'top-full mt-2' : 'bottom-full mb-2',
                      i === 0 ? 'left-0' : i === BAND_FREQS.length - 1 ? 'right-0' : 'left-1/2 -translate-x-1/2',
                    )}
                  >
                    {formatFreq(f)} · {formatDb(value)} {t('дБ', 'dB')}
                  </span>
                )}
              </div>
            )
          })}

        {!enabled && (
          <span className="absolute right-3 top-3 rounded border border-line bg-raised px-2.5 py-0.5 font-pixel text-xs uppercase tracking-[0.1em] text-muted">
            {t('Отключён', 'Bypassed')}
          </span>
        )}
      </div>

      <div />
      <div className="relative" aria-hidden="true">
        {FREQ_LABELS.map((f, i) => (
          <span
            key={f}
            className={cn(
              'absolute top-1 font-mono text-xs text-muted',
              i === 0 ? 'translate-x-0' : i === FREQ_LABELS.length - 1 ? '-translate-x-full' : '-translate-x-1/2',
            )}
            style={{ left: `${xOf(f) * 100}%` }}
          >
            {formatFreq(f)}
          </span>
        ))}
      </div>
    </div>
  )
}
