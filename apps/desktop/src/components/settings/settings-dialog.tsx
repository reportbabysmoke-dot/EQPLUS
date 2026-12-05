import { useCallback, useEffect, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  AudioWaveform,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  HardDrive,
  Info,
  Sliders,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '../../lib/cn'
import type { Equalizer } from '../../hooks/use-equalizer'
import { clearAppCache, fetchStorageInfo, isTauriRuntime, openPath, type StorageInfo } from '../../services/tauri'
import { SelectField } from '../ui/select-field'
import { Switch } from '../ui/switch'
import { AboutView } from '../../views/about-view'

type SettingsTabId = 'general' | 'about' | 'storage'

type SettingsGroup = {
  id: string
  title: string
  items: { id: SettingsTabId; label: string; icon: LucideIcon }[]
}

const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    id: 'app',
    title: 'Приложение',
    items: [{ id: 'general', label: 'Общие', icon: Sliders }],
  },
  {
    id: 'system',
    title: 'Система',
    items: [
      { id: 'about', label: 'О программе', icon: Info },
      { id: 'storage', label: 'Данные и кэш', icon: HardDrive },
    ],
  },
]

const TOGGLES = [
  { key: 'startup', label: 'Запускать вместе с Windows', detail: 'Стартовать свёрнутым и сразу применять последний пресет' },
  { key: 'tray', label: 'Сворачивать в системный трей', detail: 'Продолжать обработку звука при закрытии окна' },
  { key: 'limiter', label: 'Защитный лимитер выхода', detail: 'Предотвращает хрип и клиппинг при разгоне громкости >100%' },
  { key: 'perDevice', label: 'Запоминать пресет для устройства', detail: 'Автоматически переключать пресет при смене устройства' },
] as const

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ГБ`
}

function SettingsSectionHeader({ breadcrumb, title }: { breadcrumb: string; title: string }) {
  return (
    <header className="flex flex-col gap-0.5">
      <span className="text-[15px] text-fg/60">{breadcrumb}</span>
      <h1 className="text-2xl font-semibold tracking-tight text-fg">{title}</h1>
    </header>
  )
}

type SettingsDialogProps = {
  open: boolean
  standalone?: boolean
  onClose: () => void
  eq: Equalizer
}

export function SettingsDialog({ open, standalone = false, onClose, eq }: SettingsDialogProps) {
  const [tab, setTab] = useState<SettingsTabId>('general')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [storage, setStorage] = useState<StorageInfo | null>(null)
  const [clearingId, setClearingId] = useState<string | null>(null)
  const [statusNote, setStatusNote] = useState<string | null>(null)

  const refreshStorage = useCallback(() => {
    void fetchStorageInfo().then((data) => {
      if (data) setStorage(data)
    })
  }, [])

  useEffect(() => {
    if (!open || standalone) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, standalone, onClose])

  useEffect(() => {
    if (open && tab === 'storage') {
      refreshStorage()
    }
  }, [open, tab, refreshStorage])

  if (!open) return null

  const prefs = eq.preferences
  const toggleGroup = (id: string) => setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }))

  const handleMinimize = () => {
    if (isTauriRuntime()) void getCurrentWindow().minimize()
  }

  const handleToggleMaximize = () => {
    if (isTauriRuntime()) void getCurrentWindow().toggleMaximize()
  }

  const handleCloseWindow = () => {
    if (standalone && isTauriRuntime()) {
      void getCurrentWindow().close()
    } else {
      onClose()
    }
  }

  const handleClear = async (target: 'logs' | 'cache' | 'temp') => {
    setClearingId(target)
    setStatusNote(null)
    try {
      const freed = await clearAppCache(target)
      setStatusNote(`Очищено: ${formatBytes(freed)}`)
      refreshStorage()
    } catch {
      setStatusNote('Не удалось очистить (часть файлов может быть занята процессом)')
    } finally {
      setClearingId(null)
    }
  }

  const windowContent = (
    <div
      className={cn(
        'flex flex-col overflow-hidden bg-base text-[15px]',
        standalone
          ? 'h-screen w-screen'
          : 'h-[min(88vh,800px)] w-[min(94vw,1060px)] rounded-lg border border-line shadow-[0_24px_64px_-12px_rgba(0,0,0,0.95)]',
      )}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        data-tauri-drag-region={standalone ? true : undefined}
        className="flex h-10 shrink-0 items-center justify-between border-b border-line bg-panel pl-4"
      >
        <div
          data-tauri-drag-region={standalone ? true : undefined}
          className="flex items-center gap-2.5"
        >
          <AudioWaveform className="size-4 text-accent" aria-hidden="true" />
          <span className="text-[15px] font-medium text-fg">Настройки EQPlus</span>
        </div>

        {standalone ? (
          <div className="flex h-full">
            <button
              type="button"
              aria-label="Свернуть"
              onClick={handleMinimize}
              className="flex h-full w-12 items-center justify-center text-muted transition-colors hover:bg-raised hover:text-fg"
            >
              <svg className="size-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path d="M1.5 6h9" />
              </svg>
            </button>
            <button
              type="button"
              aria-label="Развернуть"
              onClick={handleToggleMaximize}
              className="flex h-full w-12 items-center justify-center text-muted transition-colors hover:bg-raised hover:text-fg"
            >
              <svg className="size-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <rect x="2" y="2" width="8" height="8" />
              </svg>
            </button>
            <button
              type="button"
              aria-label="Закрыть"
              onClick={handleCloseWindow}
              className="flex h-full w-12 items-center justify-center text-muted transition-colors hover:bg-hot hover:text-fg"
            >
              <svg className="size-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path d="M2 2l8 8M10 2l-8 8" />
              </svg>
            </button>
          </div>
        ) : (
          <button
            type="button"
            aria-label="Закрыть настройки"
            onClick={handleCloseWindow}
            className="mr-2 flex size-8 items-center justify-center rounded text-muted transition-colors hover:bg-raised hover:text-fg"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-60 shrink-0 flex-col gap-3 overflow-y-auto border-r border-line bg-panel p-3">
          {SETTINGS_GROUPS.map((group) => {
            const isCollapsed = Boolean(collapsed[group.id])
            return (
              <div key={group.id} className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => toggleGroup(group.id)}
                  className="flex items-center gap-1.5 px-1.5 py-1 text-left text-[15px] font-semibold text-accent-soft transition-colors hover:text-fg"
                >
                  {isCollapsed ? (
                    <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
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
                          'flex h-9 items-center gap-2.5 rounded border pl-4 pr-3 text-left text-[15px] transition-colors',
                          active
                            ? 'border-line bg-raised text-fg'
                            : 'border-transparent text-muted hover:bg-raised/60 hover:text-fg',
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
            <div className="flex flex-col gap-5 p-5 text-[15px]">
              <SettingsSectionHeader breadcrumb="Приложение › Общие" title="Общие" />

              <section>
                <h2 className="mb-1.5 text-[15px] font-medium text-fg/90">Поведение и защита</h2>
                <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
                  {TOGGLES.map((t) => (
                    <div key={t.key} className="flex items-center justify-between gap-4 px-5 py-3.5">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[15px] font-medium text-fg">{t.label}</span>
                        <span className="font-light text-[15px] leading-relaxed text-fg/70">{t.detail}</span>
                      </div>
                      <Switch
                        checked={prefs[t.key]}
                        onChange={(v) => eq.setPreferences({ ...prefs, [t.key]: v })}
                        label={t.label}
                      />
                    </div>
                  ))}
                </div>
              </section>

              <section>
                <h2 className="mb-1.5 text-[15px] font-medium text-fg/90">Аудиодвижок</h2>
                <div className="flex flex-col gap-4 rounded-lg border border-line bg-panel p-5">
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
                  <p className="text-[15px] text-fg/75">
                    Задержка при текущих параметрах:{' '}
                    <span className="font-medium text-accent">
                      {((prefs.bufferSize / prefs.sampleRate) * 1000).toFixed(1)} мс
                    </span>
                  </p>
                </div>
              </section>
            </div>
          )}

          {tab === 'about' && <AboutView />}

          {tab === 'storage' && (
            <div className="flex flex-col gap-4 p-5 text-[15px]">
              <SettingsSectionHeader breadcrumb="Система › Данные и кэш" title="Данные и кэш" />

              <div className="flex items-center justify-between rounded-lg border border-line bg-panel px-5 py-3.5 text-[15px]">
                <span className="text-fg/85">
                  Всего занято на диске:{' '}
                  <strong className="font-mono text-fg">
                    {storage ? formatBytes(storage.totalBytes) : 'подсчёт...'}
                  </strong>
                </span>
                {statusNote && <span className="text-[15px] text-accent-soft">{statusNote}</span>}
              </div>

              <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
                {(storage?.entries ?? []).map((entry) => (
                  <div key={entry.id} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex items-center gap-3">
                        <span className="text-[15px] font-medium text-fg">{entry.label}</span>
                        <span className="font-mono text-[15px] text-accent-soft">
                          {entry.exists ? formatBytes(entry.sizeBytes) : '0 Б'}
                        </span>
                      </div>
                      <span className="font-light text-[15px] text-fg/70">{entry.description}</span>
                      <span className="truncate font-mono text-[15px] text-fg/55">{entry.path}</span>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void openPath(entry.path)}
                        className="inline-flex items-center gap-1.5 rounded border border-line bg-raised px-3 py-1.5 text-[15px] text-fg transition-colors hover:border-accent/40 hover:text-accent-soft"
                      >
                        <FolderOpen className="size-4" aria-hidden="true" />
                        Открыть
                      </button>
                      {entry.clearable && (
                        <button
                          type="button"
                          disabled={clearingId === entry.id || !entry.exists}
                          onClick={() => void handleClear(entry.id as 'logs' | 'cache' | 'temp')}
                          className="inline-flex items-center gap-1.5 rounded border border-line bg-raised px-3 py-1.5 text-[15px] text-fg transition-colors hover:border-hot/60 hover:text-hot disabled:opacity-45"
                        >
                          <Trash2 className="size-4" aria-hidden="true" />
                          {clearingId === entry.id ? 'Очистка...' : 'Очистить'}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line bg-panel px-4 py-2.5">
        <button
          type="button"
          onClick={handleCloseWindow}
          className="rounded border border-line bg-raised px-5 py-1.5 text-[15px] font-medium text-fg transition-colors hover:border-accent/40 hover:text-accent-soft"
        >
          ОК
        </button>
      </div>
    </div>
  )

  if (standalone) {
    return windowContent
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Настройки EQPlus"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 p-6 backdrop-blur-[2px]"
      onClick={handleCloseWindow}
    >
      {windowContent}
    </div>
  )
}
