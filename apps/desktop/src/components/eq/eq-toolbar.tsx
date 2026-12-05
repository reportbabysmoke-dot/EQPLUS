import { Headphones, Play, Power, RotateCcw, SlidersHorizontal, Square } from 'lucide-react'
import { CUSTOM_PRESET_ID, type Equalizer } from '../../hooks/use-equalizer'
import { PRESETS } from '../../lib/eq'
import { cn } from '../../lib/cn'
import { SelectField } from '../ui/select-field'

type EqToolbarProps = { eq: Equalizer }

export function EqToolbar({ eq }: EqToolbarProps) {
  const presetOptions = [
    ...(eq.presetId === CUSTOM_PRESET_ID ? [{ value: CUSTOM_PRESET_ID, label: 'Свой' }] : []),
    ...PRESETS.map((p) => ({ value: p.id, label: p.name })),
  ]

  return (
    <header className="flex items-end justify-between gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight text-fg">Эквалайзер</h1>
        <p className="text-sm text-muted">
          {eq.telemetry.engineMode} · {eq.device.format} · {eq.enabled ? 'Обработка' : 'Обход'}
        </p>
      </div>

      <div className="flex items-end gap-2.5">
        <SelectField
          label="Устройство вывода"
          value={eq.device.id}
          onChange={eq.setDeviceId}
          options={eq.devices.map((d) => ({ value: d.id, label: `${d.name} — ${d.driver}` }))}
          icon={<Headphones className="size-4" aria-hidden="true" />}
          className="w-64"
        />
        <SelectField
          label="Пресет"
          value={eq.presetId}
          onChange={eq.applyPreset}
          options={presetOptions}
          icon={<SlidersHorizontal className="size-4" aria-hidden="true" />}
          className="w-44"
        />
        <button
          type="button"
          onClick={() => void eq.toggleTestSound()}
          title="Включить встроенный тест DSP-движка (бас + аккорд + хэт)"
          className={cn(
            'btn-pixel flex h-9 items-center gap-2 border px-3 font-pixel text-xs uppercase outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
            eq.testSoundPlaying
              ? 'border-ok bg-ok/20 text-ok'
              : 'border-accent/40 bg-raised text-fg hover:border-accent/70',
          )}
        >
          {eq.testSoundPlaying ? (
            <Square className="size-3.5 fill-current" aria-hidden="true" />
          ) : (
            <Play className="size-3.5 fill-current text-accent" aria-hidden="true" />
          )}
          {eq.testSoundPlaying ? 'Стоп' : 'Тест'}
        </button>
        <button
          type="button"
          onClick={() => eq.applyPreset('flat')}
          className="btn-pixel flex h-9 items-center gap-2 border border-accent/40 bg-raised px-3 font-pixel text-xs uppercase text-fg outline-none hover:border-accent/70 focus-visible:ring-2 focus-visible:ring-accent/60"
        >
          <RotateCcw className="size-4 text-accent" aria-hidden="true" />
          Сброс
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={eq.enabled}
          onClick={() => eq.setEnabled(!eq.enabled)}
          className={cn(
            'btn-pixel flex h-9 items-center gap-2 border px-3 font-pixel text-xs uppercase outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
            eq.enabled ? 'border-accent bg-accent text-base' : 'border-line bg-raised text-muted hover:border-accent/50',
          )}
        >
          <Power className="size-4" aria-hidden="true" />
          {eq.enabled ? 'EQ Вкл' : 'EQ Выкл'}
          <span
            className={cn('size-2', eq.enabled ? 'bg-ok shadow-[0_0_6px] shadow-ok' : 'bg-line')}
            aria-hidden="true"
          />
        </button>
      </div>
    </header>
  )
}
