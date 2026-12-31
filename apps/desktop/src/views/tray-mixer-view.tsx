import { useCallback, useEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  Check,
  ChevronDown,
  Gamepad2,
  Globe,
  Headphones,
  LogOut,
  Maximize2,
  MessageCircle,
  Monitor,
  Music,
  Power,
  Radio,
  SlidersHorizontal,
  Speaker,
  Star,
  Volume2,
  VolumeX,
  X,
  type LucideIcon,
} from 'lucide-react'
import eqplusLogo from '../assets/eqplus-logo.png'
import { cn } from '../lib/cn'
import { PRESETS, deriveQuickFromBands, getPresetName } from '../lib/eq'
import { translateDeviceName, translateSystemChannelName, useLang, useT } from '../lib/i18n'
import { maskAppName, maskDeviceName, useStreamerSettings } from '../lib/streamer'
import {
  fetchDeviceBattery,
  fetchMasterVolume,
  fetchMixerChannels,
  fetchOutputDevices,
  fetchTelemetry,
  fetchUserPresetFiles,
  getInitialState,
  isTauriRuntime,
  pushEqSettings,
  pushMasterVolume,
  pushMixerChannel,
  pushOutputDevice,
  quitApp,
  showMainWindow,
  toggleEqEnabled,
  type BackendEqSettings,
  type BackendEqUpdatedPayload,
  type BackendMixerChannel,
  type BackendOutputDevice,
  type BackendUserPreset,
} from '../services/tauri'

const ICON_MAP: Record<string, LucideIcon> = {
  system: Monitor,
  music: Music,
  browser: Globe,
  chat: MessageCircle,
  game: Gamepad2,
}

/** Преобразует уровень сигнала в дБ (-60..0) в визуальную долю 0..1 для белой полоски активности */
function dbToMeterFraction(db: number): number {
  if (!Number.isFinite(db) || db <= -58) return 0
  const linear = Math.pow(10, Math.min(0, db) / 20)
  return Math.min(1, Math.max(0, Math.pow(linear, 0.65)))
}

type MeterSliderProps = {
  value: number
  max: number
  muted: boolean
  peakFraction: number
  ariaLabel: string
  onChange: (next: number) => void
  onWheelStep: (delta: number) => void
}

function MeterSlider({ value, max, muted, peakFraction, ariaLabel, onChange, onWheelStep }: MeterSliderProps) {
  const effectiveValue = muted ? 0 : value
  const volPercent = max > 0 ? Math.min(100, Math.max(0, (effectiveValue / max) * 100)) : 0
  const innerMeterPercent = muted || effectiveValue === 0 ? 0 : Math.min(100, Math.max(0, peakFraction * 100))

  return (
    <div
      className="group/slider relative flex h-5 flex-1 items-center"
      onWheel={(e) => {
        e.preventDefault()
        onWheelStep(e.deltaY < 0 ? 1 : -1)
      }}
    >
      {/* Базовый трек */}
      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-raised">
        {/* Заполненная громкость цветом акцента — двигается мгновенно с ползунком и обрезает белую полоску ровно по нему */}
        <div
          className="relative h-full overflow-hidden rounded-full bg-accent/55"
          style={{ width: `${volPercent}%` }}
        >
          {/* Белая светящаяся полоска живого звука (всегда строго внутри ползунка, без отставания) */}
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-white/95 shadow-[0_0_8px_rgba(255,255,255,0.9)] transition-[width] duration-75 ease-out"
            style={{ width: `${innerMeterPercent}%` }}
          />
        </div>
      </div>

      {/* Ползунок в стиле Windows 11 (внешнее кольцо + акцентная точка) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 flex size-[18px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-raised shadow-[0_2px_6px_rgba(0,0,0,0.65)]"
        style={{ left: `${volPercent}%` }}
      >
        <span className="size-2.5 rounded-full bg-accent transition-transform duration-100 group-hover/slider:scale-110" />
      </div>

      {/* Нативный range поверх для плавного перетаскивания и клавиатуры */}
      <input
        type="range"
        min={0}
        max={max}
        value={effectiveValue}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={ariaLabel}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      />
    </div>
  )
}

function BatteryBadge({ percent, title }: { percent: number; title: string }) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)))
  const fillWidth = Math.max(clamped > 0 ? 1.2 : 0, (11.4 * clamped) / 100)
  const colorClass = clamped > 40 ? 'text-ok' : clamped >= 20 ? 'text-warn' : 'text-hot'
  return (
    <span
      title={title}
      className={cn('inline-flex shrink-0 items-center gap-1 rounded px-1 py-0.5 text-[10px] font-bold tabular-nums', colorClass)}
    >
      <svg viewBox="0 0 20 12" width="16" height="10" className="shrink-0" aria-hidden="true">
        <rect x="1" y="1" width="15" height="10" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" opacity="0.85" />
        <rect x="17.2" y="3.8" width="1.7" height="4.4" rx="0.8" fill="currentColor" opacity="0.85" />
        {fillWidth > 0 && (
          <rect x="2.8" y="2.8" width={fillWidth} height="6.4" rx="1" fill="currentColor" />
        )}
      </svg>
      {clamped}%
    </span>
  )
}

export function TrayMixerView() {
  const [lang] = useLang()
  const t = useT()
  const { settings: streamer, active: streamerActive, update: updateStreamer } = useStreamerSettings()
  const hideApps = streamerActive && streamer.hideAppNames
  const hideDevices = streamerActive && streamer.hideDeviceNames
  const [visible, setVisible] = useState(false)
  const [masterVol, setMasterVol] = useState(100)
  const [masterMuted, setMasterMuted] = useState(false)
  const [masterPeak, setMasterPeak] = useState(0)
  const [channels, setChannels] = useState<BackendMixerChannel[]>([])
  const [devices, setDevices] = useState<BackendOutputDevice[]>([])
  const [deviceId, setDeviceId] = useState('')
  const [deviceMenuOpen, setDeviceMenuOpen] = useState(false)
  const [presetMenuOpen, setPresetMenuOpen] = useState(false)
  const [userPresets, setUserPresets] = useState<BackendUserPreset[]>([])
  const [eqState, setEqState] = useState<BackendEqSettings | null>(null)
  const [presetId, setPresetId] = useState('flat')
  const [deviceBatteries, setDeviceBatteries] = useState<Record<string, number>>({})
  const masterThrottleRef = useRef<{
    timer: number | null
    lastSentAt: number
    lastKey: string
    pending: { vol: number; muted: boolean } | null
  }>({ timer: null, lastSentAt: 0, lastKey: '', pending: null })
  const channelThrottleRef = useRef<
    Map<string, { timer: number | null; lastSentAt: number; lastKey: string; pending: { vol: number; muted: boolean } | null }>
  >(new Map())

  const refreshDevicesAndMaster = useCallback(async () => {
    const [master, devs] = await Promise.all([fetchMasterVolume(), fetchOutputDevices()])
    if (master) {
      setMasterVol(master.volume)
      setMasterMuted(master.muted)
    }
    if (devs && devs.length > 0) {
      setDevices(devs)
      const def = devs.find((d) => d.isDefault)
      if (def) {
        setDeviceId(def.id)
      } else {
        setDeviceId((prev) => prev || devs[0].id)
      }
    }
  }, [])

  const refreshLiveLevels = useCallback(async () => {
    const [list, tel] = await Promise.all([fetchMixerChannels(), fetchTelemetry()])
    if (list) {
      setChannels(list)
    }
    if (tel) {
      const peakDb = Math.max(tel.leftDb, tel.rightDb)
      setMasterPeak(dbToMeterFraction(peakDb))
    }
  }, [])

  const loadEqState = useCallback(async () => {
    const [init, diskPresets] = await Promise.all([getInitialState(), fetchUserPresetFiles()])
    if (diskPresets.length > 0) {
      setUserPresets(diskPresets)
    } else {
      try {
        const raw = window.localStorage.getItem('eqplus.user-presets.v1')
        if (raw) {
          const parsed = JSON.parse(raw)
          if (Array.isArray(parsed)) setUserPresets(parsed)
        }
      } catch {
        // ignore
      }
    }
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
    let unlistenVis: (() => void) | undefined
    let unlistenDev: (() => void) | undefined
    let unlistenEq: (() => void) | undefined

    void listen<boolean>('tray-mixer-visibility', (ev) => {
      const nextVisible = Boolean(ev.payload)
      setVisible(nextVisible)
      if (nextVisible) {
        void refreshDevicesAndMaster()
        void refreshLiveLevels()
        void loadEqState()
      } else {
        setMasterPeak(0)
      }
    }).then((fn) => {
      unlistenVis = fn
    })

    void listen<string>('output-device-updated', (ev) => {
      if (ev.payload) {
        setDeviceId(ev.payload)
        void refreshDevicesAndMaster()
      }
    }).then((fn) => {
      unlistenDev = fn
    })

    void listen<BackendEqUpdatedPayload>('eq-settings-updated', (ev) => {
      if (ev.payload && ev.payload.source !== 'tray') {
        setEqState(ev.payload)
        if (typeof ev.payload.presetId === 'string' && ev.payload.presetId) {
          setPresetId(ev.payload.presetId)
        }
      }
    }).then((fn) => {
      unlistenEq = fn
    })

    return () => {
      unlistenVis?.()
      unlistenDev?.()
      unlistenEq?.()
    }
  }, [refreshDevicesAndMaster, refreshLiveLevels, loadEqState])

  useEffect(() => {
    if (!isTauriRuntime()) {
      setVisible(true)
      void refreshDevicesAndMaster()
      void refreshLiveLevels()
      void loadEqState()
      return
    }
    void getCurrentWindow()
      .isVisible()
      .then((isVis) => {
        if (isVis) {
          setVisible(true)
          void refreshDevicesAndMaster()
          void refreshLiveLevels()
          void loadEqState()
        }
      })
      .catch(() => {})
  }, [refreshDevicesAndMaster, refreshLiveLevels, loadEqState])

  // Живое обновление полосок звука (~11 FPS) только пока мини-микшер открыт
  useEffect(() => {
    if (!visible) return
    const liveTimer = window.setInterval(() => {
      void refreshLiveLevels()
    }, 90)
    const metaTimer = window.setInterval(() => {
      void refreshDevicesAndMaster()
    }, 1500)
    return () => {
      window.clearInterval(liveTimer)
      window.clearInterval(metaTimer)
    }
  }, [visible, refreshLiveLevels, refreshDevicesAndMaster])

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
    const key = `${clamped}:${nextMuted ? 1 : 0}`
    const slot = masterThrottleRef.current
    if (key === slot.lastKey && !slot.pending) return
    const now = performance.now()
    const elapsed = now - slot.lastSentAt
    if (elapsed >= 35) {
      if (slot.timer !== null) {
        window.clearTimeout(slot.timer)
        slot.timer = null
      }
      slot.pending = null
      slot.lastSentAt = now
      slot.lastKey = key
      void pushMasterVolume(clamped, nextMuted)
    } else {
      slot.pending = { vol: clamped, muted: nextMuted }
      if (slot.timer === null) {
        slot.timer = window.setTimeout(() => {
          slot.timer = null
          const p = slot.pending
          slot.pending = null
          if (p) {
            const pKey = `${p.vol}:${p.muted ? 1 : 0}`
            if (pKey !== slot.lastKey) {
              slot.lastSentAt = performance.now()
              slot.lastKey = pKey
              void pushMasterVolume(p.vol, p.muted)
            }
          }
        }, 35 - elapsed)
      }
    }
  }

  const handleChannelChange = (id: string, nextVol: number, nextMuted: boolean) => {
    const clamped = Math.max(0, Math.min(200, Math.round(nextVol)))
    setChannels((prev) => prev.map((c) => (c.id === id ? { ...c, volume: clamped, muted: nextMuted } : c)))
    let slot = channelThrottleRef.current.get(id)
    if (!slot) {
      slot = { timer: null, lastSentAt: 0, lastKey: '', pending: null }
      channelThrottleRef.current.set(id, slot)
    }
    const key = `${clamped}:${nextMuted ? 1 : 0}`
    if (key === slot.lastKey && !slot.pending) return
    const now = performance.now()
    const elapsed = now - slot.lastSentAt
    if (elapsed >= 35) {
      if (slot.timer !== null) {
        window.clearTimeout(slot.timer)
        slot.timer = null
      }
      slot.pending = null
      slot.lastSentAt = now
      slot.lastKey = key
      void pushMixerChannel(id, clamped, nextMuted)
    } else {
      slot.pending = { vol: clamped, muted: nextMuted }
      if (slot.timer === null) {
        slot.timer = window.setTimeout(() => {
          slot!.timer = null
          const p = slot!.pending
          slot!.pending = null
          if (p) {
            const pKey = `${p.vol}:${p.muted ? 1 : 0}`
            if (pKey !== slot!.lastKey) {
              slot!.lastSentAt = performance.now()
              slot!.lastKey = pKey
              void pushMixerChannel(id, p.vol, p.muted)
            }
          }
        }, 35 - elapsed)
      }
    }
  }

  const handleDeviceChange = (nextId: string) => {
    setDeviceId(nextId)
    setDeviceMenuOpen(false)
    void pushOutputDevice(nextId).then(() => {
      window.setTimeout(() => {
        void refreshDevicesAndMaster()
        void refreshLiveLevels()
      }, 180)
    })
  }

  const handleToggleEq = () => {
    if (!eqState) return
    setEqState((prev) => (prev ? { ...prev, enabled: !prev.enabled } : prev))
    void toggleEqEnabled().then((applied) => {
      if (applied) setEqState(applied)
    })
  }

  const allTrayPresets = [
    ...userPresets.map((p) => ({
      id: p.id,
      name: p.name,
      nameEn: p.name,
      bands: p.bands,
      outputGainDb: p.outputGainDb,
      isUser: true,
    })),
    ...PRESETS.map((p) => ({
      id: p.id,
      name: p.name,
      nameEn: p.nameEn,
      bands: p.bands,
      outputGainDb: undefined as number | undefined,
      isUser: false,
    })),
  ]

  const activePresetObj = allTrayPresets.find((p) => p.id === presetId)
  const activePresetLabel = activePresetObj
    ? getPresetName(activePresetObj, lang)
    : t('Свой', 'Custom')

  const handlePresetChange = (nextId: string) => {
    const preset = allTrayPresets.find((p) => p.id === nextId)
    if (!preset || !eqState) {
      setPresetMenuOpen(false)
      return
    }
    const quick = deriveQuickFromBands(preset.bands)
    const nextEq: BackendEqSettings = {
      ...eqState,
      bands: [...preset.bands],
      bass: quick.bass,
      clarity: quick.clarity,
      treble: quick.treble,
      outputGainDb: typeof preset.outputGainDb === 'number' ? preset.outputGainDb : eqState.outputGainDb,
    }
    setPresetId(nextId)
    setEqState(nextEq)
    setPresetMenuOpen(false)
    void pushEqSettings(nextEq, nextId, 'tray')
  }

  const activeDevice = devices.find((d) => d.id === deviceId) ?? devices[0]
  const activeBattery = activeDevice ? (deviceBatteries[activeDevice.id] ?? null) : null

  useEffect(() => {
    if (!visible) return
    const btDevices = devices.filter((d) => d.kind === 'headphones')
    if (btDevices.length === 0) {
      setDeviceBatteries({})
      return
    }
    let cancelled = false
    const loadBatteries = async () => {
      const next: Record<string, number> = {}
      await Promise.all(
        btDevices.map(async (d) => {
          const pct = await fetchDeviceBattery(d.name, d.driver)
          if (pct !== null) next[d.id] = pct
        }),
      )
      if (!cancelled) setDeviceBatteries(next)
    }
    void loadBatteries()
    const timer = window.setInterval(() => void loadBatteries(), 15000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [visible, devices])

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden rounded-lg border border-accent/35 bg-base text-fg shadow-2xl select-none">
      {/* Шапка мини-микшера */}
      <header className="flex h-10 shrink-0 items-center justify-between gap-1.5 border-b border-line bg-panel px-2">
        <div className="flex shrink-0 items-center gap-1.5">
          <img src={eqplusLogo} alt="" className="size-[18px] shrink-0 rounded-[4px]" aria-hidden="true" />
          <span className="whitespace-nowrap text-sm font-bold tracking-wide text-fg">
            EQ<span className="text-accent">Plus</span>
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <div className="group relative">
            <button
              type="button"
              onClick={() => updateStreamer({ enabled: !streamerActive })}
              aria-label={streamerActive ? t('Выключить режим стримера', 'Disable Streamer Mode') : t('Включить режим стримера', 'Enable Streamer Mode')}
              className={cn(
                'flex size-7 shrink-0 items-center justify-center rounded border transition-colors',
                streamerActive
                  ? 'border-accent/80 bg-accent/25 text-accent-soft'
                  : 'border-line bg-raised text-muted hover:border-accent/50 hover:text-fg',
              )}
            >
              <Radio className={cn('size-3.5', streamerActive && 'animate-pulse text-accent')} aria-hidden="true" />
            </button>
            <div
              role="tooltip"
              className="pointer-events-none absolute top-full left-1/2 z-50 mt-1.5 flex -translate-x-1/2 translate-y-1 items-center gap-1.5 whitespace-nowrap border border-accent/70 bg-base px-2 py-1 font-pixel text-[10px] uppercase tracking-wide text-fg opacity-0 shadow-[2px_2px_0_0_var(--color-accent-deep)] transition-all duration-150 ease-[steps(3)] group-hover:translate-y-0 group-hover:opacity-100"
            >
              <span
                className={cn('size-1.5 shrink-0', streamerActive ? 'bg-accent shadow-[0_0_4px] shadow-accent' : 'bg-muted')}
                aria-hidden="true"
              />
              {streamerActive ? t('Выкл. режим стримера', 'Streamer Mode Off') : t('Режим стримера', 'Streamer Mode')}
            </div>
          </div>

          {eqState && (
            <div className="group relative">
              <button
                type="button"
                onClick={handleToggleEq}
                aria-label={eqState.enabled ? t('Выключить эквалайзер', 'Disable equalizer') : t('Включить эквалайзер', 'Enable equalizer')}
                className={cn(
                  'inline-flex h-7 items-center gap-1 rounded border px-1.5 text-[11px] font-semibold transition-colors',
                  eqState.enabled
                    ? 'border-accent/70 bg-accent/20 text-accent-soft'
                    : 'border-line bg-raised text-muted hover:text-fg',
                )}
              >
                <Power className="size-3 shrink-0" aria-hidden="true" />
                EQ
              </button>
              <div
                role="tooltip"
                className="pointer-events-none absolute top-full left-1/2 z-50 mt-1.5 flex -translate-x-1/2 translate-y-1 items-center gap-1.5 whitespace-nowrap border border-accent/70 bg-base px-2 py-1 font-pixel text-[10px] uppercase tracking-wide text-fg opacity-0 shadow-[2px_2px_0_0_var(--color-accent-deep)] transition-all duration-150 ease-[steps(3)] group-hover:translate-y-0 group-hover:opacity-100"
              >
                <span
                  className={cn('size-1.5 shrink-0', eqState.enabled ? 'bg-ok shadow-[0_0_4px] shadow-ok' : 'bg-muted')}
                  aria-hidden="true"
                />
                {eqState.enabled ? t('Выключить эквалайзер', 'Disable equalizer') : t('Включить эквалайзер', 'Enable equalizer')}
              </div>
            </div>
          )}

          <div className="group relative">
            <button
              type="button"
              onClick={() => void showMainWindow()}
              aria-label={t('Открыть главное окно EQPlus', 'Open EQPlus main window')}
              className="inline-flex h-7 items-center gap-1 rounded border border-line bg-raised px-1.5 text-[11px] font-medium text-fg/85 transition-colors hover:border-accent/50 hover:text-fg"
            >
              <Maximize2 className="size-3 shrink-0 text-accent" aria-hidden="true" />
              {t('Открыть', 'Open')}
            </button>
            <div
              role="tooltip"
              className="pointer-events-none absolute top-full left-1/2 z-50 mt-1.5 -translate-x-1/2 translate-y-1 whitespace-nowrap border border-accent/60 bg-base px-2 py-1 font-pixel text-[10px] uppercase tracking-wide text-fg opacity-0 shadow-[2px_2px_0_0_var(--color-accent-deep)] transition-all duration-150 ease-[steps(3)] group-hover:translate-y-0 group-hover:opacity-100"
            >
              {t('Главное окно', 'Main window')}
            </div>
          </div>

          <div className="group relative">
            <button
              type="button"
              onClick={() => void quitApp()}
              aria-label={t('Полностью закрыть EQPlus', 'Quit EQPlus')}
              className="flex size-7 shrink-0 items-center justify-center rounded border border-line bg-raised text-muted transition-colors hover:border-hot/60 hover:text-hot"
            >
              <LogOut className="size-3.5" aria-hidden="true" />
            </button>
            <div
              role="tooltip"
              className="pointer-events-none absolute top-full right-0 z-50 mt-1.5 translate-y-1 whitespace-nowrap border border-hot/70 bg-base px-2 py-1 font-pixel text-[10px] uppercase tracking-wide text-hot opacity-0 shadow-[2px_2px_0_0_#7f1d1d] transition-all duration-150 ease-[steps(3)] group-hover:translate-y-0 group-hover:opacity-100"
            >
              {t('Закрыть EQPlus', 'Quit EQPlus')}
            </div>
          </div>

          <div className="group relative">
            <button
              type="button"
              onClick={() => {
                if (isTauriRuntime()) void getCurrentWindow().hide()
              }}
              aria-label={t('Свернуть мини-микшер', 'Minimize mini-mixer')}
              className="flex size-7 shrink-0 items-center justify-center rounded border border-line bg-raised text-muted transition-colors hover:border-accent/50 hover:text-fg"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
            <div
              role="tooltip"
              className="pointer-events-none absolute top-full right-0 z-50 mt-1.5 translate-y-1 whitespace-nowrap border border-accent/60 bg-base px-2 py-1 font-pixel text-[10px] uppercase tracking-wide text-fg opacity-0 shadow-[2px_2px_0_0_var(--color-accent-deep)] transition-all duration-150 ease-[steps(3)] group-hover:translate-y-0 group-hover:opacity-100"
            >
              {t('Свернуть', 'Minimize')}
            </div>
          </div>
        </div>
      </header>

      {/* Выбор устройства и общая громкость */}
      <div className="flex shrink-0 flex-col gap-2.5 border-b border-line bg-panel/70 px-3.5 py-3">
        {devices.length > 1 ? (
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setPresetMenuOpen(false)
                setDeviceMenuOpen((v) => !v)
              }}
              aria-expanded={deviceMenuOpen}
              aria-label={t('Выбрать устройство вывода', 'Select output device')}
              className="flex w-full items-center justify-between gap-2 rounded-md border border-line bg-raised px-2.5 py-1.5 text-left text-xs font-semibold text-fg transition-colors hover:border-accent/55"
            >
              <span className="flex min-w-0 items-center gap-2">
                {activeDevice?.kind === 'headphones' ? (
                  <Headphones className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                ) : (
                  <Speaker className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                )}
                <span className="truncate">
                  {translateDeviceName(maskDeviceName(activeDevice?.name ?? t('Динамики', 'Speakers'), activeDevice?.kind, hideDevices), lang)}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                {activeBattery !== null && (
                  <BatteryBadge
                    percent={activeBattery}
                    title={`${t('Заряд наушников', 'Headphone battery')}: ${activeBattery}%`}
                  />
                )}
                <ChevronDown
                  className={cn('size-3.5 shrink-0 text-muted transition-transform duration-150', deviceMenuOpen && 'rotate-180 text-accent')}
                  aria-hidden="true"
                />
              </span>
            </button>

            {deviceMenuOpen && (
              <div className="absolute top-full right-0 left-0 z-40 mt-1 flex max-h-44 flex-col overflow-y-auto rounded-md border border-accent/45 bg-panel p-1 shadow-[0_12px_28px_-6px_rgba(0,0,0,0.9)]">
                {devices.map((d) => {
                  const isCurrent = d.id === deviceId
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => handleDeviceChange(d.id)}
                      className={cn(
                        'flex items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors',
                        isCurrent
                          ? 'bg-accent/18 font-semibold text-fg'
                          : 'text-fg/80 hover:bg-raised hover:text-fg',
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {d.kind === 'headphones' ? (
                          <Headphones className={cn('size-3.5 shrink-0', isCurrent ? 'text-accent' : 'text-muted')} aria-hidden="true" />
                        ) : (
                          <Speaker className={cn('size-3.5 shrink-0', isCurrent ? 'text-accent' : 'text-muted')} aria-hidden="true" />
                        )}
                        <span className="truncate">{translateDeviceName(maskDeviceName(d.name, d.kind, hideDevices), lang)}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {deviceBatteries[d.id] !== undefined && (
                          <BatteryBadge
                            percent={deviceBatteries[d.id]}
                            title={`${t('Заряд наушников', 'Headphone battery')}: ${deviceBatteries[d.id]}%`}
                          />
                        )}
                        {isCurrent && <Check className="size-3.5 shrink-0 text-accent" aria-hidden="true" />}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2 text-xs font-semibold text-fg/90">
            <Speaker className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span className="truncate">
              {translateDeviceName(maskDeviceName(activeDevice?.name ?? t('Динамики', 'Speakers'), activeDevice?.kind, hideDevices), lang)}
            </span>
          </div>
        )}

        {eqState && (
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setDeviceMenuOpen(false)
                setPresetMenuOpen((v) => !v)
              }}
              aria-expanded={presetMenuOpen}
              aria-label={t('Выбрать пресет эквалайзера', 'Select EQ preset')}
              className="flex w-full items-center justify-between gap-2 rounded-md border border-line bg-raised/85 px-2.5 py-1 text-left text-[11px] font-medium text-fg/90 transition-colors hover:border-accent/55"
            >
              <span className="flex min-w-0 items-center gap-2">
                <SlidersHorizontal className="size-3 shrink-0 text-accent" aria-hidden="true" />
                <span className="truncate">{activePresetLabel}</span>
              </span>
              <ChevronDown
                className={cn('size-3 shrink-0 text-muted transition-transform duration-150', presetMenuOpen && 'rotate-180 text-accent')}
                aria-hidden="true"
              />
            </button>

            {presetMenuOpen && (
              <div className="absolute top-full right-0 left-0 z-40 mt-1 flex max-h-52 flex-col overflow-y-auto rounded-md border border-accent/45 bg-panel p-1 shadow-[0_12px_28px_-6px_rgba(0,0,0,0.9)]">
                {allTrayPresets.map((p) => {
                  const isCurrent = p.id === presetId
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handlePresetChange(p.id)}
                      className={cn(
                        'flex items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors',
                        isCurrent
                          ? 'bg-accent/18 font-semibold text-fg'
                          : 'text-fg/80 hover:bg-raised hover:text-fg',
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {p.isUser && <Star className="size-3 shrink-0 fill-accent/70 text-accent" aria-hidden="true" />}
                        <span className="truncate">{getPresetName(p, lang)}</span>
                      </span>
                      {isCurrent && <Check className="size-3.5 shrink-0 text-accent" aria-hidden="true" />}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => handleMasterChange(masterVol, !masterMuted)}
            aria-label={masterMuted ? t('Включить общий звук', 'Unmute master volume') : t('Отключить общий звук', 'Mute master volume')}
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

          <MeterSlider
            value={masterVol}
            max={100}
            muted={masterMuted}
            peakFraction={masterPeak}
            ariaLabel={t('Общая громкость Windows', 'Windows Master Volume')}
            onChange={(v) => handleMasterChange(v, false)}
            onWheelStep={(dir) => handleMasterChange(masterVol + dir * 4, false)}
          />

          <span className="w-9 shrink-0 text-right text-xs font-bold tabular-nums text-fg">
            {masterMuted ? '0%' : `${masterVol}%`}
          </span>
        </div>
      </div>

      {/* Список запущенных приложений */}
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-2.5">
        {channels.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1.5 text-center text-xs text-muted">
            <Volume2 className="size-6 opacity-40" aria-hidden="true" />
            <span>{t('Нет активных аудиоприложений', 'No active audio apps')}</span>
          </div>
        ) : (
          channels.map((ch) => {
            const FallbackIcon = ICON_MAP[ch.iconHint] ?? Monitor
            const isBoosted = ch.volume > 100
            const maxRange = isBoosted ? 200 : 100
            const appPeak = dbToMeterFraction(Math.max(ch.peakLeftDb, ch.peakRightDb))
            return (
              <div
                key={ch.id}
                className="flex flex-col gap-1.5 rounded-md border border-line/70 bg-panel/60 px-2.5 py-2 transition-colors hover:border-accent/35"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    {!hideApps && ch.iconDataUrl ? (
                      <img src={ch.iconDataUrl} alt="" className="size-4 shrink-0 rounded-sm object-contain" />
                    ) : (
                      <FallbackIcon className="size-4 shrink-0 text-muted" aria-hidden="true" />
                    )}
                    <span
                      className="truncate text-xs font-semibold text-fg"
                      title={translateSystemChannelName(maskAppName(ch.name, ch.iconHint, hideApps), lang)}
                    >
                      {translateSystemChannelName(maskAppName(ch.name, ch.iconHint, hideApps), lang)}
                    </span>
                  </div>
                  <span
                    className={cn(
                      'shrink-0 text-[11px] font-bold tabular-nums',
                      ch.muted ? 'text-hot' : isBoosted ? 'text-accent' : 'text-fg/80',
                    )}
                  >
                    {ch.muted ? t('ВЫКЛ', 'MUTE') : `${ch.volume}%`}
                  </span>
                </div>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleChannelChange(ch.id, ch.volume, !ch.muted)}
                    aria-label={ch.muted ? `${t('Включить звук', 'Unmute')} ${ch.name}` : `${t('Заглушить', 'Mute')} ${ch.name}`}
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

                  <MeterSlider
                    value={ch.volume}
                    max={maxRange}
                    muted={ch.muted}
                    peakFraction={appPeak}
                    ariaLabel={`${t('Громкость', 'Volume')} ${ch.name}`}
                    onChange={(v) => handleChannelChange(ch.id, v, false)}
                    onWheelStep={(dir) =>
                      handleChannelChange(ch.id, Math.min(maxRange, Math.max(0, ch.volume + dir * 5)), false)
                    }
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
