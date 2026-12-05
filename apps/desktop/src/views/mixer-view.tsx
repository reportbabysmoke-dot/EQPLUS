import { useEffect, useState } from 'react'
import { Gamepad2, Globe, MessageCircle, Monitor, Music, RefreshCw, Volume2, VolumeX, type LucideIcon } from 'lucide-react'
import { useMeterSignal } from '../hooks/use-meter-signal'
import { PageHeader } from '../components/shell/page-header'
import { LevelMeter } from '../components/ui/level-meter'
import { VerticalSlider } from '../components/ui/vertical-slider'
import { cn } from '../lib/cn'
import { fetchMixerChannels, isTauriRuntime, pushMixerChannel } from '../services/tauri'

type Channel = {
  id: string
  name: string
  icon: LucideIcon
  iconDataUrl?: string | null
  volume: number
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

const FALLBACK_CHANNELS: Channel[] = [
  { id: 'system', name: 'Системные звуки', icon: Monitor, volume: 45, muted: false, activity: -26 },
  { id: 'spotify', name: 'Spotify', icon: Music, volume: 80, muted: false, activity: -12 },
  { id: 'chrome', name: 'Chrome', icon: Globe, volume: 65, muted: false, activity: -20 },
  { id: 'discord', name: 'Discord', icon: MessageCircle, volume: 70, muted: false, activity: -22 },
  { id: 'game', name: 'Cyberpunk 2077', icon: Gamepad2, volume: 55, muted: true, activity: -14 },
]

function ChannelStrip({ channel, onChange }: { channel: Channel; onChange: (c: Channel) => void }) {
  const volumeDb = channel.volume === 0 ? -60 : 20 * Math.log10(channel.volume / 100)
  const sim = useMeterSignal(channel.muted ? -60 : volumeDb, 0, channel.activity)
  const isLive = isTauriRuntime() && channel.livePeakLeft !== undefined

  const scaleLiveDb = (rawDb: number) => {
    if (channel.muted || channel.volume <= 0 || rawDb <= -59.5) return -60
    return Math.max(-60, Math.min(0, rawDb + volumeDb))
  }

  const left = isLive ? scaleLiveDb(channel.livePeakLeft!) : sim.left
  const right = isLive ? scaleLiveDb(channel.livePeakRight ?? channel.livePeakLeft!) : sim.right
  const peakLeft = isLive ? left : sim.peakLeft
  const peakRight = isLive ? right : sim.peakRight

  const Icon = channel.icon
  const MuteIcon = channel.muted ? VolumeX : Volume2

  return (
    <div className="glow-hover flex w-40 shrink-0 flex-col items-center gap-3 rounded-lg border border-line bg-panel p-4">
      <div className="flex size-10 items-center justify-center overflow-hidden rounded-md border border-line bg-raised">
        {channel.iconDataUrl ? (
          <img src={channel.iconDataUrl} alt="" className="size-6 object-contain" draggable={false} />
        ) : channel.id === 'system' ? (
          <svg viewBox="0 0 24 24" className="size-5 fill-accent" aria-hidden="true">
            <path d="M3 5.5L10.5 4.4V11.3H3V5.5ZM11.7 4.2L21 2.8V11.3H11.7V4.2ZM3 12.5H10.5V19.6L3 18.5V12.5ZM11.7 12.5H21V21.2L11.7 19.8V12.5Z" />
          </svg>
        ) : (
          <Icon className="size-5 text-accent" aria-hidden="true" />
        )}
      </div>
      <span className="w-full truncate text-center text-sm text-fg" title={channel.name}>
        {channel.name}
      </span>
      <div className="flex min-h-0 flex-1 gap-3">
        <VerticalSlider
          value={channel.volume}
          min={0}
          max={100}
          step={1}
          defaultValue={100}
          label={`Громкость ${channel.name}`}
          valueText={`${channel.volume}%`}
          onChange={(v) => onChange({ ...channel, volume: v })}
          disabled={channel.muted}
        />
        <div className="flex gap-1">
          <LevelMeter label="L" level={left} peak={peakLeft} segments={24} />
          <LevelMeter label="R" level={right} peak={peakRight} segments={24} />
        </div>
      </div>
      <span className="font-mono text-sm tabular-nums text-fg">{channel.volume}%</span>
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
        <MuteIcon className="size-4" aria-hidden="true" />
        {channel.muted ? 'Без звука' : 'Заглушить'}
      </button>
    </div>
  )
}

export function MixerView() {
  const [channels, setChannels] = useState<Channel[]>(() => (isTauriRuntime() ? [] : FALLBACK_CHANNELS))

  const refresh = async () => {
    if (!isTauriRuntime()) return
    try {
      const live = await fetchMixerChannels()
      setChannels(
        live.map((c) => ({
          id: c.id,
          name: c.name,
          icon: ICON_MAP[c.iconHint] ?? Gamepad2,
          iconDataUrl: c.iconDataUrl,
          volume: c.volume,
          muted: c.muted,
          activity: -20,
          livePeakLeft: c.peakLeftDb,
          livePeakRight: c.peakRightDb,
        })),
      )
    } catch {
      // Keep previous list on transient COM error
    }
  }

  useEffect(() => {
    if (!isTauriRuntime()) return
    void refresh()
    const timer = window.setInterval(() => {
      void refresh()
    }, 350)
    return () => window.clearInterval(timer)
  }, [])

  const update = (next: Channel) => {
    setChannels((cs) => cs.map((c) => (c.id === next.id ? next : c)))
    if (isTauriRuntime()) {
      void pushMixerChannel(next.id, next.volume, next.muted)
    }
  }

  return (
    <div className="flex h-full min-h-[620px] flex-col gap-4 p-5">
      <PageHeader
        title="Микшер"
        description="Громкость каждого приложения Windows в реальном времени"
        actions={
          <button
            type="button"
            onClick={() => void refresh()}
            className="btn-pixel flex h-9 items-center gap-2 border border-accent/40 bg-raised px-3 font-pixel text-xs uppercase text-fg outline-none hover:border-accent/70"
          >
            <RefreshCw className="size-3.5 text-accent" aria-hidden="true" />
            Обновить
          </button>
        }
      />
      {channels.length === 0 ? (
        <div className="flex flex-1 items-center justify-center rounded-lg border border-line bg-panel p-8 text-sm text-muted">
          Нет активных аудиосессий Windows — запусти музыку, браузер или игру, и они сразу появятся здесь.
        </div>
      ) : (
        <>
          <div className="flex min-h-0 flex-1 gap-4 overflow-x-auto">
            {channels.map((c) => (
              <ChannelStrip key={c.id} channel={c} onChange={update} />
            ))}
          </div>
          <p className="font-light text-[13px] leading-relaxed text-fg/65">
            Подсказка: в Windows приложения (Discord, AyuGram, Spotify, игры) появляются в микшере сразу после того, как
            воспроизведут хотя бы один звук или уведомление.
          </p>
        </>
      )}
    </div>
  )
}
