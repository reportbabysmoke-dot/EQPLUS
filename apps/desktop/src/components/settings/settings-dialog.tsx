import { useCallback, useEffect, useRef, useState } from 'react'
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
import { clearAppCache, fetchStorageInfo, openPath, type StorageInfo } from '../../services/tauri'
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

const MIN_WIDTH = 620
const MIN_HEIGHT = 440

type BoxRect = { x: number; y: number; w: number; h: number }
type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

function getInitialRect(): BoxRect {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800
  const w = Math.max(MIN_WIDTH, Math.min(vw - 80, 980))
  const h = Math.max(MIN_HEIGHT, Math.min(vh - 96, 720))
  return {
    x: Math.max(16, Math.round((vw - w) / 2)),
    y: Math.max(40, Math.round((vh - h) / 2)),
    w,
    h,
  }
}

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
  onClose: () => void
  eq: Equalizer
}

export function SettingsDialog({ open, onClose, eq }: SettingsDialogProps) {
  const [tab, setTab] = useState<SettingsTabId>('general')
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [storage, setStorage] = useState<StorageInfo | null>(null)
  const [clearingId, setClearingId] = useState<string | null>(null)
  const [statusNote, setStatusNote] = useState<string | null>(null)
  const [maximized, setMaximized] = useState(false)
  const [rect, setRect] = useState<BoxRect>(getInitialRect)
  const interactionRef = useRef<{
    kind: 'drag' | ResizeEdge
    startX: number
    startY: number
    startRect: BoxRect
  } | null>(null)

  const refreshStorage = useCallback(() => {
    void fetchStorageInfo().then((data) => {
      if (data) setStorage(data)
    })
  }, [])

  useEffect(() => {
    if (!open) return
    setRect(getInitialRect())
    setMaximized(false)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  useEffect(() => {
    if (open && tab === 'storage') {
      refreshStorage()
    }
  }, [open, tab, refreshStorage])

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const active = interactionRef.current
      if (!active) return

      const vw = window.innerWidth
      const vh = window.innerHeight
      const dx = e.clientX - active.startX
      const dy = e.clientY - active.startY
      const s = active.startRect

      if (active.kind === 'drag') {
        const nextX = Math.max(0, Math.min(vw - s.w, s.x + dx))
        const nextY = Math.max(32, Math.min(vh - s.h, s.y + dy))
        setRect({ ...s, x: nextX, y: nextY })
        return
      }

      let { x, y, w, h } = s
      const edge = active.kind

      if (edge.includes('e')) {
        w = Math.max(MIN_WIDTH, Math.min(vw - x, s.w + dx))
      }
      if (edge.includes('s')) {
        h = Math.max(MIN_HEIGHT, Math.min(vh - y, s.h + dy))
      }
      if (edge.includes('w')) {
        const maxDx = s.w - MIN_WIDTH
        const clampedDx = Math.max(-s.x, Math.min(maxDx, dx))
        x = s.x + clampedDx
        w = s.w - clampedDx
      }
      if (edge.includes('n')) {
        const maxDy = s.h - MIN_HEIGHT
        const clampedDy = Math.max(32 - s.y, Math.min(maxDy, dy))
        y = s.y + clampedDy
        h = s.h - clampedDy
      }

      setRect({ x, y, w, h })
    }

    const onPointerUp = () => {
      interactionRef.current = null
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
    }
  }, [])

  if (!open) return null

  const prefs = eq.preferences
  const toggleGroup = (id: string) => setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }))

  const startInteraction = (kind: 'drag' | ResizeEdge, e: React.PointerEvent) => {
    if (maximized) return
    e.preventDefault()
    interactionRef.current = {
      kind,
      startX: e.clientX,
      startY: e.clientY,
      startRect: rect,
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Настройки EQPlus"
      className="fixed inset-0 z-40 bg-black/55 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        style={
          maximized
            ? { left: 16, top: 44, width: 'calc(100vw - 32px)', height: 'calc(100vh - 60px)' }
            : { left: rect.x, top: rect.y, width: rect.w, height: rect.h }
        }
        className="fixed flex flex-col overflow-hidden rounded-lg border border-line bg-base text-[15px] shadow-[0_24px_64px_-12px_rgba(0,0,0,0.95)]"
        onClick={(e) => e.stopPropagation()}
      >
        {!maximized && (
          <>
            <div onPointerDown={(e) => startInteraction('n', e)} className="absolute inset-x-2 top-0 z-20 h-1.5 cursor-ns-resize" />
            <div onPointerDown={(e) => startInteraction('s', e)} className="absolute inset-x-2 bottom-0 z-20 h-1.5 cursor-ns-resize" />
            <div onPointerDown={(e) => startInteraction('w', e)} className="absolute inset-y-2 left-0 z-20 w-1.5 cursor-ew-resize" />
            <div onPointerDown={(e) => startInteraction('e', e)} className="absolute inset-y-2 right-0 z-20 w-1.5 cursor-ew-resize" />
            <div onPointerDown={(e) => startInteraction('nw', e)} className="absolute top-0 left-0 z-30 size-3 cursor-nwse-resize" />
            <div onPointerDown={(e) => startInteraction('ne', e)} className="absolute top-0 right-0 z-30 size-3 cursor-nesw-resize" />
            <div onPointerDown={(e) => startInteraction('sw', e)} className="absolute bottom-0 left-0 z-30 size-3 cursor-nesw-resize" />
            <div onPointerDown={(e) => startInteraction('se', e)} className="absolute right-0 bottom-0 z-30 size-3 cursor-nwse-resize" />
          </>
        )}

        <div
          onPointerDown={(e) => startInteraction('drag', e)}
          onDoubleClick={() => setMaximized((v) => !v)}
          className="flex h-10 shrink-0 cursor-move select-none items-center justify-between border-b border-line bg-panel pl-4"
        >
          <div className="flex items-center gap-2.5">
            <AudioWaveform className="size-4 text-accent" aria-hidden="true" />
            <span className="text-[15px] font-medium text-fg">Настройки EQPlus</span>
          </div>

          <div className="flex h-full" onPointerDown={(e) => e.stopPropagation()}>
            <button
              type="button"
              aria-label={maximized ? 'Восстановить размер' : 'Развернуть'}
              onClick={() => setMaximized((v) => !v)}
              className="flex h-full w-11 items-center justify-center text-muted transition-colors hover:bg-raised hover:text-fg"
            >
              <svg className="size-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <rect x="2" y="2" width="8" height="8" />
              </svg>
            </button>
            <button
              type="button"
              aria-label="Закрыть настройки"
              onClick={onClose}
              className="flex h-full w-11 items-center justify-center text-muted transition-colors hover:bg-hot hover:text-fg"
            >
              <svg className="size-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path d="M2 2l8 8M10 2l-8 8" />
              </svg>
            </button>
          </div>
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
            onClick={onClose}
            className="rounded border border-line bg-raised px-5 py-1.5 text-[15px] font-medium text-fg transition-colors hover:border-accent/40 hover:text-accent-soft"
          >
            ОК
          </button>
        </div>
      </div>
    </div>
  )
}
