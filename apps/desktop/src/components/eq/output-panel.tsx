import { AlertTriangle, Headphones } from 'lucide-react'
import { useMeterSignal } from '../../hooks/use-meter-signal'
import { formatDb } from '../../lib/eq'
import { cn } from '../../lib/cn'
import { isTauriRuntime, type TelemetrySnapshot } from '../../services/tauri'
import { Knob } from '../ui/knob'
import { LevelMeter } from '../ui/level-meter'
import { Panel } from '../ui/panel'
import { VerticalSlider } from '../ui/vertical-slider'

type OutputPanelProps = {
  gain: number
  onGainChange: (value: number) => void
  mono: boolean
  onMonoChange: (mono: boolean) => void
  balance: number
  onBalanceChange: (balance: number) => void
  boost: number
  enabled: boolean
  telemetry?: TelemetrySnapshot
  className?: string
}

const GAIN_MIN = -18
const GAIN_MAX = 18

function formatBalance(val: number): string {
  if (Math.abs(val) < 1) return 'Центр'
  return val < 0 ? `Л ${Math.round(Math.abs(val))}%` : `П ${Math.round(val)}%`
}

export function OutputPanel({
  gain,
  onGainChange,
  mono,
  onMonoChange,
  balance,
  onBalanceChange,
  boost,
  enabled,
  telemetry,
  className,
}: OutputPanelProps) {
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
      title="Выход"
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
            Клип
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
          {formatDb(gain)} дБ
        </span>
        <VerticalSlider
          value={gain}
          min={GAIN_MIN}
          max={GAIN_MAX}
          step={0.5}
          bipolar
          label="Усиление выхода"
          valueText={`${formatDb(gain)} дБ (${boostPct}%)`}
          onChange={onGainChange}
          className="min-h-0 flex-1"
        />
        <span className="text-sm text-muted">Усиление</span>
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
        <dl className="grid grid-cols-2 gap-x-3 border-t border-line pt-2.5 font-mono text-xs">
          <dt className="text-muted">Пик L</dt>
          <dd className="text-right tabular-nums text-fg">{peakLeft.toFixed(1)}</dd>
          <dt className="text-muted">Пик R</dt>
          <dd className="text-right tabular-nums text-fg">{peakRight.toFixed(1)}</dd>
        </dl>

        <div className="flex flex-col items-center gap-2 border-t border-line pt-2.5">
          <button
            type="button"
            aria-pressed={mono}
            onClick={() => onMonoChange(!mono)}
            title="Моно объединяет левый и правый каналы в оба уха (полезно, если звук играет только в одном ухе)"
            className={cn(
              'flex h-7 w-full items-center justify-center gap-1.5 rounded-sm border text-[11px] uppercase transition-colors',
              mono
                ? 'border-accent bg-accent/20 text-accent-soft'
                : 'border-line bg-raised text-muted hover:border-accent/50 hover:text-fg',
            )}
          >
            <Headphones className="size-3.5" aria-hidden="true" />
            {mono ? 'Моно (2 уха)' : 'Стерео'}
          </button>

          <Knob
            label="Баланс Л / П"
            value={balance}
            min={-100}
            max={100}
            step={5}
            defaultValue={0}
            size={54}
            disabled={!enabled}
            formatValue={formatBalance}
            onChange={onBalanceChange}
            onReset={() => onBalanceChange(0)}
          />
        </div>
      </div>
    </Panel>
  )
}
