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
  type LucideIcon,
} from 'lucide-react'
import { cn } from '../../lib/cn'
import type { Equalizer } from '../../hooks/use-equalizer'
import { clearAppCache, fetchStorageInfo, isTauriRuntime, openPath, type StorageInfo } from '../../services/tauri'
import { SelectField } from '../ui/select-field'
import { Switch } from '../ui/switch'
import { AboutView } from '../../views/about-view'

type SettingsTabId = 'general' | 'storage' | 'about'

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
      { id: 'storage', label: 'Данные и кэш', icon: HardDrive },
      { id: 'about', label: 'О программе', icon: Info },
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

  const handleClose = () => {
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

  const content = (
    <div
      className={cn(
        'flex flex-col overflow-hidden bg-base text-[10pt] font-semibold',
        standalone
          ? 'h-screen w-screen'
          : 'h-[min(86vh,740px)] w-[min(92vw,980px)] rounded-lg border border-line shadow-[0_24px_64px_-12px_rgba(0,0,0,0.95)]',
      )}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        data-tauri-drag-region={standalone ? true : undefined}
        className="flex h-10 shrink-0 select-none items-center justify-between border-b border-line bg-panel pl-4"
      >
        <div data-tauri-drag-region={standalone ? true : undefined} className="flex items-center gap-2.5">
          <AudioWaveform className="size-4 text-accent" aria-hidden="true" />
          <span className="text-[10pt] font-semibold text-fg">Настройки EQPlus</span>
        </div>

        <button
          type="button"
          aria-label="Закрыть настройки"
          onClick={handleClose}
          className="flex h-full w-11 items-center justify-center text-muted transition-colors hover:bg-hot hover:text-fg"
        >
          <svg className="size-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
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
                  className="flex items-center gap-1.5 px-1.5 py-1 text-left text-[10pt] font-semibold text-accent-soft transition-colors hover:text-fg"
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
                          'flex h-9 items-center gap-2.5 rounded border pl-4 pr-3 text-left text-[10pt] font-semibold transition-colors',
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
            <div className="flex flex-col gap-4 p-5 text-[10pt] font-semibold">
              <header className="flex flex-col gap-0.5">
                <span className="text-[10pt] text-fg/60">Приложение › Общие</span>
                <h1 className="text-2xl font-semibold tracking-tight text-fg">Общие</h1>
              </header>

              <div className="flex flex-col gap-5 pl-3">
                <section>
                  <h2 className="mb-1.5 text-[10pt] font-semibold text-fg/90">Поведение и защита</h2>
                  <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
                    {TOGGLES.map((t) => (
                      <div key={t.key} className="flex items-center justify-between gap-4 px-4 py-3.5">
                        <div className="flex flex-col gap-0.5">
                          <span className="text-[10pt] font-semibold text-fg">{t.label}</span>
                          <span className="text-[10pt] font-medium leading-relaxed text-fg/70">{t.detail}</span>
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
                  <h2 className="mb-1.5 text-[10pt] font-semibold text-fg/90">Аудиодвижок</h2>
                  <div className="flex flex-col gap-4 rounded-lg border border-line bg-panel p-4">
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
                    <p className="text-[10pt] text-fg/75">
                      Задержка при текущих параметрах:{' '}
                      <span className="font-semibold text-accent">
                        {((prefs.bufferSize / prefs.sampleRate) * 1000).toFixed(1)} мс
                      </span>
                    </p>
                  </div>
                </section>
              </div>
            </div>
          )}

          {tab === 'storage' && (
            <div className="flex flex-col gap-4 p-5 text-[10pt] font-semibold">
              <header className="flex flex-col gap-0.5">
                <span className="text-[10pt] text-fg/60">Система › Данные и кэш</span>
                <h1 className="text-2xl font-semibold tracking-tight text-fg">Данные и кэш</h1>
              </header>

              <div className="flex flex-col gap-4 pl-3">
                <div className="flex items-center justify-between rounded-lg border border-line bg-panel px-4 py-3.5 text-[10pt]">
                  <span className="text-fg/85">
                    Всего занято на диске:{' '}
                    <strong className="font-mono text-fg">
                      {storage ? formatBytes(storage.totalBytes) : 'подсчёт...'}
                    </strong>
                  </span>
                  {statusNote && <span className="text-[10pt] text-accent-soft">{statusNote}</span>}
                </div>

                <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
                  {(storage?.entries ?? []).map((entry) => (
                    <div key={entry.id} className="flex flex-wrap items-center justify-between gap-4 px-4 py-4">
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <div className="flex items-center gap-3">
                          <span className="text-[10pt] font-semibold text-fg">{entry.label}</span>
                          <span className="font-mono text-[10pt] text-accent-soft">
                            {entry.exists ? formatBytes(entry.sizeBytes) : '0 Б'}
                          </span>
                        </div>
                        <span className="text-[10pt] font-medium text-fg/70">{entry.description}</span>
                        <span className="truncate font-mono text-[10pt] text-fg/55">{entry.path}</span>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void openPath(entry.path)}
                          className="inline-flex items-center gap-1.5 rounded border border-line bg-raised px-3 py-1.5 text-[10pt] text-fg transition-colors hover:border-accent/40 hover:text-accent-soft"
                        >
                          <FolderOpen className="size-4" aria-hidden="true" />
                          Открыть
                        </button>
                        {entry.clearable && (
                          <button
                            type="button"
                            disabled={clearingId === entry.id || !entry.exists}
                            onClick={() => void handleClear(entry.id as 'logs' | 'cache' | 'temp')}
                            className="inline-flex items-center gap-1.5 rounded border border-line bg-raised px-3 py-1.5 text-[10pt] text-fg transition-colors hover:border-hot/60 hover:text-hot disabled:opacity-45"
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
            </div>
          )}

          {tab === 'about' && <AboutView />}
        </div>
      </div>
    </div>
  )

  if (standalone) {
    return content
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Настройки EQPlus"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-6 backdrop-blur-[1px]"
      onClick={handleClose}
    >
      {content}
    </div>
  )
}
