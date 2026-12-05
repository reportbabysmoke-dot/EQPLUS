import { useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Info,
  LayoutGrid,
  Mic,
  Settings,
  SlidersHorizontal,
  SlidersVertical,
  Speaker,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '../../lib/cn'
import type { TelemetrySnapshot } from '../../services/tauri'

export type ViewId = 'overview' | 'equalizer' | 'mixer' | 'devices' | 'microphone' | 'settings' | 'about'

type NavItem = { id: ViewId; label: string; icon: LucideIcon }
type NavGroup = { id: string; title: string; items: NavItem[] }

const NAV_GROUPS: NavGroup[] = [
  {
    id: 'sound',
    title: 'Звук',
    items: [
      { id: 'overview', label: 'Обзор', icon: LayoutGrid },
      { id: 'equalizer', label: 'Эквалайзер', icon: SlidersHorizontal },
      { id: 'mixer', label: 'Микшер', icon: SlidersVertical },
    ],
  },
  {
    id: 'hardware',
    title: 'Оборудование',
    items: [
      { id: 'devices', label: 'Устройства', icon: Speaker },
      { id: 'microphone', label: 'Микрофон', icon: Mic },
    ],
  },
  {
    id: 'settings',
    title: 'Настройки',
    items: [
      { id: 'settings', label: 'Основные', icon: Settings },
      { id: 'about', label: 'О программе', icon: Info },
    ],
  },
]

type SidebarProps = {
  active: ViewId
  onNavigate: (view: ViewId) => void
  enabled: boolean
  presetName: string
  telemetry: TelemetrySnapshot
}

export function Sidebar({ active, onNavigate, enabled, presetName, telemetry }: SidebarProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})

  const toggleGroup = (groupId: string) => {
    setCollapsed((prev) => ({ ...prev, [groupId]: !prev[groupId] }))
  }

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-line bg-panel">
      <div className="flex h-16 items-center px-4">
        <span className="pixel-border animate-pixel-march relative flex items-center gap-2 bg-accent/10 px-3 py-1.5 shadow-[0_0_18px_-6px] shadow-accent/70">
          <span className="size-1.5 animate-pixel-blink bg-accent" aria-hidden="true" />
          <span className="font-pixel text-base tracking-[0.18em] text-fg">
            EQ<span className="text-accent">PLUS</span>
          </span>
        </span>
      </div>

      <nav aria-label="Навигация" className="flex flex-1 flex-col gap-3 overflow-y-auto px-3 pb-3">
        {NAV_GROUPS.map((group) => {
          const isCollapsed = Boolean(collapsed[group.id])
          return (
            <div key={group.id} className="flex flex-col gap-0.5">
              <button
                type="button"
                onClick={() => toggleGroup(group.id)}
                className="flex items-center gap-1.5 px-1.5 py-1 text-left text-xs font-semibold tracking-wide text-accent-soft transition-colors hover:text-fg"
              >
                {isCollapsed ? (
                  <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>{group.title}</span>
              </button>

              {!isCollapsed &&
                group.items.map(({ id, label, icon: Icon }) => {
                  const current = id === active
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onNavigate(id)}
                      aria-current={current ? 'page' : undefined}
                      className={cn(
                        'relative flex h-8.5 items-center gap-2.5 border pl-4 pr-3 text-sm outline-none transition-[background-color,border-color,color,box-shadow] duration-200 focus-visible:ring-2 focus-visible:ring-accent/60',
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
                      <Icon className={cn('size-4 shrink-0', current && 'text-accent')} aria-hidden="true" />
                      <span className="truncate">{label}</span>
                    </button>
                  )
                })}
            </div>
          )
        })}
      </nav>

      <div className="border-t border-line p-3">
        <div className="relative flex flex-col gap-2.5 overflow-hidden rounded-lg border border-accent/25 bg-gradient-to-b from-raised/90 to-base/90 p-3 shadow-[0_0_24px_-12px_rgba(169,155,255,0.5)]">
          <div
            className={cn(
              'absolute inset-x-0 top-0 h-[2px]',
              enabled
                ? 'bg-gradient-to-r from-pink-500/80 via-accent to-pink-500/80'
                : 'bg-line',
            )}
            aria-hidden="true"
          />

          <div className="flex items-center gap-2 pt-0.5">
            <span className="relative flex size-2.5 shrink-0 items-center justify-center" aria-hidden="true">
              {enabled && (
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-pink-400 opacity-75" />
              )}
              <span
                className={cn(
                  'relative size-2 rounded-full',
                  enabled
                    ? 'bg-pink-500 shadow-[0_0_10px_#ec4899,0_0_18px_#f472b6]'
                    : 'bg-muted',
                )}
              />
            </span>
            <span className="whitespace-nowrap text-xs font-semibold text-fg">
              {enabled ? 'Движок активен' : 'Обход (выкл.)'}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 border-y border-line/60 py-1.5">
            <span className="truncate text-[11px] font-bold tracking-wide text-accent-soft">
              {telemetry.engineMode}
            </span>
            <span className="shrink-0 rounded border border-accent/25 bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium text-fg/90">
              {presetName}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px] tabular-nums">
            <div className="flex items-center justify-between gap-1 rounded bg-base/80 px-2 py-1 text-muted">
              <span>Лаг</span>
              <span className="whitespace-nowrap text-fg/90">{telemetry.latencyMs.toFixed(1)} мс</span>
            </div>
            <div className="flex items-center justify-between gap-1 rounded bg-base/80 px-2 py-1 text-muted">
              <span>ЦП</span>
              <span className="whitespace-nowrap text-fg/90">{telemetry.cpuPercent.toFixed(1)}%</span>
            </div>
          </div>
        </div>
      </div>
    </aside>
  )
}
