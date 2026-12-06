import { useCallback, useEffect, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  AudioWaveform,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Info,
  Keyboard,
  Play,
  RotateCcw,
  Sliders,
  Trash2,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '../../lib/cn'
import type { Equalizer } from '../../hooks/use-equalizer'
import { clearAppCache, fetchStorageInfo, isTauriRuntime, openPath, toggleTestSound, type StorageInfo } from '../../services/tauri'
import { Switch } from '../ui/switch'
import { AboutView } from '../../views/about-view'

type SettingsTabId = 'general' | 'advanced' | 'hotkeys' | 'storage' | 'about'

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
      { id: 'general', label: 'Общие', icon: Sliders },
      { id: 'advanced', label: 'Дополнительно', icon: Wrench },
    ],
  },
  {
    id: 'system',
    title: 'Система',
    items: [
      { id: 'hotkeys', label: 'Горячие клавиши', icon: Keyboard },
      { id: 'storage', label: 'Данные и кэш', icon: HardDrive },
      { id: 'about', label: 'О программе', icon: Info },
    ],
  },
]

const TOGGLES = [
  { key: 'startup', label: 'Запускать вместе с Windows', detail: 'Стартовать свёрнутым и сразу применять последний пресет' },
  { key: 'tray', label: 'Сворачивать в системный трей', detail: 'Продолжать обработку звука при закрытии окна' },
  { key: 'limiter', label: 'Защитный лимитер выхода', detail: 'Предотвращает хрип и клиппинг при разгоне громкости >100%' },
  { key: 'earProtection', label: 'Защита ушей (автоприглушение)', detail: 'Автоматически приглушает резкие громкие звуки и крики в играх (Roblox, видео, чаты)' },
  { key: 'perDevice', label: 'Запоминать пресет для устройства', detail: 'Автоматически переключать пресет при смене устройства' },
] as const

const HOTKEY_GROUPS = [
  {
    title: 'Навигация',
    items: [
      { keys: ['Ctrl', '1'], action: 'Открыть вкладку «Обзор»' },
      { keys: ['Ctrl', '2'], action: 'Открыть вкладку «Эквалайзер»' },
      { keys: ['Ctrl', '3'], action: 'Открыть вкладку «Микшер»' },
      { keys: ['Ctrl', '4'], action: 'Открыть вкладку «Устройства»' },
      { keys: ['Ctrl', '5'], action: 'Открыть вкладку «Микрофон»' },
      { keys: ['Ctrl', ','], action: 'Открыть окно «Настройки EQPlus»' },
    ],
  },
  {
    title: 'Эквалайзер и звук',
    items: [
      { keys: ['Ctrl', 'E'], action: 'Включить / отключить обработку EQ (обход)' },
      { keys: ['Ctrl', 'R'], action: 'Сбросить полосы эквалайзера в 0 дБ' },
      { keys: ['Ctrl', '↑'], action: 'Увеличить усиление выхода на +1 дБ' },
      { keys: ['Ctrl', '↓'], action: 'Уменьшить усиление выхода на -1 дБ' },
      { keys: ['ПКМ / 2×Клик'], action: 'Сбросить ползунок или крутилку на стандартное значение' },
      { keys: ['Колесо мыши'], action: 'Точная подстройка крутилок (усиление, порог гейта)' },
    ],
  },
  {
    title: 'Интерфейс',
    items: [
      { keys: ['Ctrl', 'Колесо'], action: 'Увеличить или уменьшить масштаб интерфейса (85%–125%)' },
      { keys: ['Ctrl', '0'], action: 'Сбросить масштаб интерфейса на 100%' },
      { keys: ['Esc'], action: 'Закрыть всплывающее окно лицензии или диалог' },
    ],
  },
]

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ГБ`
}

type ZoomWindow = Window & {
  __EQPLUS_SET_ZOOM__?: (z: number) => void
  __EQPLUS_GET_ZOOM__?: () => number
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
  const [zoom, setZoom] = useState<number>(() => (window as ZoomWindow).__EQPLUS_GET_ZOOM__?.() ?? 1)
  const [testingSound, setTestingSound] = useState(false)
  const [advNote, setAdvNote] = useState<string | null>(null)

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
    const onZoomEvt = (e: Event) => {
      const val = (e as CustomEvent<number>).detail
      if (typeof val === 'number' && Number.isFinite(val)) setZoom(val)
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'eqplus.uiZoom.v1' && e.newValue) {
        const val = Number(e.newValue)
        if (Number.isFinite(val)) setZoom(val)
      }
    }
    window.addEventListener('eqplus-zoom-changed', onZoomEvt)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('eqplus-zoom-changed', onZoomEvt)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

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

  const updateZoom = (next: number) => {
    const clamped = Math.min(1.25, Math.max(0.85, Number(next.toFixed(2))))
    setZoom(clamped)
    ;(window as ZoomWindow).__EQPLUS_SET_ZOOM__?.(clamped)
  }

  const handleTestSound = async () => {
    try {
      const active = await toggleTestSound()
      setTestingSound(active)
    } catch {
      setTestingSound(false)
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
                      <div key={t.key} className="flex items-center justify-between gap-4 px-4 py-3">
                        <div className="flex flex-col gap-0.5">
                          <span className="text-[10pt] font-semibold leading-tight text-fg">{t.label}</span>
                          <span className="text-[10pt] font-normal leading-tight text-fg/70">{t.detail}</span>
                        </div>
                        <Switch
                          checked={Boolean(prefs[t.key])}
                          onChange={(v) => eq.setPreferences({ ...prefs, [t.key]: v })}
                          label={t.label}
                        />
                      </div>
                    ))}
                  </div>
                </section>

                <section>
                  <h2 className="mb-1.5 text-[10pt] font-semibold text-fg/90">Аудиодвижок (системный формат Windows)</h2>
                  <div className="flex flex-col gap-3 rounded-lg border border-line bg-panel p-4">
                    <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-[10pt] leading-tight">
                      <div className="flex flex-col gap-0.5">
                        <span className="font-normal text-fg/60">Устройство вывода</span>
                        <span className="truncate font-semibold text-fg" title={eq.device.name}>
                          {eq.device.name}
                        </span>
                      </div>
                      <div className="flex flex-col gap-0.5">
                        <span className="font-normal text-fg/60">Режим обработки</span>
                        <span className="truncate font-semibold text-accent-soft">{eq.telemetry.engineMode}</span>
                      </div>
                      <div className="flex flex-col gap-0.5">
                        <span className="font-normal text-fg/60">Формат Windows</span>
                        <span className="font-semibold text-fg">{eq.device.format}</span>
                      </div>
                      <div className="flex flex-col gap-0.5">
                        <span className="font-normal text-fg/60">Задержка тракта</span>
                        <span className="font-semibold text-accent">
                          {eq.telemetry.latencyMs.toFixed(1)} мс (ЦП {eq.telemetry.cpuPercent.toFixed(1)}%)
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                      <span className="text-[10pt] font-normal leading-tight text-fg/65">
                        Частота и разрядность задаются в параметрах Windows или ПО звуковой карты
                      </span>
                      <button
                        type="button"
                        onClick={() => void openPath('ms-settings:sound')}
                        className="inline-flex items-center gap-1.5 rounded border border-line bg-raised px-3 py-1.5 text-[10pt] text-fg transition-colors hover:border-accent/50 hover:text-accent-soft"
                      >
                        <ExternalLink className="size-3.5 text-accent" aria-hidden="true" />
                        Параметры звука Windows
                      </button>
                    </div>
                  </div>
                </section>
              </div>
            </div>
          )}

          {tab === 'advanced' && (
            <div className="flex flex-col gap-4 p-5 text-[10pt] font-semibold">
              <header className="flex flex-col gap-0.5">
                <span className="text-[10pt] text-fg/60">Приложение › Дополнительно</span>
                <h1 className="text-2xl font-semibold tracking-tight text-fg">Дополнительно</h1>
              </header>

              <div className="flex flex-col gap-5 pl-3">
                <section>
                  <h2 className="mb-1.5 text-[10pt] font-semibold text-fg/90">Масштаб интерфейса</h2>
                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-line bg-panel px-4 py-3.5">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10pt] font-semibold leading-tight text-fg">
                        Текущий масштаб: <span className="text-accent">{Math.round(zoom * 100)}%</span>
                      </span>
                      <span className="text-[10pt] font-normal leading-tight text-fg/70">
                        Также регулируется через Ctrl + колесо мыши (85%–125%)
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateZoom(zoom - 0.05)}
                        className="rounded border border-line bg-raised px-3 py-1 text-[10pt] text-fg hover:border-accent/50"
                      >
                        −
                      </button>
                      <button
                        type="button"
                        onClick={() => updateZoom(1)}
                        title="Нажмите, чтобы сбросить масштаб на 100%"
                        className="min-w-14 rounded border border-line bg-raised px-3 py-1 text-[10pt] tabular-nums text-fg hover:border-accent/50"
                      >
                        {Math.round(zoom * 100)}%
                      </button>
                      <button
                        type="button"
                        onClick={() => updateZoom(zoom + 0.05)}
                        className="rounded border border-line bg-raised px-3 py-1 text-[10pt] text-fg hover:border-accent/50"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </section>

                <section>
                  <h2 className="mb-1.5 text-[10pt] font-semibold text-fg/90">Диагностика и сброс</h2>
                  <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
                    <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[10pt] font-semibold leading-tight text-fg">Тестовый аудиосигнал</span>
                        <span className="text-[10pt] font-normal leading-tight text-fg/70">
                          Запустить/остановить встроенный тон для быстрой проверки работы EQ и APO
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleTestSound()}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-[10pt] transition-colors',
                          testingSound
                            ? 'border-accent bg-accent/20 text-accent-soft'
                            : 'border-line bg-raised text-fg hover:border-accent/50',
                        )}
                      >
                        <Play className="size-3.5" aria-hidden="true" />
                        {testingSound ? 'Остановить тест' : 'Проверить звук'}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[10pt] font-semibold leading-tight text-fg">Сбросить эквалайзер и усиление</span>
                        <span className="text-[10pt] font-normal leading-tight text-fg/70">
                          Вернуть все 10 полос, бас/чёткость/высокие и усиление выхода на 0.0 дБ
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          eq.applyPreset('flat')
                          eq.setOutputGain(0)
                          setAdvNote('Кривая EQ и усиление сброшены в 0.0 дБ')
                        }}
                        className="inline-flex items-center gap-1.5 rounded border border-line bg-raised px-3 py-1.5 text-[10pt] text-fg hover:border-accent/50"
                      >
                        <RotateCcw className="size-3.5 text-accent" aria-hidden="true" />
                        Сбросить EQ
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[10pt] font-semibold leading-tight text-fg">Сбросить параметры по умолчанию</span>
                        <span className="text-[10pt] font-normal leading-tight text-fg/70">
                          Восстановить частоту 48 кГц, буфер 256 сэмплов, трей и защитный лимитер
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          eq.setPreferences({
                            startup: false,
                            tray: true,
                            limiter: true,
                            perDevice: true,
                            sampleRate: 48000,
                            bufferSize: 256,
                          })
                          updateZoom(1)
                          setAdvNote('Настройки приложения возвращены к значениям по умолчанию')
                        }}
                        className="inline-flex items-center gap-1.5 rounded border border-line bg-raised px-3 py-1.5 text-[10pt] text-fg hover:border-hot/60 hover:text-hot"
                      >
                        <RotateCcw className="size-3.5" aria-hidden="true" />
                        По умолчанию
                      </button>
                    </div>
                  </div>
                  {advNote && <p className="mt-2 text-[10pt] text-accent-soft">{advNote}</p>}
                </section>
              </div>
            </div>
          )}

          {tab === 'hotkeys' && (
            <div className="flex flex-col gap-4 p-5 text-[10pt] font-semibold">
              <header className="flex flex-col gap-0.5">
                <span className="text-[10pt] text-fg/60">Система › Горячие клавиши</span>
                <h1 className="text-2xl font-semibold tracking-tight text-fg">Горячие клавиши</h1>
              </header>

              <div className="flex flex-col gap-5 pl-3">
                {HOTKEY_GROUPS.map((group) => (
                  <section key={group.title}>
                    <h2 className="mb-1.5 text-[10pt] font-semibold text-fg/90">{group.title}</h2>
                    <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
                      {group.items.map((item) => (
                        <div key={item.action} className="flex items-center justify-between gap-4 px-4 py-2.5">
                          <span className="text-[10pt] font-normal leading-tight text-fg/85">{item.action}</span>
                          <div className="flex shrink-0 items-center gap-1">
                            {item.keys.map((k, idx) => (
                              <span key={k} className="flex items-center gap-1">
                                {idx > 0 && <span className="text-muted">+</span>}
                                <kbd className="rounded border border-accent/35 bg-raised px-2 py-0.5 text-[10pt] font-semibold text-accent-soft">
                                  {k}
                                </kbd>
                              </span>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                ))}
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
                <div className="flex items-center justify-between rounded-lg border border-line bg-panel px-4 py-3 text-[10pt]">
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
                    <div key={entry.id} className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5 leading-tight">
                        <div className="flex items-center gap-3">
                          <span className="text-[10pt] font-semibold text-fg">{entry.label}</span>
                          <span className="font-mono text-[10pt] text-accent-soft">
                            {entry.exists ? formatBytes(entry.sizeBytes) : '0 Б'}
                          </span>
                        </div>
                        <span className="text-[10pt] font-normal text-fg/70">{entry.description}</span>
                        <span className="truncate font-mono text-[10pt] font-normal text-fg/55">{entry.path}</span>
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
