import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import {
  BAND_LIMIT,
  PRESETS,
  QUICK_BAND_GROUPS,
  clamp,
  deriveQuickFromBands,
  getPresetName,
  settingsFromPreset,
  type EqSettings,
  type Preset,
  type QuickKey,
} from '../lib/eq'
import { useLang } from '../lib/i18n'
import { INPUT_DEVICES, OUTPUT_DEVICES, type OutputDevice } from '../lib/devices'
import {
  deleteUserPresetFile,
  fetchApoStatus,
  fetchMicApoStatus,
  fetchOutputDevices,
  fetchTelemetry,
  fetchUserPresetFiles,
  getInitialState,
  installEqplusApo,
  installEqplusMicApo,
  isTauriRuntime,
  pushEqSettings,
  pushMicPro,
  pushMicSettings,
  pushOutputDevice,
  pushPreferences,
  saveUserPresetFile,
  toggleTestSound,
  uninstallEqplusApo,
  uninstallEqplusMicApo,
  type ApoInstallMode,
  type BackendEqSettings,
  type BackendInputDevice,
  type BackendMicSettings,
  type BackendOutputDevice,
  type BackendPreferences,
  type NativeApoStatus,
  type TelemetrySnapshot,
} from '../services/tauri'

export const CUSTOM_PRESET_ID = 'custom'
const USER_PRESETS_KEY = 'eqplus.customPresets.v1'

export type UserPreset = Preset & { outputGainDb?: number }

function loadUserPresets(): UserPreset[] {
  try {
    const raw = window.localStorage.getItem(USER_PRESETS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

const FALLBACK_OUTPUT_DEVICES: BackendOutputDevice[] = OUTPUT_DEVICES.map((d, idx) => ({
  ...d,
  isDefault: idx === 0,
  sampleRate: 48000,
  channels: 2,
}))

const FALLBACK_INPUT_DEVICES: BackendInputDevice[] = INPUT_DEVICES.map((d, idx) => ({
  ...d,
  isDefault: idx === 0,
}))

const DEFAULT_PREFERENCES: BackendPreferences = {
  startup: false,
  tray: true,
  trayMixer: true,
  autoSwitchDevice: true,
  limiter: true,
  earProtection: false,
  perDevice: false,
  sampleRate: 48000,
  bufferSize: 256,
}

const DEFAULT_MIC: BackendMicSettings = {
  deviceId: '',
  inputGainDb: 0,
  gateThresholdDb: -6,
  noiseSuppression: true,
  echoCancellation: false,
  listenToDevice: false,
  compressor: 0,
  deesser: 0,
  warmthDb: 0,
  presenceDb: 0,
  airDb: 0,
  hpfHz: 0,
  voiceFx: 'none',
  channelMode: 'auto',
  pitchSemitones: 0,
  delayMix: 0,
  reverbMix: 0,
}

const DEFAULT_TELEMETRY: TelemetrySnapshot = {
  leftDb: -60,
  rightDb: -60,
  peakLeftDb: -60,
  peakRightDb: -60,
  clipping: false,
  micLeftDb: -60,
  micRightDb: -60,
  spectrum: Array.from({ length: 48 }, () => -72),
  latencyMs: 3.2,
  cpuPercent: 0.4,
  engineMode: 'Browser Preview',
  apoActive: false,
  liveAudioActive: false,
}

const DEFAULT_APO_STATUS: NativeApoStatus = {
  dllBundled: false,
  dllInstalled: false,
  attachedToDevice: false,
  attachedMode: '',
  processingLive: false,
  activeSampleRate: 0,
  activeChannels: 0,
  deviceGuid: '',
}

export function useEqualizer() {
  const [settings, setSettings] = useState<EqSettings>(() => settingsFromPreset(PRESETS[1]))
  const [presetId, setPresetId] = useState(PRESETS[1].id)
  const [enabled, setEnabledState] = useState(true)
  const [outputGain, setOutputGainState] = useState(0)
  const [mono, setMono] = useState(false)
  const [balance, setBalance] = useState(0)
  const [devices, setDevices] = useState<BackendOutputDevice[]>(FALLBACK_OUTPUT_DEVICES)
  const [inputDevices, setInputDevices] = useState<BackendInputDevice[]>(FALLBACK_INPUT_DEVICES)
  const [deviceId, setDeviceIdState] = useState(FALLBACK_OUTPUT_DEVICES[0].id)
  const [preferences, setPreferencesState] = useState<BackendPreferences>(DEFAULT_PREFERENCES)
  const [mic, setMicState] = useState<BackendMicSettings>(DEFAULT_MIC)
  const [micPro, setMicProState] = useState(false)
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(DEFAULT_TELEMETRY)
  const [backendName, setBackendName] = useState<string>('windows-wasapi')
  const [backendReady, setBackendReady] = useState(false)
  const [testSoundPlaying, setTestSoundPlaying] = useState(false)
  const [apoStatus, setApoStatus] = useState<NativeApoStatus>(DEFAULT_APO_STATUS)
  const [apoBusy, setApoBusy] = useState(false)
  const [apoMessage, setApoMessage] = useState<string | null>(null)
  const [micApoStatus, setMicApoStatus] = useState<NativeApoStatus>(DEFAULT_APO_STATUS)
  const [micApoBusy, setMicApoBusy] = useState(false)
  const [micApoMessage, setMicApoMessage] = useState<string | null>(null)
  const [userPresets, setUserPresets] = useState<UserPreset[]>(() => loadUserPresets())
  const devicePresetsRef = useRef<Record<string, string>>({})

  const hydratedRef = useRef(false)
  const lastSyncedEqKeyRef = useRef('')

  // Загружаем сохранённое состояние и реальные аудиоустройства Windows из Rust-бэкенда.
  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const payload = await getInitialState()
        if (!active || !payload) return

        if (payload.outputDevices.length > 0) {
          setDevices(payload.outputDevices)
        }
        if (payload.inputDevices.length > 0) {
          setInputDevices(payload.inputDevices)
        }

        const st = payload.state
        const hydratedBands = st.eq.bands.length === 10 ? st.eq.bands : settingsFromPreset(PRESETS[1]).bands
        setSettings({
          bands: hydratedBands,
          ...deriveQuickFromBands(hydratedBands),
        })
        setEnabledState(st.eq.enabled)
        setOutputGainState(st.eq.outputGainDb)
        setMono(Boolean(st.eq.mono))
        setBalance(typeof st.eq.balance === 'number' ? st.eq.balance : 0)
        setPresetId(st.presetId || CUSTOM_PRESET_ID)
        setPreferencesState(st.preferences)
        setMicProState(Boolean(st.micPro))
        devicePresetsRef.current = st.devicePresets ?? {}

        const resolvedDevice =
          payload.outputDevices.find((d) => d.id === st.selectedDeviceId)?.id ??
          payload.outputDevices.find((d) => d.isDefault)?.id ??
          payload.outputDevices[0]?.id ??
          ''
        if (resolvedDevice) {
          setDeviceIdState(resolvedDevice)
        }

        const resolvedMic =
          payload.inputDevices.find((d) => d.id === st.mic.deviceId)?.id ??
          payload.inputDevices.find((d) => d.isDefault)?.id ??
          payload.inputDevices[0]?.id ??
          ''
        setMicState({
          ...DEFAULT_MIC,
          ...st.mic,
          voiceFx: st.mic.voiceFx === 'radio' || st.mic.voiceFx === 'megaphone' ? st.mic.voiceFx : 'none',
          channelMode: st.mic.channelMode === 'mono' || st.mic.channelMode === 'stereo' ? st.mic.channelMode : 'auto',
          pitchSemitones: typeof st.mic.pitchSemitones === 'number' ? st.mic.pitchSemitones : 0,
          delayMix: typeof st.mic.delayMix === 'number' ? st.mic.delayMix : 0,
          reverbMix: typeof st.mic.reverbMix === 'number' ? st.mic.reverbMix : 0,
          deviceId: resolvedMic,
        })
        if (payload.backend) setBackendName(payload.backend)
        hydratedRef.current = true
        setBackendReady(true)

        const [apo, micApo, diskPresets] = await Promise.all([
          fetchApoStatus(),
          fetchMicApoStatus(),
          fetchUserPresetFiles(),
        ])
        if (active && apo) setApoStatus(apo)
        if (active && micApo) setMicApoStatus(micApo)
        if (active) {
          const localPresets = loadUserPresets()
          const mergedMap = new Map<string, UserPreset>()
          for (const p of diskPresets) mergedMap.set(p.id, p)
          for (const p of localPresets) {
            if (!mergedMap.has(p.id)) {
              mergedMap.set(p.id, p)
              void saveUserPresetFile(p)
            }
          }
          const merged = Array.from(mergedMap.values())
          if (merged.length > 0) {
            setUserPresets(merged)
            try {
              window.localStorage.setItem(USER_PRESETS_KEY, JSON.stringify(merged))
            } catch {
              // ignore
            }
          }
        }
      } catch {
        // Игнорируем при запуске вне Tauri
      }
    })()

    return () => {
      active = false
    }
  }, [])

  // Опрашиваем телеметрию WASAPI в реальном времени (~25 кадров/с) внутри Tauri.
  useEffect(() => {
    if (!isTauriRuntime()) return
    let alive = true
    let inFlight = false

    const timer = window.setInterval(() => {
      if (inFlight || document.hidden) return
      inFlight = true
      void fetchTelemetry()
        .then((snap) => {
          if (alive && snap) setTelemetry(snap)
        })
        .catch(() => {})
        .finally(() => {
          inFlight = false
        })
    }, 40)

    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [])

  // Отправляем настройки EQ в Rust-бэкенд при любом изменении ползунков, крутилок, пресета или усиления.
  useEffect(() => {
    if (!isTauriRuntime() || !hydratedRef.current) return
    if (preferences.perDevice && deviceId) {
      devicePresetsRef.current[deviceId] = presetId
    }
    const payload: BackendEqSettings = {
      enabled,
      bands: settings.bands,
      bass: settings.bass,
      clarity: settings.clarity,
      treble: settings.treble,
      outputGainDb: outputGain,
      limiterEnabled: preferences.limiter,
      earProtection: Boolean(preferences.earProtection),
      mono,
      balance,
    }
    const syncKey = JSON.stringify([
      payload.enabled,
      payload.bands.map((b) => Number(b.toFixed(2))),
      Number(payload.outputGainDb.toFixed(2)),
      payload.limiterEnabled,
      payload.earProtection,
      payload.mono,
      Number(payload.balance.toFixed(1)),
      presetId,
    ])
    if (syncKey === lastSyncedEqKeyRef.current) return
    lastSyncedEqKeyRef.current = syncKey
    void pushEqSettings(payload, presetId, 'main')
  }, [enabled, settings, outputGain, mono, balance, preferences.limiter, preferences.earProtection, preferences.perDevice, deviceId, presetId])

  const setBand = useCallback((index: number, value: number) => {
    setSettings((s) => {
      const bands = s.bands.map((b, i) => (i === index ? value : b))
      return { bands, ...deriveQuickFromBands(bands) }
    })
    setPresetId(CUSTOM_PRESET_ID)
  }, [])

  const setQuick = useCallback((key: QuickKey, value: number) => {
    setSettings((s) => {
      const indices = QUICK_BAND_GROUPS[key]
      const currentAvg = s[key]
      const delta = value - currentAvg
      const bands = s.bands.map((b, i) => {
        if (!indices.includes(i)) return b
        const next = clamp(b + delta, -BAND_LIMIT, BAND_LIMIT)
        return Number((Math.round(next * 2) / 2).toFixed(1))
      })
      return {
        bands,
        ...deriveQuickFromBands(bands),
        [key]: value,
      }
    })
    setPresetId(CUSTOM_PRESET_ID)
  }, [])

  const resetQuick = useCallback((key: QuickKey) => {
    setSettings((s) => {
      const indices = QUICK_BAND_GROUPS[key]
      const bands = s.bands.map((b, i) => (indices.includes(i) ? 0 : b))
      return {
        bands,
        ...deriveQuickFromBands(bands),
        [key]: 0,
      }
    })
    setPresetId(CUSTOM_PRESET_ID)
  }, [])

  const allPresets = useMemo<UserPreset[]>(() => [...PRESETS, ...userPresets], [userPresets])

  const applyPreset = useCallback(
    (id: string) => {
      const preset = allPresets.find((p) => p.id === id)
      if (!preset) return
      setSettings(settingsFromPreset(preset))
      if (typeof preset.outputGainDb === 'number') {
        setOutputGainState(preset.outputGainDb)
      }
      setPresetId(id)
    },
    [allPresets],
  )

  const saveCustomPreset = useCallback(
    (rawName: string) => {
      const name = rawName.trim()
      if (!name) return
      const id = `user-${Date.now()}`
      const nextPreset: UserPreset = {
        id,
        name,
        bands: [...settings.bands],
        bass: settings.bass,
        clarity: settings.clarity,
        treble: settings.treble,
        outputGainDb: outputGain,
      }
      setUserPresets((prev) => {
        const updated = [...prev, nextPreset]
        try {
          window.localStorage.setItem(USER_PRESETS_KEY, JSON.stringify(updated))
        } catch {
          // Игнорируем ошибки квоты localStorage
        }
        return updated
      })
      void saveUserPresetFile(nextPreset)
      setPresetId(id)
    },
    [settings, outputGain],
  )

  const importCustomPreset = useCallback(
    (rawName: string, bands: number[], importedGainDb?: number) => {
      const name = rawName.trim() || 'AutoEQ Preset'
      const normalizedBands = bands.slice(0, 10).map((b) => clamp(Number(b) || 0, -BAND_LIMIT, BAND_LIMIT))
      while (normalizedBands.length < 10) normalizedBands.push(0)
      const quick = deriveQuickFromBands(normalizedBands)
      const id = `user-${Date.now()}`
      const nextPreset: UserPreset = {
        id,
        name,
        bands: normalizedBands,
        ...quick,
        outputGainDb: importedGainDb,
      }
      setUserPresets((prev) => {
        const updated = [...prev, nextPreset]
        try {
          window.localStorage.setItem(USER_PRESETS_KEY, JSON.stringify(updated))
        } catch {
          // ignore
        }
        return updated
      })
      void saveUserPresetFile(nextPreset)
      setSettings({ bands: normalizedBands, ...quick })
      if (typeof importedGainDb === 'number') {
        setOutputGainState(importedGainDb)
      }
      setPresetId(id)
    },
    [],
  )

  const deleteCustomPreset = useCallback(
    (id: string) => {
      if (!id.startsWith('user-')) return
      setUserPresets((prev) => {
        const updated = prev.filter((p) => p.id !== id)
        try {
          window.localStorage.setItem(USER_PRESETS_KEY, JSON.stringify(updated))
        } catch {
          // Игнорируем ошибку, если устройство ещё не готово
        }
        return updated
      })
      void deleteUserPresetFile(id)
      if (presetId === id) {
        setPresetId(CUSTOM_PRESET_ID)
      }
    },
    [presetId],
  )

  const setEnabled = useCallback((next: boolean) => {
    setEnabledState(next)
  }, [])

  const setOutputGain = useCallback((next: number) => {
    setOutputGainState(next)
  }, [])

  const setDeviceId = useCallback(
    (id: string) => {
      const target = devices.find((d) => d.id === id)
      if (id === deviceId && target?.isDefault) {
        return
      }
      setDeviceIdState(id)
      if (preferences.perDevice) {
        const mapped = devicePresetsRef.current[id]
        if (mapped) {
          applyPreset(mapped)
        }
      }
      if (isTauriRuntime()) {
        void pushOutputDevice(id)
      }
    },
    [deviceId, devices, preferences.perDevice, applyPreset],
  )

  const refreshDevices = useCallback(async () => {
    if (!isTauriRuntime()) return
    const next = await fetchOutputDevices()
    if (next.length > 0) setDevices(next)
  }, [])

  useEffect(() => {
    if (!isTauriRuntime()) return
    let unlistenPrefs: (() => void) | undefined
    let unlistenDevice: (() => void) | undefined
    let unlistenEq: (() => void) | undefined
    let unlistenMicPro: (() => void) | undefined

    void listen<BackendPreferences>('preferences-updated', (event) => {
      setPreferencesState(event.payload)
    }).then((fn) => {
      unlistenPrefs = fn
    })

    void listen<boolean>('mic-pro-updated', (event) => {
      setMicProState(Boolean(event.payload))
    }).then((fn) => {
      unlistenMicPro = fn
    })

    void listen<string>('output-device-updated', (event) => {
      const nextId = event.payload
      if (!nextId) return
      setDeviceIdState((prev) => (prev === nextId ? prev : nextId))
      void refreshDevices()
      window.setTimeout(() => {
        void refreshDevices()
        void fetchApoStatus().then((apo) => {
          if (apo) setApoStatus(apo)
        })
      }, 150)
    }).then((fn) => {
      unlistenDevice = fn
    })

    void listen<BackendEqSettings & { presetId?: string; source?: string }>('eq-settings-updated', (event) => {
      const next = event.payload
      if (!next || next.source === 'main') return
      const nextBands = Array.isArray(next.bands) && next.bands.length === 10 ? next.bands : null
      const nextPreset = typeof next.presetId === 'string' && next.presetId ? next.presetId : undefined
      if (nextBands) {
        lastSyncedEqKeyRef.current = JSON.stringify([
          next.enabled,
          nextBands.map((b) => Number(b.toFixed(2))),
          Number((typeof next.outputGainDb === 'number' ? next.outputGainDb : 0).toFixed(2)),
          Boolean(next.limiterEnabled),
          Boolean(next.earProtection),
          Boolean(next.mono),
          Number((typeof next.balance === 'number' ? next.balance : 0).toFixed(1)),
          nextPreset ?? presetId,
        ])
      }
      setEnabledState((prev) => (prev === next.enabled ? prev : next.enabled))
      if (nextBands) {
        setSettings((prev) => {
          const same = prev.bands.every((b, i) => Math.abs(b - nextBands[i]) < 1e-4)
          if (same) return prev
          return { bands: [...nextBands], ...deriveQuickFromBands(nextBands) }
        })
      }
      if (typeof next.outputGainDb === 'number' && Number.isFinite(next.outputGainDb)) {
        setOutputGainState((prev) => (Math.abs(prev - next.outputGainDb) < 1e-4 ? prev : next.outputGainDb))
      }
      if (typeof next.mono === 'boolean') {
        setMono((prev) => (prev === next.mono ? prev : Boolean(next.mono)))
      }
      if (typeof next.balance === 'number' && Number.isFinite(next.balance)) {
        setBalance((prev) => (Math.abs(prev - next.balance) < 1e-4 ? prev : next.balance))
      }
      if (nextPreset) {
        setPresetId((prev) => (prev === nextPreset ? prev : nextPreset))
      }
    }).then((fn) => {
      unlistenEq = fn
    })

    return () => {
      unlistenPrefs?.()
      unlistenDevice?.()
      unlistenEq?.()
      unlistenMicPro?.()
    }
  }, [refreshDevices])

  const setPreferences = useCallback((next: BackendPreferences) => {
    setPreferencesState(next)
    if (isTauriRuntime()) {
      void pushPreferences(next)
    }
  }, [])

  const setMic = useCallback((next: BackendMicSettings) => {
    setMicState(next)
    if (isTauriRuntime()) {
      void pushMicSettings(next)
    }
  }, [])

  const setMicPro = useCallback(async (enabled: boolean) => {
    setMicProState(enabled)
    if (isTauriRuntime()) {
      try {
        const res = await pushMicPro(enabled)
        setMicProState(res)
      } catch {
        // ignore
      }
    }
  }, [])

  const handleToggleTestSound = useCallback(async () => {
    if (!isTauriRuntime()) return
    const next = await toggleTestSound()
    setTestSoundPlaying(next)
  }, [])

  const refreshApoStatus = useCallback(async () => {
    if (!isTauriRuntime()) return
    const status = await fetchApoStatus()
    if (status) setApoStatus(status)
  }, [])

  const installApo = useCallback(async (mode: ApoInstallMode = 'auto') => {
    if (!isTauriRuntime() || apoBusy) return
    setApoBusy(true)
    setApoMessage(null)
    try {
      const msg = await installEqplusApo(mode)
      setApoMessage(msg)
      await refreshApoStatus()
    } catch (err) {
      setApoMessage(typeof err === 'string' ? err : 'Не удалось активировать системный драйвер EQPLUS.')
    } finally {
      setApoBusy(false)
    }
  }, [apoBusy, refreshApoStatus])

  const uninstallApo = useCallback(async () => {
    if (!isTauriRuntime() || apoBusy) return
    setApoBusy(true)
    setApoMessage(null)
    try {
      const msg = await uninstallEqplusApo()
      setApoMessage(msg)
      await refreshApoStatus()
    } catch (err) {
      setApoMessage(typeof err === 'string' ? err : 'Не удалось отключить системный драйвер.')
    } finally {
      setApoBusy(false)
    }
  }, [apoBusy, refreshApoStatus])

  const refreshMicApoStatus = useCallback(async () => {
    if (!isTauriRuntime()) return
    const status = await fetchMicApoStatus()
    if (status) setMicApoStatus(status)
  }, [])

  const installMicApo = useCallback(async () => {
    if (!isTauriRuntime() || micApoBusy) return
    setMicApoBusy(true)
    setMicApoMessage(null)
    try {
      const msg = await installEqplusMicApo()
      setMicApoMessage(msg)
      await refreshMicApoStatus()
    } catch (err) {
      setMicApoMessage(typeof err === 'string' ? err : 'Не удалось активировать системную обработку микрофона.')
    } finally {
      setMicApoBusy(false)
    }
  }, [micApoBusy, refreshMicApoStatus])

  const uninstallMicApo = useCallback(async () => {
    if (!isTauriRuntime() || micApoBusy) return
    setMicApoBusy(true)
    setMicApoMessage(null)
    try {
      const msg = await uninstallEqplusMicApo()
      setMicApoMessage(msg)
      await refreshMicApoStatus()
    } catch (err) {
      setMicApoMessage(typeof err === 'string' ? err : 'Не удалось отключить обработку микрофона.')
    } finally {
      setMicApoBusy(false)
    }
  }, [micApoBusy, refreshMicApoStatus])

  const device: OutputDevice = useMemo(
    () => devices.find((d) => d.id === deviceId) ?? devices[0] ?? FALLBACK_OUTPUT_DEVICES[0],
    [devices, deviceId],
  )
  const [lang] = useLang()
  const activePresetObj = allPresets.find((p) => p.id === presetId)
  const presetName = activePresetObj ? getPresetName(activePresetObj, lang) : lang === 'en' ? 'Custom' : 'Свой'

  const averageBoost = useMemo(() => {
    const bandAvg = settings.bands.reduce((a, b) => a + b, 0) / settings.bands.length
    return bandAvg + (settings.bass + settings.clarity + settings.treble) / 3
  }, [settings])

  return {
    settings,
    presetId,
    presetName,
    userPresets,
    allPresets,
    enabled,
    outputGain,
    mono,
    balance,
    device,
    devices,
    inputDevices,
    preferences,
    mic,
    micPro,
    telemetry,
    backendName,
    backendReady,
    testSoundPlaying,
    apoStatus,
    apoBusy,
    apoMessage,
    clearApoMessage: () => setApoMessage(null),
    micApoStatus,
    micApoBusy,
    micApoMessage,
    averageBoost,
    setBand,
    setQuick,
    resetQuick,
    applyPreset,
    saveCustomPreset,
    importCustomPreset,
    deleteCustomPreset,
    setEnabled,
    setOutputGain,
    setMono,
    setBalance,
    setDeviceId,
    refreshDevices,
    setPreferences,
    setMic,
    setMicPro,
    toggleTestSound: handleToggleTestSound,
    refreshApoStatus,
    installApo,
    uninstallApo,
    refreshMicApoStatus,
    installMicApo,
    uninstallMicApo,
  }
}

export type Equalizer = ReturnType<typeof useEqualizer>
