import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Check,
  ChevronUp,
  Download,
  FolderOpen,
  Mic,
  Play,
  Plus,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import type { Equalizer } from '../hooks/use-equalizer'
import { useMeterSignal } from '../hooks/use-meter-signal'
import { cn } from '../lib/cn'
import { translateApoMessage, useLang, useT } from '../lib/i18n'
import {
  deleteMicPresetFile,
  exportPresetToDownloads,
  fetchMicPresetFiles,
  fetchMicVoiceTestStatus,
  isTauriRuntime,
  openPath,
  playMicVoiceTest,
  saveMicPresetFile,
  setMicCaptureActive,
  startMicVoiceTest,
  stopMicVoiceTest,
  type BackendUserMicPreset,
  type MicChannelMode,
  type MicVoiceTestStatus,
  type VoiceFxMode,
} from '../services/tauri'
import { PageHeader } from '../components/shell/page-header'
import { Knob } from '../components/ui/knob'
import { LevelMeter } from '../components/ui/level-meter'
import { MIC_PRO_PAYWALL_ENABLED, MicProBadge, MicProCrystalIcon, MicProModal } from '../components/ui/mic-pro'
import { Panel } from '../components/ui/panel'
import { SelectField } from '../components/ui/select-field'
import { Switch } from '../components/ui/switch'

type MicPreset = {
  id: string
  label: string
  labelEn: string
  detail: string
  detailEn: string
  inputGainDb: number
  gateThresholdDb: number
  noiseSuppression: boolean
  echoCancellation: boolean
  compressor: number
  deesser: number
  warmthDb: number
  presenceDb: number
  airDb: number
  hpfHz: number
  voiceFx: VoiceFxMode
  pitchSemitones?: number
  delayMix?: number
  reverbMix?: number
  isUser?: boolean
}

const USER_MIC_PRESETS_KEY = 'eqplus.userMicPresets.v1'

const BUILTIN_MIC_PRESETS: MicPreset[] = [
  {
    id: 'default',
    label: 'Стандартный (чистый)',
    labelEn: 'Default (Clean)',
    detail: '0 дБ, компрессор, EQ и эффекты выключены',
    detailEn: '0 dB, compressor, voice EQ & effects off',
    inputGainDb: 0,
    gateThresholdDb: -24,
    noiseSuppression: false,
    echoCancellation: false,
    compressor: 0,
    deesser: 0,
    warmthDb: 0,
    presenceDb: 0,
    airDb: 0,
    hpfHz: 0,
    voiceFx: 'none',
  },
  {
    id: 'broadcast',
    label: 'Радио / Подкаст (Broadcast)',
    labelEn: 'Radio / Podcast (Broadcast)',
    detail: 'Бархатный низ +4 дБ, плотный компрессор 55%, де-эссер 35%, HPF 80 Гц',
    detailEn: 'Warm +4 dB lows, 55% broadcast compressor, 35% de-esser, 80 Hz HPF',
    inputGainDb: 4,
    gateThresholdDb: -6,
    noiseSuppression: true,
    echoCancellation: false,
    compressor: 55,
    deesser: 35,
    warmthDb: 4,
    presenceDb: 1.5,
    airDb: 2,
    hpfHz: 80,
    voiceFx: 'none',
  },
  {
    id: 'studio',
    label: 'Студийный (GoXLR стиль)',
    labelEn: 'Studio (GoXLR Style)',
    detail: 'Сбалансированный голос: компрессор 40%, теплота +2, чёткость +2.5, воздух +2 дБ',
    detailEn: 'Balanced voice: 40% compressor, +2 warmth, +2.5 presence, +2 dB air',
    inputGainDb: 3,
    gateThresholdDb: -8,
    noiseSuppression: true,
    echoCancellation: false,
    compressor: 40,
    deesser: 30,
    warmthDb: 2,
    presenceDb: 2.5,
    airDb: 2,
    hpfHz: 80,
    voiceFx: 'none',
  },
  {
    id: 'esports',
    label: 'Киберспорт / Колл-ауты',
    labelEn: 'Esports / Clear Comms',
    detail: 'Срез бубнежа 120 Гц, чёткость +4 дБ, гейт от механики и компрессор 45%',
    detailEn: '120 Hz rumble cut, +4 dB presence, keyboard gate & 45% compressor',
    inputGainDb: 5,
    gateThresholdDb: 4,
    noiseSuppression: true,
    echoCancellation: true,
    compressor: 45,
    deesser: 25,
    warmthDb: -2,
    presenceDb: 4,
    airDb: 1.5,
    hpfHz: 120,
    voiceFx: 'none',
  },
  {
    id: 'discord',
    label: 'Игровой чат (Discord)',
    labelEn: 'Game Chat (Discord)',
    detail: '+3 дБ, мягкий гейт -6 дБ, компрессор 25%, шумодав и подавление эха',
    detailEn: '+3 dB, soft -6 dB gate, 25% compressor, noise & echo reduction',
    inputGainDb: 3,
    gateThresholdDb: -6,
    noiseSuppression: true,
    echoCancellation: true,
    compressor: 25,
    deesser: 15,
    warmthDb: 1,
    presenceDb: 1.5,
    airDb: 0.5,
    hpfHz: 80,
    voiceFx: 'none',
  },
  {
    id: 'quiet',
    label: 'Тихий микрофон (+12 дБ)',
    labelEn: 'Quiet Mic (+12 dB)',
    detail: 'Мощное усиление +12 дБ, компрессор 50% и защита от фона',
    detailEn: 'Strong +12 dB boost, 50% compressor & background suppression',
    inputGainDb: 12,
    gateThresholdDb: -4,
    noiseSuppression: true,
    echoCancellation: true,
    compressor: 50,
    deesser: 20,
    warmthDb: 1.5,
    presenceDb: 2,
    airDb: 1,
    hpfHz: 80,
    voiceFx: 'none',
  },
  {
    id: 'radio',
    label: 'Рация (Walkie-Talkie)',
    labelEn: 'Walkie-Talkie Radio',
    detail: 'Полосовой фильтр 340–2850 Гц + лёгкий хруст для игр и RP',
    detailEn: '340–2850 Hz bandpass filter + tactile grit for games & RP',
    inputGainDb: 4,
    gateThresholdDb: -2,
    noiseSuppression: true,
    echoCancellation: false,
    compressor: 60,
    deesser: 0,
    warmthDb: -4,
    presenceDb: 4,
    airDb: -4,
    hpfHz: 120,
    voiceFx: 'radio',
  },
  {
    id: 'megaphone',
    label: 'Мегафон / Басс-буст (Мем)',
    labelEn: 'Megaphone / Bass-Boost (Fun)',
    detail: 'Фановый перегруз + плотный бас под безопасным лимитером для Discord',
    detailEn: 'Fun overdrive + heavy bass under a safe limiter for Discord',
    inputGainDb: 10,
    gateThresholdDb: -4,
    noiseSuppression: false,
    echoCancellation: false,
    compressor: 75,
    deesser: 0,
    warmthDb: 8,
    presenceDb: 5,
    airDb: 0,
    hpfHz: 0,
    voiceFx: 'megaphone',
  },
]

const HPF_OPTIONS = [
  { value: 0, label: 'Выкл', labelEn: 'Off' },
  { value: 80, label: '80 Гц', labelEn: '80 Hz' },
  { value: 120, label: '120 Гц', labelEn: '120 Hz' },
]

const FX_OPTIONS: Array<{ value: VoiceFxMode; label: string; labelEn: string }> = [
  { value: 'none', label: 'Чистый', labelEn: 'Clean' },
  { value: 'radio', label: 'Рация', labelEn: 'Radio' },
  { value: 'megaphone', label: 'Мегафон', labelEn: 'Megaphone' },
]

const CHANNEL_MODE_OPTIONS: Array<{ value: MicChannelMode; label: string; labelEn: string }> = [
  { value: 'auto', label: 'Авто', labelEn: 'Auto' },
  { value: 'mono', label: 'Моно (L+R)', labelEn: 'Mono (L+R)' },
  { value: 'stereo', label: 'Стерео', labelEn: 'Stereo' },
]

function loadLocalUserMicPresets(): MicPreset[] {
  try {
    const raw = window.localStorage.getItem(USER_MIC_PRESETS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.map((p: BackendUserMicPreset) => ({
      id: p.id,
      label: p.name,
      labelEn: p.name,
      detail: `Свой пресет · ${p.inputGainDb >= 0 ? '+' : ''}${p.inputGainDb} дБ · компр. ${Math.round(p.compressor ?? 0)}%`,
      detailEn: `Custom preset · ${p.inputGainDb >= 0 ? '+' : ''}${p.inputGainDb} dB · comp ${Math.round(p.compressor ?? 0)}%`,
      inputGainDb: p.inputGainDb ?? 0,
      gateThresholdDb: p.gateThresholdDb ?? 0,
      noiseSuppression: Boolean(p.noiseSuppression),
      echoCancellation: Boolean(p.echoCancellation),
      compressor: p.compressor ?? 0,
      deesser: p.deesser ?? 0,
      warmthDb: p.warmthDb ?? 0,
      presenceDb: p.presenceDb ?? 0,
      airDb: p.airDb ?? 0,
      hpfHz: p.hpfHz ?? 0,
      voiceFx: p.voiceFx === 'radio' || p.voiceFx === 'megaphone' ? p.voiceFx : 'none',
      pitchSemitones: p.pitchSemitones ?? 0,
      delayMix: p.delayMix ?? 0,
      reverbMix: p.reverbMix ?? 0,
      isUser: true,
    }))
  } catch {
    return []
  }
}

function toBackendPreset(p: MicPreset): BackendUserMicPreset {
  return {
    id: p.id,
    name: p.label,
    inputGainDb: p.inputGainDb,
    gateThresholdDb: p.gateThresholdDb,
    noiseSuppression: p.noiseSuppression,
    echoCancellation: p.echoCancellation,
    compressor: p.compressor,
    deesser: p.deesser,
    warmthDb: p.warmthDb,
    presenceDb: p.presenceDb,
    airDb: p.airDb,
    hpfHz: p.hpfHz,
    voiceFx: p.voiceFx,
    pitchSemitones: p.pitchSemitones ?? 0,
    delayMix: p.delayMix ?? 0,
    reverbMix: p.reverbMix ?? 0,
  }
}

/** Вычисляет точный порог гейта в dBFS (идентично формуле в `MicVoiceDsp` / `eqplus_apo.dll`). */
function computeEffectiveGateDbfs(gateKnobDb: number, noiseSuppression: boolean): number | null {
  const gateDb = gateKnobDb <= -23 ? -96 : Math.max(-72, Math.min(-14, -46 + gateKnobDb * 1.15))
  const nsDb = noiseSuppression ? -38 : -96
  const eff = Math.max(gateDb, nsDb)
  return eff <= -70 ? null : eff
}

function ProKnobGate({
  locked,
  onUnlock,
  children,
}: {
  locked: boolean
  onUnlock: () => void
  children: React.ReactNode
}) {
  if (!locked) return <>{children}</>
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onUnlock()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onUnlock()
        }
      }}
      title="Доступно с подпиской MicPro"
      className="group relative cursor-pointer select-none"
    >
      <div className="pointer-events-none opacity-45 grayscale-[30%] transition-opacity group-hover:opacity-75">
        {children}
      </div>
      <span className="micpro-crystal-badge pointer-events-none absolute -right-1 -top-1 inline-flex items-center border border-slate-300/60 bg-[#0c1018]/95 px-1.5 py-0.5 shadow-[1px_1px_0_#1e293b]">
        <MicProCrystalIcon className="size-2.5" />
      </span>
    </div>
  )
}

export function MicrophoneView({ eq }: { eq: Equalizer }) {
  const [lang] = useLang()
  const t = useT()
  const mic = eq.mic
  const sim = useMeterSignal(mic.inputGainDb, 0, -24)
  const useLive = isTauriRuntime()

  const [userPresets, setUserPresets] = useState<MicPreset[]>(() => loadLocalUserMicPresets())
  const [selectedPresetId, setSelectedPresetId] = useState(BUILTIN_MIC_PRESETS[0].id)
  const [appliedPresetId, setAppliedPresetId] = useState<string | null>(null)
  const [creatingPreset, setCreatingPreset] = useState(false)
  const [draftPresetName, setDraftPresetName] = useState('')
  const [savedCurrentPresetId, setSavedCurrentPresetId] = useState<string | null>(null)
  const [exportedPath, setExportedPath] = useState<string | null>(null)
  const [confirmUninstall, setConfirmUninstall] = useState(false)
  const [proModalOpen, setProModalOpen] = useState(false)
  const [micHelpPos, setMicHelpPos] = useState<{ top: number; left: number; width: number } | null>(null)

  const openMicHelp = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect()
    const tipWidth = Math.min(360, Math.max(220, window.innerWidth - 32))
    const sidebarRight = window.innerWidth >= 700 ? 228 : 16
    const maxLeft = Math.max(16, window.innerWidth - tipWidth - 16)
    const minLeft = Math.min(sidebarRight, maxLeft)
    const desiredLeft = rect.left + rect.width / 2 - tipWidth / 2
    const left = Math.max(minLeft, Math.min(maxLeft, desiredLeft))
    const top = Math.min(window.innerHeight - 200, rect.bottom + 8)
    setMicHelpPos({ top: Math.max(12, top), left, width: tipWidth })
  }

  const [voiceTest, setVoiceTest] = useState<MicVoiceTestStatus>({
    state: 'idle',
    hasRecording: false,
    progress: 0,
    durationSec: 0,
    error: null,
  })

  const allPresets = useMemo(() => [...BUILTIN_MIC_PRESETS, ...userPresets], [userPresets])

  useEffect(() => {
    void setMicCaptureActive(true)
    void eq.refreshMicApoStatus()

    let mounted = true
    if (isTauriRuntime()) {
      void fetchMicPresetFiles().then((disk) => {
        if (!mounted || disk.length === 0) return
        const local = loadLocalUserMicPresets()
        const map = new Map<string, MicPreset>()
        for (const p of disk) {
          map.set(p.id, {
            id: p.id,
            label: p.name,
            labelEn: p.name,
            detail: `Свой пресет · ${p.inputGainDb >= 0 ? '+' : ''}${p.inputGainDb} дБ · компр. ${Math.round(p.compressor ?? 0)}%`,
            detailEn: `Custom preset · ${p.inputGainDb >= 0 ? '+' : ''}${p.inputGainDb} dB · comp ${Math.round(p.compressor ?? 0)}%`,
            inputGainDb: p.inputGainDb ?? 0,
            gateThresholdDb: p.gateThresholdDb ?? 0,
            noiseSuppression: Boolean(p.noiseSuppression),
            echoCancellation: Boolean(p.echoCancellation),
            compressor: p.compressor ?? 0,
            deesser: p.deesser ?? 0,
            warmthDb: p.warmthDb ?? 0,
            presenceDb: p.presenceDb ?? 0,
            airDb: p.airDb ?? 0,
            hpfHz: p.hpfHz ?? 0,
            voiceFx: p.voiceFx === 'radio' || p.voiceFx === 'megaphone' ? p.voiceFx : 'none',
            pitchSemitones: p.pitchSemitones ?? 0,
            delayMix: p.delayMix ?? 0,
            reverbMix: p.reverbMix ?? 0,
            isUser: true,
          })
        }
        for (const p of local) {
          if (!map.has(p.id)) {
            map.set(p.id, p)
            void saveMicPresetFile(toBackendPreset(p))
          }
        }
        const merged = Array.from(map.values())
        setUserPresets(merged)
        try {
          window.localStorage.setItem(USER_MIC_PRESETS_KEY, JSON.stringify(merged.map(toBackendPreset)))
        } catch {
          // ignore
        }
      })
    }

    return () => {
      mounted = false
      void setMicCaptureActive(false)
      void stopMicVoiceTest()
    }
  }, [eq.refreshMicApoStatus])

  // Опрос статуса 5-секундной пробы голоса пока идёт запись или воспроизведение
  useEffect(() => {
    if (!isTauriRuntime()) return
    const intervalMs = voiceTest.state === 'idle' ? 900 : 120
    const timer = window.setInterval(() => {
      void fetchMicVoiceTestStatus().then((st) => {
        if (st) setVoiceTest(st)
      })
    }, intervalMs)
    return () => window.clearInterval(timer)
  }, [voiceTest.state])

  const left = useLive ? eq.telemetry.micLeftDb : sim.left
  const right = useLive ? eq.telemetry.micRightDb : sim.right
  const device = eq.inputDevices.find((d) => d.id === mic.deviceId) ?? eq.inputDevices[0]
  const activePreset = allPresets.find((p) => p.id === selectedPresetId) ?? BUILTIN_MIC_PRESETS[0]
  const isLinux = eq.backendName === 'linux-pipewire'
  const micApoActive = eq.micApoStatus.attachedToDevice || eq.micApoStatus.processingLive
  const micModeSuffix = eq.micApoStatus.attachedMode ? ` (${eq.micApoStatus.attachedMode})` : ''
  const [showMicApoManage, setShowMicApoManage] = useState(false)
  const effectiveGateDbfs = computeEffectiveGateDbfs(mic.gateThresholdDb, mic.noiseSuppression)

  const applyPreset = (preset: MicPreset) => {
    const pro = !MIC_PRO_PAYWALL_ENABLED || eq.micPro
    eq.setMic({
      ...mic,
      inputGainDb: preset.inputGainDb,
      gateThresholdDb: preset.gateThresholdDb,
      noiseSuppression: preset.noiseSuppression,
      echoCancellation: preset.echoCancellation,
      compressor: preset.compressor,
      deesser: preset.deesser,
      warmthDb: preset.warmthDb,
      presenceDb: preset.presenceDb,
      airDb: preset.airDb,
      hpfHz: preset.hpfHz,
      voiceFx: preset.voiceFx,
      pitchSemitones: pro ? (preset.pitchSemitones ?? 0) : 0,
      delayMix: pro ? (preset.delayMix ?? 0) : 0,
      reverbMix: pro ? (preset.reverbMix ?? 0) : 0,
    })
    setAppliedPresetId(preset.id)
    window.setTimeout(() => setAppliedPresetId(null), 1800)
  }

  const handleSaveCustomPreset = () => {
    const clean = draftPresetName.trim()
    if (!clean) return
    const nextPreset: MicPreset = {
      id: `user-mic-${Date.now()}`,
      label: clean,
      labelEn: clean,
      detail: `Свой пресет · ${mic.inputGainDb >= 0 ? '+' : ''}${mic.inputGainDb} дБ · компр. ${Math.round(mic.compressor)}%`,
      detailEn: `Custom preset · ${mic.inputGainDb >= 0 ? '+' : ''}${mic.inputGainDb} dB · comp ${Math.round(mic.compressor)}%`,
      inputGainDb: mic.inputGainDb,
      gateThresholdDb: mic.gateThresholdDb,
      noiseSuppression: mic.noiseSuppression,
      echoCancellation: mic.echoCancellation,
      compressor: mic.compressor,
      deesser: mic.deesser,
      warmthDb: mic.warmthDb,
      presenceDb: mic.presenceDb,
      airDb: mic.airDb,
      hpfHz: mic.hpfHz,
      voiceFx: mic.voiceFx,
      pitchSemitones: mic.pitchSemitones,
      delayMix: mic.delayMix,
      reverbMix: mic.reverbMix,
      isUser: true,
    }
    const updated = [...userPresets, nextPreset]
    setUserPresets(updated)
    setSelectedPresetId(nextPreset.id)
    setDraftPresetName('')
    setCreatingPreset(false)
    try {
      window.localStorage.setItem(USER_MIC_PRESETS_KEY, JSON.stringify(updated.map(toBackendPreset)))
    } catch {
      // ignore
    }
    void saveMicPresetFile(toBackendPreset(nextPreset))
  }

  const handleUpdateCurrentPreset = () => {
    if (!activePreset.isUser) return
    const updatedPreset: MicPreset = {
      ...activePreset,
      detail: `Свой пресет · ${mic.inputGainDb >= 0 ? '+' : ''}${mic.inputGainDb} дБ · компр. ${Math.round(mic.compressor)}%`,
      detailEn: `Custom preset · ${mic.inputGainDb >= 0 ? '+' : ''}${mic.inputGainDb} dB · comp ${Math.round(mic.compressor)}%`,
      inputGainDb: mic.inputGainDb,
      gateThresholdDb: mic.gateThresholdDb,
      noiseSuppression: mic.noiseSuppression,
      echoCancellation: mic.echoCancellation,
      compressor: mic.compressor,
      deesser: mic.deesser,
      warmthDb: mic.warmthDb,
      presenceDb: mic.presenceDb,
      airDb: mic.airDb,
      hpfHz: mic.hpfHz,
      voiceFx: mic.voiceFx,
      pitchSemitones: mic.pitchSemitones,
      delayMix: mic.delayMix,
      reverbMix: mic.reverbMix,
      isUser: true,
    }
    const updated = userPresets.map((p) => (p.id === activePreset.id ? updatedPreset : p))
    setUserPresets(updated)
    try {
      window.localStorage.setItem(USER_MIC_PRESETS_KEY, JSON.stringify(updated.map(toBackendPreset)))
    } catch {
      // ignore
    }
    void saveMicPresetFile(toBackendPreset(updatedPreset))
    setSavedCurrentPresetId(activePreset.id)
    window.setTimeout(() => setSavedCurrentPresetId(null), 1600)
  }

  const handleDeleteCustomPreset = (id: string) => {
    const updated = userPresets.filter((p) => p.id !== id)
    setUserPresets(updated)
    if (selectedPresetId === id) setSelectedPresetId(BUILTIN_MIC_PRESETS[0].id)
    try {
      window.localStorage.setItem(USER_MIC_PRESETS_KEY, JSON.stringify(updated.map(toBackendPreset)))
    } catch {
      // ignore
    }
    void deleteMicPresetFile(id)
  }

  const handleExportCurrentMic = async () => {
    const baseName = (activePreset.label || 'eqplus-mic').replace(/[^\wа-яА-ЯёЁ-]+/g, '_')
    const payload = JSON.stringify(
      {
        format: 'eqplus-mic-preset-v1',
        name: activePreset.label,
        ...mic,
      },
      null,
      2,
    )
    const saved = await exportPresetToDownloads(`${baseName}_mic.json`, payload)
    if (saved) {
      setExportedPath(saved)
      window.setTimeout(() => setExportedPath(null), 6000)
    }
  }

  const handleResetMicKnobs = () => {
    eq.setMic({
      ...mic,
      inputGainDb: 0,
      gateThresholdDb: -24,
      compressor: 0,
      deesser: 0,
      warmthDb: 0,
      presenceDb: 0,
      airDb: 0,
      hpfHz: 0,
      voiceFx: 'none',
      pitchSemitones: 0,
      delayMix: 0,
      reverbMix: 0,
    })
  }

  const handleToggleVoiceRecord = async () => {
    if (voiceTest.state === 'recording' || voiceTest.state === 'playing') {
      await stopMicVoiceTest()
      setVoiceTest((prev) => ({ ...prev, state: 'idle', progress: 0 }))
    } else {
      try {
        setVoiceTest((prev) => ({ ...prev, state: 'recording', progress: 0, error: null }))
        await startMicVoiceTest()
      } catch (err) {
        setVoiceTest((prev) => ({
          ...prev,
          state: 'idle',
          error: typeof err === 'string' ? err : t('Ошибка записи микрофона', 'Mic recording error'),
        }))
      }
    }
  }

  const handlePlayVoiceTest = async () => {
    try {
      setVoiceTest((prev) => ({ ...prev, state: 'playing', progress: 0, error: null }))
      await playMicVoiceTest()
    } catch (err) {
      setVoiceTest((prev) => ({
        ...prev,
        state: 'idle',
        error: typeof err === 'string' ? err : t('Ошибка воспроизведения', 'Playback error'),
      }))
    }
  }

  const toggles = [
    {
      key: 'noiseSuppression',
      label: t('AI-шумоподавление (RNNoise)', 'AI noise suppression (RNNoise)'),
      detail: t(
        'Нейросеть в реальном времени вырезает шум кулеров, фона комнаты и клики прямо во время речи',
        'Real-time neural network removes fan, room noise, and clicks during speech',
      ),
    },
    {
      key: 'echoCancellation',
      label: t('Подавление эха', 'Echo cancellation'),
      detail: t('Для звонков и игр без наушников', 'For calls and gaming without headphones'),
    },
    {
      key: 'listenToDevice',
      label: t('Прослушивать микрофон', 'Listen to microphone'),
      detail: t('Направлять сигнал микрофона на выбранный выход в реальном времени', 'Route microphone signal to output in real time'),
    },
  ] as const

  const rawFormat = device?.format ?? t('48 кГц · 24-бит', '48 kHz · 24-bit')
  const formattedSpec = rawFormat.replace(/кГц/g, t('кГц', 'kHz')).replace(/бит/g, t('бит', 'bit'))

  return (
    <div className="flex h-full min-h-[600px] flex-col gap-3.5 overflow-y-auto p-5">
      <PageHeader
        title={t('Микрофон', 'Microphone')}
        description={`${t('Студийная системная обработка входа для Discord, OBS и игр', 'Studio system-wide input processing for Discord, OBS & games')} · ${formattedSpec}`}
        actions={
          <div className="flex items-end gap-3">
            {MIC_PRO_PAYWALL_ENABLED && (
              <MicProBadge active={eq.micPro} onClick={() => setProModalOpen(true)} className="mb-0.5" />
            )}
            <SelectField
              label={t('Устройство ввода', 'Input device')}
              value={device?.id ?? ''}
              onChange={(deviceId) => {
                eq.setMic({ ...mic, deviceId })
                window.setTimeout(() => void eq.refreshMicApoStatus(), 150)
              }}
              options={eq.inputDevices.map((d) => ({ value: d.id, label: d.name }))}
              icon={<Mic className="size-4" aria-hidden="true" />}
              className="w-72"
            />
          </div>
        }
      />

      {micApoActive && !eq.micApoStatus.dllOutdated && !showMicApoManage ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-panel px-4 py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <span className="size-2 shrink-0 rounded-full bg-ok shadow-[0_0_8px_var(--color-ok)]" aria-hidden="true" />
            <span className="text-sm font-medium text-fg">
              {isLinux ? t('PipeWire микрофон активен', 'PipeWire mic active') : t('Драйвер микрофона активен', 'Mic driver active')}
            </span>
            {micModeSuffix && (
              <span className="rounded border border-ok/40 bg-ok/12 px-1.5 py-0.5 font-mono text-[10px] uppercase text-ok">
                {eq.micApoStatus.attachedMode}
              </span>
            )}
            <span className="truncate text-xs text-muted">· {device?.name ?? t('Микрофон', 'Microphone')}</span>
            {eq.micApoMessage && <span className="text-xs font-medium text-ok">· {translateApoMessage(eq.micApoMessage, lang)}</span>}
          </div>
          <button
            type="button"
            onClick={() => setShowMicApoManage(true)}
            className="flex h-7 shrink-0 items-center gap-1.5 rounded border border-line bg-raised px-2.5 text-xs font-medium text-fg/80 transition-colors hover:border-accent/50 hover:text-fg"
          >
            <Settings className="size-3.5 text-muted" aria-hidden="true" />
            {t('Управление', 'Manage')}
          </button>
        </div>
      ) : (
      <Panel
        title={
          isLinux
            ? t('Системный микрофон PipeWire (Discord / OBS / Игры)', 'PipeWire System Microphone (Discord / OBS / Games)')
            : t('Системная обработка микрофона EQPlus Mic APO (Discord / OBS / Игры)', 'EQPlus Mic APO System Processing (Discord / OBS / Games)')
        }
        bodyClassName="flex flex-wrap items-center justify-between gap-4 px-5 py-3"
        actions={
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'border px-2 py-0.5 font-pixel text-[11px] uppercase',
                micApoActive ? 'border-ok/50 bg-ok/15 text-ok' : 'border-warn/50 bg-warn/10 text-warn',
              )}
            >
              {eq.micApoStatus.processingLive
                ? `${t('Активно обрабатывает микрофон', 'Processing mic live')}${micModeSuffix}`
                : eq.micApoStatus.attachedToDevice
                  ? `${t('Подключён к микрофону', 'Attached to mic')}${micModeSuffix}`
                  : t('Не активирован', 'Not activated')}
            </span>
            {micApoActive && !eq.micApoStatus.dllOutdated && (
              <button
                type="button"
                onClick={() => setShowMicApoManage(false)}
                title={t('Свернуть панель драйвера', 'Collapse driver panel')}
                className="inline-flex size-6 items-center justify-center rounded border border-line bg-base text-muted hover:border-accent/50 hover:text-fg"
              >
                <ChevronUp className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        }
      >
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-sm text-fg/75">
          <p className="text-[14px] font-semibold text-accent">
            {isLinux
              ? t(
                  'Создаёт виртуальный микрофон «EQPlus Microphone» (PipeWire) с фильтром гула, 3-полосным EQ и усилением.',
                  'Creates a virtual "EQPlus Microphone" (PipeWire) with rumble filter, 3-band EQ, and gain boost.',
                )
              : t(
                  'Применяет усиление (+24 дБ), компрессор, де-эссер, 3-полосный EQ, гейт и эффекты прямо в Windows.',
                  'Applies gain (+24 dB), compressor, de-esser, 3-band EQ, gate, and voice FX directly across Windows.',
                )}
            <span className="ml-2 inline-flex align-middle">
              <button
                type="button"
                aria-label={t('Подробнее о модуле микрофона', 'More about the mic module')}
                onMouseEnter={(e) => openMicHelp(e.currentTarget)}
                onMouseLeave={() => setMicHelpPos(null)}
                onFocus={(e) => openMicHelp(e.currentTarget)}
                onBlur={() => setMicHelpPos(null)}
                className="inline-flex size-5 items-center justify-center rounded-full border border-accent/50 bg-accent/10 text-[11px] font-bold leading-none text-accent transition-colors hover:border-accent hover:bg-accent/20"
              >
                <span aria-hidden="true">?</span>
              </button>
              {micHelpPos && (
                <div
                  style={{ top: micHelpPos.top, left: micHelpPos.left, width: micHelpPos.width }}
                  className="pointer-events-none fixed z-[100] rounded-md border border-accent/45 bg-[#12121a] p-3.5 text-left text-[13px] font-normal leading-relaxed text-fg/95 shadow-[0_12px_30px_-8px_rgba(0,0,0,0.95),0_0_18px_-8px_rgba(169,155,255,0.45)]"
                >
                  <p className="mb-1.5 text-[13px] font-bold text-accent">
                    {t('Как работает системный микрофон?', 'How does system mic processing work?')}
                  </p>
                  <p className="text-fg/80">
                    {isLinux
                      ? t(
                          'EQPlus создаёт виртуальный источник «EQPlus Microphone» в PipeWire с фильтром гула, EQ голоса и усилением. Выберите его в Discord, OBS или игре.',
                          'EQPlus creates a virtual "EQPlus Microphone" source in PipeWire with rumble cut, voice EQ, and gain. Select it in Discord, OBS, or your game.',
                        )
                      : t(
                          'Модуль встраивается прямо в драйвер выбранного микрофона Windows и обрабатывает голос в реальном времени (компрессор, де-эссер, 3-полосный EQ, гейт, эффекты и лимитер) для Discord, OBS, Telegram и игр без VB-Cable.',
                          'The module attaches directly to your Windows microphone driver and processes voice in real time (compressor, de-esser, 3-band EQ, gate, FX, and limiter) for Discord, OBS, Telegram, and games without VB-Cable.',
                        )}
                  </p>
                  {!isLinux && (
                    <p className="mt-1.5 text-fg/80">
                      <span className="font-semibold text-white">{t('Когда переустанавливать:', 'When to reinstall:')}</span>{' '}
                      {t(
                        'после обновлений EQPlus (если обновился драйвер), обновлений Windows или подключения нового USB-микрофона.',
                        'after EQPlus driver updates, Windows updates, or plugging in a new USB microphone.',
                      )}
                    </p>
                  )}
                </div>
              )}
            </span>
          </p>
          <span className="text-xs leading-relaxed text-fg/65">
            {micApoActive
              ? t(
                  `Активен для «${device?.name ?? 'Микрофон'}»${micModeSuffix}. Все настройки ниже работают в Discord, OBS, Telegram и играх в реальном времени.`,
                  `Active for "${device?.name ?? 'Microphone'}"${micModeSuffix}. All settings below apply to Discord, OBS, Telegram, and games in real time.`,
                )
              : isLinux
                ? t(
                    'Нажмите «Активировать», чтобы включить виртуальный микрофон PipeWire без прав root.',
                    'Click "Activate" to enable the PipeWire virtual microphone without root privileges.',
                  )
                : t(
                    'Нажмите «Активировать» и подтвердите UAC — EQPlus встроит Mic APO на выбранный микрофон без VB-Cable.',
                    'Click "Activate" and approve UAC — EQPlus will attach Mic APO to your selected microphone without VB-Cable.',
                  )}
          </span>
          {micApoActive && eq.micApoStatus.dllOutdated && (
            <span className="mt-1 inline-flex items-center gap-1.5 rounded border border-warn/50 bg-warn/12 px-2.5 py-1 text-xs font-medium text-warn">
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
              {t(
                'Доступна новая версия драйвера EQPlus — нажмите «Обновить драйвер», чтобы заработали новые эффекты и исправления.',
                'A newer EQPlus driver is available — click "Update driver" to enable the latest effects and fixes.',
              )}
            </span>
          )}
          {eq.micApoMessage && <span className="pt-0.5 text-xs font-medium text-ok">{translateApoMessage(eq.micApoMessage, lang)}</span>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={eq.micApoBusy}
            onClick={() => void eq.installMicApo()}
            className={cn(
              'btn-pixel flex h-9 items-center gap-2 border px-3 font-pixel text-xs uppercase text-base disabled:opacity-50',
              micApoActive && eq.micApoStatus.dllOutdated
                ? 'border-warn bg-warn'
                : 'border-accent bg-accent',
            )}
          >
            <ShieldCheck className="size-4" aria-hidden="true" />
            {eq.micApoBusy
              ? t('Установка...', 'Installing...')
              : micApoActive
                ? eq.micApoStatus.dllOutdated
                  ? t('Обновить драйвер', 'Update driver')
                  : t('Переустановить', 'Reinstall')
                : t('Активировать', 'Activate')}
          </button>
          {micApoActive && (
            <button
              type="button"
              disabled={eq.micApoBusy}
              onClick={() => setConfirmUninstall(true)}
              className="btn-pixel-red flex h-9 items-center gap-2 border border-hot/60 bg-hot/15 px-3 font-pixel text-xs uppercase text-hot hover:bg-hot/25 disabled:opacity-50"
            >
              <ShieldOff className="size-3.5" aria-hidden="true" />
              {t('Отключить', 'Disable')}
            </button>
          )}
        </div>
      </Panel>
      )}

      {confirmUninstall && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="mic-apo-uninstall-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
          onClick={() => setConfirmUninstall(false)}
        >
          <div
            className="w-full max-w-md rounded-lg border border-hot/40 bg-panel p-5 shadow-[0_20px_50px_-10px_rgba(0,0,0,0.9),0_0_24px_-8px_rgba(239,68,68,0.35)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-md border border-hot/40 bg-hot/15 text-hot">
                <AlertTriangle className="size-5" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-1.5">
                <h2 id="mic-apo-uninstall-title" className="text-base font-semibold text-fg">
                  {t('Отключить обработку микрофона?', 'Disable microphone processing?')}
                </h2>
                <p className="text-sm leading-relaxed text-muted">
                  {t(
                    'После отключения усиление, компрессор, EQ, гейт и эффекты перестанут работать в Discord, OBS и играх. Вернуть модуль можно в любой момент кнопкой «Активировать».',
                    'Once disabled, gain, compressor, EQ, gate, and FX will stop processing in Discord, OBS, and games. You can re-enable it anytime by clicking "Activate".',
                  )}
                </p>
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-2 rounded-md border border-accent/30 bg-accent/10 px-3.5 py-2.5 text-xs leading-relaxed text-fg/90">
              <div>
                <span className="font-semibold text-accent-soft">{t('Совет:', 'Tip:')}</span>{' '}
                {t(
                  'если вы просто хотите вернуть чистый звук без удаления драйвера — выберите пресет «Стандартный (чистый)».',
                  'if you only want clean sound without uninstalling the driver — select the "Default (Clean)" preset.',
                )}
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmUninstall(false)}
                className="btn-pixel flex h-9 items-center border border-line bg-raised px-4 font-pixel text-xs uppercase text-fg hover:border-accent/50"
              >
                {t('Отмена', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmUninstall(false)
                  void eq.uninstallMicApo()
                }}
                className="btn-pixel-red flex h-9 items-center gap-2 border border-hot/60 bg-hot/20 px-4 font-pixel text-xs uppercase text-hot hover:bg-hot/30"
              >
                <ShieldOff className="size-3.5" aria-hidden="true" />
                {t('Всё равно отключить', 'Disable anyway')}
              </button>
            </div>
          </div>
        </div>
      )}

      <Panel
        title={t('Пресеты микрофона', 'Microphone presets')}
        bodyClassName="flex flex-col gap-2.5 px-5 py-3"
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-end gap-2.5">
            {creatingPreset ? (
              <div className="flex flex-col gap-1">
                <span className="font-pixel text-[10px] uppercase tracking-wider text-muted">
                  {t('Новый пресет микрофона', 'New mic preset')}
                </span>
                <div className="flex h-9 items-center gap-1.5">
                  <input
                    type="text"
                    autoFocus
                    value={draftPresetName}
                    onChange={(e) => setDraftPresetName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveCustomPreset()
                      if (e.key === 'Escape') {
                        setCreatingPreset(false)
                        setDraftPresetName('')
                      }
                    }}
                    placeholder={t('Например, Мой голос...', 'e.g. My Voice...')}
                    className="h-9 w-52 rounded-md border border-accent/70 bg-raised px-2.5 text-sm text-fg outline-none placeholder:text-muted"
                  />
                  <button
                    type="button"
                    onClick={handleSaveCustomPreset}
                    title={t('Сохранить пресет', 'Save preset')}
                    className="flex h-9 w-9 items-center justify-center rounded-md border border-ok/50 bg-ok/15 text-ok hover:bg-ok/25"
                  >
                    <Check className="size-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingPreset(false)
                      setDraftPresetName('')
                    }}
                    title={t('Отмена', 'Cancel')}
                    className="flex h-9 w-9 items-center justify-center rounded-md border border-line bg-raised text-muted hover:text-fg"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            ) : (
              <>
                <SelectField
                  label={t('Профиль обработки', 'Processing profile')}
                  value={selectedPresetId}
                  onChange={(id) => {
                    setSelectedPresetId(id)
                    const found = allPresets.find((p) => p.id === id)
                    if (found) applyPreset(found)
                  }}
                  options={allPresets.map((p) => ({
                    value: p.id,
                    label: t(p.label, p.labelEn),
                    star: Boolean(p.isUser),
                    featured: p.id === 'broadcast' || p.id === 'studio',
                  }))}
                  className="w-72"
                />
                <button
                  type="button"
                  onClick={() => setCreatingPreset(true)}
                  title={t('Сохранить текущие настройки микрофона как свой пресет', 'Save current mic settings as a custom preset')}
                  className="btn-pixel flex h-9 w-9 items-center justify-center border border-accent/40 bg-raised text-accent hover:border-accent hover:text-fg"
                >
                  <Plus className="size-4" aria-hidden="true" />
                </button>
                {activePreset.isUser && (
                  <>
                    <button
                      type="button"
                      onClick={handleUpdateCurrentPreset}
                      title={t('Сохранить изменения в текущий выбранный пресет', 'Overwrite selected preset with current settings')}
                      className={cn(
                        'btn-pixel flex h-9 w-9 items-center justify-center border bg-raised transition-colors',
                        savedCurrentPresetId === activePreset.id
                          ? 'border-ok text-ok'
                          : 'border-accent/40 text-accent hover:border-accent hover:text-fg',
                      )}
                    >
                      {savedCurrentPresetId === activePreset.id ? (
                        <Check className="size-4" aria-hidden="true" />
                      ) : (
                        <Save className="size-4" aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteCustomPreset(activePreset.id)}
                      title={t('Удалить выбранный свой пресет', 'Delete selected custom preset')}
                      className="btn-pixel flex h-9 w-9 items-center justify-center border border-hot/40 bg-raised text-hot hover:border-hot"
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                    </button>
                  </>
                )}
                {isTauriRuntime() && (
                  <button
                    type="button"
                    onClick={() => void handleExportCurrentMic()}
                    title={t('Экспортировать текущие настройки микрофона в Загрузки (.json)', 'Export current mic settings to Downloads (.json)')}
                    className="btn-pixel flex h-9 w-9 items-center justify-center border border-accent/40 bg-raised text-accent hover:border-accent hover:text-fg"
                  >
                    <Download className="size-4" aria-hidden="true" />
                  </button>
                )}
                <span className="pb-2 text-xs leading-tight text-fg/65">{t(activePreset.detail, activePreset.detailEn)}</span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => applyPreset(activePreset)}
            className="btn-pixel flex h-9 shrink-0 items-center gap-2 border border-accent bg-accent px-4 font-pixel text-xs uppercase text-base"
          >
            {appliedPresetId === activePreset.id ? (
              <>
                <Check className="size-3.5" aria-hidden="true" />
                {t('Установлен', 'Applied')}
              </>
            ) : (
              <>
                <Sparkles className="size-3.5" aria-hidden="true" />
                {t('Установить пресет', 'Apply preset')}
              </>
            )}
          </button>
        </div>

        {exportedPath && (
          <div className="flex items-center justify-between gap-2 rounded-md border border-ok/40 bg-ok/10 px-3 py-1.5 text-xs text-ok">
            <span className="min-w-0 truncate">
              {t('Пресет микрофона сохранён:', 'Mic preset saved:')} <span className="font-mono">{exportedPath}</span>
            </span>
            <button
              type="button"
              onClick={() => void openPath(exportedPath.replace(/[/\\][^/\\]+$/, ''))}
              className="inline-flex shrink-0 items-center gap-1 rounded border border-ok/50 bg-ok/15 px-2 py-0.5 text-[11px] font-semibold text-ok hover:bg-ok/25"
            >
              <FolderOpen className="size-3" aria-hidden="true" />
              {t('Открыть папку', 'Open folder')}
            </button>
          </div>
        )}
      </Panel>

      <div className="grid min-h-0 flex-1 grid-cols-[1fr_15rem] gap-3.5">
        <div className="flex flex-col gap-3.5">
          <Panel
            title={t('Входной каскад и тон голоса', 'Input stage & voice tone')}
            actions={
              <button
                type="button"
                onClick={handleResetMicKnobs}
                className="inline-flex items-center gap-1 rounded border border-line bg-raised px-2 py-0.5 text-[11px] text-muted transition-colors hover:border-accent/50 hover:text-fg"
              >
                <RotateCcw className="size-3" aria-hidden="true" />
                {t('Сброс', 'Reset')}
              </button>
            }
            bodyClassName="grid grid-cols-2 sm:grid-cols-5 justify-items-center gap-x-2 gap-y-4 px-5 py-4"
          >
            <Knob
              label={t('Усиление', 'Gain')}
              size={60}
              value={mic.inputGainDb}
              min={-24}
              max={24}
              defaultValue={0}
              onChange={(inputGainDb) => eq.setMic({ ...mic, inputGainDb })}
            />
            <Knob
              label={t('Порог гейта', 'Noise Gate')}
              size={60}
              value={mic.gateThresholdDb}
              min={-24}
              max={24}
              defaultValue={0}
              onChange={(gateThresholdDb) => eq.setMic({ ...mic, gateThresholdDb })}
            />
            <Knob
              label={t('Компрессор', 'Compressor')}
              size={60}
              value={mic.compressor}
              min={0}
              max={100}
              step={1}
              defaultValue={0}
              formatValue={(v) => `${Math.round(v)}%`}
              onChange={(compressor) => eq.setMic({ ...mic, compressor })}
            />
            <Knob
              label={t('Де-эссер', 'De-Esser')}
              size={60}
              value={mic.deesser}
              min={0}
              max={100}
              step={1}
              defaultValue={0}
              formatValue={(v) => `${Math.round(v)}%`}
              onChange={(deesser) => eq.setMic({ ...mic, deesser })}
            />
            <ProKnobGate locked={MIC_PRO_PAYWALL_ENABLED && !eq.micPro} onUnlock={() => setProModalOpen(true)}>
              <Knob
                label={t('Питч', 'Pitch')}
                size={60}
                value={!MIC_PRO_PAYWALL_ENABLED || eq.micPro ? (mic.pitchSemitones ?? 0) : 0}
                min={-12}
                max={12}
                step={0.5}
                defaultValue={0}
                formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} ${t('ст', 'st')}`}
                onChange={(pitchSemitones) => eq.setMic({ ...mic, pitchSemitones })}
              />
            </ProKnobGate>
            <Knob
              label={t('Теплота', 'Warmth')}
              size={60}
              value={mic.warmthDb}
              min={-12}
              max={12}
              defaultValue={0}
              onChange={(warmthDb) => eq.setMic({ ...mic, warmthDb })}
            />
            <Knob
              label={t('Чёткость', 'Presence')}
              size={60}
              value={mic.presenceDb}
              min={-12}
              max={12}
              defaultValue={0}
              onChange={(presenceDb) => eq.setMic({ ...mic, presenceDb })}
            />
            <Knob
              label={t('Воздух', 'Air')}
              size={60}
              value={mic.airDb}
              min={-12}
              max={12}
              defaultValue={0}
              onChange={(airDb) => eq.setMic({ ...mic, airDb })}
            />
            <ProKnobGate locked={MIC_PRO_PAYWALL_ENABLED && !eq.micPro} onUnlock={() => setProModalOpen(true)}>
              <Knob
                label={t('Делей', 'Delay')}
                size={60}
                value={!MIC_PRO_PAYWALL_ENABLED || eq.micPro ? (mic.delayMix ?? 0) : 0}
                min={0}
                max={100}
                step={1}
                defaultValue={0}
                formatValue={(v) => `${Math.round(v)}%`}
                onChange={(delayMix) => eq.setMic({ ...mic, delayMix })}
              />
            </ProKnobGate>
            <ProKnobGate locked={MIC_PRO_PAYWALL_ENABLED && !eq.micPro} onUnlock={() => setProModalOpen(true)}>
              <Knob
                label={t('Реверб', 'Reverb')}
                size={60}
                value={!MIC_PRO_PAYWALL_ENABLED || eq.micPro ? (mic.reverbMix ?? 0) : 0}
                min={0}
                max={100}
                step={1}
                defaultValue={0}
                formatValue={(v) => `${Math.round(v)}%`}
                onChange={(reverbMix) => eq.setMic({ ...mic, reverbMix })}
              />
            </ProKnobGate>
          </Panel>

          <Panel title={t('Обработка и эффекты', 'Processing & effects')} bodyClassName="flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line px-4 py-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 font-pixel text-[11px] uppercase tracking-wider text-muted">
                  {t('Срез гула (HPF):', 'Rumble cut (HPF):')}
                  <span className="group relative inline-flex align-middle">
                    <button
                      type="button"
                      aria-label={t('Что такое срез гула (HPF)', 'What is rumble cut (HPF)')}
                      className="inline-flex size-4 items-center justify-center rounded-full border border-accent/50 bg-accent/10 text-[10px] font-bold leading-none text-accent transition-colors hover:border-accent hover:bg-accent/20"
                    >
                      <span aria-hidden="true">?</span>
                    </button>
                    <div className="pointer-events-none absolute bottom-full left-0 z-50 mb-2 w-80 rounded-md border border-accent/45 bg-[#12121a] p-3 text-left font-sans text-[12px] font-normal normal-case tracking-normal leading-relaxed text-fg/95 opacity-0 shadow-[0_12px_30px_-8px_rgba(0,0,0,0.95),0_0_18px_-8px_rgba(169,155,255,0.45)] transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
                      <p className="mb-1 text-[12px] font-bold text-accent">
                        {t('Что такое Срез гула (HPF)?', 'What is Rumble Cut (HPF)?')}
                      </p>
                      <p className="text-fg/80">
                        {t(
                          'Убирает самые низкие частоты, где нет речи, но есть гул системника/кулеров, удары по столу и задувание букв «П / Б».',
                          'Cuts sub-bass frequencies where there is no voice, removing PC fan hum, desk bumps, and plosives.',
                        )}
                      </p>
                      <p className="mt-1.5 text-fg/80">
                        <span className="font-semibold text-white">{t('80 Гц', '80 Hz')}</span> —{' '}
                        {t('мягко, сохраняет глубину голоса.', 'gentle, keeps voice warmth.')}
                        <br />
                        <span className="font-semibold text-white">{t('120 Гц', '120 Hz')}</span> —{' '}
                        {t('жёстче, максимум чистоты для игр и Discord.', 'tighter, cleanest for games & Discord.')}
                      </p>
                    </div>
                  </span>
                </span>
                <div className="inline-flex rounded border border-line bg-base p-0.5">
                  {HPF_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => eq.setMic({ ...mic, hpfHz: opt.value })}
                      className={cn(
                        'rounded-sm px-2.5 py-1 font-pixel text-[11px] uppercase transition-colors',
                        mic.hpfHz === opt.value
                          ? 'bg-accent text-base'
                          : 'text-muted hover:text-fg',
                      )}
                    >
                      {t(opt.label, opt.labelEn)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <span className="font-pixel text-[11px] uppercase tracking-wider text-muted">
                  {t('Голосовой эффект:', 'Voice FX:')}
                </span>
                <div className="inline-flex rounded border border-line bg-base p-0.5">
                  {FX_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => eq.setMic({ ...mic, voiceFx: opt.value })}
                      className={cn(
                        'rounded-sm px-2.5 py-1 font-pixel text-[11px] uppercase transition-colors',
                        mic.voiceFx === opt.value
                          ? opt.value === 'none'
                            ? 'bg-accent text-base'
                            : 'bg-warn text-base'
                          : 'text-muted hover:text-fg',
                      )}
                    >
                      {t(opt.label, opt.labelEn)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 font-pixel text-[11px] uppercase tracking-wider text-muted">
                  {t('Каналы входа:', 'Input channels:')}
                  <span className="group relative inline-flex">
                    <button
                      type="button"
                      aria-label={t('Что такое каналы входа?', 'What are input channels?')}
                      className="inline-flex size-4 items-center justify-center rounded-full border border-line bg-base text-[10px] font-bold text-muted transition-colors hover:border-accent hover:text-accent focus:outline-none"
                    >
                      ?
                    </button>
                    <div className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-2 hidden w-72 -translate-x-1/2 rounded-md border border-line bg-panel p-2.5 text-[11px] font-sans normal-case tracking-normal leading-relaxed text-fg/90 shadow-xl group-hover:block group-focus-within:block">
                      <div className="mb-1 font-semibold text-accent">
                        {t('Для звуковых карт (Focusrite, MiniFuse и др.)', 'For audio interfaces (Focusrite, MiniFuse, etc.)')}
                      </div>
                      <p>
                        {t(
                          'Если на ноутбуке или USB-микрофоне — оставьте АВТО. Если у вас 2-канальная звуковуха и микрофон звучит только в левом ухе — включите АВТО или МОНО (L+R), чтобы звук шёл по центру.',
                          'Leave on AUTO for laptop or USB mics. For 2-channel audio interfaces where mic is only in the left ear, use AUTO or MONO (L+R) to center it.',
                        )}
                      </p>
                    </div>
                  </span>
                </span>
                <div className="inline-flex rounded border border-line bg-base p-0.5">
                  {CHANNEL_MODE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => eq.setMic({ ...mic, channelMode: opt.value })}
                      title={
                        opt.value === 'mono'
                          ? t('Принудительно сводить микрофон по центру в оба уха (для Focusrite 1+2 и др.)', 'Force mic centered in both ears')
                          : opt.value === 'stereo'
                            ? t('Оставить левый и правый каналы раздельно', 'Keep left and right channels separate')
                            : t('Автоматически дублировать 1-канальный микрофон в оба уха', 'Automatically mirror single-channel mic to both ears')
                      }
                      className={cn(
                        'rounded-sm px-2.5 py-1 font-pixel text-[11px] uppercase transition-colors',
                        (mic.channelMode ?? 'auto') === opt.value
                          ? 'bg-accent text-base'
                          : 'text-muted hover:text-fg',
                      )}
                    >
                      {t(opt.label, opt.labelEn)}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {toggles.map((item) => (
              <div key={item.key} className="flex items-center justify-between gap-4 border-b border-line px-4 py-2.5 last:border-b-0">
                <div className="flex flex-col gap-0.5">
                  <span className="text-[14px] font-medium text-fg">{item.label}</span>
                  <span className="text-[12px] leading-tight text-fg/65">{item.detail}</span>
                </div>
                <Switch
                  checked={mic[item.key]}
                  onChange={(v) => eq.setMic({ ...mic, [item.key]: v })}
                  label={item.label}
                />
              </div>
            ))}
          </Panel>
        </div>

        <Panel
          title={t('Уровень и тест', 'Level & voice test')}
          bodyClassName="flex flex-col justify-between gap-3 px-4 py-4"
        >
          <div className="flex min-h-[180px] flex-1 flex-col items-center gap-2">
            <div className="flex min-h-0 flex-1 justify-center gap-4">
              <LevelMeter label="L" level={left} peak={left} gateThresholdDb={effectiveGateDbfs} />
              <LevelMeter label="R" level={right} peak={right} gateThresholdDb={effectiveGateDbfs} />
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-muted">
              <span className="inline-block h-[2px] w-3 bg-warn" aria-hidden="true" />
              <span>
                {effectiveGateDbfs !== null
                  ? `${t('Гейт', 'Gate')}: ${effectiveGateDbfs.toFixed(0)} ${t('дБ', 'dB')}`
                  : t('Гейт выкл', 'Gate off')}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-2 border-t border-line pt-3">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-pixel uppercase tracking-wider text-muted">
                {t('Тест голоса (5 сек)', 'Voice check (5s)')}
              </span>
              {voiceTest.state !== 'idle' && (
                <span className={cn('font-mono text-[11px]', voiceTest.state === 'recording' ? 'text-hot' : 'text-accent-soft')}>
                  {Math.round(voiceTest.progress * 100)}%
                </span>
              )}
            </div>

            <div className="h-1.5 w-full overflow-hidden rounded-full bg-raised">
              <div
                className={cn(
                  'h-full transition-[width] duration-100',
                  voiceTest.state === 'recording' ? 'bg-hot' : 'bg-accent',
                )}
                style={{ width: `${Math.round((voiceTest.state === 'idle' ? 0 : voiceTest.progress) * 100)}%` }}
              />
            </div>

            <button
              type="button"
              onClick={() => void handleToggleVoiceRecord()}
              className={cn(
                'flex h-8 w-full items-center justify-center gap-1.5 rounded border font-pixel text-[11px] uppercase transition-colors',
                voiceTest.state === 'recording'
                  ? 'border-hot bg-hot/20 text-hot'
                  : 'border-accent/50 bg-accent/15 text-accent-soft hover:bg-accent/25',
              )}
            >
              {voiceTest.state === 'recording' || voiceTest.state === 'playing' ? (
                <>
                  <Square className="size-3 fill-current" aria-hidden="true" />
                  {voiceTest.state === 'recording' ? t('Стоп записи', 'Stop recording') : t('Стоп', 'Stop')}
                </>
              ) : (
                <>
                  <Mic className="size-3.5" aria-hidden="true" />
                  {t('Записать пробу', 'Record sample')}
                </>
              )}
            </button>

            {voiceTest.hasRecording && voiceTest.state === 'idle' && (
              <button
                type="button"
                onClick={() => void handlePlayVoiceTest()}
                className="flex h-8 w-full items-center justify-center gap-1.5 rounded border border-line bg-raised font-pixel text-[11px] uppercase text-fg transition-colors hover:border-accent/60 hover:text-accent-soft"
              >
                <Play className="size-3 fill-current" aria-hidden="true" />
                {t(`Повторить (${voiceTest.durationSec.toFixed(1)}с)`, `Replay (${voiceTest.durationSec.toFixed(1)}s)`)}
              </button>
            )}

            {voiceTest.error && <span className="text-[11px] text-hot">{voiceTest.error}</span>}
          </div>
        </Panel>
      </div>

      {MIC_PRO_PAYWALL_ENABLED && (
        <MicProModal
          open={proModalOpen}
          onClose={() => setProModalOpen(false)}
          active={eq.micPro}
          onTogglePreview={(next) => void eq.setMicPro(next)}
        />
      )}
    </div>
  )
}
