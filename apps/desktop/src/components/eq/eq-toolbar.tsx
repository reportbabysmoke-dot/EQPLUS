import { Headphones, Power, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { CUSTOM_PRESET_ID, type Equalizer } from '../../hooks/use-equalizer'
import { PRESETS } from '../../lib/eq'
import { cn } from '../../lib/cn'
import { SelectField } from '../ui/select-field'

type EqToolbarProps = { eq: Equalizer }

export function EqToolbar({ eq }: EqToolbarProps) {
  const presetOptions = [
    ...(eq.presetId === CUSTOM_PRESET_ID ? [{ value: CUSTOM_PRESET_ID, label: 'Custom' }] : []),
    ...PRESETS.map((p) => ({ value: p.id, label: p.name })),
  ]

  return (
    <header className="flex items-end justify-between gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight text-fg">Equalizer</h1>
        <p className="text-sm text-muted">
          {eq.telemetry.engineMode} · {eq.device.format} · {eq.enabled ? 'Processing' : 'Bypassed'}
        </p>
      </div>

      <div className="flex items-end gap-3">
        <SelectField
          label="Output device"
          value={eq.device.id}
          onChange={eq.setDeviceId}
          options={eq.devices.map((d) => ({ value: d.id, label: `${d.name} — ${d.driver}` }))}
          icon={<Headphones className="size-4" aria-hidden="true" />}
          className="w-72"
        />
        <SelectField
          label="Preset"
          value={eq.presetId}
          onChange={eq.applyPreset}
          options={presetOptions}
          icon={<SlidersHorizontal className="size-4" aria-hidden="true" />}
          className="w-52"
        />
        <button
          type="button"
          onClick={() => eq.applyPreset('flat')}
          className="btn-pixel flex h-9 items-center gap-2 border border-accent/40 bg-raised px-3 font-pixel text-xs uppercase text-fg outline-none hover:border-accent/70 focus-visible:ring-2 focus-visible:ring-accent/60"
        >
          <RotateCcw className="size-4 text-accent" aria-hidden="true" />
          Reset
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={eq.enabled}
          onClick={() => eq.setEnabled(!eq.enabled)}
          className={cn(
            'btn-pixel flex h-9 items-center gap-2.5 border px-3 font-pixel text-xs uppercase outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
            eq.enabled ? 'border-accent bg-accent text-base' : 'border-line bg-raised text-muted hover:border-accent/50',
          )}
        >
          <Power className="size-4" aria-hidden="true" />
          {eq.enabled ? 'EQ On' : 'EQ Off'}
          <span
            className={cn('size-2', eq.enabled ? 'bg-ok shadow-[0_0_6px] shadow-ok' : 'bg-line')}
            aria-hidden="true"
          />
        </button>
      </div>
    </header>
  )
}
