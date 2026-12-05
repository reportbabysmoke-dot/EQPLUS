import { Bluetooth, Check, Headphones, Monitor, RefreshCw, ShieldCheck, ShieldOff, Speaker, type LucideIcon } from 'lucide-react'
import type { Equalizer } from '../hooks/use-equalizer'
import type { DeviceKind } from '../lib/devices'
import { PageHeader } from '../components/shell/page-header'
import { Panel } from '../components/ui/panel'
import { cn } from '../lib/cn'

const ICONS: Record<DeviceKind, LucideIcon> = {
  speakers: Speaker,
  headphones: Headphones,
  display: Monitor,
  bluetooth: Bluetooth,
}

export function DevicesView({ eq }: { eq: Equalizer }) {
  const apoActive = eq.apoStatus.attachedToDevice || eq.apoStatus.processingLive

  return (
    <div className="flex flex-col gap-4 p-5">
      <PageHeader
        title="Устройства"
        description={`Активный режим: ${eq.telemetry.engineMode} — выберите устройство вывода звука`}
        actions={
          <button
            type="button"
            onClick={() => {
              void eq.refreshDevices()
              void eq.refreshApoStatus()
            }}
            className="btn-pixel flex h-9 items-center gap-2 border border-accent/40 bg-raised px-3 font-pixel text-xs uppercase text-fg outline-none hover:border-accent/70"
          >
            <RefreshCw className="size-3.5 text-accent" aria-hidden="true" />
            Обновить список
          </button>
        }
      />

      <Panel
        title="Системный драйвер EQPLUS APO"
        bodyClassName="flex items-center justify-between gap-4 px-4 py-3.5"
        actions={
          <span
            className={cn(
              'border px-2 py-0.5 font-pixel text-[11px] uppercase',
              apoActive
                ? 'border-ok/50 bg-ok/15 text-ok'
                : 'border-warn/50 bg-warn/10 text-warn',
            )}
          >
            {eq.apoStatus.processingLive
              ? 'Активно обрабатывает звук'
              : eq.apoStatus.attachedToDevice
                ? 'Подключён к устройству'
                : 'Не активирован'}
          </span>
        }
      >
        <div className="flex flex-col gap-1 text-xs leading-relaxed text-muted">
          <span className="text-sm text-fg">
            Собственный встроенный модуль Windows APO (`eqplus_apo.dll`) — работает без Equalizer APO и без VB-Cable.
          </span>
          <span>
            {apoActive
              ? `Установлен на устройстве «${eq.device.name}». Все полосы эквалайзера, басы и усиление >100% меняют звук всей Windows в реальном времени.`
              : `Нажмите «Активировать», подтвердите окно прав администратора (UAC) — EQPLUS встроится в звуковой тракт «${eq.device.name}» за 2 секунды без перезагрузки ПК.`}
          </span>
          {eq.apoMessage && <span className="pt-1 font-medium text-ok">{eq.apoMessage}</span>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={eq.apoBusy}
            onClick={() => void eq.installApo()}
            className="btn-pixel flex h-9 items-center gap-2 border border-accent bg-accent px-3 font-pixel text-xs uppercase text-base disabled:opacity-50"
          >
            <ShieldCheck className="size-4" aria-hidden="true" />
            {eq.apoBusy ? 'Подождите...' : apoActive ? 'Переустановить' : 'Активировать'}
          </button>
          {apoActive && (
            <button
              type="button"
              disabled={eq.apoBusy}
              onClick={() => void eq.uninstallApo()}
              className="btn-pixel flex h-9 items-center gap-2 border border-hot/50 bg-hot/15 px-3 font-pixel text-xs uppercase text-hot disabled:opacity-50"
            >
              <ShieldOff className="size-4" aria-hidden="true" />
              Отключить
            </button>
          )}
        </div>
      </Panel>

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
              onClick={() => {
                eq.setDeviceId(d.id)
                window.setTimeout(() => void eq.refreshApoStatus(), 150)
              }}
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
