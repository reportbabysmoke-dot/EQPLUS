import { useCallback, useEffect, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  AudioWaveform,
  Check,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Info,
  Keyboard,
  Mic,
  MicOff,
  Monitor,
  Palette,
  Play,
  Radio,
  RotateCcw,
  Sliders,
  Trash2,
  Volume2,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '../../lib/cn'
import { useLang, useT } from '../../lib/i18n'
import {
  ACCENT_COLORS,
  APPEARANCE_EVENT,
  DEFAULT_APPEARANCE,
  SURFACE_THEMES,
  loadAppearance,
  saveAppearance,
  type AppearanceSettings,
} from '../../lib/appearance'
import {
  DEFAULT_STREAMER_SETTINGS,
  maskDeviceName,
  maskUserPath,
  saveStreamerSettings,
  useStreamerSettings,
} from '../../lib/streamer'
import type { Equalizer } from '../../hooks/use-equalizer'
import { clearAppCache, fetchStorageInfo, isTauriRuntime, openPath, pushMicMute, toggleTestSound, type StorageInfo } from '../../services/tauri'
import { Switch } from '../ui/switch'
import { AboutView } from '../../views/about-view'

type SettingsTabId = 'display' | 'theme' | 'audio' | 'streamer' | 'keyboard' | 'system' | 'storage' | 'about'

const SETTINGS_TABS: { id: SettingsTabId; label: string; labelEn: string; icon: LucideIcon }[] = [
  { id: 'display', label: 'Экран и ввод', labelEn: 'Display & Input', icon: Monitor },
  { id: 'theme', label: 'Темы и цвета', labelEn: 'Themes & Colors', icon: Palette },
  { id: 'audio', label: 'Аудио и защита', labelEn: 'Audio & Protection', icon: Volume2 },
  { id: 'streamer', label: 'Режим стримера', labelEn: 'Streamer Mode', icon: Radio },
  { id: 'keyboard', label: 'Клавиатура и ввод', labelEn: 'Shortcuts', icon: Keyboard },
  { id: 'system', label: 'Система и запуск', labelEn: 'System & Startup', icon: Sliders },
  { id: 'storage', label: 'Данные и кэш', labelEn: 'Data & Cache', icon: HardDrive },
  { id: 'about', label: 'О программе', labelEn: 'About', icon: Info },
]

const AUDIO_TOGGLES = [
  {
    key: 'autoSwitchDevice',
    label: 'Автопереключение на подключённые наушники',
    labelEn: 'Auto-switch to newly connected headphones',
    detail: 'Сразу переводить звук Windows на новые наушники или Bluetooth при подключении',
    detailEn: 'Automatically switch Windows audio output to newly plugged-in headphones or Bluetooth',
  },
  {
    key: 'limiter',
    label: 'Защитный лимитер выхода',
    labelEn: 'Protective output limiter',
    detail: 'Предотвращает хрип и клиппинг при разгоне громкости >100%',
    detailEn: 'Prevents distortion and clipping when boosting volume above 100%',
  },
  {
    key: 'earProtection',
    label: 'Защита ушей (автоприглушение)',
    labelEn: 'Ear protection (auto-ducking)',
    detail: 'Автоматически приглушает резкие громкие звуки и крики в играх (Roblox, видео, чаты)',
    detailEn: 'Automatically compresses sudden loud spikes and screams in games, videos and chats',
  },
  {
    key: 'perDevice',
    label: 'Запоминать пресет для устройства',
    labelEn: 'Remember preset per device',
    detail: 'Автоматически переключать пресет при смене устройства вывода',
    detailEn: 'Automatically switch EQ preset when changing the audio output device',
  },
] as const

const SYSTEM_TOGGLES = [
  {
    key: 'startup',
    label: 'Запускать вместе с Windows',
    labelEn: 'Launch with Windows',
    detail: 'Стартовать свёрнутым и сразу применять последний пресет',
    detailEn: 'Start minimized in tray and apply the last preset immediately',
  },
  {
    key: 'tray',
    label: 'Сворачивать в системный трей',
    labelEn: 'Minimize to system tray',
    detail: 'Продолжать обработку звука при закрытии окна',
    detailEn: 'Keep audio processing active when closing the main window',
  },
  {
    key: 'trayMixer',
    label: 'Мини-микшер в трее (как EarTrumpet)',
    labelEn: 'Tray mini-mixer (EarTrumpet style)',
    detail: 'По левому клику на иконку в трее открывать быстрый микшер приложений (двойной клик — главное окно)',
    detailEn: 'Left-click the tray icon to open the quick app mixer (right/double-click for main window)',
  },
] as const

const ZOOM_PRESETS = [0.9, 1, 1.1, 1.2]

const HOTKEY_GROUPS = [
  {
    title: 'Навигация',
    items: [
      { keys: ['Ctrl', '1'], action: 'Открыть вкладку «Эквалайзер»' },
      { keys: ['Ctrl', '2'], action: 'Открыть вкладку «Микшер»' },
      { keys: ['Ctrl', '3'], action: 'Открыть вкладку «Устройства»' },
      { keys: ['Ctrl', '4'], action: 'Открыть вкладку «Микрофон»' },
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
    title: 'Режим стримера',
    items: [
      { keys: ['Ctrl', 'Shift', 'S'], action: 'Включить / отключить «Режим стримера»' },
      { keys: ['Ctrl', 'Shift', 'M'], action: 'Экстренный мут микрофона Windows (Panic Mute)' },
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
  const [lang, setLang] = useLang()
  const t = useT()
  const [tab, setTab] = useState<SettingsTabId>('display')
  const [appearance, setAppearance] = useState<AppearanceSettings>(() => loadAppearance())
  const { settings: streamer, active: streamerActive, update: updateStreamer } = useStreamerSettings()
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

  // Показываем отдельное окно настроек только после первого рендера React, чтобы не было мигания пустого фона
  useEffect(() => {
    if (!standalone || !isTauriRuntime()) return
    const win = getCurrentWindow()
    const raf = window.requestAnimationFrame(() => {
      void win.show().then(() => win.setFocus()).catch(() => {})
    })
    return () => window.cancelAnimationFrame(raf)
  }, [standalone])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      if (standalone && isTauriRuntime()) {
        void getCurrentWindow().hide()
      } else {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, standalone, onClose])

  useEffect(() => {
    const onZoomEvt = (e: Event) => {
      const val = (e as CustomEvent<number>).detail
      if (typeof val === 'number' && Number.isFinite(val)) setZoom(val)
    }
    const onAppearanceEvt = (e: Event) => {
      const next = (e as CustomEvent<AppearanceSettings>).detail
      if (next) setAppearance(next)
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'eqplus.uiZoom.v1' && e.newValue) {
        const val = Number(e.newValue)
        if (Number.isFinite(val)) setZoom(val)
      }
    }
    window.addEventListener('eqplus-zoom-changed', onZoomEvt)
    window.addEventListener(APPEARANCE_EVENT, onAppearanceEvt)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('eqplus-zoom-changed', onZoomEvt)
      window.removeEventListener(APPEARANCE_EVENT, onAppearanceEvt)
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

  const updateAppearance = (patch: Partial<AppearanceSettings>) => {
    const next = { ...appearance, ...patch }
    setAppearance(next)
    saveAppearance(next)
  }

  const handleClose = () => {
    if (standalone && isTauriRuntime()) {
      void getCurrentWindow().hide()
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
          <span className="text-[10pt] font-semibold text-fg">{t('Настройки EQPlus', 'EQPlus Settings')}</span>
        </div>

        <button
          type="button"
          aria-label={t('Закрыть настройки', 'Close settings')}
          onClick={handleClose}
          className="flex h-full w-11 items-center justify-center text-muted transition-colors hover:bg-hot hover:text-fg"
        >
          <svg className="size-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </div>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-56 shrink-0 flex-col gap-1 overflow-y-auto border-r border-line bg-panel p-2.5">
          {SETTINGS_TABS.map(({ id, label, labelEn, icon: Icon }) => {
            const active = tab === id
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={cn(
                  'relative flex h-9 items-center gap-2.5 rounded-md px-3 text-left text-[10pt] font-semibold transition-colors',
                  active
                    ? 'bg-accent/14 text-fg'
                    : 'text-muted hover:bg-raised/70 hover:text-fg',
                )}
              >
                {active && (
                  <span
                    className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-accent shadow-[0_0_8px_var(--color-accent)]"
                    aria-hidden="true"
                  />
                )}
                <Icon className={cn('size-4 shrink-0', active && 'text-accent')} aria-hidden="true" />
                <span className="truncate">{t(label, labelEn)}</span>
              </button>
            )
          })}
        </aside>

        <div className="min-w-0 flex-1 overflow-y-auto bg-base">
          {tab === 'display' && (
            <div className="flex flex-col gap-5 p-6 text-[10pt] font-semibold">
              <header className="flex flex-col gap-0.5">
                <span className="text-xs font-normal text-muted">{t('Настройки › Экран и ввод', 'Settings › Display & Input')}</span>
                <h1 className="text-2xl font-semibold tracking-tight text-fg">{t('Экран и ввод', 'Display & Input')}</h1>
              </header>

              <section className="flex flex-col gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">{t('Язык интерфейса', 'Language')}</h2>
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-line bg-panel p-4">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[10pt] font-semibold leading-tight text-fg">
                      {t('Язык программы', 'Interface language')}
                    </span>
                    <span className="text-xs font-normal text-fg/65">
                      {t('Переключается мгновенно во всех окнах без перезапуска', 'Switches instantly across all windows without restarting')}
                    </span>
                  </div>
                  <div className="inline-flex rounded-md border border-line bg-base p-0.5">
                    <button
                      type="button"
                      onClick={() => setLang('ru')}
                      className={cn(
                        'rounded px-3 py-1 text-xs font-semibold transition-colors',
                        lang === 'ru' ? 'bg-accent text-base' : 'text-muted hover:text-fg',
                      )}
                    >
                      Русский
                    </button>
                    <button
                      type="button"
                      onClick={() => setLang('en')}
                      className={cn(
                        'rounded px-3 py-1 text-xs font-semibold transition-colors',
                        lang === 'en' ? 'bg-accent text-base' : 'text-muted hover:text-fg',
                      )}
                    >
                      English
                    </button>
                  </div>
                </div>
              </section>

              <section className="flex flex-col gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">{t('Масштаб', 'Scale')}</h2>
                <div className="flex flex-col gap-3 rounded-lg border border-line bg-panel p-4">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10pt] font-semibold leading-tight text-fg">
                        {t('Масштаб интерфейса:', 'UI Scale:')} <span className="text-accent">{Math.round(zoom * 100)}%</span>
                      </span>
                      <span className="text-xs font-normal text-fg/65">
                        {t('Регулируется также через Ctrl + колесо мыши (85%–125%) и сбрасывается по Ctrl + 0', 'Also adjustable with Ctrl + mouse wheel (85%–125%) and reset via Ctrl + 0')}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateZoom(zoom - 0.05)}
                        className="rounded border border-line bg-raised px-3 py-1 text-[10pt] text-fg transition-colors hover:border-accent/50"
                      >
                        −
                      </button>
                      <button
                        type="button"
                        onClick={() => updateZoom(1)}
                        title="Сбросить масштаб на 100%"
                        className="min-w-14 rounded border border-line bg-raised px-3 py-1 text-[10pt] tabular-nums text-fg transition-colors hover:border-accent/50"
                      >
                        {Math.round(zoom * 100)}%
                      </button>
                      <button
                        type="button"
                        onClick={() => updateZoom(zoom + 0.05)}
                        className="rounded border border-line bg-raised px-3 py-1 text-[10pt] text-fg transition-colors hover:border-accent/50"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                    <span className="text-xs font-normal text-muted">Быстрый выбор:</span>
                    {ZOOM_PRESETS.map((preset) => {
                      const isCurrent = Math.round(zoom * 100) === Math.round(preset * 100)
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => updateZoom(preset)}
                          className={cn(
                            'rounded border px-2.5 py-1 text-xs tabular-nums transition-colors',
                            isCurrent
                              ? 'border-accent bg-accent/20 text-accent-soft'
                              : 'border-line bg-raised text-fg/80 hover:border-accent/50 hover:text-fg',
                          )}
                        >
                          {Math.round(preset * 100)}%
                        </button>
                      )
                    })}
                  </div>
                </div>
              </section>

              <section className="flex flex-col gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">Параметры отображения</h2>
                <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10pt] font-semibold leading-tight text-fg">Точечная текстура фона</span>
                      <span className="text-xs font-normal text-fg/65">
                        Лёгкая студийная микросетка на фоне основного окна
                      </span>
                    </div>
                    <Switch
                      checked={appearance.showDotGrid}
                      onChange={(v) => updateAppearance({ showDotGrid: v })}
                      label="Точечная текстура фона"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10pt] font-semibold leading-tight text-fg">Плавные анимации интерфейса</span>
                      <span className="text-xs font-normal text-fg/65">
                        Отключите для мгновенного отклика и снижения нагрузки на GPU
                      </span>
                    </div>
                    <Switch
                      checked={appearance.animations}
                      onChange={(v) => updateAppearance({ animations: v })}
                      label="Плавные анимации интерфейса"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10pt] font-semibold leading-tight text-fg">Подсказка сброса масштаба (Ctrl + 0)</span>
                      <span className="text-xs font-normal text-fg/65">
                        Показывать плашку над статус-панелью слева, когда масштаб отличается от 100%
                      </span>
                    </div>
                    <Switch
                      checked={appearance.showZoomHint}
                      onChange={(v) => updateAppearance({ showZoomHint: v })}
                      label="Подсказка сброса масштаба"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10pt] font-semibold leading-tight text-fg">Компактный размер шрифта</span>
                      <span className="text-xs font-normal text-fg/65">
                        Уменьшает базовый кегль текста для небольших экранов
                      </span>
                    </div>
                    <Switch
                      checked={appearance.compactMode}
                      onChange={(v) => updateAppearance({ compactMode: v })}
                      label="Компактный размер шрифта"
                    />
                  </div>
                </div>
              </section>
            </div>
          )}

          {tab === 'theme' && (
            <div className="flex flex-col gap-5 p-6 text-[10pt] font-semibold">
              <header className="flex items-center justify-between gap-4">
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs font-normal text-muted">{t('Настройки › Темы и цвета', 'Settings › Themes & Colors')}</span>
                  <h1 className="text-2xl font-semibold tracking-tight text-fg">{t('Темы и цвета', 'Themes & Colors')}</h1>
                </div>
                <button
                  type="button"
                  onClick={() => updateAppearance({ surface: DEFAULT_APPEARANCE.surface, accent: DEFAULT_APPEARANCE.accent })}
                  className="inline-flex items-center gap-1.5 rounded border border-line bg-raised px-3 py-1.5 text-xs text-fg transition-colors hover:border-accent/50"
                >
                  <RotateCcw className="size-3.5 text-accent" aria-hidden="true" />
                  Сбросить цвета
                </button>
              </header>

              <section className="flex flex-col gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">Тема поверхности</h2>
                <div className="grid grid-cols-2 gap-3">
                  {SURFACE_THEMES.map((theme) => {
                    const selected = appearance.surface === theme.id
                    return (
                      <button
                        key={theme.id}
                        type="button"
                        onClick={() => updateAppearance({ surface: theme.id })}
                        className={cn(
                          'flex flex-col gap-2.5 rounded-lg border p-3.5 text-left transition-all',
                          selected
                            ? 'border-accent bg-accent/10 shadow-[0_0_16px_-6px_var(--color-accent)]'
                            : 'border-line bg-panel hover:border-accent/45',
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10pt] font-semibold text-fg">{theme.name}</span>
                          {selected && <Check className="size-4 text-accent" aria-hidden="true" />}
                        </div>
                        <div
                          aria-hidden="true"
                          className="flex h-24 w-full overflow-hidden rounded-md border"
                          style={{ backgroundColor: theme.vars.base, borderColor: theme.vars.line }}
                        >
                          {/* Мини-сайдбар */}
                          <div
                            className="flex w-[26%] shrink-0 flex-col justify-between border-r p-1.5"
                            style={{ backgroundColor: theme.vars.panel, borderColor: theme.vars.line }}
                          >
                            <div className="flex flex-col gap-1">
                              <div className="mb-0.5 flex items-center gap-1 px-0.5">
                                <span className="size-1.5 rounded-full bg-accent" />
                                <span className="h-1.5 w-7 rounded-full" style={{ backgroundColor: theme.vars.fg, opacity: 0.75 }} />
                              </div>
                              <div
                                className="flex items-center gap-1 rounded-[3px] px-1 py-0.5"
                                style={{ backgroundColor: theme.vars.raised }}
                              >
                                <span className="h-2 w-0.5 rounded-full bg-accent" />
                                <span className="h-1 flex-1 rounded-full" style={{ backgroundColor: theme.vars.fg, opacity: 0.85 }} />
                              </div>
                              <div className="flex items-center gap-1 px-1 py-0.5">
                                <span className="h-1 w-4/5 rounded-full" style={{ backgroundColor: theme.vars.muted, opacity: 0.55 }} />
                              </div>
                              <div className="flex items-center gap-1 px-1 py-0.5">
                                <span className="h-1 w-3/5 rounded-full" style={{ backgroundColor: theme.vars.muted, opacity: 0.4 }} />
                              </div>
                            </div>
                            <div
                              className="flex items-center justify-between rounded-[3px] border px-1 py-0.5"
                              style={{ backgroundColor: theme.vars.base, borderColor: theme.vars.line }}
                            >
                              <span className="size-1 rounded-full bg-accent" />
                              <span className="h-1 w-5 rounded-full" style={{ backgroundColor: theme.vars.muted, opacity: 0.5 }} />
                            </div>
                          </div>

                          {/* Мини-область эквалайзера */}
                          <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-1.5">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="h-1.5 w-10 rounded-full" style={{ backgroundColor: theme.vars.fg, opacity: 0.7 }} />
                              <div className="flex items-center gap-1">
                                <span className="h-2.5 w-5 rounded-[2px]" style={{ backgroundColor: theme.vars.raised }} />
                                <span className="h-2.5 w-6 rounded-[2px] bg-accent" />
                              </div>
                            </div>

                            {/* Мини-график АЧХ */}
                            <div
                              className="flex h-7 items-center rounded-[3px] border px-1.5"
                              style={{ backgroundColor: theme.vars.panel, borderColor: theme.vars.line }}
                            >
                              <svg viewBox="0 0 120 20" className="h-full w-full overflow-visible">
                                <path
                                  d="M0 12 C18 12, 24 4, 42 5 C60 6, 72 15, 90 14 C104 13, 110 7, 120 8"
                                  fill="none"
                                  stroke="var(--color-accent)"
                                  strokeWidth="1.6"
                                  strokeLinecap="round"
                                />
                              </svg>
                            </div>

                            {/* Мини-ползунки EQ */}
                            <div
                              className="flex flex-1 items-center justify-between gap-1 rounded-[3px] border px-2 py-1"
                              style={{ backgroundColor: theme.vars.panel, borderColor: theme.vars.line }}
                            >
                              {[35, 65, 50, 25, 60, 40].map((pos, idx) => (
                                <div key={idx} className="relative flex h-full w-1.5 items-center justify-center">
                                  <div
                                    className="h-full w-0.5 rounded-full"
                                    style={{ backgroundColor: theme.vars.raised }}
                                  />
                                  <span
                                    className="absolute h-1 w-2 rounded-[1px] bg-accent"
                                    style={{ top: `${pos}%` }}
                                  />
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                        <span className="text-xs font-normal leading-snug text-fg/65">{theme.description}</span>
                      </button>
                    )
                  })}
                </div>
              </section>

              <section className="flex flex-col gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">Акцентный цвет</h2>
                <div className="grid grid-cols-3 gap-2.5 rounded-lg border border-line bg-panel p-4">
                  {ACCENT_COLORS.map((color) => {
                    const selected = appearance.accent === color.id
                    return (
                      <button
                        key={color.id}
                        type="button"
                        onClick={() => updateAppearance({ accent: color.id })}
                        className={cn(
                          'flex items-center gap-2.5 rounded-md border px-3 py-2.5 text-left transition-colors',
                          selected
                            ? 'border-accent bg-raised text-fg'
                            : 'border-line bg-base/60 text-fg/80 hover:border-accent/40 hover:text-fg',
                        )}
                      >
                        <span
                          className="size-4 shrink-0 rounded-full ring-2 ring-white/15"
                          style={{ backgroundColor: color.accent, boxShadow: `0 0 10px ${color.accent}66` }}
                          aria-hidden="true"
                        />
                        <span className="truncate text-xs font-semibold">{color.name}</span>
                        {selected && <Check className="ml-auto size-3.5 shrink-0 text-accent" aria-hidden="true" />}
                      </button>
                    )
                  })}
                </div>
              </section>
            </div>
          )}

          {tab === 'audio' && (
            <div className="flex flex-col gap-5 p-6 text-[10pt] font-semibold">
              <header className="flex flex-col gap-0.5">
                <span className="text-xs font-normal text-muted">{t('Настройки › Аудио и защита', 'Settings › Audio & Protection')}</span>
                <h1 className="text-2xl font-semibold tracking-tight text-fg">{t('Аудио и защита', 'Audio & Protection')}</h1>
              </header>

              <section className="flex flex-col gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">{t('Обработка и защита слуха', 'Processing & Hearing Protection')}</h2>
                <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
                  {AUDIO_TOGGLES.map((item) => (
                    <div key={item.key} className="flex items-center justify-between gap-4 px-4 py-3">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[10pt] font-semibold leading-tight text-fg">{t(item.label, item.labelEn)}</span>
                        <span className="text-xs font-normal leading-tight text-fg/65">{t(item.detail, item.detailEn)}</span>
                      </div>
                      <Switch
                        checked={Boolean(prefs[item.key])}
                        onChange={(v) => eq.setPreferences({ ...prefs, [item.key]: v })}
                        label={t(item.label, item.labelEn)}
                      />
                    </div>
                  ))}
                </div>
              </section>

              <section className="flex flex-col gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">Аудиодвижок (системный формат Windows)</h2>
                <div className="flex flex-col gap-3 rounded-lg border border-line bg-panel p-4">
                  <div className="grid grid-cols-2 gap-x-6 gap-y-2.5 text-[10pt] leading-tight">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-xs font-normal text-fg/60">Устройство вывода</span>
                      <span className="truncate font-semibold text-fg" title={maskDeviceName(eq.device.name, eq.device.kind, streamerActive && streamer.hideDeviceNames)}>
                        {maskDeviceName(eq.device.name, eq.device.kind, streamerActive && streamer.hideDeviceNames)}
                      </span>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <span className="text-xs font-normal text-fg/60">Режим обработки</span>
                      <span className="truncate font-semibold text-accent">{eq.telemetry.engineMode}</span>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <span className="text-xs font-normal text-fg/60">Формат Windows</span>
                      <span className="font-semibold text-fg">{eq.device.format}</span>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <span className="text-xs font-normal text-fg/60">Задержка тракта</span>
                      <span className="font-semibold text-accent">
                        {eq.telemetry.latencyMs.toFixed(1)} мс (ЦП {eq.telemetry.cpuPercent.toFixed(1)}%)
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                    <span className="text-xs font-normal leading-tight text-fg/65">
                      Частота и разрядность задаются в параметрах Windows или ПО звуковой карты
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleTestSound()}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs transition-colors',
                          testingSound
                            ? 'border-accent bg-accent/20 text-accent-soft'
                            : 'border-line bg-raised text-fg hover:border-accent/50',
                        )}
                      >
                        <Play className="size-3.5" aria-hidden="true" />
                        {testingSound ? 'Остановить тест' : 'Проверить звук'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void openPath('ms-settings:sound')}
                        className="inline-flex items-center gap-1.5 rounded border border-line bg-raised px-3 py-1.5 text-xs text-fg transition-colors hover:border-accent/50 hover:text-accent-soft"
                      >
                        <ExternalLink className="size-3.5 text-accent" aria-hidden="true" />
                        Параметры звука Windows
                      </button>
                    </div>
                  </div>
                </div>
              </section>
            </div>
          )}

          {tab === 'streamer' && (
            <div className="flex flex-col gap-5 p-6 text-[10pt] font-semibold">
              <header className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs font-normal text-muted">{t('Настройки › Режим стримера', 'Settings › Streamer Mode')}</span>
                  <div className="flex items-center gap-2.5">
                    <h1 className="text-2xl font-semibold tracking-tight text-fg">{t('Режим стримера', 'Streamer Mode')}</h1>
                    <span
                      className={cn(
                        'rounded border px-2 py-0.5 text-[11px] font-semibold uppercase',
                        streamerActive
                          ? 'border-accent/60 bg-accent/20 text-accent-soft'
                          : 'border-line bg-raised text-muted',
                      )}
                    >
                      {streamer.enabled
                        ? 'Активен'
                        : streamer.autoDetectObs && streamer.detectedApp
                          ? `Авто: ${streamer.detectedApp}`
                          : 'Выключен'}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      updateStreamer({
                        autoDetectObs: DEFAULT_STREAMER_SETTINGS.autoDetectObs,
                        muteNotifications: DEFAULT_STREAMER_SETTINGS.muteNotifications,
                        muteDiscord: DEFAULT_STREAMER_SETTINGS.muteDiscord,
                        muteBrowsers: DEFAULT_STREAMER_SETTINGS.muteBrowsers,
                        maskPaths: DEFAULT_STREAMER_SETTINGS.maskPaths,
                        hideAppNames: DEFAULT_STREAMER_SETTINGS.hideAppNames,
                        hideDeviceNames: DEFAULT_STREAMER_SETTINGS.hideDeviceNames,
                        autoEarProtection: DEFAULT_STREAMER_SETTINGS.autoEarProtection,
                        autoMicNoiseGate: DEFAULT_STREAMER_SETTINGS.autoMicNoiseGate,
                        showStatusBanner: DEFAULT_STREAMER_SETTINGS.showStatusBanner,
                      })
                    }
                    title="Вернуть рекомендуемые стандартные настройки Режима стримера"
                    className="inline-flex items-center gap-1.5 rounded border border-accent/40 bg-raised px-2.5 py-1.5 text-xs text-accent-soft transition-colors hover:border-accent hover:text-fg"
                  >
                    <RotateCcw className="size-3.5" aria-hidden="true" />
                    По умолчанию
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateStreamer({
                        autoDetectObs: true,
                        muteNotifications: true,
                        muteDiscord: true,
                        muteBrowsers: true,
                        maskPaths: true,
                        hideAppNames: true,
                        hideDeviceNames: true,
                        autoEarProtection: true,
                        autoMicNoiseGate: true,
                        showStatusBanner: true,
                      })
                    }
                    className="rounded border border-line bg-raised px-2.5 py-1.5 text-xs text-fg/85 transition-colors hover:border-accent/50 hover:text-fg"
                  >
                    Включить всё
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateStreamer({
                        autoDetectObs: false,
                        muteNotifications: false,
                        muteDiscord: false,
                        muteBrowsers: false,
                        maskPaths: false,
                        hideAppNames: false,
                        hideDeviceNames: false,
                        autoEarProtection: false,
                        autoMicNoiseGate: false,
                        showStatusBanner: false,
                      })
                    }
                    className="rounded border border-line bg-raised px-2.5 py-1.5 text-xs text-muted transition-colors hover:border-hot/50 hover:text-hot"
                  >
                    Отключить всё
                  </button>
                </div>
              </header>

              {/* Главный переключатель и Panic Mute */}
              <div className="flex flex-col divide-y divide-line rounded-lg border border-accent/40 bg-panel">
                <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[10pt] font-semibold leading-tight text-fg">Включить «Режим стримера»</span>
                    <span className="text-xs font-normal text-fg/65">
                      Активирует все выбранные ниже правила приватности, мута уведомлений и защиты эфира (Ctrl + Shift + S)
                    </span>
                  </div>
                  <Switch
                    checked={streamer.enabled}
                    onChange={(v) => updateStreamer({ enabled: v })}
                    label="Включить Режим стримера"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[10pt] font-semibold leading-tight text-fg">Экстренный мут микрофона (Panic Mute)</span>
                    <span className="text-xs font-normal text-fg/65">
                      Мгновенно отключает системный микрофон Windows для OBS, Discord и игр (Ctrl + Shift + M)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !streamer.micMuted
                      updateStreamer({ micMuted: next })
                      void pushMicMute(next)
                    }}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-semibold transition-colors',
                      streamer.micMuted
                        ? 'border-hot/70 bg-hot/20 text-hot'
                        : 'border-line bg-raised text-fg hover:border-accent/50',
                    )}
                  >
                    {streamer.micMuted ? (
                      <>
                        <MicOff className="size-3.5" aria-hidden="true" />
                        Микрофон заглушён
                      </>
                    ) : (
                      <>
                        <Mic className="size-3.5 text-accent" aria-hidden="true" />
                        Заглушить микрофон
                      </>
                    )}
                  </button>
                </div>
              </div>

              <section className="flex flex-col gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">Автоматизация и индикация</h2>
                <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10pt] font-semibold leading-tight text-fg">Авто-детект стрим-софта</span>
                      <span className="text-xs font-normal text-fg/65">
                        Автоматически включать Режим стримера при запуске OBS Studio, Streamlabs, Twitch Studio или XSplit
                      </span>
                    </div>
                    <Switch
                      checked={streamer.autoDetectObs}
                      onChange={(v) => updateStreamer({ autoDetectObs: v })}
                      label="Авто-детект стрим-софта"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10pt] font-semibold leading-tight text-fg">Показывать индикатор «Режим стримера»</span>
                      <span className="text-xs font-normal text-fg/65">
                        Отображать статусную плашку режима стримера и кнопку быстрого выключения в сайдбаре
                      </span>
                    </div>
                    <Switch
                      checked={streamer.showStatusBanner}
                      onChange={(v) => updateStreamer({ showStatusBanner: v })}
                      label="Показывать индикатор Режим стримера"
                    />
                  </div>
                </div>
              </section>

              <section className="flex flex-col gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">Приватность (Anti-Dox)</h2>
                <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10pt] font-semibold leading-tight text-fg">Маскировать имя пользователя в путях Windows</span>
                      <span className="text-xs font-normal text-fg/65">
                        Заменяет C:\Users\Имя\... на C:\Users\***\... в разделах «О программе» и «Данные и кэш»
                      </span>
                    </div>
                    <Switch
                      checked={streamer.maskPaths}
                      onChange={(v) => updateStreamer({ maskPaths: v })}
                      label="Маскировать имя пользователя в путях Windows"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10pt] font-semibold leading-tight text-fg">Скрывать названия приложений в микшере</span>
                      <span className="text-xs font-normal text-fg/65">
                        Заменяет названия программ в микшере и трее на общие («Браузер», «Мессенджер», «Приложение»)
                      </span>
                    </div>
                    <Switch
                      checked={streamer.hideAppNames}
                      onChange={(v) => updateStreamer({ hideAppNames: v })}
                      label="Скрывать названия приложений в микшере"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10pt] font-semibold leading-tight text-fg">Скрывать модели аудиоустройств</span>
                      <span className="text-xs font-normal text-fg/65">
                        Показывает нейтральные подписи («Наушники», «Динамики», «Микрофон») вместо названий оборудования
                      </span>
                    </div>
                    <Switch
                      checked={streamer.hideDeviceNames}
                      onChange={(v) => updateStreamer({ hideDeviceNames: v })}
                      label="Скрывать модели аудиоустройств"
                    />
                  </div>
                </div>
              </section>

              <section className="flex flex-col gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">Умный мут уведомлений и звука</h2>
                <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10pt] font-semibold leading-tight text-fg">Глушить системные звуки и мессенджеры</span>
                      <span className="text-xs font-normal text-fg/65">
                        Автоматически мутит Системные звуки, Telegram, AyuGram, WhatsApp, Viber, Teams, Slack (и возвращает обратно при выходе)
                      </span>
                    </div>
                    <Switch
                      checked={streamer.muteNotifications}
                      onChange={(v) => updateStreamer({ muteNotifications: v })}
                      label="Глушить системные звуки и мессенджеры"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10pt] font-semibold leading-tight text-fg">Также глушить Discord</span>
                      <span className="text-xs font-normal text-fg/65">
                        Вынесено отдельно: оставьте выключенным, если сидите в голосовом канале на стриме
                      </span>
                    </div>
                    <Switch
                      checked={streamer.muteDiscord}
                      onChange={(v) => updateStreamer({ muteDiscord: v })}
                      label="Также глушить Discord"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10pt] font-semibold leading-tight text-fg">Также глушить браузеры</span>
                      <span className="text-xs font-normal text-fg/65">
                        Глушит Firefox, Chrome, Edge, Opera и Яндекс, чтобы случайная вкладка не улетела на стрим
                      </span>
                    </div>
                    <Switch
                      checked={streamer.muteBrowsers}
                      onChange={(v) => updateStreamer({ muteBrowsers: v })}
                      label="Также глушить браузеры"
                    />
                  </div>
                </div>
              </section>

              <section className="flex flex-col gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">Звук и защита эфира</h2>
                <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10pt] font-semibold leading-tight text-fg">Авто-включать «Защиту ушей» и лимитер</span>
                      <span className="text-xs font-normal text-fg/65">
                        Сглаживает скримеры, резкие донаты и громкие звуки в играх, чтобы не рвать уши зрителям
                      </span>
                    </div>
                    <Switch
                      checked={streamer.autoEarProtection}
                      onChange={(v) => updateStreamer({ autoEarProtection: v })}
                      label="Авто-включать Защиту ушей и лимитер"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10pt] font-semibold leading-tight text-fg">Авто-включать шумоподавление микрофона</span>
                      <span className="text-xs font-normal text-fg/65">
                        Включает шумодав микрофона во время стрима, чтобы убрать шум кулера и клавиатуры
                      </span>
                    </div>
                    <Switch
                      checked={streamer.autoMicNoiseGate}
                      onChange={(v) => updateStreamer({ autoMicNoiseGate: v })}
                      label="Авто-включать шумоподавление микрофона"
                    />
                  </div>
                </div>
              </section>
            </div>
          )}

          {tab === 'keyboard' && (
            <div className="flex flex-col gap-5 p-6 text-[10pt] font-semibold">
              <header className="flex flex-col gap-0.5">
                <span className="text-xs font-normal text-muted">{t('Настройки › Клавиатура и ввод', 'Settings › Shortcuts')}</span>
                <h1 className="text-2xl font-semibold tracking-tight text-fg">{t('Клавиатура и ввод', 'Shortcuts')}</h1>
              </header>

              <div className="flex flex-col gap-5">
                {HOTKEY_GROUPS.map((group) => (
                  <section key={group.title} className="flex flex-col gap-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">{group.title}</h2>
                    <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
                      {group.items.map((item) => (
                        <div key={item.action} className="flex items-center justify-between gap-4 px-4 py-2.5">
                          <span className="text-[10pt] font-normal leading-tight text-fg/85">{item.action}</span>
                          <div className="flex shrink-0 items-center gap-1">
                            {item.keys.map((k, idx) => (
                              <span key={k} className="flex items-center gap-1">
                                {idx > 0 && <span className="text-muted">+</span>}
                                <kbd className="rounded border border-accent/35 border-b-2 bg-raised px-2 py-0.5 text-xs font-semibold text-accent-soft">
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

          {tab === 'system' && (
            <div className="flex flex-col gap-5 p-6 text-[10pt] font-semibold">
              <header className="flex flex-col gap-0.5">
                <span className="text-xs font-normal text-muted">{t('Настройки › Система и запуск', 'Settings › System & Startup')}</span>
                <h1 className="text-2xl font-semibold tracking-tight text-fg">{t('Система и запуск', 'System & Startup')}</h1>
              </header>

              <section className="flex flex-col gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">{t('Поведение приложения', 'Application Behavior')}</h2>
                <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
                  {SYSTEM_TOGGLES.map((item) => (
                    <div key={item.key} className="flex items-center justify-between gap-4 px-4 py-3">
                      <div className="flex flex-col gap-0.5">
                        <div className="flex items-center gap-2">
                          <span className="text-[10pt] font-semibold leading-tight text-fg">{t(item.label, item.labelEn)}</span>
                          {item.key === 'tray' && (
                            <span className="group relative inline-flex align-middle">
                              <button
                                type="button"
                                aria-label="Подробнее о сворачивании в трей"
                                className="inline-flex size-5 items-center justify-center rounded-full border border-accent/50 bg-accent/10 text-[11px] font-bold leading-none text-accent transition-colors hover:border-accent hover:bg-accent/20"
                              >
                                <span aria-hidden="true">?</span>
                              </button>
                              <div className="pointer-events-none absolute top-full left-0 z-50 mt-2 w-96 rounded-md border border-accent/45 bg-[#12121a] p-3.5 text-left text-[13px] font-normal leading-relaxed text-fg/95 opacity-0 shadow-[0_12px_30px_-8px_rgba(0,0,0,0.95),0_0_18px_-8px_rgba(169,155,255,0.45)] transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
                                <p className="mb-1.5 text-[13px] font-bold text-accent">Совет: не стоит отключать</p>
                                <p className="text-fg/80">
                                  Если отключить эту опцию, крестик «×» полностью закроет программу: пропадёт{' '}
                                  <span className="font-semibold text-white">мини-микшер в трее</span>, остановятся{' '}
                                  <span className="font-semibold text-white">обработка микрофона</span>,{' '}
                                  <span className="font-semibold text-white">авто-детект OBS</span> и горячие клавиши.
                                </p>
                                <p className="mt-1.5 text-fg/80">
                                  <span className="font-semibold text-white">Басы и эквалайзер</span> через системный APO продолжат работать на последних настройках, но в свёрнутом виде программа почти не грузит ПК.
                                </p>
                              </div>
                            </span>
                          )}
                        </div>
                        <span className="text-xs font-normal leading-tight text-fg/65">{t(item.detail, item.detailEn)}</span>
                      </div>
                      <Switch
                        checked={Boolean(prefs[item.key])}
                        onChange={(v) => eq.setPreferences({ ...prefs, [item.key]: v })}
                        label={t(item.label, item.labelEn)}
                      />
                    </div>
                  ))}
                </div>
              </section>

              <section className="flex flex-col gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">Сброс параметров</h2>
                <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
                  <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10pt] font-semibold leading-tight text-fg">Сбросить эквалайзер и усиление</span>
                      <span className="text-xs font-normal leading-tight text-fg/65">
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
                      className="inline-flex items-center gap-1.5 rounded border border-line bg-raised px-3 py-1.5 text-xs text-fg transition-colors hover:border-accent/50"
                    >
                      <RotateCcw className="size-3.5 text-accent" aria-hidden="true" />
                      Сбросить EQ
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[10pt] font-semibold leading-tight text-fg">Сбросить все настройки по умолчанию</span>
                      <span className="text-xs font-normal leading-tight text-fg/65">
                        Восстановить стандартную тему, масштаб 100%, трей и защитный лимитер
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        eq.setPreferences({
                          startup: false,
                          tray: true,
                          trayMixer: true,
                          autoSwitchDevice: true,
                          limiter: true,
                          earProtection: false,
                          perDevice: true,
                          sampleRate: 48000,
                          bufferSize: 256,
                        })
                        updateZoom(1)
                        setAppearance(DEFAULT_APPEARANCE)
                        saveAppearance(DEFAULT_APPEARANCE)
                        saveStreamerSettings(DEFAULT_STREAMER_SETTINGS)
                        setAdvNote('Все настройки приложения возвращены к значениям по умолчанию')
                      }}
                      className="inline-flex items-center gap-1.5 rounded border border-line bg-raised px-3 py-1.5 text-xs text-fg transition-colors hover:border-hot/60 hover:text-hot"
                    >
                      <RotateCcw className="size-3.5" aria-hidden="true" />
                      По умолчанию
                    </button>
                  </div>
                </div>
                {advNote && <p className="text-xs text-accent-soft">{advNote}</p>}
              </section>
            </div>
          )}

          {tab === 'storage' && (
            <div className="flex flex-col gap-5 p-6 text-[10pt] font-semibold">
              <header className="flex flex-col gap-0.5">
                <span className="text-xs font-normal text-muted">{t('Настройки › Данные и кэш', 'Settings › Data & Cache')}</span>
                <h1 className="text-2xl font-semibold tracking-tight text-fg">{t('Данные и кэш', 'Data & Cache')}</h1>
              </header>

              <div className="flex flex-col gap-4">
                <div className="flex items-center justify-between rounded-lg border border-line bg-panel px-4 py-3 text-[10pt]">
                  <span className="text-fg/85">
                    Всего занято на диске:{' '}
                    <strong className="font-mono text-fg">
                      {storage ? formatBytes(storage.totalBytes) : 'подсчёт...'}
                    </strong>
                  </span>
                  {statusNote && <span className="text-xs text-accent-soft">{statusNote}</span>}
                </div>

                <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-panel">
                  {(storage?.entries ?? []).map((entry) => (
                    <div key={entry.id} className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5 leading-tight">
                        <div className="flex items-center gap-3">
                          <span className="text-[10pt] font-semibold text-fg">{entry.label}</span>
                          <span className="font-mono text-xs text-accent-soft">
                            {entry.exists ? formatBytes(entry.sizeBytes) : '0 Б'}
                          </span>
                        </div>
                        <span className="text-xs font-normal text-fg/65">{entry.description}</span>
                        <span className="truncate font-mono text-[11px] font-normal text-fg/50">
                          {maskUserPath(entry.path, streamerActive && streamer.maskPaths)}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void openPath(entry.path)}
                          className="inline-flex items-center gap-1.5 rounded border border-line bg-raised px-3 py-1.5 text-xs text-fg transition-colors hover:border-accent/40 hover:text-accent-soft"
                        >
                          <FolderOpen className="size-3.5" aria-hidden="true" />
                          Открыть
                        </button>
                        {entry.clearable && (
                          <button
                            type="button"
                            disabled={clearingId === entry.id || !entry.exists}
                            onClick={() => void handleClear(entry.id as 'logs' | 'cache' | 'temp')}
                            className="inline-flex items-center gap-1.5 rounded border border-line bg-raised px-3 py-1.5 text-xs text-fg transition-colors hover:border-hot/60 hover:text-hot disabled:opacity-45"
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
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
