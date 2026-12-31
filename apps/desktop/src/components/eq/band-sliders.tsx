import { BAND_FREQS, BAND_LIMIT, formatDb, formatFreq } from '../../lib/eq'
import { useT } from '../../lib/i18n'
import { cn } from '../../lib/cn'
import { Panel } from '../ui/panel'
import { VerticalSlider } from '../ui/vertical-slider'

type BandSlidersProps = {
  bands: number[]
  enabled: boolean
  onChange: (index: number, value: number) => void
  className?: string
}

const SCALE = [12, 6, 0, -6, -12]

export function BandSliders({ bands, enabled, onChange, className }: BandSlidersProps) {
  const t = useT()
  return (
    <Panel
      title={t('10-полосный эквалайзер', '10-Band Equalizer')}
      className={className}
      bodyClassName="flex px-4 pb-3 pt-3"
      actions={<span className="text-sm text-muted">{t('Двойной или правый клик — сброс', 'Double or right-click — reset')}</span>}
    >
      <div className="flex w-9 shrink-0 flex-col" aria-hidden="true">
        <div className="h-7" />
        <div className="relative flex-1 py-2">
          <div className="relative h-full">
            {SCALE.map((db) => (
              <span
                key={db}
                className="absolute right-1 -translate-y-1/2 font-mono text-xs tabular-nums text-muted"
                style={{ top: `${((BAND_LIMIT - db) / (BAND_LIMIT * 2)) * 100}%` }}
              >
                {db > 0 ? `+${db}` : db}
              </span>
            ))}
          </div>
        </div>
        <div className="h-7" />
      </div>

      <div className="grid flex-1 grid-cols-10">
        {BAND_FREQS.map((freq, i) => {
          const value = bands[i]
          const label = `${formatFreq(freq)} ${t('Гц', 'Hz')}`
          return (
            <div key={freq} className="flex min-h-0 flex-col items-center">
              <span
                className={cn(
                  'flex h-7 items-center font-mono text-sm tabular-nums',
                  value === 0 || !enabled ? 'text-muted' : 'text-accent',
                )}
              >
                {formatDb(value)}
              </span>
              <VerticalSlider
                value={value}
                min={-BAND_LIMIT}
                max={BAND_LIMIT}
                step={0.5}
                bipolar
                disabled={!enabled}
                label={`${t('Усиление', 'Gain')} ${label}`}
                valueText={`${formatDb(value)} ${t('дБ', 'dB')}`}
                onChange={(v) => onChange(i, v)}
                className="min-h-0 flex-1"
              />
              <span className="flex h-7 items-center font-mono text-sm text-fg">{formatFreq(freq)}</span>
            </div>
          )
        })}
      </div>
    </Panel>
  )
}
