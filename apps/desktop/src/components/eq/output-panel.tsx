import { AlertTriangle } from 'lucide-react'
import { useMeterSignal } from '../../hooks/use-meter-signal'
import { formatDb } from '../../lib/eq'
import { useT } from '../../lib/i18n'
import { cn } from '../../lib/cn'
import { isTauriRuntime, type TelemetrySnapshot } from '../../services/tauri'
import { LevelMeter } from '../ui/level-meter'
import { Panel } from '../ui/panel'
import { VerticalSlider } from '../ui/vertical-slider'

type OutputPanelProps = {
  gain: number
  onGainChange: (value: number) => void
  boost: number
  enabled: boolean
  telemetry?: TelemetrySnapshot
  className?: string
}

const GAIN_MIN = -18
const GAIN_MAX = 18

export function OutputPanel({ gain, onGainChange, boost, enabled, telemetry, className }: OutputPanelProps) {
  const t = useT()
  const sim = useMeterSignal(gain, enabled ? boost : 0)
  const useLive = isTauriRuntime() && Boolean(telemetry)

  const left = useLive && telemetry ? telemetry.leftDb : sim.left
  const right = useLive && telemetry ? telemetry.rightDb : sim.right
  const peakLeft = useLive && telemetry ? telemetry.peakLeftDb : sim.peakLeft
  const peakRight = useLive && telemetry ? telemetry.peakRightDb : sim.peakRight
  const clipping = useLive && telemetry ? telemetry.clipping : Math.max(peakLeft, peakRight) > -0.5

  const boostPct = Math.round(10 ** (gain / 20) * 100)

  return (
    <Panel
      title={t('Выход', 'Output')}
      className={className}
      bodyClassName="flex min-h-0 gap-4 px-5 py-4"
      actions={
        <div className="flex items-center gap-2">
          {gain > 0 && (
            <span className="border border-accent/40 bg-accent/10 px-1.5 font-pixel text-[11px] tabular-nums text-accent-soft">
              {boostPct}%
            </span>
          )}
          <span
            className={cn(
              'flex items-center gap-1 border px-1.5 py-0.5 font-pixel text-xs uppercase transition-colors duration-75',
              clipping
                ? 'border-hot bg-hot text-base shadow-[0_0_10px] shadow-hot/80'
                : 'border-line text-muted',
            )}
          >
            <AlertTriangle className="size-3" aria-hidden="true" />
            {t('Клип', 'Clip')}
          </span>
        </div>
      }
    >
      <div className="flex min-h-0 w-[4.75rem] shrink-0 flex-col items-center gap-2">
        <span
          className={cn(
            'w-full text-center font-pixel text-sm tabular-nums whitespace-nowrap',
            gain > 6 ? 'text-warn' : 'text-accent-soft',
          )}
        >
          {formatDb(gain)} {t('дБ', 'dB')}
        </span>
        <VerticalSlider
          value={gain}
          min={GAIN_MIN}
          max={GAIN_MAX}
          step={0.5}
          bipolar
          label={t('Усиление выхода', 'Output gain')}
          valueText={`${formatDb(gain)} ${t('дБ', 'dB')} (${boostPct}%)`}
          onChange={onGainChange}
          className="min-h-0 flex-1"
        />
        <span className="text-sm text-muted">{t('Усиление', 'Gain')}</span>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="flex min-h-0 flex-1 justify-center gap-2">
          <LevelMeter label="L" level={left} peak={peakLeft} />
          <LevelMeter label="R" level={right} peak={peakRight} />
          <div className="flex flex-col justify-between pb-6 font-mono text-xs text-muted" aria-hidden="true">
            <span>0</span>
            <span>-12</span>
            <span>-24</span>
            <span>-36</span>
            <span>-48</span>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-3 border-t border-line pt-3 font-mono text-xs">
          <dt className="text-muted">{t('Пик L', 'Peak L')}</dt>
          <dd className="text-right tabular-nums text-fg">{peakLeft.toFixed(1)}</dd>
          <dt className="text-muted">{t('Пик R', 'Peak R')}</dt>
          <dd className="text-right tabular-nums text-fg">{peakRight.toFixed(1)}</dd>
        </dl>
      </div>
    </Panel>
  )
}
