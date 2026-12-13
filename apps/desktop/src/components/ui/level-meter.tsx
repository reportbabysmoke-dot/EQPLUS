import { cn } from '../../lib/cn'

type LevelMeterProps = {
  level: number
  peak: number
  label: string
  segments?: number
  floor?: number
  /** Необязательная линия порога гейта (dBFS), отображается горизонтальной отсечкой на шкале */
  gateThresholdDb?: number | null
  className?: string
}

function segmentColor(db: number) {
  if (db > -3) return 'bg-hot shadow-[0_0_6px] shadow-hot/70'
  if (db > -9) return 'bg-warn shadow-[0_0_6px] shadow-warn/60'
  if (db > -24) return 'bg-ok shadow-[0_0_5px] shadow-ok/50'
  return 'bg-accent shadow-[0_0_5px] shadow-accent/50'
}

export function LevelMeter({ level, peak, label, segments = 32, floor = -48, gateThresholdDb, className }: LevelMeterProps) {
  const thresholds = Array.from({ length: segments }, (_, i) => floor + (i / (segments - 1)) * -floor)
  const peakPct = Math.max(0, Math.min(1, (peak - floor) / -floor)) * 100
  const showGate = typeof gateThresholdDb === 'number' && Number.isFinite(gateThresholdDb) && gateThresholdDb > floor && gateThresholdDb < 0
  const gatePct = showGate ? Math.max(0, Math.min(1, (gateThresholdDb - floor) / -floor)) * 100 : 0

  return (
    <div className={cn('flex h-full flex-col items-center gap-2', className)}>
      <div
        role="meter"
        aria-label={`${label} level`}
        aria-valuemin={floor}
        aria-valuemax={0}
        aria-valuenow={Math.round(level)}
        aria-valuetext={`${level.toFixed(1)} dBFS`}
        className="relative flex min-h-0 w-3 flex-1 flex-col-reverse gap-px"
      >
        {thresholds.map((t) => (
          <div
            key={t}
            className={cn(
              'min-h-0 flex-1 transition-[background-color,box-shadow] duration-75',
              t <= level ? segmentColor(t) : 'bg-raised',
            )}
          />
        ))}
        {showGate && (
          <div
            aria-hidden="true"
            title={`Gate: ${gateThresholdDb.toFixed(0)} dBFS`}
            className="pointer-events-none absolute -inset-x-1.5 z-10 h-[2px] bg-warn shadow-[0_0_6px_rgba(245,158,11,0.9)] transition-[bottom] duration-100"
            style={{ bottom: `calc(${gatePct}% - 1px)` }}
          />
        )}
        {peak > floor && (
          <div
            aria-hidden="true"
            className={cn(
              'absolute inset-x-0 h-0.5 transition-[bottom] duration-150 ease-out',
              peak > -3 ? 'bg-hot' : 'bg-fg',
            )}
            style={{ bottom: `calc(${peakPct}% - 1px)` }}
          />
        )}
      </div>
      <span className="font-pixel text-xs text-muted">{label}</span>
    </div>
  )
}
