import { useEffect, useState } from 'react'
import { AudioWaveform, Download, Mic, MicOff, Radio, Settings, SlidersHorizontal, SlidersVertical, Speaker, type LucideIcon } from 'lucide-react'
import { listen } from '@tauri-apps/api/event'
import { APPEARANCE_EVENT, loadAppearance, type AppearanceSettings } from '../../lib/appearance'
import { useT } from '../../lib/i18n'
import { useStreamerSettings } from '../../lib/streamer'
import { cn } from '../../lib/cn'
import {
  installUpdate,
  isTauriRuntime,
  pushMicMute,
  type TelemetrySnapshot,
  type UpdateInfo,
  type UpdateProgress,
} from '../../services/tauri'

type ZoomWindow = Window & {
  __EQPLUS_GET_ZOOM__?: () => number
  __EQPLUS_SET_ZOOM__?: (z: number) => void
}

export type ViewId = 'equalizer' | 'mixer' | 'devices' | 'microphone'

export const NAV_ITEMS: { id: ViewId; label: string; labelEn: string; icon: LucideIcon }[] = [
  { id: 'equalizer', label: 'Эквалайзер', labelEn: 'Equalizer', icon: SlidersHorizontal },
  { id: 'mixer', label: 'Микшер', labelEn: 'Mixer', icon: SlidersVertical },
  { id: 'devices', label: 'Устройства', labelEn: 'Devices', icon: Speaker },
  { id: 'microphone', label: 'Микрофон', labelEn: 'Microphone', icon: Mic },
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
  const t = useT()
  const [zoom, setZoom] = useState<number>(() => (window as ZoomWindow).__EQPLUS_GET_ZOOM__?.() ?? 1)
  const [showZoomHint, setShowZoomHint] = useState<boolean>(() => loadAppearance().showZoomHint)
  const { settings: streamer, active: streamerActive, update: updateStreamer } = useStreamerSettings()
  const [pendingUpdate, setPendingUpdate] = useState<UpdateInfo | null>(null)
  const [updating, setUpdating] = useState(false)
  const [updatePct, setUpdatePct] = useState(0)
  const [updateErr, setUpdateErr] = useState<string | null>(null)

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

  useEffect(() => {
    if (!isTauriRuntime()) return
    let unlistenAvail: (() => void) | undefined
    let unlistenProg: (() => void) | undefined
    void listen<UpdateInfo>('update-available', (ev) => {
      setPendingUpdate(ev.payload)
      setUpdateErr(null)
    }).then((fn) => {
      unlistenAvail = fn
    })
    void listen<UpdateProgress>('update-download-progress', (ev) => {
      const { downloaded, total } = ev.payload
      if (total && total > 0) {
        setUpdatePct(Math.min(100, Math.round((downloaded / total) * 100)))
      }
    }).then((fn) => {
      unlistenProg = fn
    })
    return () => {
      unlistenAvail?.()
      unlistenProg?.()
    }
  }, [])

  const handleInstallSidebarUpdate = async () => {
    if (updating || !pendingUpdate) return
    setUpdating(true)
    setUpdatePct(0)
    setUpdateErr(null)
    try {
      await installUpdate()
    } catch (err) {
      setUpdating(false)
      setUpdateErr(typeof err === 'string' ? err : 'Не удалось обновить')
    }
  }

  const zoomPercent = Math.round(zoom * 100)

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-line bg-panel">
      <div className="flex h-16 items-center gap-2.5 px-5">
        <AudioWaveform className="size-6 shrink-0 text-accent" aria-hidden="true" />
        <span className="text-xl font-bold tracking-wide text-fg">
          EQ<span className="text-accent">Plus</span>
        </span>
      </div>

      <nav aria-label={t('Навигация', 'Navigation')} className="flex flex-1 flex-col gap-1.5 px-3">
        {NAV_ITEMS.map(({ id, label, labelEn, icon: Icon }) => {
          const current = !settingsOpen && id === active
          return (
            <button
              key={id}
              type="button"
              onClick={() => onNavigate(id)}
              aria-current={current ? 'page' : undefined}
              className={cn(
                'group relative flex h-10 items-center gap-2.5 rounded-lg border px-2.5 text-sm font-medium outline-none transition-all duration-150 active:scale-[0.985] focus-visible:ring-2 focus-visible:ring-accent/50',
                current
                  ? 'border-accent/45 bg-gradient-to-r from-accent/18 via-accent/10 to-raised/60 text-fg shadow-[0_0_18px_-9px_var(--color-accent)]'
                  : 'border-line/65 bg-base/45 text-fg/80 hover:border-accent/40 hover:bg-raised/85 hover:text-fg',
              )}
            >
              {current && (
                <span
                  className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-accent shadow-[0_0_8px_var(--color-accent)]"
                  aria-hidden="true"
                />
              )}
              <span
                className={cn(
                  'flex size-6 shrink-0 items-center justify-center rounded-md border transition-colors duration-150',
                  current
                    ? 'border-accent/45 bg-accent/20 text-accent'
                    : 'border-line/80 bg-raised text-muted group-hover:border-accent/35 group-hover:text-accent',
                )}
              >
                <Icon className="size-3.5" aria-hidden="true" />
              </span>
              <span className="truncate">{t(label, labelEn)}</span>
              {id === 'microphone' && (
                <span className="ml-auto rounded border border-hot/60 bg-hot/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase leading-none text-hot">
                  BETA
                </span>
              )}
            </button>
          )
        })}

        <div className="my-1 h-px bg-line/60" aria-hidden="true" />

        <button
          type="button"
          onClick={onOpenSettings}
          aria-expanded={settingsOpen}
          className={cn(
            'group relative flex h-10 items-center gap-2.5 rounded-lg border px-2.5 text-sm font-medium outline-none transition-all duration-150 active:scale-[0.985] focus-visible:ring-2 focus-visible:ring-accent/50',
            settingsOpen
              ? 'border-accent/45 bg-gradient-to-r from-accent/18 via-accent/10 to-raised/60 text-fg shadow-[0_0_18px_-9px_var(--color-accent)]'
              : 'border-line/65 bg-base/45 text-fg/80 hover:border-accent/40 hover:bg-raised/85 hover:text-fg',
          )}
        >
          {settingsOpen && (
            <span
              className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-accent shadow-[0_0_8px_var(--color-accent)]"
              aria-hidden="true"
            />
          )}
          <span
            className={cn(
              'flex size-6 shrink-0 items-center justify-center rounded-md border transition-colors duration-150',
              settingsOpen
                ? 'border-accent/45 bg-accent/20 text-accent'
                : 'border-line/80 bg-raised text-muted group-hover:border-accent/35 group-hover:text-accent',
            )}
          >
            <Settings className="size-3.5" aria-hidden="true" />
          </span>
          <span className="truncate">{t('Настройки', 'Settings')}</span>
        </button>
      </nav>

      {streamer.micMuted && (
        <div className="px-3 pb-2">
          <button
            type="button"
            onClick={() => {
              updateStreamer({ micMuted: false })
              void pushMicMute(false)
            }}
            title="Нажмите или Ctrl + Shift + M, чтобы включить микрофон"
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-hot/60 bg-hot/15 px-2.5 py-2 text-left transition-colors hover:bg-hot/25"
          >
            <div className="flex items-center gap-2">
              <MicOff className="size-3.5 shrink-0 text-hot" aria-hidden="true" />
              <span className="text-[11px] font-semibold text-hot">{t('Микрофон выкл', 'Mic muted')}</span>
            </div>
            <span className="text-[10px] text-hot/80">{t('Вкл', 'Unmute')}</span>
          </button>
        </div>
      )}

      {streamerActive && streamer.showStatusBanner && (
        <div className="px-3 pb-2">
          <button
            type="button"
            onClick={() => updateStreamer({ enabled: false })}
            title={t('Режим стримера активен. Нажмите или Ctrl + Shift + S для отключения', 'Streamer Mode is active. Click or press Ctrl + Shift + S to disable')}
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-accent/50 bg-accent/15 px-2.5 py-2 text-left transition-colors hover:border-accent/80 hover:bg-accent/20"
          >
            <div className="flex min-w-0 items-center gap-2">
              <Radio className="size-3.5 shrink-0 animate-pulse text-accent" aria-hidden="true" />
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-[11px] font-semibold leading-tight text-fg">{t('Режим стримера', 'Streamer Mode')}</span>
                <span className="truncate text-[10px] text-accent-soft">
                  {streamer.autoDetectObs && streamer.detectedApp
                    ? `${t('Авто', 'Auto')}: ${streamer.detectedApp}`
                    : t('Вкл вручную', 'Manual')}
                </span>
              </div>
            </div>
            <span className="shrink-0 rounded bg-accent/25 px-1.5 py-0.5 text-[9px] font-bold uppercase text-accent-soft">
              ON
            </span>
          </button>
        </div>
      )}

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

      {pendingUpdate && (
        <div className="px-3 pb-2">
          <button
            type="button"
            disabled={updating}
            onClick={() => void handleInstallSidebarUpdate()}
            title={pendingUpdate.body || `Нажмите, чтобы скачать и установить EQPlus by RBS v${pendingUpdate.version}`}
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-accent/60 bg-accent/15 px-2.5 py-2 text-left transition-colors hover:border-accent hover:bg-accent/25 disabled:opacity-70"
          >
            <div className="flex min-w-0 items-center gap-2">
              <Download className={cn('size-3.5 shrink-0 text-accent', updating && 'animate-bounce')} aria-hidden="true" />
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-[11px] font-semibold leading-tight text-fg">
                  {updating ? `${t('Обновление', 'Updating')} ${updatePct}%` : `${t('Обновление', 'Update')} v${pendingUpdate.version}`}
                </span>
                <span className={cn('truncate text-[10px]', updateErr ? 'text-hot' : 'text-accent-soft')}>
                  {updateErr ?? (updating ? t('Скачивание и установка...', 'Downloading & installing...') : t('Нажмите для установки', 'Click to install'))}
                </span>
              </div>
            </div>
            {!updating && (
              <span className="shrink-0 rounded bg-accent px-1.5 py-0.5 text-[9px] font-bold uppercase text-base">
                NEW
              </span>
            )}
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
                    ? 'bg-accent shadow-[0_0_8px_var(--color-accent)]'
                    : 'bg-muted/60',
                )}
                aria-hidden="true"
              />
              <span className="text-xs font-semibold text-fg">
                {enabled ? 'EQPlus APO' : t('Отключён', 'Bypassed')}
              </span>
            </div>
            <span className="max-w-[84px] truncate rounded bg-raised px-1.5 py-0.5 text-[11px] font-medium text-accent-soft">
              {presetName === 'Свой' ? t('Свой', 'Custom') : presetName}
            </span>
          </div>

          <div className="flex items-center justify-between text-[11px] tabular-nums text-muted">
            <span>{telemetry.latencyMs.toFixed(1)} {t('мс', 'ms')}</span>
            <span>{t('ЦП', 'CPU')} {telemetry.cpuPercent.toFixed(1)}%</span>
          </div>
        </div>
      </div>
    </aside>
  )
}
