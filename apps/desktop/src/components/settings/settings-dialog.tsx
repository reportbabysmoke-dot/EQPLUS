import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, Cpu, Info, Sliders, X, type LucideIcon } from 'lucide-react'
import { cn } from '../../lib/cn'
import type { Equalizer } from '../../hooks/use-equalizer'
import { PageHeader } from '../shell/page-header'
import { Panel } from '../ui/panel'
import { SelectField } from '../ui/select-field'
import { Switch } from '../ui/switch'
import { AboutView } from '../../views/about-view'

type SettingsTabId = 'general' | 'audio' | 'about'

type SettingsGroup = {
  id: string
  title: string
  items: { id: SettingsTabId; label: string; icon: LucideIcon }[]
}

const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    id: 'app',
    title: 'Приложение',
    items: [
      { id: 'general', label: 'Основные', icon: Sliders },
      { id: 'audio', label: 'Аудиодвижок', icon: Cpu },
    ],
  },
  {
    id: 'system',
    title: 'Система',
    items: [{ id: 'about', label: 'О программе', icon: Info }],
  },
]

const TOGGLES = [
  { key: 'startup', label: 'Запускать вместе с Windows', detail: 'Стартовать свёрнутым и сразу применять последний пресет' },
  { key: 'tray', label: 'Сворачивать в системный трей', detail: 'Продолжать обработку звука при закрытии окна' },
  { key: 'limiter', label: 'Защитный лимитер выхода', detail: 'Предотвращает хрип и клиппинг при разгоне громкости >100%' },
  { key: 'perDevice', label: 'Запоминать пресет для устройства', detail: 'Автоматически переключать пресет при смене устройства' },
] as const

type SettingsDialogProps = {
  open: boolean
  onClose: () => void
  eq: Equalizer
}

export function SettingsDialog({ open, onClose, eq }: SettingsDialogProps) {
  const [tab, setTab] = useState<SettingsTabId>('general')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  const prefs = eq.preferences
  const toggleGroup = (id: string) => setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }))

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Настройки EQPLUS"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 p-6 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="flex h-[min(86vh,760px)] w-[min(92vw,980px)] flex-col overflow-hidden rounded-lg border border-line bg-base shadow-[0_24px_64px_-12px_rgba(0,0,0,0.95)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex h-10 shrink-0 items-center justify-between border-b border-line bg-panel px-4">
          <span className="text-sm font-medium text-fg">Настройки</span>
          <button
            type="button"
            aria-label="Закрыть настройки"
            onClick={onClose}
            className="flex size-7 items-center justify-center rounded text-muted transition-colors hover:bg-raised hover:text-fg"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          <aside className="flex w-56 shrink-0 flex-col gap-3 overflow-y-auto border-r border-line bg-panel p-3">
            {SETTINGS_GROUPS.map((group) => {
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
                      const active = tab === id
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setTab(id)}
                          className={cn(
                            'flex h-8.5 items-center gap-2.5 rounded border pl-4 pr-3 text-left text-sm transition-colors',
                            active
                              ? 'border-accent/30 bg-accent/15 text-fg'
                              : 'border-transparent text-muted hover:border-line hover:bg-raised hover:text-fg',
                          )}
                        >
                          <Icon className={cn('size-4 shrink-0', active && 'text-accent')} aria-hidden="true" />
                          <span className="truncate">{label}</span>
                        </button>
                      )
                    })}
                </div>
              )
            })}
          </aside>

          <div className="min-w-0 flex-1 overflow-y-auto bg-base">
            {tab === 'general' && (
              <div className="flex flex-col gap-4 p-5">
                <PageHeader title="Основные" description="Приложение › Основные (сохраняются автоматически)" />
                <Panel title="Поведение и защита" bodyClassName="flex flex-col">
                  {TOGGLES.map((t) => (
                    <div
                      key={t.key}
                      className="flex items-center justify-between gap-4 border-b border-line px-4 py-3 last:border-b-0"
                    >
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[15px] font-medium text-fg">{t.label}</span>
                        <span className="font-light text-[14px] leading-relaxed text-fg/65">{t.detail}</span>
                      </div>
                      <Switch
                        checked={prefs[t.key]}
                        onChange={(v) => eq.setPreferences({ ...prefs, [t.key]: v })}
                        label={t.label}
                      />
                    </div>
                  ))}
                </Panel>
              </div>
            )}

            {tab === 'audio' && (
              <div className="flex flex-col gap-4 p-5">
                <PageHeader title="Аудиодвижок" description="Приложение › Аудиодвижок (WASAPI / Core Audio)" />
                <Panel title="Параметры обработки" bodyClassName="flex flex-col gap-4 p-4">
                  <SelectField
                    label="Частота дискретизации"
                    value={String(prefs.sampleRate)}
                    onChange={(v) => eq.setPreferences({ ...prefs, sampleRate: Number(v) })}
                    options={[
                      { value: '44100', label: '44.1 кГц' },
                      { value: '48000', label: '48 кГц' },
                      { value: '96000', label: '96 кГц' },
                    ]}
                  />
                  <SelectField
                    label="Размер буфера"
                    value={String(prefs.bufferSize)}
                    onChange={(v) => eq.setPreferences({ ...prefs, bufferSize: Number(v) })}
                    options={['128', '256', '512', '1024'].map((v) => ({ value: v, label: `${v} сэмплов` }))}
                  />
                  <p className="font-light text-[13px] leading-relaxed text-fg/65">
                    Задержка при текущих параметрах: {((prefs.bufferSize / prefs.sampleRate) * 1000).toFixed(1)} мс
                  </p>
                </Panel>
              </div>
            )}

            {tab === 'about' && <AboutView />}
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line bg-panel px-4 py-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-accent/40 bg-accent/15 px-5 py-1.5 text-sm font-medium text-fg transition-colors hover:bg-accent/25"
          >
            ОК
          </button>
        </div>
      </div>
    </div>
  )
}
