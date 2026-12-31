import { useCallback, useEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import {
  AlertTriangle,
  Check,
  Headphones,
  Keyboard,
  Mic,
  Pencil,
  Play,
  Plus,
  Search,
  Square,
  Trash2,
  Volume2,
  X,
} from 'lucide-react'
import type { Equalizer } from '../hooks/use-equalizer'
import { cn } from '../lib/cn'
import { useLang, useT, type AppLang } from '../lib/i18n'
import {
  deleteSoundboardPad,
  fetchSoundboardState,
  isTauriRuntime,
  pickAndAddSoundboardPads,
  playSoundboardPad,
  saveSoundboardState,
  stopSoundboard,
  type SoundboardPad,
  type SoundboardState,
} from '../services/tauri'
import { PageHeader } from '../components/shell/page-header'
import { MIC_PRO_PAYWALL_ENABLED, MicProBadge, MicProModal } from '../components/ui/mic-pro'
import { Panel } from '../components/ui/panel'
import { Switch } from '../components/ui/switch'

const FREE_MAX_PADS = 5
const PRO_MAX_PADS = 20
const FREE_MAX_SEC = 10
const PRO_MAX_SEC = 60

const DEFAULT_STATE: SoundboardState = {
  masterVolume: 85,
  playLocally: true,
  stopHotkey: 'ctrl+shift+0',
  proUnlocked: false,
  pads: [
    {
      id: 'builtin-beep',
      name: 'Цензура (Бип)',
      filePath: 'builtin:beep',
      volume: 100,
      hotkey: '',
      durationMs: 650,
      builtin: true,
    },
    {
      id: 'builtin-ding',
      name: 'Звонок (Динь)',
      filePath: 'builtin:ding',
      volume: 100,
      hotkey: '',
      durationMs: 900,
      builtin: true,
    },
    {
      id: 'builtin-horn',
      name: 'Горн (Airhorn)',
      filePath: 'builtin:horn',
      volume: 95,
      hotkey: '',
      durationMs: 1100,
      builtin: true,
    },
    {
      id: 'builtin-boom',
      name: 'Эпик (Буум)',
      filePath: 'builtin:boom',
      volume: 100,
      hotkey: '',
      durationMs: 1300,
      builtin: true,
    },
  ],
}

const BUILTIN_PAD_NAMES_EN: Record<string, { ru: string; en: string }> = {
  'builtin:beep': { ru: 'Цензура (Бип)', en: 'Censor (Beep)' },
  'builtin:ding': { ru: 'Звонок (Динь)', en: 'Bell (Ding)' },
  'builtin:horn': { ru: 'Горн (Airhorn)', en: 'Airhorn' },
  'builtin:boom': { ru: 'Эпик (Буум)', en: 'Vine Boom (Epic)' },
}

function getPadDisplayName(pad: SoundboardPad, lang: AppLang): string {
  if (lang === 'en' && pad.builtin) {
    const mapped = BUILTIN_PAD_NAMES_EN[pad.filePath]
    if (mapped && pad.name === mapped.ru) {
      return mapped.en
    }
  }
  return pad.name
}

const RESERVED_HOTKEYS = new Set(['ctrl+shift+m', 'ctrl+shift+s', 'ctrl+shift+e'])

function formatDuration(ms: number, lang: AppLang): string {
  const unit = lang === 'en' ? 's' : 'с'
  if (!Number.isFinite(ms) || ms <= 0) return `0.0${unit}`
  if (ms < 10_000) {
    return `${(ms / 1000).toFixed(1)}${unit}`
  }
  const totalSec = Math.round(ms / 1000)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

function formatHotkeyLabel(combo: string): string {
  if (!combo) return ''
  return combo
    .split('+')
    .map((part) => {
      const p = part.trim().toLowerCase()
      if (p === 'ctrl' || p === 'control') return 'Ctrl'
      if (p === 'shift') return 'Shift'
      if (p === 'alt') return 'Alt'
      if (p.startsWith('num')) return `Num ${p.slice(3)}`
      return p.toUpperCase()
    })
    .join(' + ')
}

function keyEventToShortcut(e: KeyboardEvent): string | null {
  const code = e.code
  // Игнорируем одиночные модификаторы
  if (
    code === 'ControlLeft' ||
    code === 'ControlRight' ||
    code === 'ShiftLeft' ||
    code === 'ShiftRight' ||
    code === 'AltLeft' ||
    code === 'AltRight' ||
    code === 'MetaLeft' ||
    code === 'MetaRight'
  ) {
    return null
  }

  let mainKey: string | null = null
  if (/^F([1-9]|1[0-2])$/.test(code)) {
    mainKey = code.toLowerCase()
  } else if (/^Digit[0-9]$/.test(code)) {
    mainKey = code.slice(5)
  } else if (/^Numpad[0-9]$/.test(code)) {
    mainKey = `num${code.slice(6)}`
  } else if (/^Key[A-Z]$/.test(code)) {
    mainKey = code.slice(3).toLowerCase()
  } else if (code === 'Minus') {
    mainKey = '-'
  } else if (code === 'Equal') {
    mainKey = '='
  } else if (code === 'BracketLeft') {
    mainKey = '['
  } else if (code === 'BracketRight') {
    mainKey = ']'
  } else if (code === 'Insert') {
    mainKey = 'insert'
  } else if (code === 'Home') {
    mainKey = 'home'
  } else if (code === 'End') {
    mainKey = 'end'
  } else if (code === 'PageUp') {
    mainKey = 'pageup'
  } else if (code === 'PageDown') {
    mainKey = 'pagedown'
  }

  if (!mainKey) return null

  const parts: string[] = []
  if (e.ctrlKey) parts.push('ctrl')
  if (e.altKey) parts.push('alt')
  if (e.shiftKey) parts.push('shift')

  // Для обычных букв/цифр требуем хотя бы один модификатор (кроме F-клавиш и Numpad), чтобы не ломать печать текста
  const isFunctionOrNum = mainKey.startsWith('f') || mainKey.startsWith('num') || mainKey === 'insert'
  if (parts.length === 0 && !isFunctionOrNum) {
    return null
  }

  parts.push(mainKey)
  return parts.join('+')
}

type RingSliderProps = {
  value: number
  min?: number
  max?: number
  step?: number
  defaultValue?: number
  onChange: (value: number) => void
  title?: string
  compact?: boolean
}

/** Ползунок в стиле мини-микшера (кольцо с обводкой + акцентный центр). */
function RingSlider({ value, min = 0, max = 150, step = 1, defaultValue = 100, onChange, title, compact = false }: RingSliderProps) {
  const clamped = Math.max(min, Math.min(max, value))
  const pct = max > min ? ((clamped - min) / (max - min)) * 100 : 0

  return (
    <div
      title={title}
      onContextMenu={(e) => {
        e.preventDefault()
        onChange(Math.max(min, Math.min(max, defaultValue)))
      }}
      onWheel={(e) => {
        e.preventDefault()
        const dir = e.deltaY < 0 ? 1 : -1
        const next = Math.max(min, Math.min(max, Math.round((clamped + dir * Math.max(step, 5)) / step) * step))
        onChange(next)
      }}
      className={cn(
        'group/slider relative flex flex-1 items-center select-none',
        compact ? 'h-5' : 'h-6',
      )}
    >
      <div className={cn('relative w-full overflow-hidden rounded-full bg-base/90 border border-line/70', compact ? 'h-1.5' : 'h-2')}>
        <div
          className="h-full rounded-full bg-accent/70"
          style={{ width: `${pct}%` }}
        />
      </div>

      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-raised shadow-[0_2px_6px_rgba(0,0,0,0.65)]',
          compact ? 'size-[15px]' : 'size-[18px]',
        )}
        style={{ left: `${pct}%` }}
      >
        <span
          className={cn(
            'rounded-full bg-accent transition-transform duration-100 group-hover/slider:scale-110',
            compact ? 'size-2' : 'size-2.5',
          )}
        />
      </div>

      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.round(clamped)}
        onChange={(e) => onChange(Number(e.target.value))}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      />
    </div>
  )
}

type SoundboardViewProps = {
  eq: Equalizer
  onOpenMic: () => void
}

export function SoundboardView({ eq, onOpenMic }: SoundboardViewProps) {
  const [lang] = useLang()
  const t = useT()
  const [sb, setSb] = useState<SoundboardState>(DEFAULT_STATE)
  const [loaded, setLoaded] = useState(false)
  const [adding, setAdding] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [search, setSearch] = useState('')

  // Активно воспроизводящийся пад + таймер анимации прогресса
  const [activePadId, setActivePadId] = useState<string | null>(null)
  const [activeDurationMs, setActiveDurationMs] = useState<number>(0)
  const [playNonce, setPlayNonce] = useState(0)
  const clearTimerRef = useRef<number | null>(null)

  // Запись хоткея: либо pad.id, либо '__stop__'
  const [recordingHotkeyFor, setRecordingHotkeyFor] = useState<string | null>(null)

  // Переименование пада
  const [editingPadId, setEditingPadId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  const [proModalOpen, setProModalOpen] = useState(false)

  // Дебаунс сохранения громкости
  const saveTimerRef = useRef<number | null>(null)
  const latestStateRef = useRef<SoundboardState>(sb)
  latestStateRef.current = sb

  const persistNow = useCallback(async (next: SoundboardState) => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    try {
      const saved = await saveSoundboardState(next)
      if (saved) setSb(saved)
    } catch (err) {
      setErrorMsg(typeof err === 'string' ? err : t('Не удалось сохранить настройки саундборда', 'Failed to save soundboard settings'))
    }
  }, [t])

  const schedulePersist = useCallback((next: SoundboardState) => {
    setSb(next)
    latestStateRef.current = next
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current)
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null
      void saveSoundboardState(latestStateRef.current)
    }, 180)
  }, [])

  // Загрузка состояния при открытии вкладки
  useEffect(() => {
    let alive = true
    void fetchSoundboardState().then((res) => {
      if (!alive) return
      if (res) setSb(res)
      setLoaded(true)
    })
    void eq.refreshMicApoStatus()
    return () => {
      alive = false
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current)
        void saveSoundboardState(latestStateRef.current)
      }
    }
  }, [eq.refreshMicApoStatus])

  // Подписка на события воспроизведения (включая запуск по глобальным хоткеям из игр / трея)
  useEffect(() => {
    if (!isTauriRuntime()) return
    let unlisten: (() => void) | undefined
    void listen<{ padId: string | null; durationMs: number; stopped: boolean }>('soundboard-triggered', (ev) => {
      const { padId, durationMs, stopped } = ev.payload
      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current)
        clearTimerRef.current = null
      }
      if (stopped || !padId) {
        setActivePadId(null)
        setActiveDurationMs(0)
        return
      }
      setActivePadId(padId)
      setActiveDurationMs(Math.max(250, durationMs))
      setPlayNonce((n) => n + 1)
      clearTimerRef.current = window.setTimeout(() => {
        setActivePadId(null)
        setActiveDurationMs(0)
        clearTimerRef.current = null
      }, Math.max(250, durationMs))
    }).then((fn) => {
      unlisten = fn
    })
    return () => {
      unlisten?.()
      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current)
      }
    }
  }, [])

  // Захват клавиши для бинда хоткея
  useEffect(() => {
    if (!recordingHotkeyFor) return
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()

      if (e.code === 'Escape') {
        setRecordingHotkeyFor(null)
        return
      }
      if (e.code === 'Backspace' || e.code === 'Delete') {
        const cur = latestStateRef.current
        const next: SoundboardState =
          recordingHotkeyFor === '__stop__'
            ? { ...cur, stopHotkey: '' }
            : {
                ...cur,
                pads: cur.pads.map((p) => (p.id === recordingHotkeyFor ? { ...p, hotkey: '' } : p)),
              }
        setSb(next)
        void persistNow(next)
        setRecordingHotkeyFor(null)
        setErrorMsg(null)
        return
      }

      const combo = keyEventToShortcut(e)
      if (!combo) {
        setErrorMsg(
          t(
            'Используйте F1–F12, Numpad 0–9 или комбинацию с Ctrl / Alt / Shift (например Ctrl+Shift+1)',
            'Use F1–F12, Numpad 0–9, or a Ctrl / Alt / Shift combo (e.g. Ctrl+Shift+1)',
          ),
        )
        return
      }
      if (RESERVED_HOTKEYS.has(combo)) {
        setErrorMsg(
          t(
            'Эта комбинация занята системными хоткеями EQPlus (Ctrl+Shift+M/S/E)',
            'This shortcut is reserved by EQPlus global hotkeys (Ctrl+Shift+M/S/E)',
          ),
        )
        return
      }

      const cur = latestStateRef.current
      let next: SoundboardState
      if (recordingHotkeyFor === '__stop__') {
        next = {
          ...cur,
          stopHotkey: combo,
          pads: cur.pads.map((p) => (p.hotkey === combo ? { ...p, hotkey: '' } : p)),
        }
      } else {
        next = {
          ...cur,
          stopHotkey: cur.stopHotkey === combo ? '' : cur.stopHotkey,
          pads: cur.pads.map((p) => {
            if (p.id === recordingHotkeyFor) return { ...p, hotkey: combo }
            if (p.hotkey === combo) return { ...p, hotkey: '' }
            return p
          }),
        }
      }
      setSb(next)
      void persistNow(next)
      setRecordingHotkeyFor(null)
      setErrorMsg(null)
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [recordingHotkeyFor, persistNow, t])

  const handleAddFiles = async () => {
    if (adding) return
    setAdding(true)
    setErrorMsg(null)
    try {
      const updated = await pickAndAddSoundboardPads()
      if (updated) {
        setSb(updated)
      }
    } catch (err) {
      setErrorMsg(typeof err === 'string' ? err : t('Не удалось загрузить аудиофайл', 'Failed to load audio file'))
    } finally {
      setAdding(false)
    }
  }

  const handlePlay = async (pad: SoundboardPad) => {
    setErrorMsg(null)
    // Если есть отложенное сохранение громкости — сбрасываем его прямо перед воспроизведением
    if (saveTimerRef.current !== null) {
      await persistNow(latestStateRef.current)
    }
    try {
      const durationMs = await playSoundboardPad(pad.id)
      if (!isTauriRuntime()) {
        if (clearTimerRef.current !== null) window.clearTimeout(clearTimerRef.current)
        setActivePadId(pad.id)
        setActiveDurationMs(Math.max(250, durationMs))
        setPlayNonce((n) => n + 1)
        clearTimerRef.current = window.setTimeout(() => {
          setActivePadId(null)
          setActiveDurationMs(0)
        }, Math.max(250, durationMs))
      }
    } catch (err) {
      setErrorMsg(typeof err === 'string' ? err : t('Ошибка воспроизведения звука', 'Playback failed'))
    }
  }

  const handleStop = async () => {
    setErrorMsg(null)
    await stopSoundboard()
    if (clearTimerRef.current !== null) {
      window.clearTimeout(clearTimerRef.current)
      clearTimerRef.current = null
    }
    setActivePadId(null)
    setActiveDurationMs(0)
  }

  const handleDeletePad = async (padId: string) => {
    setErrorMsg(null)
    if (activePadId === padId) {
      await handleStop()
    }
    if (!isTauriRuntime()) {
      setSb((prev) => ({ ...prev, pads: prev.pads.filter((p) => p.id !== padId) }))
      return
    }
    try {
      const updated = await deleteSoundboardPad(padId)
      if (updated) setSb(updated)
    } catch (err) {
      setErrorMsg(typeof err === 'string' ? err : t('Не удалось удалить звук', 'Failed to delete sound'))
    }
  }

  const handlePadVolume = (padId: string, volume: number) => {
    const next: SoundboardState = {
      ...latestStateRef.current,
      pads: latestStateRef.current.pads.map((p) => (p.id === padId ? { ...p, volume } : p)),
    }
    schedulePersist(next)
  }

  const startRename = (pad: SoundboardPad) => {
    setEditingPadId(pad.id)
    setEditingName(pad.name)
  }

  const commitRename = () => {
    if (!editingPadId) return
    const trimmed = editingName.trim()
    if (trimmed) {
      const next: SoundboardState = {
        ...latestStateRef.current,
        pads: latestStateRef.current.pads.map((p) => (p.id === editingPadId ? { ...p, name: trimmed } : p)),
      }
      setSb(next)
      void persistNow(next)
    }
    setEditingPadId(null)
  }

  const micApo = eq.micApoStatus
  const micApoReady = Boolean(micApo?.attachedToDevice && micApo?.dllInstalled && !micApo?.dllOutdated)
  const micProActive = !MIC_PRO_PAYWALL_ENABLED || eq.micPro
  const customPadsCount = sb.pads.filter((p) => !p.builtin).length
  const maxCustomPads = micProActive ? PRO_MAX_PADS : FREE_MAX_PADS
  const maxClipSec = micProActive ? PRO_MAX_SEC : FREE_MAX_SEC
  const atPadLimit = customPadsCount >= maxCustomPads
  const filteredPads = search.trim()
    ? sb.pads.filter((p) => {
        const q = search.trim().toLowerCase()
        return p.name.toLowerCase().includes(q) || getPadDisplayName(p, lang).toLowerCase().includes(q)
      })
    : sb.pads

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-4 p-6">
      <PageHeader
        title={t('Саундборд', 'Soundboard')}
        description={t(
          'Звуковые эффекты и мемы прямо в микрофон (Discord, OBS, Telegram, игры) без виртуальных кабелей',
          'Play sound effects & memes straight into your microphone (Discord, OBS, games) with zero virtual cables',
        )}
        actions={
          <div className="flex shrink-0 items-center gap-2.5">
            <span className="whitespace-nowrap border border-line bg-panel px-2.5 py-1.5 font-mono text-[11px] tabular-nums text-muted">
              {customPadsCount}/{maxCustomPads} · {maxClipSec}{t('с', 's')}
            </span>
            {MIC_PRO_PAYWALL_ENABLED && (
              <MicProBadge active={micProActive} onClick={() => setProModalOpen(true)} />
            )}
            <button
              type="button"
              onClick={handleStop}
              disabled={!activePadId}
              title={
                sb.stopHotkey
                  ? `${t('Остановить воспроизведение', 'Stop playback')} (${formatHotkeyLabel(sb.stopHotkey)})`
                  : t('Остановить воспроизведение', 'Stop playback')
              }
              className={cn(
                'inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap border px-3.5 font-pixel text-xs uppercase',
                activePadId
                  ? 'btn-pixel-red border-hot/70 bg-hot/15 text-hot hover:bg-hot/25'
                  : 'btn-pixel border-accent/40 bg-raised text-muted opacity-65',
              )}
            >
              <Square className="size-3.5 fill-current" />
              {t('Стоп', 'Stop')}
            </button>
            <button
              type="button"
              onClick={atPadLimit && !micProActive ? () => setProModalOpen(true) : handleAddFiles}
              disabled={adding}
              className="btn-pixel inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap border border-accent bg-accent px-4 font-pixel text-xs uppercase text-base disabled:opacity-50"
            >
              <Plus className="size-3.5" strokeWidth={2.5} />
              {adding ? t('Загрузка...', 'Loading...') : t('Добавить звуки', 'Add Sounds')}
            </button>
          </div>
        }
      />

      {/* Компактный статус системного драйвера микрофона */}
      {micApo && micApo.dllOutdated ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-amber-500/40 bg-amber-500/10 px-4 py-2.5">
          <div className="flex items-center gap-2.5 text-xs text-amber-200">
            <AlertTriangle className="size-4 shrink-0 text-amber-400" />
            <span>
              {t(
                'Драйвер микрофона устарел — обновите его на вкладке «Микрофон», чтобы звуки саундборда шли в Discord, OBS и игры.',
                'Microphone driver is outdated — update it on the Microphone tab so soundboard audio streams to Discord, OBS and games.',
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenMic}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-sm border border-amber-400/50 bg-amber-400/15 px-3 text-[11px] font-semibold uppercase tracking-wider text-amber-200 hover:bg-amber-400/25"
          >
            <Mic className="size-3.5" />
            {t('Обновить драйвер', 'Update Driver')}
          </button>
        </div>
      ) : micApo && !micApoReady ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-line bg-panel px-4 py-2.5">
          <div className="flex items-center gap-2.5 text-xs text-fg/80">
            <Mic className="size-4 shrink-0 text-accent" />
            <span>
              {t(
                'Чтобы звуки слышали собеседники в Discord / OBS / играх, активируйте системный драйвер на вкладке «Микрофон». Сейчас слышно только вам.',
                'Activate the system driver on the Microphone tab so friends in Discord / OBS / games can hear your soundboard.',
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenMic}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-sm border border-line bg-raised px-3 text-[11px] font-semibold uppercase tracking-wider text-fg hover:border-accent/60"
          >
            {t('Открыть Микрофон', 'Open Microphone')}
          </button>
        </div>
      ) : micApoReady ? (
        <div className="flex items-center gap-2 rounded-sm border border-ok/30 bg-ok/10 px-3.5 py-2 text-xs text-ok">
          <span className="size-1.5 rounded-full bg-ok" />
          <span>
            {t(
              'EQPlus Mic APO активен — все звуки саундборда напрямую транслируются в микрофон (Discord, OBS, Telegram, игры)',
              'EQPlus Mic APO is active — soundboard clips stream straight into your microphone (Discord, OBS, games)',
            )}
          </span>
        </div>
      ) : null}

      {errorMsg && (
        <div className="flex items-center justify-between gap-3 rounded-sm border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs text-red-200">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-red-300 hover:text-white">
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {/* Панель управления саундбордом */}
      <Panel title={t('Управление и вывод', 'Controls & Output')} bodyClassName="p-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          {/* Громкость саундборда */}
          <div className="flex min-w-[220px] flex-1 items-center gap-3">
            <Volume2 className="size-4 shrink-0 text-accent" />
            <span className="shrink-0 text-xs font-medium text-fg/80">{t('Громкость', 'Master')}</span>
            <RingSlider
              value={sb.masterVolume}
              max={150}
              step={1}
              onChange={(masterVolume) => schedulePersist({ ...latestStateRef.current, masterVolume })}
            />
            <span className="w-11 shrink-0 text-right font-mono text-xs tabular-nums text-fg">
              {Math.round(sb.masterVolume)}%
            </span>
          </div>

          <div className="h-6 w-px bg-line hidden sm:block" />

          {/* Слышать себе */}
          <div className="flex items-center gap-2.5">
            <Headphones className="size-4 text-muted" />
            <span className="text-xs text-fg/85">{t('Слышать себе', 'Hear myself')}</span>
            <Switch
              checked={sb.playLocally}
              onChange={(checked) => {
                const next = { ...latestStateRef.current, playLocally: checked }
                setSb(next)
                void persistNow(next)
              }}
              label={t('Слышать себе', 'Hear myself')}
            />
          </div>

          <div className="h-6 w-px bg-line hidden sm:block" />

          {/* Глобальный хоткей остановки */}
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted">{t('Хоткей «Стоп»:', 'Stop hotkey:')}</span>
            <button
              type="button"
              onClick={() => setRecordingHotkeyFor(recordingHotkeyFor === '__stop__' ? null : '__stop__')}
              title={t('Нажмите, чтобы задать клавишу остановки (Backspace — очистить)', 'Click to bind stop key (Backspace to clear)')}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-sm border px-2.5 font-mono text-[11px] transition-colors',
                recordingHotkeyFor === '__stop__'
                  ? 'animate-pulse border-accent bg-accent/15 text-accent'
                  : 'border-line bg-raised text-fg/85 hover:border-accent/50',
              )}
            >
              <Keyboard className="size-3" />
              {recordingHotkeyFor === '__stop__'
                ? t('Нажми клавишу...', 'Press key...')
                : sb.stopHotkey
                  ? formatHotkeyLabel(sb.stopHotkey)
                  : t('Не задан', 'None')}
            </button>
          </div>
        </div>
      </Panel>

      {/* Сетка звуковых падов */}
      <Panel
        title={`${t('Звуковые пады', 'Sound Pads')} (${sb.pads.length})`}
        actions={
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2 size-3.5 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('Поиск звука...', 'Search...')}
              className="h-7 w-44 rounded-sm border border-line bg-base pl-7 pr-2 text-xs text-fg placeholder:text-muted/60 focus:border-accent focus:outline-none"
            />
          </div>
        }
        bodyClassName="p-4"
      >
        {!loaded && isTauriRuntime() ? (
          <div className="py-10 text-center text-xs text-muted">{t('Загрузка саундборда...', 'Loading soundboard...')}</div>
        ) : filteredPads.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <Volume2 className="size-8 text-muted/40" />
            <div className="text-sm text-fg/80">
              {search.trim()
                ? t('Ничего не найдено по запросу', 'No matching sounds')
                : t('Пока нет звуков. Добавьте свои MP3 / WAV / OGG файлы!', 'No sounds yet. Add your MP3 / WAV / OGG files!')}
            </div>
            {!search.trim() && (
              <button
                type="button"
                onClick={handleAddFiles}
                className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-accent/60 bg-accent/10 px-3.5 text-xs font-semibold text-accent hover:bg-accent/20"
              >
                <Plus className="size-3.5" />
                {t('Добавить аудиофайлы', 'Add audio files')}
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filteredPads.map((pad) => {
              const isPlaying = activePadId === pad.id
              const isRecordingKey = recordingHotkeyFor === pad.id
              const isEditing = editingPadId === pad.id

              return (
                <div
                  key={pad.id}
                  className={cn(
                    'group relative flex flex-col justify-between overflow-hidden rounded-sm border bg-raised/60 transition-all',
                    isPlaying
                      ? 'border-accent bg-accent/10 shadow-[0_0_20px_-6px_var(--color-accent)]'
                      : 'border-line hover:border-fg/25',
                  )}
                >
                  {/* Анимация прогресса при проигрывании */}
                  {isPlaying && (
                    <div
                      key={playNonce}
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 origin-left bg-accent"
                      style={{
                        animation: `sbProgress ${activeDurationMs}ms linear forwards`,
                      }}
                    />
                  )}

                  {/* Верхняя кликабельная зона Play */}
                  <div className="flex items-start justify-between gap-2 p-3 pb-2">
                    <button
                      type="button"
                      onClick={() => handlePlay(pad)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <span
                        className={cn(
                          'flex size-9 shrink-0 items-center justify-center rounded-sm border transition-colors',
                          isPlaying
                            ? 'border-accent bg-accent text-black'
                            : 'border-line bg-panel text-accent group-hover:border-accent/50',
                        )}
                      >
                        {isPlaying ? <Volume2 className="size-4 animate-pulse" /> : <Play className="size-4 translate-x-[1px] fill-current" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        {isEditing ? (
                          <div
                            className="flex items-center gap-1"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="text"
                              autoFocus
                              value={editingName}
                              onChange={(e) => setEditingName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') commitRename()
                                if (e.key === 'Escape') setEditingPadId(null)
                              }}
                              onBlur={commitRename}
                              className="h-6 w-full rounded-sm border border-accent bg-base px-1.5 text-xs text-fg focus:outline-none"
                            />
                            <button
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault()
                                commitRename()
                              }}
                              className="text-accent"
                            >
                              <Check className="size-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div
                            className="truncate text-sm font-medium text-fg"
                            title={getPadDisplayName(pad, lang)}
                            onDoubleClick={(e) => {
                              e.stopPropagation()
                              startRename(pad)
                            }}
                          >
                            {getPadDisplayName(pad, lang)}
                          </div>
                        )}
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
                          <span className="font-mono tabular-nums">
                            {!micProActive && pad.durationMs > FREE_MAX_SEC * 1000
                              ? `${FREE_MAX_SEC}.0${t('с', 's')} / ${formatDuration(pad.durationMs, lang)}`
                              : formatDuration(pad.durationMs, lang)}
                          </span>
                          {!micProActive && pad.durationMs > FREE_MAX_SEC * 1000 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                setProModalOpen(true)
                              }}
                              title={t('Без MicPro обрезается до 10 сек. С MicPro — до 60 сек.', 'Trimmed to 10s without MicPro. Unlock 60s with MicPro.')}
                              className="micpro-crystal-badge border border-slate-300/45 bg-slate-200/10 px-1.5 py-0.5 font-pixel text-[8px] uppercase tracking-wider text-slate-200 hover:border-white/70 hover:bg-slate-200/20"
                            >
                              MicPro 60{t('с', 's')}
                            </button>
                          )}
                          {pad.builtin && (
                            <span className="rounded-sm bg-base px-1 py-0.5 text-[9px] uppercase tracking-wider text-muted/90">
                              {t('Тест', 'Built-in')}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>

                    {/* Действия переименования / удаления */}
                    <div className="flex shrink-0 items-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={() => startRename(pad)}
                        title={t('Переименовать', 'Rename')}
                        className="rounded-sm p-1 text-muted hover:bg-panel hover:text-fg"
                      >
                        <Pencil className="size-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeletePad(pad.id)}
                        title={t('Удалить звук', 'Delete sound')}
                        className="rounded-sm p-1 text-muted hover:bg-red-500/15 hover:text-red-400"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Нижняя строка: локальная громкость пада + бинд хоткея */}
                  <div className="flex items-center justify-between gap-2 border-t border-line/60 bg-panel/50 px-3 py-2">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <RingSlider
                        compact
                        value={pad.volume}
                        max={150}
                        step={5}
                        onChange={(vol) => handlePadVolume(pad.id, vol)}
                        title={`${t('Громкость звука', 'Clip volume')}: ${Math.round(pad.volume)}%`}
                      />
                      <span className="w-8 shrink-0 text-right font-mono text-[10px] tabular-nums text-muted">
                        {Math.round(pad.volume)}%
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => setRecordingHotkeyFor(isRecordingKey ? null : pad.id)}
                      title={t('Назначить глобальный хоткей (Backspace — удалить)', 'Bind global hotkey (Backspace to clear)')}
                      className={cn(
                        'inline-flex h-6 shrink-0 items-center gap-1 rounded-sm border px-2 font-mono text-[10px] transition-colors',
                        isRecordingKey
                          ? 'animate-pulse border-accent bg-accent/15 text-accent'
                          : pad.hotkey
                            ? 'border-accent/40 bg-accent/10 text-accent hover:bg-accent/20'
                            : 'border-line bg-base text-muted hover:border-fg/30 hover:text-fg',
                      )}
                    >
                      <Keyboard className="size-2.5" />
                      {isRecordingKey
                        ? t('Клавиша...', 'Key...')
                        : pad.hotkey
                          ? formatHotkeyLabel(pad.hotkey)
                          : t('Хоткей', 'Bind')}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Panel>

      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-muted/80">
        <span>
          {!MIC_PRO_PAYWALL_ENABLED
            ? t(
                'До 20 своих звуков (MP3, WAV, OGG, FLAC, M4A) длиной до 60 сек. Идут после шумодава и гейта.',
                'Up to 20 custom sounds (MP3, WAV, OGG, FLAC, M4A) up to 60s. Mixed post-RNNoise & gate.',
              )
            : micProActive
            ? t(
                'MicPro активен: до 20 своих звуков (MP3, WAV, OGG, FLAC, M4A) длиной до 60 сек. Идут после шумодава и гейта.',
                'MicPro active: up to 20 custom sounds (MP3, WAV, OGG, FLAC, M4A) up to 60s. Mixed post-RNNoise & gate.',
              )
            : t(
                'Базовый режим: до 5 своих звуков длиной до 10 сек (с подпиской MicPro — до 20 звуков и до 60 сек).',
                'Standard mode: up to 5 custom sounds up to 10s (MicPro unlocks 20 sounds & 60s clips).',
              )}
        </span>
        <span>
          {t('Глобальные хоткеи работают поверх игр и при свёрнутом окне.', 'Global hotkeys work in-game and while minimized.')}
        </span>
      </div>

      {MIC_PRO_PAYWALL_ENABLED && (
        <MicProModal
          open={proModalOpen}
          onClose={() => setProModalOpen(false)}
          active={micProActive}
          onTogglePreview={(next) => {
            void eq.setMicPro(next)
            setSb((prev) => ({ ...prev, proUnlocked: next }))
          }}
          customPadsCount={customPadsCount}
        />
      )}

      <style>{`
        @keyframes sbProgress {
          from { transform: scaleX(0); }
          to { transform: scaleX(1); }
        }
      `}</style>
    </div>
  )
}
