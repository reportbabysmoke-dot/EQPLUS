import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from 'react'
import {
  BellOff,
  Gamepad2,
  Globe,
  Headphones,
  MessageCircle,
  Monitor,
  Music,
  RefreshCw,
  RotateCcw,
  Search,
  Volume2,
  VolumeX,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import type { Equalizer } from '../hooks/use-equalizer'
import { translateDeviceName, translateSystemChannelName, useLang, useT } from '../lib/i18n'
import { useMeterSignal } from '../hooks/use-meter-signal'
import { PageHeader } from '../components/shell/page-header'
import { LevelMeter } from '../components/ui/level-meter'
import { VerticalSlider } from '../components/ui/vertical-slider'
import { maskAppName, useStreamerSettings } from '../lib/streamer'
import { cn } from '../lib/cn'
import { fetchMasterVolume, fetchMixerChannels, isTauriRuntime, pushMasterVolume, pushMixerChannel } from '../services/tauri'

type Channel = {
  id: string
  name: string
  icon: LucideIcon
  iconDataUrl?: string | null
  volume: number // 0..200 (101..200 = per-app boost via APO + relative ducking)
  muted: boolean
  activity: number
  livePeakLeft?: number
  livePeakRight?: number
}

const ICON_MAP: Record<string, LucideIcon> = {
  system: Monitor,
  music: Music,
  browser: Globe,
  chat: MessageCircle,
  game: Gamepad2,
}

const NOTIFY_KEYWORDS = ['системн', 'system', 'telegram', 'ayugram', 'kotatogram', 'discord', 'viber', 'whatsapp', 'skype', 'teams', 'slack']

function isNotificationApp(c: Channel): boolean {
  if (c.id === 'system') return true
  const lower = c.name.toLowerCase()
  return NOTIFY_KEYWORDS.some((kw) => lower.includes(kw))
}

const FALLBACK_CHANNELS: Channel[] = [
  { id: 'system', name: 'Системные звуки', icon: Monitor, volume: 45, muted: false, activity: -26 },
  { id: 'spotify', name: 'Spotify', icon: Music, volume: 80, muted: false, activity: -12 },
  { id: 'chrome', name: 'Firefox', icon: Globe, volume: 100, muted: false, activity: -20 },
  { id: 'ayugram', name: 'AyuGram', icon: MessageCircle, volume: 100, muted: false, activity: -22 },
  { id: 'discord', name: 'Discord', icon: MessageCircle, volume: 100, muted: false, activity: -18 },
]

function ChannelStrip({
  channel,
  isSolo,
  onChange,
  onToggleSolo,
  onToggleBoost,
}: {
  channel: Channel
  isSolo: boolean
  onChange: (c: Channel) => void
  onToggleSolo: (id: string) => void
  onToggleBoost: (id: string) => void
}) {
  const [lang] = useLang()
  const t = useT()
  const isBoosted = channel.volume > 100
  const isNotify = isNotificationApp(channel)
  const volumeDb = channel.volume === 0 ? -60 : 20 * Math.log10(Math.min(channel.volume, 100) / 100)
  const sim = useMeterSignal(channel.muted ? -60 : volumeDb, 0, channel.activity)
  const isLive = isTauriRuntime() && channel.livePeakLeft !== undefined

  const scaleLiveDb = (rawDb: number) => {
    if (channel.muted || channel.volume <= 0 || rawDb <= -59.5) return -60
    const boostDb = channel.volume > 100 ? 20 * Math.log10(channel.volume / 100) : 0
    return Math.max(-60, Math.min(0, rawDb + volumeDb + boostDb))
  }

  const left = isLive ? scaleLiveDb(channel.livePeakLeft!) : sim.left
  const right = isLive ? scaleLiveDb(channel.livePeakRight ?? channel.livePeakLeft!) : sim.right
  const peakLeft = isLive ? left : sim.peakLeft
  const peakRight = isLive ? right : sim.peakRight

  const Icon = channel.icon
  const MuteIcon = channel.muted ? VolumeX : Volume2
  const { settings: streamer, active: streamerActive } = useStreamerSettings()
  const hideApps = streamerActive && streamer.hideAppNames
  const shownName = translateSystemChannelName(
    maskAppName(channel.name, channel.id === 'system' ? 'system' : '', hideApps),
    lang,
  )

  return (
    <div
      className={cn(
        'glow-hover flex w-44 shrink-0 flex-col items-center gap-2.5 rounded-lg border bg-panel p-3.5 transition-colors',
        isBoosted ? 'border-accent/60' : isSolo ? 'border-ok/50' : 'border-line',
      )}
    >
      <div className="flex w-full items-center justify-between gap-1">
        <span
          className={cn(
            'rounded px-1.5 py-0.5 text-[10px] uppercase',
            isBoosted
              ? 'bg-accent/20 text-accent-soft'
              : isNotify
                ? 'bg-raised text-muted'
                : 'bg-transparent text-transparent',
          )}
        >
          {isBoosted ? `×${(channel.volume / 100).toFixed(1)}` : isNotify ? t('уведы', 'notif') : '·'}
        </span>
        <button
          type="button"
          title={t('Сбросить громкость на 100%', 'Reset volume to 100%')}
          onClick={() => onChange({ ...channel, volume: 100, muted: false })}
          className="text-[11px] text-muted transition-colors hover:text-accent-soft"
        >
          100%
        </button>
      </div>

      <div className="flex size-10 items-center justify-center overflow-hidden rounded-md border border-line bg-raised">
        {!hideApps && channel.iconDataUrl ? (
          <img src={channel.iconDataUrl} alt="" className="size-6 object-contain" draggable={false} />
        ) : channel.id === 'system' ? (
          <svg viewBox="0 0 24 24" className="size-5 fill-accent" aria-hidden="true">
            <path d="M3 5.5L10.5 4.4V11.3H3V5.5ZM11.7 4.2L21 2.8V11.3H11.7V4.2ZM3 12.5H10.5V19.6L3 18.5V12.5ZM11.7 12.5H21V21.2L11.7 19.8V12.5Z" />
          </svg>
        ) : (
          <Icon className="size-5 text-accent" aria-hidden="true" />
        )}
      </div>

      <span className="w-full truncate text-center text-sm text-fg" title={shownName}>
        {shownName}
      </span>

      <div className="flex min-h-0 flex-1 gap-3">
        <VerticalSlider
          value={channel.volume}
          min={0}
          max={200}
          step={1}
          defaultValue={100}
          label={`${t('Громкость', 'Volume')} ${channel.name}`}
          valueText={`${channel.volume}%`}
          onChange={(v) => onChange({ ...channel, volume: v })}
          disabled={channel.muted}
        />
        <div className="flex gap-1">
          <LevelMeter label="L" level={left} peak={peakLeft} segments={24} />
          <LevelMeter label="R" level={right} peak={peakRight} segments={24} />
        </div>
      </div>

      <span className={cn('font-mono text-sm tabular-nums', isBoosted ? 'text-accent' : 'text-fg')}>
        {channel.volume}%{isBoosted ? t(' БУСТ', ' BOOST') : ''}
      </span>

      <div className="grid w-full grid-cols-2 gap-1.5">
        <button
          type="button"
          aria-pressed={isBoosted}
          title={t('Усилить эту программу до 200% (удобно для тихих ГС и видео)', 'Boost this app up to 200% (great for quiet voice messages and videos)')}
          onClick={() => onToggleBoost(channel.id)}
          className={cn(
            'flex h-7 items-center justify-center gap-1 rounded-sm border text-[11px] uppercase transition-colors',
            isBoosted
              ? 'border-accent/70 bg-accent/20 text-accent-soft'
              : 'border-line bg-raised text-muted hover:border-accent/50 hover:text-fg',
          )}
        >
          <Zap className="size-3" aria-hidden="true" />
          ×2
        </button>
        <button
          type="button"
          aria-pressed={isSolo}
          title={t('Соло — оставить звук только у этой программы', 'Solo — mute all other apps except this one')}
          onClick={() => onToggleSolo(channel.id)}
          className={cn(
            'flex h-7 items-center justify-center gap-1 rounded-sm border text-[11px] uppercase transition-colors',
            isSolo
              ? 'border-ok/60 bg-ok/15 text-ok'
              : 'border-line bg-raised text-muted hover:border-ok/50 hover:text-fg',
          )}
        >
          <Headphones className="size-3" aria-hidden="true" />
          {t('Соло', 'Solo')}
        </button>
      </div>

      <button
        type="button"
        aria-pressed={channel.muted}
        onClick={() => onChange({ ...channel, muted: !channel.muted })}
        className={cn(
          'flex h-8 w-full items-center justify-center gap-1.5 border font-pixel text-xs uppercase outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/60',
          channel.muted
            ? 'border-hot/60 bg-hot/15 text-hot'
            : 'btn-pixel border-accent/30 bg-raised text-muted hover:border-accent/60 hover:text-fg',
        )}
      >
        <MuteIcon className="size-3.5" aria-hidden="true" />
        {channel.muted ? t('Без звука', 'Muted') : t('Заглушить', 'Mute')}
      </button>
    </div>
  )
}

const PAN_SWEEP = 135

function panPolar(c: number, r: number, deg: number) {
  const rad = (deg * Math.PI) / 180
  return { x: c + r * Math.sin(rad), y: c - r * Math.cos(rad) }
}

function panArc(c: number, r: number, from: number, to: number) {
  const [a, b] = from <= to ? [from, to] : [to, from]
  if (b - a < 0.01) return ''
  const s = panPolar(c, r, a)
  const e = panPolar(c, r, b)
  return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${r} ${r} 0 ${b - a > 180 ? 1 : 0} 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)}`
}

/** Компактная крутилка панорамы (-100..+100, вся дуга -135°..+135°) в стиле Arturia MiniFuse. */
function ChannelPanKnob({
  value,
  onChange,
  onReset,
  title,
}: {
  value: number // -100 (полностью влево) .. +100 (полностью вправо)
  onChange: (next: number) => void
  onReset: () => void
  title: string
}) {
  const drag = useRef<{ x: number; y: number; start: number } | null>(null)
  const size = 38
  const c = size / 2
  const r = c - 4
  const clamped = Math.max(-100, Math.min(100, value))
  const angle = (clamped / 100) * PAN_SWEEP
  const tipOuter = panPolar(c, size * 0.27, angle)
  const tipInner = panPolar(c, size * 0.11, angle)

  const commit = (next: number) => {
    const snapped = Math.max(-100, Math.min(100, Math.round(next / 2) * 2))
    if (snapped !== clamped) onChange(snapped)
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    e.currentTarget.focus()
    drag.current = { x: e.clientX, y: e.clientY, start: clamped }
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    const dx = e.clientX - drag.current.x
    const dy = drag.current.y - e.clientY
    commit(drag.current.start + ((dx + dy) / 130) * 200)
  }

  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    e.preventDefault()
    commit(clamped + (e.deltaY < 0 ? 6 : -6))
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault()
      commit(clamped + 6)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault()
      commit(clamped - 6)
    }
  }

  return (
    <div
      role="slider"
      tabIndex={0}
      title={title}
      aria-label={title}
      aria-valuemin={-100}
      aria-valuemax={100}
      aria-valuenow={clamped}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onWheel={onWheel}
      onKeyDown={onKeyDown}
      onDoubleClick={onReset}
      onContextMenu={(e) => {
        e.preventDefault()
        onReset()
      }}
      className="group relative shrink-0 cursor-ns-resize select-none outline-none"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="overflow-visible">
        <path
          d={panArc(c, r, -PAN_SWEEP, PAN_SWEEP)}
          fill="none"
          stroke="var(--color-line)"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        {Math.abs(angle) > 0.5 && (
          <path
            d={panArc(c, r, 0, angle)}
            fill="none"
            stroke="var(--color-accent)"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
        )}
        <circle
          cx={c}
          cy={c}
          r={size * 0.31}
          fill="var(--color-raised)"
          stroke="var(--color-line)"
          strokeWidth="1.2"
          className="transition-colors group-hover:stroke-accent/60 group-focus-visible:stroke-accent"
        />
        <line
          x1={tipInner.x}
          y1={tipInner.y}
          x2={tipOuter.x}
          y2={tipOuter.y}
          stroke="#f5f5fa"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    </div>
  )
}

export function MixerView({ eq }: { eq: Equalizer }) {
  const [lang] = useLang()
  const t = useT()
  const [channels, setChannels] = useState<Channel[]>(() => (isTauriRuntime() ? [] : FALLBACK_CHANNELS))
  const [masterVol, setMasterVol] = useState(100)
  const [masterMuted, setMasterMuted] = useState(false)
  const lastMasterEditRef = useRef<number>(0)
  const [query, setQuery] = useState('')
  const [soloId, setSoloId] = useState<string | null>(null)
  const logicalVolRef = useRef<Record<string, number>>({})
  const preSoloMuteRef = useRef<Record<string, boolean>>({})
  const pendingEditRef = useRef<Record<string, { volume: number; muted: boolean; at: number }>>({})
  const prevScaleRef = useRef<number>(1)
  const baseGainRef = useRef<number | null>(null)
  const lastEditAtRef = useRef<number>(0)

  const updateMaster = (volume: number, muted: boolean) => {
    lastMasterEditRef.current = Date.now()
    setMasterVol(volume)
    setMasterMuted(muted)
    if (isTauriRuntime()) {
      void pushMasterVolume(volume, muted)
    }
  }

  const syncBoostAndVolumes = (nextChannels: Channel[], changedIds?: string[]) => {
    const now = Date.now()
    lastEditAtRef.current = now
    const maxBoost = nextChannels.reduce((acc, c) => (c.muted ? acc : Math.max(acc, c.volume)), 100)
    const scale = maxBoost > 100 ? 100 / maxBoost : 1
    const scaleChanged = Math.abs(scale - prevScaleRef.current) > 0.0001
    prevScaleRef.current = scale

    if (maxBoost > 100) {
      if (baseGainRef.current === null) {
        baseGainRef.current = eq.outputGain
      }
      const boostDb = 20 * Math.log10(maxBoost / 100)
      const targetGain = Math.min(12, Math.max(-12, Number((baseGainRef.current + boostDb).toFixed(1))))
      if (Math.abs(eq.outputGain - targetGain) >= 0.1) {
        eq.setOutputGain(targetGain)
      }
    } else if (baseGainRef.current !== null) {
      eq.setOutputGain(baseGainRef.current)
      baseGainRef.current = null
    }

    for (const c of nextChannels) {
      logicalVolRef.current[c.id] = c.volume
    }

    // Если масштаб буста не менялся — отправляем в WASAPI ТОЛЬКО изменённые каналы (мгновенный отклик без лагов)
    const targets =
      !scaleChanged && changedIds && changedIds.length > 0
        ? nextChannels.filter((c) => changedIds.includes(c.id))
        : nextChannels

    if (isTauriRuntime()) {
      for (const c of targets) {
        pendingEditRef.current[c.id] = { volume: c.volume, muted: c.muted, at: now }
        const wasapiVol = Math.max(0, Math.min(100, Math.round(c.volume * scale)))
        void pushMixerChannel(c.id, wasapiVol, c.muted)
      }
    }
  }

  const refresh = async () => {
    if (!isTauriRuntime()) return
    try {
      const [live, master] = await Promise.all([fetchMixerChannels(), fetchMasterVolume()])
      const now = Date.now()
      if (master && now - lastMasterEditRef.current > 800) {
        setMasterVol(master.volume)
        setMasterMuted(master.muted)
      }
      setChannels((prev) => {
        const hasBoost = Object.values(logicalVolRef.current).some((v) => v > 100)
        const recentlyEdited = now - lastEditAtRef.current < 1500
        return live.map((c) => {
          const existing = prev.find((p) => p.id === c.id)
          const pending = pendingEditRef.current[c.id]
          const channelPending = pending !== undefined && now - pending.at < 1400
          const savedVol = logicalVolRef.current[c.id]
          const volume = channelPending
            ? pending.volume
            : hasBoost || recentlyEdited
              ? (savedVol ?? existing?.volume ?? 100)
              : savedVol !== undefined && savedVol !== c.volume && Math.abs(savedVol - c.volume) > 5
                ? c.volume
                : (savedVol ?? c.volume)
          const muted = channelPending ? pending.muted : c.muted
          logicalVolRef.current[c.id] = volume
          return {
            id: c.id,
            name: c.name,
            icon: ICON_MAP[c.iconHint] ?? existing?.icon ?? Gamepad2,
            iconDataUrl: c.iconDataUrl,
            volume,
            muted,
            activity: -20,
            livePeakLeft: c.peakLeftDb,
            livePeakRight: c.peakRightDb,
          }
        })
      })
    } catch {
      // Сохраняем предыдущий список при временной ошибке COM
    }
  }

  useEffect(() => {
    if (!isTauriRuntime()) return
    void refresh()
    const timer = window.setInterval(() => {
      void refresh()
    }, 400)
    return () => window.clearInterval(timer)
  }, [])

  const updateChannel = (next: Channel) => {
    logicalVolRef.current[next.id] = next.volume
    const updated = channels.map((c) => (c.id === next.id ? next : c))
    setChannels(updated)
    syncBoostAndVolumes(updated, [next.id])
  }

  const toggleBoost = (id: string) => {
    const updated = channels.map((c) => {
      if (c.id !== id) return c
      const nextVol = c.volume > 100 ? 100 : 180
      logicalVolRef.current[c.id] = nextVol
      return { ...c, volume: nextVol, muted: false }
    })
    setChannels(updated)
    syncBoostAndVolumes(updated, [id])
  }

  const toggleSolo = (id: string) => {
    if (soloId === id) {
      const restored = channels.map((c) => ({
        ...c,
        muted: preSoloMuteRef.current[c.id] ?? false,
      }))
      setSoloId(null)
      setChannels(restored)
      syncBoostAndVolumes(restored)
      return
    }
    const snapshot: Record<string, boolean> = {}
    for (const c of channels) snapshot[c.id] = c.muted
    preSoloMuteRef.current = snapshot
    const soloed = channels.map((c) => ({
      ...c,
      muted: c.id !== id,
    }))
    setSoloId(id)
    setChannels(soloed)
    syncBoostAndVolumes(soloed)
  }

  const notifyChannels = useMemo(() => channels.filter(isNotificationApp), [channels])
  const allNotifyMuted = notifyChannels.length > 0 && notifyChannels.every((c) => c.muted)

  const toggleNotifyMute = () => {
    const nextMuted = !allNotifyMuted
    const notifyIds = channels.filter(isNotificationApp).map((c) => c.id)
    const updated = channels.map((c) => (isNotificationApp(c) ? { ...c, muted: nextMuted } : c))
    setSoloId(null)
    setChannels(updated)
    syncBoostAndVolumes(updated, notifyIds)
  }

  const resetAll = () => {
    setSoloId(null)
    const updated = channels.map((c) => {
      logicalVolRef.current[c.id] = 100
      return { ...c, volume: 100, muted: false }
    })
    setChannels(updated)
    syncBoostAndVolumes(updated)
  }

  const visibleChannels = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return channels
    return channels.filter((c) => c.name.toLowerCase().includes(q))
  }, [channels, query])

  const anyBoosted = channels.some((c) => !c.muted && c.volume > 100)

  return (
    <div className="flex h-full min-h-[620px] flex-col gap-4 p-5">
      <PageHeader
        title={t('Микшер', 'Mixer')}
        description={t('Громкость приложений (0–200% с бустом тихих ГС), Соло и быстрый мут уведомлений', 'App volume (0–200% with voice boost), Solo and instant notification mute')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {channels.length > 0 && (
              <>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted" aria-hidden="true" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t('Поиск...', 'Search...')}
                    className="h-9 w-36 rounded-sm border border-line bg-raised pl-8 pr-2.5 text-xs text-fg outline-none placeholder:text-muted focus:border-accent/60"
                  />
                </div>
                <button
                  type="button"
                  onClick={toggleNotifyMute}
                  disabled={notifyChannels.length === 0}
                  title={t('Одним кликом заглушить Telegram / AyuGram / Discord / Системные звуки', 'Mute Telegram / AyuGram / Discord / System Sounds in one click')}
                  className={cn(
                    'flex h-9 items-center gap-1.5 rounded-sm border px-3 text-xs uppercase transition-colors disabled:opacity-40',
                    allNotifyMuted
                      ? 'border-hot/60 bg-hot/15 text-hot'
                      : 'border-line bg-raised text-fg hover:border-accent/50',
                  )}
                >
                  <BellOff className="size-3.5" aria-hidden="true" />
                  {allNotifyMuted ? t('Уведы выкл', 'Notif muted') : t('Без увед.', 'Mute notif.')}
                </button>
                <button
                  type="button"
                  onClick={resetAll}
                  title={t('Вернуть 100% громкости и снять мут/буст со всех программ', 'Reset all apps to 100% and unmute')}
                  className="flex h-9 items-center gap-1.5 rounded-sm border border-line bg-raised px-3 text-xs uppercase text-fg transition-colors hover:border-accent/50"
                >
                  <RotateCcw className="size-3.5 text-accent" aria-hidden="true" />
                  {t('Сброс 100%', 'Reset 100%')}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void refresh()}
              title={t('Обновить список активных аудиоприложений', 'Refresh active audio applications')}
              className="btn-pixel flex h-9 items-center gap-2 border border-accent/40 bg-raised px-3 font-pixel text-xs uppercase text-fg outline-none hover:border-accent/70"
            >
              <RefreshCw className="size-3.5 text-accent" aria-hidden="true" />
              {t('Обновить', 'Refresh')}
            </button>
          </div>
        }
      />

      <div className="flex min-h-0 flex-1 gap-4 overflow-x-auto pb-1">
        <div className="glow-hover flex w-44 shrink-0 flex-col items-center gap-2.5 rounded-lg border border-accent/50 bg-panel p-3.5">
          <div className="flex w-full items-center justify-between gap-1">
            <span className="rounded bg-accent/20 px-1.5 py-0.5 text-[10px] uppercase text-accent-soft">
              Windows
            </span>
            <button
              type="button"
              title={t('Сбросить общую громкость на 100%', 'Reset master volume to 100%')}
              onClick={() => updateMaster(100, false)}
              className="text-[11px] text-muted transition-colors hover:text-accent-soft"
            >
              100%
            </button>
          </div>

          <div className="flex size-10 items-center justify-center overflow-hidden rounded-md border border-accent/40 bg-accent/10">
            {masterMuted ? (
              <VolumeX className="size-5 text-hot" aria-hidden="true" />
            ) : (
              <Volume2 className="size-5 text-accent" aria-hidden="true" />
            )}
          </div>

          <span className="w-full truncate text-center text-sm text-fg" title={t('Общая громкость Windows', 'Windows Master Volume')}>
            {t('Общая громкость', 'Master Volume')}
          </span>

          <div className="flex min-h-0 flex-1 gap-3">
            <VerticalSlider
              value={masterVol}
              min={0}
              max={100}
              step={1}
              defaultValue={100}
              label={t('Общая громкость Windows', 'Windows Master Volume')}
              valueText={`${masterVol}%`}
              onChange={(v) => updateMaster(v, masterMuted && v === 0)}
              disabled={masterMuted}
            />
            <div className="flex gap-1.5">
              {(() => {
                const masterOffsetDb = masterMuted || masterVol <= 0 ? -60 : 20 * Math.log10(masterVol / 100)
                const mLeft = masterMuted || masterVol <= 0 ? -60 : Math.max(-60, eq.telemetry.leftDb + masterOffsetDb)
                const mRight = masterMuted || masterVol <= 0 ? -60 : Math.max(-60, eq.telemetry.rightDb + masterOffsetDb)
                const mPeakLeft = masterMuted || masterVol <= 0 ? -60 : Math.max(-60, eq.telemetry.peakLeftDb + masterOffsetDb)
                const mPeakRight = masterMuted || masterVol <= 0 ? -60 : Math.max(-60, eq.telemetry.peakRightDb + masterOffsetDb)
                return (
                  <>
                    <LevelMeter label="L" level={mLeft} peak={mPeakLeft} />
                    <LevelMeter label="R" level={mRight} peak={mPeakRight} />
                  </>
                )
              })()}
            </div>
          </div>

          <span className="font-mono text-sm tabular-nums text-accent-soft">{masterVol}%</span>

          <div className="h-7 w-full text-center text-[11px] leading-7 text-muted truncate" title={translateDeviceName(eq.device.name, lang)}>
            {translateDeviceName(eq.device.name, lang)}
          </div>

          <button
            type="button"
            aria-pressed={masterMuted}
            onClick={() => updateMaster(masterVol, !masterMuted)}
            className={cn(
              'flex h-8 w-full items-center justify-center gap-1.5 border font-pixel text-xs uppercase outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/60',
              masterMuted
                ? 'border-hot/60 bg-hot/15 text-hot'
                : 'btn-pixel border-accent/40 bg-raised text-fg hover:border-accent/70',
            )}
          >
            {masterMuted ? <VolumeX className="size-3.5" aria-hidden="true" /> : <Volume2 className="size-3.5" aria-hidden="true" />}
            {masterMuted ? t('Без звука', 'Muted') : t('Заглушить', 'Mute')}
          </button>
        </div>

        <div className="my-2 w-px shrink-0 bg-line" aria-hidden="true" />

        {visibleChannels.length === 0 ? (
          <div className="flex flex-1 items-center justify-center rounded-lg border border-line bg-panel p-8 text-sm text-muted">
            {t(
              'Нет активных аудиосессий Windows — запусти музыку, браузер или игру, и они сразу появятся здесь.',
              'No active Windows audio sessions — play music, a browser, or a game and they will appear here immediately.',
            )}
          </div>
        ) : (
          visibleChannels.map((c) => (
            <ChannelStrip
              key={c.id}
              channel={c}
              isSolo={soloId === c.id}
              onChange={updateChannel}
              onToggleSolo={toggleSolo}
              onToggleBoost={toggleBoost}
            />
          ))
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-line bg-panel px-4 py-2.5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-pressed={eq.mono}
            onClick={() => eq.setMono(!eq.mono)}
            title={t('Моно объединяет левый и правый каналы в оба наушника', 'Mono mixes left and right channels into both ears')}
            className={cn(
              'flex h-8 items-center gap-1.5 rounded-sm border px-3 text-xs uppercase transition-colors',
              eq.mono
                ? 'border-accent bg-accent/20 text-accent-soft'
                : 'border-line bg-raised text-fg hover:border-accent/50',
            )}
          >
            <Headphones className="size-3.5 text-accent" aria-hidden="true" />
            {eq.mono ? t('Моно (2 уха)', 'Mono (both)') : t('Стерео', 'Stereo')}
          </button>

          <div className="flex items-center gap-3">
            <span className="text-xs text-muted">{t('Баланс', 'Balance')}</span>
            <div className="flex items-center gap-1.5">
              <span className="w-9 text-right text-[11px] font-medium tabular-nums text-muted">
                {t('Л', 'L')} {eq.balance > 0 ? Math.max(0, Math.round(100 - eq.balance)) : 100}%
              </span>
              <ChannelPanKnob
                value={eq.balance > 0 ? Math.round(eq.balance * 2 - 100) : -100}
                onChange={(panL) => eq.setBalance(Math.round((panL + 100) / 2))}
                onReset={() => eq.setBalance(0)}
                title={t('Панорама левого канала (ПКМ / 2×клик — сброс)', 'Left channel pan (Right-click / 2×click — reset)')}
              />
              <ChannelPanKnob
                value={eq.balance < 0 ? Math.round(100 + eq.balance * 2) : 100}
                onChange={(panR) => eq.setBalance(Math.round((panR - 100) / 2))}
                onReset={() => eq.setBalance(0)}
                title={t('Панорама правого канала (ПКМ / 2×клик — сброс)', 'Right channel pan (Right-click / 2×click — reset)')}
              />
              <span className="w-9 text-left text-[11px] font-medium tabular-nums text-muted">
                {eq.balance < 0 ? Math.max(0, Math.round(100 + eq.balance)) : 100}% {t('П', 'R')}
              </span>
            </div>
            <button
              type="button"
              onClick={() => eq.setBalance(0)}
              title={t('Нажмите, чтобы вернуть баланс в центр', 'Click to reset balance to center')}
              className="min-w-16 rounded border border-line bg-raised px-2 py-0.5 text-center text-xs tabular-nums text-accent-soft hover:border-accent/50"
            >
              {Math.abs(eq.balance) < 1
                ? t('Центр', 'Center')
                : eq.balance < 0
                  ? `${t('Л', 'L')} ${Math.round(Math.abs(eq.balance))}%`
                  : `${t('П', 'R')} ${Math.round(eq.balance)}%`}
            </button>
          </div>
        </div>

        {anyBoosted ? (
          <div
            className="flex items-center gap-2.5 text-xs leading-tight text-fg"
            title={t(
              'Активен буст громкости выше 100%: выбранная программа усилена через EQPlus APO с защитным лимитером, а остальные автоматически сбалансированы.',
              'Volume boost above 100% is active via EQPlus APO with a protective limiter.',
            )}
          >
            <Zap className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span className="text-accent-soft">{t('Буст >100% активен (с лимитером)', 'Boost >100% active (limiter on)')}</span>
            <button
              type="button"
              onClick={resetAll}
              className="shrink-0 text-accent underline underline-offset-2 hover:text-accent-soft"
            >
              {t('Сбросить', 'Reset')}
            </button>
          </div>
        ) : (
          <span className="text-xs font-normal leading-tight text-fg/60">
            {t('ПКМ / 2×клик по крутилке — сброс в центр', 'Right-click / 2×click knob — reset to center')}
          </span>
        )}
      </div>
    </div>
  )
}
