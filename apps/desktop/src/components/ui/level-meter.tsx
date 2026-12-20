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

export function LevelMeter({ level, peak, label, floor = -48, gateThresholdDb, className }: LevelMeterProps) {
  const levelPct = Math.max(0, Math.min(1, (level - floor) / -floor)) * 100
  const peakPct = Math.max(0, Math.min(1, (peak - floor) / -floor)) * 100
  const showGate =
    typeof gateThresholdDb === 'number' &&
    Number.isFinite(gateThresholdDb) &&
    gateThresholdDb > floor &&
    gateThresholdDb < 0
  const gatePct = showGate ? Math.max(0, Math.min(1, (gateThresholdDb - floor) / -floor)) * 100 : 0
  const isHot = peak > -3

  return (
    <div className={cn('flex h-full flex-col items-center gap-2', className)}>
      <div
        role="meter"
        aria-label={`${label} level`}
        aria-valuemin={floor}
        aria-valuemax={0}
        aria-valuenow={Math.round(level)}
        aria-valuetext={`${level.toFixed(1)} dBFS`}
        className="relative min-h-0 w-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.05]"
      >
        {/* Плавный непрерывный неоновый бар без сегментов */}
        <div
          aria-hidden="true"
          className="absolute inset-0 rounded-full transition-[clip-path] duration-75 ease-out"
          style={{
            clipPath: `inset(${(100 - levelPct).toFixed(2)}% 0 0 0)`,
            background:
              'linear-gradient(to top, color-mix(in srgb, var(--color-accent) 24%, transparent) 0%, var(--color-accent) 36%, #65a30d 54%, #a3e635 74%, #f59e0b 88%, #ef4444 100%)',
          }}
        />

        {showGate && (
          <div
            aria-hidden="true"
            title={`Gate: ${gateThresholdDb.toFixed(0)} dBFS`}
            className="pointer-events-none absolute inset-x-0 z-10 h-[2px] bg-warn shadow-[0_0_6px_rgba(245,158,11,0.95)] transition-[bottom] duration-100"
            style={{ bottom: `calc(${gatePct}% - 1px)` }}
          />
        )}

        {peak > floor && (
          <div
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute inset-x-0 z-10 h-[2px] rounded-full transition-[bottom] duration-150 ease-out',
              isHot ? 'bg-hot shadow-[0_0_8px_rgba(239,68,68,0.95)]' : 'bg-white/90 shadow-[0_0_6px_rgba(255,255,255,0.75)]',
            )}
            style={{ bottom: `calc(${peakPct}% - 1px)` }}
          />
        )}
      </div>
      <span className="font-pixel text-[10px] text-muted">{label}</span>
    </div>
  )
}
