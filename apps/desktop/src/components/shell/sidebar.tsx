import { AudioWaveform, LayoutGrid, Mic, Settings, SlidersHorizontal, SlidersVertical, Speaker, type LucideIcon } from 'lucide-react'
import { cn } from '../../lib/cn'
import type { TelemetrySnapshot } from '../../services/tauri'

export type ViewId = 'overview' | 'equalizer' | 'mixer' | 'devices' | 'microphone'

export const NAV_ITEMS: { id: ViewId; label: string; icon: LucideIcon }[] = [
  { id: 'overview', label: 'Обзор', icon: LayoutGrid },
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
                'relative flex h-9 items-center gap-3 border px-3 text-sm outline-none transition-[background-color,border-color,color,box-shadow] duration-200 focus-visible:ring-2 focus-visible:ring-accent/60',
                current
                  ? 'border-accent/30 bg-accent/10 text-fg shadow-[0_0_16px_-6px] shadow-accent/60'
                  : 'border-transparent text-muted hover:border-line hover:bg-raised hover:text-fg',
              )}
            >
              {current && (
                <span className="absolute inset-y-1.5 left-0 flex w-0.5 flex-col justify-between" aria-hidden="true">
                  {[0, 1, 2, 3].map((d) => (
                    <span
                      key={d}
                      className="h-1 w-0.5 animate-pixel-blink bg-accent"
                      style={{ animationDelay: `${d * 0.2}s` }}
                    />
                  ))}
                </span>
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
            'relative flex h-9 items-center gap-3 border px-3 text-sm outline-none transition-[background-color,border-color,color,box-shadow] duration-200 focus-visible:ring-2 focus-visible:ring-accent/60',
            settingsOpen
              ? 'border-accent/30 bg-accent/10 text-fg shadow-[0_0_16px_-6px] shadow-accent/60'
              : 'border-transparent text-muted hover:border-line hover:bg-raised hover:text-fg',
          )}
        >
          {settingsOpen && (
            <span className="absolute inset-y-1.5 left-0 flex w-0.5 flex-col justify-between" aria-hidden="true">
              {[0, 1, 2, 3].map((d) => (
                <span
                  key={d}
                  className="h-1 w-0.5 animate-pixel-blink bg-accent"
                  style={{ animationDelay: `${d * 0.2}s` }}
                />
              ))}
            </span>
          )}
          <Settings className={cn('size-4', settingsOpen && 'text-accent')} aria-hidden="true" />
          Настройки
        </button>
      </nav>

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
