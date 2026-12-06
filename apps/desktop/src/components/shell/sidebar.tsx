import { useEffect, useState } from 'react'
import { AudioWaveform, Mic, Settings, SlidersHorizontal, SlidersVertical, Speaker, type LucideIcon } from 'lucide-react'
import { APPEARANCE_EVENT, loadAppearance, type AppearanceSettings } from '../../lib/appearance'
import { cn } from '../../lib/cn'
import type { TelemetrySnapshot } from '../../services/tauri'

type ZoomWindow = Window & {
  __EQPLUS_GET_ZOOM__?: () => number
  __EQPLUS_SET_ZOOM__?: (z: number) => void
}

export type ViewId = 'equalizer' | 'mixer' | 'devices' | 'microphone'

export const NAV_ITEMS: { id: ViewId; label: string; icon: LucideIcon }[] = [
  { id: 'equalizer', label: 'Эквалайзер', icon: SlidersHorizontal },
  { id: 'mixer', label: 'Микшер', icon: SlidersVertical },
  { id: 'devices', label: 'Устройства', icon: Speaker },
  { id: 'microphone', label: 'Микрофон', icon: Mic },
]

type SidebarProps = {
  active: ViewId
  onNavigate: (view: ViewId) => void
  settingsOpen: boolean
  onOpenSettings: () => void
  enabled: boolean
  presetName: string
  telemetry: TelemetrySnapshot
}

export function Sidebar({ active, onNavigate, settingsOpen, onOpenSettings, enabled, presetName, telemetry }: SidebarProps) {
  const [zoom, setZoom] = useState<number>(() => (window as ZoomWindow).__EQPLUS_GET_ZOOM__?.() ?? 1)
  const [showZoomHint, setShowZoomHint] = useState<boolean>(() => loadAppearance().showZoomHint)

  useEffect(() => {
    const onZoom = (e: Event) => {
      const val = (e as CustomEvent<number>).detail
      if (typeof val === 'number' && Number.isFinite(val)) setZoom(val)
    }
    const onAppearance = (e: Event) => {
      const next = (e as CustomEvent<AppearanceSettings>).detail
      if (next) setShowZoomHint(next.showZoomHint)
    }
    window.addEventListener('eqplus-zoom-changed', onZoom)
    window.addEventListener(APPEARANCE_EVENT, onAppearance)
    return () => {
      window.removeEventListener('eqplus-zoom-changed', onZoom)
      window.removeEventListener(APPEARANCE_EVENT, onAppearance)
    }
  }, [])

  const zoomPercent = Math.round(zoom * 100)

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-line bg-panel">
      <div className="flex h-16 items-center gap-2.5 px-5">
        <AudioWaveform className="size-6 shrink-0 text-accent" aria-hidden="true" />
        <span className="text-xl font-bold tracking-wide text-fg">
          EQ<span className="text-accent">Plus</span>
        </span>
      </div>

      <nav aria-label="Навигация" className="flex flex-1 flex-col gap-1 px-3">
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const current = !settingsOpen && id === active
          return (
            <button
              key={id}
              type="button"
              onClick={() => onNavigate(id)}
              aria-current={current ? 'page' : undefined}
              className={cn(
                'relative flex h-9 items-center gap-3 rounded-md px-3 text-sm outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-accent/50',
                current
                  ? 'bg-accent/14 text-fg'
                  : 'text-muted hover:bg-raised/70 hover:text-fg',
              )}
            >
              {current && (
                <span
                  className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-accent shadow-[0_0_8px_rgba(169,155,255,0.85)]"
                  aria-hidden="true"
                />
              )}
              <Icon className={cn('size-4', current && 'text-accent')} aria-hidden="true" />
              <span>{label}</span>
              {id === 'microphone' && (
                <span className="ml-auto rounded border border-hot/60 bg-hot/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase leading-none text-hot">
                  BETA
                </span>
              )}
            </button>
          )
        })}

        <button
          type="button"
          onClick={onOpenSettings}
          aria-expanded={settingsOpen}
          className={cn(
            'relative flex h-9 items-center gap-3 rounded-md px-3 text-sm outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-accent/50',
            settingsOpen
              ? 'bg-accent/14 text-fg'
              : 'text-muted hover:bg-raised/70 hover:text-fg',
          )}
        >
          {settingsOpen && (
            <span
              className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-accent shadow-[0_0_8px_rgba(169,155,255,0.85)]"
              aria-hidden="true"
            />
          )}
          <Settings className={cn('size-4', settingsOpen && 'text-accent')} aria-hidden="true" />
          Настройки
        </button>
      </nav>

      {showZoomHint && zoomPercent !== 100 && (
        <div className="px-3 pb-2">
          <button
            type="button"
            onClick={() => (window as ZoomWindow).__EQPLUS_SET_ZOOM__?.(1)}
            title="Нажмите или используйте Ctrl + 0, чтобы вернуть 100%"
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-accent/35 bg-accent/10 px-2.5 py-2 text-left transition-colors hover:border-accent/60 hover:bg-accent/15"
          >
            <div className="flex flex-col">
              <span className="text-[11px] font-medium leading-tight text-accent-soft">
                Масштаб {zoomPercent}%
              </span>
              <span className="text-[10px] text-muted">Вернуть 100%:</span>
            </div>
            <div className="flex shrink-0 items-center gap-1" aria-hidden="true">
              <kbd className="inline-flex h-5 items-center rounded border border-accent/45 border-b-2 bg-raised px-1.5 font-mono text-[10px] font-semibold text-fg shadow-[0_1px_0_rgba(0,0,0,0.4)]">
                Ctrl
              </kbd>
              <span className="text-[10px] text-muted">+</span>
              <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-accent/45 border-b-2 bg-raised px-1.5 font-mono text-[10px] font-semibold text-fg shadow-[0_1px_0_rgba(0,0,0,0.4)]">
                0
              </kbd>
            </div>
          </button>
        </div>
      )}

      <div className="border-t border-line p-3">
        <div className="flex flex-col gap-2 rounded-lg border border-line bg-base/70 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  'size-2 shrink-0 rounded-full',
                  enabled
                    ? 'bg-accent shadow-[0_0_8px_rgba(169,155,255,0.9)]'
                    : 'bg-muted/60',
                )}
                aria-hidden="true"
              />
              <span className="text-xs font-semibold text-fg">
                {enabled ? 'EQPlus APO' : 'Отключён'}
              </span>
            </div>
            <span className="max-w-[84px] truncate rounded bg-raised px-1.5 py-0.5 text-[11px] font-medium text-accent-soft">
              {presetName}
            </span>
          </div>

          <div className="flex items-center justify-between text-[11px] tabular-nums text-muted">
            <span>{telemetry.latencyMs.toFixed(1)} мс</span>
            <span>ЦП {telemetry.cpuPercent.toFixed(1)}%</span>
          </div>
        </div>
      </div>
    </aside>
  )
}
