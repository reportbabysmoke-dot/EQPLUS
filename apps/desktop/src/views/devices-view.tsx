import { Bluetooth, Check, Headphones, Monitor, RefreshCw, Speaker, type LucideIcon } from 'lucide-react'
import type { Equalizer } from '../hooks/use-equalizer'
import type { DeviceKind } from '../lib/devices'
import { PageHeader } from '../components/shell/page-header'
import { cn } from '../lib/cn'

const ICONS: Record<DeviceKind, LucideIcon> = {
  speakers: Speaker,
  headphones: Headphones,
  display: Monitor,
  bluetooth: Bluetooth,
}

export function DevicesView({ eq }: { eq: Equalizer }) {
  return (
    <div className="flex flex-col gap-4 p-5">
      <PageHeader
        title="Устройства"
        description={`Активный режим: ${eq.telemetry.engineMode} — выберите устройство вывода звука`}
        actions={
          <button
            type="button"
            onClick={() => void eq.refreshDevices()}
            className="btn-pixel flex h-9 items-center gap-2 border border-accent/40 bg-raised px-3 font-pixel text-xs uppercase text-fg outline-none hover:border-accent/70"
          >
            <RefreshCw className="size-3.5 text-accent" aria-hidden="true" />
            Обновить список
          </button>
        }
      />

      <div className="rounded-lg border border-accent/30 bg-panel/90 px-4 py-3 text-xs leading-relaxed text-muted">
        <span className="font-pixel text-accent">СИСТЕМНЫЙ EQ:</span>{' '}
        {eq.telemetry.apoActive
          ? 'Equalizer APO обнаружен — эквалайзер, басы и усиление выше 100% применяются ко всему звуку Windows в реальном времени.'
          : 'Сейчас работает живой мониторинг и встроенный тест звука (кнопка «Тест» в Эквалайзере). Чтобы EQPLUS менял звук во всех программах Windows (YouTube, Spotify, игры), установите Equalizer APO (подхватится автоматически) либо виртуальный кабель VB-Cable (в Windows по умолчанию CABLE Input → здесь выберите свои динамики/наушники).'}
      </div>

      <div role="radiogroup" aria-label="Устройство вывода" className="flex flex-col gap-2">
        {eq.devices.map((d) => {
          const Icon = ICONS[d.kind] ?? Speaker
          const selected = d.id === eq.device.id
          return (
            <button
              key={d.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => eq.setDeviceId(d.id)}
              className={cn(
                'glow-hover flex items-center gap-4 rounded-lg border bg-panel px-4 py-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/60',
                selected ? 'border-accent/60 bg-accent/5' : 'border-line hover:border-muted/60',
              )}
            >
              <div className="flex size-10 items-center justify-center rounded-md border border-line bg-raised">
                <Icon className={cn('size-5', selected ? 'text-accent' : 'text-muted')} aria-hidden="true" />
              </div>
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-fg">{d.name}</span>
                  {d.isDefault && (
                    <span className="border border-ok/40 bg-ok/10 px-1.5 font-pixel text-[10px] uppercase text-ok">
                      По умолчанию
                    </span>
                  )}
                </div>
                <span className="truncate text-sm text-muted">{d.driver}</span>
              </div>
              <span className="font-mono text-xs text-muted">{d.format}</span>
              <span
                className={cn(
                  'flex size-5 items-center justify-center rounded-full border',
                  selected ? 'border-accent bg-accent text-base' : 'border-line',
                )}
                aria-hidden="true"
              >
                {selected && <Check className="size-3" strokeWidth={3} />}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
