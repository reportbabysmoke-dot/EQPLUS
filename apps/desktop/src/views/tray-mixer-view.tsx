import { useCallback, useEffect, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  AudioWaveform,
  Gamepad2,
  Globe,
  LogOut,
  Maximize2,
  MessageCircle,
  Monitor,
  Music,
  Power,
  Speaker,
  Volume2,
  VolumeX,
  X,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '../lib/cn'
import {
  fetchMasterVolume,
  fetchMixerChannels,
  fetchOutputDevices,
  getInitialState,
  isTauriRuntime,
  pushEqSettings,
  pushMasterVolume,
  pushMixerChannel,
  pushOutputDevice,
  quitApp,
  showMainWindow,
  type BackendEqSettings,
  type BackendMixerChannel,
  type BackendOutputDevice,
} from '../services/tauri'

const ICON_MAP: Record<string, LucideIcon> = {
  system: Monitor,
  music: Music,
  browser: Globe,
  chat: MessageCircle,
  game: Gamepad2,
}

export function TrayMixerView() {
  const [visible, setVisible] = useState(false)
  const [masterVol, setMasterVol] = useState(100)
  const [masterMuted, setMasterMuted] = useState(false)
  const [channels, setChannels] = useState<BackendMixerChannel[]>([])
  const [devices, setDevices] = useState<BackendOutputDevice[]>([])
  const [deviceId, setDeviceId] = useState('')
  const [eqState, setEqState] = useState<BackendEqSettings | null>(null)
  const [presetId, setPresetId] = useState('flat')

  const refresh = useCallback(async () => {
    const [master, list, devs] = await Promise.all([
      fetchMasterVolume(),
      fetchMixerChannels(),
      fetchOutputDevices(),
    ])
    if (master) {
      setMasterVol(master.volume)
      setMasterMuted(master.muted)
    }
    if (list) {
      setChannels(list)
    }
    if (devs && devs.length > 0) {
      setDevices(devs)
      setDeviceId((prev) => prev || devs.find((d) => d.isDefault)?.id || devs[0].id)
    }
  }, [])

  const loadEqState = useCallback(async () => {
    const init = await getInitialState()
    if (!init) return
    setEqState(init.state.eq)
    setPresetId(init.state.presetId || 'flat')
    if (init.state.selectedDeviceId) {
      setDeviceId(init.state.selectedDeviceId)
    }
  }, [])

  // Следим за видимостью окна: когда скрыто — полностью останавливаем опрос (0% ЦП)
  useEffect(() => {
    if (!isTauriRuntime()) return
    let unlisten: (() => void) | undefined
    void listen<boolean>('tray-mixer-visibility', (ev) => {
      const nextVisible = Boolean(ev.payload)
      setVisible(nextVisible)
      if (nextVisible) {
        void refresh()
        void loadEqState()
      }
    }).then((fn) => {
      unlisten = fn
    })
    return () => {
      unlisten?.()
    }
  }, [refresh, loadEqState])

  useEffect(() => {
    if (!isTauriRuntime()) {
      setVisible(true)
      void refresh()
      void loadEqState()
      return
    }
    void getCurrentWindow()
      .isVisible()
      .then((isVis) => {
        if (isVis) {
          setVisible(true)
          void refresh()
          void loadEqState()
        }
      })
      .catch(() => {})
  }, [refresh, loadEqState])

  useEffect(() => {
    if (!visible) return
    const timer = window.setInterval(() => {
      void refresh()
    }, 1200)
    return () => window.clearInterval(timer)
  }, [visible, refresh])

  // Закрытие по Esc
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTauriRuntime()) {
        e.preventDefault()
        void getCurrentWindow().hide()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const handleMasterChange = (nextVol: number, nextMuted: boolean) => {
    const clamped = Math.max(0, Math.min(100, Math.round(nextVol)))
    setMasterVol(clamped)
    setMasterMuted(nextMuted)
    void pushMasterVolume(clamped, nextMuted)
  }

  const handleChannelChange = (id: string, nextVol: number, nextMuted: boolean) => {
    const clamped = Math.max(0, Math.min(200, Math.round(nextVol)))
    setChannels((prev) => prev.map((c) => (c.id === id ? { ...c, volume: clamped, muted: nextMuted } : c)))
    void pushMixerChannel(id, clamped, nextMuted)
  }

  const handleDeviceChange = (nextId: string) => {
    setDeviceId(nextId)
    void pushOutputDevice(nextId)
  }

  const handleToggleEq = () => {
    if (!eqState) return
    const next = { ...eqState, enabled: !eqState.enabled }
    setEqState(next)
    void pushEqSettings(next, presetId)
  }

  const activeDevice = devices.find((d) => d.id === deviceId) ?? devices[0]

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden rounded-lg border border-accent/35 bg-base text-fg shadow-2xl select-none">
      {/* Шапка мини-микшера */}
      <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-line bg-panel px-3">
        <div className="flex items-center gap-2">
          <AudioWaveform className="size-4 text-accent" aria-hidden="true" />
          <span className="text-sm font-bold tracking-wide text-fg">
            EQ<span className="text-accent">Plus</span>
          </span>
          <span className="rounded bg-raised px-1.5 py-0.5 text-[10px] font-medium text-muted">Микшер</span>
        </div>

        <div className="flex items-center gap-1.5">
          {eqState && (
            <button
              type="button"
              onClick={handleToggleEq}
              title="Включить / отключить эквалайзер"
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded border px-2 text-[11px] font-semibold transition-colors',
                eqState.enabled
                  ? 'border-accent/70 bg-accent/20 text-accent-soft'
                  : 'border-line bg-raised text-muted hover:text-fg',
              )}
            >
              <Power className="size-3 shrink-0" aria-hidden="true" />
              EQ
            </button>
          )}
          <button
            type="button"
            onClick={() => void showMainWindow()}
            title="Открыть главное окно EQPlus"
            className="inline-flex h-7 items-center gap-1 rounded border border-line bg-raised px-2 text-[11px] font-medium text-fg/85 transition-colors hover:border-accent/50 hover:text-fg"
          >
            <Maximize2 className="size-3 text-accent" aria-hidden="true" />
            Открыть
          </button>
          <button
            type="button"
            onClick={() => void quitApp()}
            title="Полностью закрыть EQPlus"
            aria-label="Полностью закрыть EQPlus"
            className="flex size-7 items-center justify-center rounded border border-line bg-raised text-muted transition-colors hover:border-hot/60 hover:text-hot"
          >
            <LogOut className="size-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (isTauriRuntime()) void getCurrentWindow().hide()
            }}
            title="Свернуть мини-микшер"
            aria-label="Скрыть мини-микшер"
            className="flex size-7 items-center justify-center rounded border border-line bg-raised text-muted transition-colors hover:border-accent/50 hover:text-fg"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Выбор устройства и общая громкость */}
      <div className="flex shrink-0 flex-col gap-2.5 border-b border-line bg-panel/70 px-3.5 py-3">
        {devices.length > 1 ? (
          <div className="flex items-center gap-2">
            <Speaker className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
            <select
              aria-label="Устройство вывода"
              value={deviceId}
              onChange={(e) => handleDeviceChange(e.target.value)}
              className="min-w-0 flex-1 truncate rounded border border-line bg-raised px-2 py-1 text-xs font-semibold text-fg outline-none focus:border-accent"
            >
              {devices.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-xs font-semibold text-fg/90">
            <Speaker className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span className="truncate">{activeDevice?.name ?? 'Динамики'}</span>
          </div>
        )}

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => handleMasterChange(masterVol, !masterMuted)}
            aria-label={masterMuted ? 'Включить общий звук' : 'Отключить общий звук'}
            className={cn(
              'flex size-7 shrink-0 items-center justify-center rounded-md border transition-colors',
              masterMuted
                ? 'border-hot/60 bg-hot/15 text-hot'
                : 'border-line bg-raised text-accent hover:border-accent/50',
            )}
          >
            {masterMuted || masterVol === 0 ? (
              <VolumeX className="size-4" aria-hidden="true" />
            ) : (
              <Volume2 className="size-4" aria-hidden="true" />
            )}
          </button>

          <input
            type="range"
            min={0}
            max={100}
            value={masterMuted ? 0 : masterVol}
            onChange={(e) => handleMasterChange(Number(e.target.value), false)}
            onWheel={(e) => {
              e.preventDefault()
              handleMasterChange(masterVol + (e.deltaY < 0 ? 4 : -4), false)
            }}
            aria-label="Общая громкость Windows"
            className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-raised accent-[var(--color-accent)]"
          />

          <span className="w-9 shrink-0 text-right text-xs font-bold tabular-nums text-fg">
            {masterMuted ? '0%' : `${masterVol}%`}
          </span>
        </div>
      </div>

      {/* Список запущенных приложений */}
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2.5">
        {channels.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1.5 text-center text-xs text-muted">
            <Volume2 className="size-6 opacity-40" aria-hidden="true" />
            <span>Нет активных аудиоприложений</span>
          </div>
        ) : (
          channels.map((ch) => {
            const FallbackIcon = ICON_MAP[ch.iconHint] ?? Monitor
            const isBoosted = ch.volume > 100
            const maxRange = isBoosted ? 200 : 100
            return (
              <div
                key={ch.id}
                className="flex flex-col gap-1.5 rounded-md border border-line/70 bg-panel/60 px-2.5 py-2 transition-colors hover:border-accent/35"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    {ch.iconDataUrl ? (
                      <img src={ch.iconDataUrl} alt="" className="size-4 shrink-0 rounded-sm object-contain" />
                    ) : (
                      <FallbackIcon className="size-4 shrink-0 text-muted" aria-hidden="true" />
                    )}
                    <span className="truncate text-xs font-semibold text-fg" title={ch.name}>
                      {ch.name}
                    </span>
                  </div>
                  <span
                    className={cn(
                      'shrink-0 text-[11px] font-bold tabular-nums',
                      ch.muted ? 'text-hot' : isBoosted ? 'text-accent' : 'text-fg/80',
                    )}
                  >
                    {ch.muted ? 'MUTE' : `${ch.volume}%`}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleChannelChange(ch.id, ch.volume, !ch.muted)}
                    aria-label={ch.muted ? `Включить звук ${ch.name}` : `Заглушить ${ch.name}`}
                    className={cn(
                      'flex size-6 shrink-0 items-center justify-center rounded border transition-colors',
                      ch.muted
                        ? 'border-hot/60 bg-hot/15 text-hot'
                        : 'border-line bg-raised text-muted hover:border-accent/50 hover:text-fg',
                    )}
                  >
                    {ch.muted || ch.volume === 0 ? (
                      <VolumeX className="size-3.5" aria-hidden="true" />
                    ) : (
                      <Volume2 className="size-3.5" aria-hidden="true" />
                    )}
                  </button>

                  <input
                    type="range"
                    min={0}
                    max={maxRange}
                    value={ch.muted ? 0 : ch.volume}
                    onChange={(e) => handleChannelChange(ch.id, Number(e.target.value), false)}
                    onWheel={(e) => {
                      e.preventDefault()
                      handleChannelChange(ch.id, Math.min(maxRange, Math.max(0, ch.volume + (e.deltaY < 0 ? 5 : -5))), false)
                    }}
                    aria-label={`Громкость ${ch.name}`}
                    className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-raised accent-[var(--color-accent)]"
                  />
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
