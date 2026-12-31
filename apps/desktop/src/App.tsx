import { useEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { useEqualizer } from './hooks/use-equalizer'
import { matchProcessRule, useAppProfiles } from './lib/app-profiles'
import { shouldAutoMuteChannel, useStreamerSettings } from './lib/streamer'
import {
  detectStreamingSoftware,
  fetchMicMute,
  fetchMixerChannels,
  fetchRunningProcesses,
  isTauriRuntime,
  openSettingsWindow,
  pushMicMute,
  pushMixerChannel,
} from './services/tauri'
import { SettingsDialog } from './components/settings/settings-dialog'
import { Sidebar, type ViewId } from './components/shell/sidebar'
import { TitleBar } from './components/shell/title-bar'
import { FestiveOverlay } from './components/ui/festive-overlay'
import { DevicesView } from './views/devices-view'
import { EqualizerView } from './views/equalizer-view'
import { MicrophoneView } from './views/microphone-view'
import { MixerView } from './views/mixer-view'
import { SoundboardView } from './views/soundboard-view'
import { TrayMixerView } from './views/tray-mixer-view'

export function App() {
  const windowKind =
    typeof window !== 'undefined'
      ? (window as Window & { __EQPLUS_WINDOW__?: string }).__EQPLUS_WINDOW__
      : undefined

  if (windowKind === 'tray-mixer') {
    return <TrayMixerView />
  }

  return <MainApp isSettingsWindow={windowKind === 'settings'} />
}

function MainApp({ isSettingsWindow }: { isSettingsWindow: boolean }) {
  const [view, setView] = useState<ViewId>('equalizer')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const eq = useEqualizer()
  const { settings: streamer, active: streamerActive, update: updateStreamer } = useStreamerSettings()
  const { rules: appProfileRules } = useAppProfiles()
  const activeProfileRuleRef = useRef<string | null>(null)
  const preProfilePresetRef = useRef<string | null>(null)
  const appRulesRef = useRef(appProfileRules)
  appRulesRef.current = appProfileRules

  // Храним, что именно мы сами замутили/включили при входе в Режим стримера, чтобы аккуратно вернуть обратно
  const autoMutedChannelsRef = useRef<Map<string, number>>(new Map())
  const prevAudioGuardRef = useRef<{ limiter: boolean; earProtection: boolean } | null>(null)
  const prevMicNoiseRef = useRef<boolean | null>(null)
  const wasStreamerActiveRef = useRef(false)
  const lastDetectedAppRef = useRef<string | null>(null)
  const autoEnabledStreamerRef = useRef(false)
  const streamerRef = useRef(streamer)
  streamerRef.current = streamer
  const eqRef = useRef(eq)
  eqRef.current = eq

  const handleOpenSettings = () => {
    if (isTauriRuntime()) {
      void openSettingsWindow()
    } else {
      setSettingsOpen(true)
    }
  }

  // Синхронизация системного мута микрофона при старте главного окна
  useEffect(() => {
    if (isSettingsWindow || !isTauriRuntime()) return
    void fetchMicMute().then((muted) => {
      updateStreamer({ micMuted: muted })
    })
  }, [isSettingsWindow, updateStreamer])

  // Глобальные горячие клавиши из Rust (работают поверх игр и в трее)
  useEffect(() => {
    if (isSettingsWindow || !isTauriRuntime()) return
    let unlisten: (() => void) | undefined
    void listen<{ action: string; muted?: boolean }>('global-hotkey', (event) => {
      const payload = event.payload
      if (payload.action === 'mic-mute' && typeof payload.muted === 'boolean') {
        updateStreamer({ micMuted: payload.muted })
      } else if (payload.action === 'toggle-streamer') {
        updateStreamer({ enabled: !streamerRef.current.enabled })
      }
    }).then((fn) => {
      unlisten = fn
    })
    return () => {
      unlisten?.()
    }
  }, [isSettingsWindow, updateStreamer])

  // Автопереключение пресета по активной игре / программе (раз в 4 сек)
  useEffect(() => {
    if (isSettingsWindow || !isTauriRuntime()) return
    const enabledCount = appProfileRules.filter((r) => r.enabled).length
    if (enabledCount === 0) {
      if (activeProfileRuleRef.current && preProfilePresetRef.current) {
        eqRef.current.applyPreset(preProfilePresetRef.current)
      }
      activeProfileRuleRef.current = null
      preProfilePresetRef.current = null
      return
    }
    let cancelled = false
    const poll = () => {
      void fetchRunningProcesses().then((procs) => {
        if (cancelled) return
        const matched = matchProcessRule(procs, appRulesRef.current)
        if (matched) {
          if (activeProfileRuleRef.current !== matched.id) {
            if (!activeProfileRuleRef.current) {
              preProfilePresetRef.current = eqRef.current.presetId
            }
            activeProfileRuleRef.current = matched.id
            eqRef.current.applyPreset(matched.presetId)
          }
        } else if (activeProfileRuleRef.current) {
          const restore = preProfilePresetRef.current
          activeProfileRuleRef.current = null
          preProfilePresetRef.current = null
          if (restore) {
            eqRef.current.applyPreset(restore)
          }
        }
      })
    }
    poll()
    const timer = window.setInterval(poll, 4000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [isSettingsWindow, appProfileRules])

  // Если пользователь выключил Режим стримера вручную — сбрасываем флаг автовключения
  useEffect(() => {
    if (!streamer.enabled) {
      autoEnabledStreamerRef.current = false
    }
  }, [streamer.enabled])

  // Авто-детект OBS / Streamlabs / Twitch Studio / XSplit (раз в 4 сек, только в главном окне)
  // Работает как обычное нажатие тумблера: при запуске OBS включает enabled, при закрытии — выключает.
  // Если пользователь выключил вручную — остаётся выключенным до следующего запуска стрим-софта.
  useEffect(() => {
    if (isSettingsWindow || !isTauriRuntime()) return
    if (!streamer.autoDetectObs) {
      lastDetectedAppRef.current = null
      autoEnabledStreamerRef.current = false
      if (streamerRef.current.detectedApp !== null) {
        updateStreamer({ detectedApp: null })
      }
      return
    }
    let cancelled = false
    const check = () => {
      void detectStreamingSoftware().then((found) => {
        if (cancelled) return
        const cur = streamerRef.current
        const prevFound = lastDetectedAppRef.current
        lastDetectedAppRef.current = found

        const patch: Partial<typeof cur> = {}
        if (found !== cur.detectedApp) {
          patch.detectedApp = found
        }
        if (found && !prevFound) {
          if (!cur.enabled) {
            patch.enabled = true
            autoEnabledStreamerRef.current = true
          }
        } else if (!found && prevFound) {
          if (autoEnabledStreamerRef.current && cur.enabled) {
            patch.enabled = false
          }
          autoEnabledStreamerRef.current = false
        }
        if (Object.keys(patch).length > 0) {
          updateStreamer(patch)
        }
      })
    }
    check()
    const timer = window.setInterval(check, 4000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [isSettingsWindow, streamer.autoDetectObs, updateStreamer])

  // Автоматическое применение/откат правил Режима стримера (мут уведомлений, защита ушей, шумодав микрофона)
  useEffect(() => {
    if (isSettingsWindow) return
    const curEq = eqRef.current

    if (streamerActive) {
      wasStreamerActiveRef.current = true

      // 1. Авто-мут выбранных категорий в микшере
      if (isTauriRuntime() && (streamer.muteNotifications || streamer.muteDiscord || streamer.muteBrowsers)) {
        void fetchMixerChannels().then((list) => {
          if (!list) return
          for (const ch of list) {
            const wantMute = shouldAutoMuteChannel(ch.id, ch.name, streamer)
            if (wantMute && !ch.muted) {
              autoMutedChannelsRef.current.set(ch.id, ch.volume)
              void pushMixerChannel(ch.id, ch.volume, true)
            } else if (!wantMute && autoMutedChannelsRef.current.has(ch.id)) {
              const prevVol = autoMutedChannelsRef.current.get(ch.id) ?? ch.volume
              autoMutedChannelsRef.current.delete(ch.id)
              void pushMixerChannel(ch.id, prevVol, false)
            }
          }
        })
      } else if (isTauriRuntime() && autoMutedChannelsRef.current.size > 0) {
        for (const [id, vol] of autoMutedChannelsRef.current.entries()) {
          void pushMixerChannel(id, vol, false)
        }
        autoMutedChannelsRef.current.clear()
      }

      // 2. Авто-включение защиты ушей и лимитера
      if (streamer.autoEarProtection) {
        const prefs = curEq.preferences
        if (!prevAudioGuardRef.current) {
          prevAudioGuardRef.current = {
            limiter: Boolean(prefs.limiter),
            earProtection: Boolean(prefs.earProtection),
          }
        }
        if (!prefs.limiter || !prefs.earProtection) {
          curEq.setPreferences({ ...prefs, limiter: true, earProtection: true })
        }
      }

      // 3. Авто-включение шумоподавления микрофона
      if (streamer.autoMicNoiseGate) {
        if (prevMicNoiseRef.current === null) {
          prevMicNoiseRef.current = Boolean(curEq.mic.noiseSuppression)
        }
        if (!curEq.mic.noiseSuppression) {
          curEq.setMic({ ...curEq.mic, noiseSuppression: true })
        }
      }
    } else if (wasStreamerActiveRef.current) {
      wasStreamerActiveRef.current = false

      // Возвращаем звук приложениям, которые мы сами замутили
      if (isTauriRuntime() && autoMutedChannelsRef.current.size > 0) {
        for (const [id, vol] of autoMutedChannelsRef.current.entries()) {
          void pushMixerChannel(id, vol, false)
        }
        autoMutedChannelsRef.current.clear()
      }

      // Возвращаем прошлые настройки защиты ушей/лимитера
      if (prevAudioGuardRef.current) {
        const prev = prevAudioGuardRef.current
        prevAudioGuardRef.current = null
        curEq.setPreferences({
          ...curEq.preferences,
          limiter: prev.limiter,
          earProtection: prev.earProtection,
        })
      }

      // Возвращаем прошлое состояние шумоподавления микрофона
      if (prevMicNoiseRef.current !== null) {
        const prevNoise = prevMicNoiseRef.current
        prevMicNoiseRef.current = null
        if (curEq.mic.noiseSuppression !== prevNoise) {
          curEq.setMic({ ...curEq.mic, noiseSuppression: prevNoise })
        }
      }
    }
  }, [
    isSettingsWindow,
    streamerActive,
    streamer.muteNotifications,
    streamer.muteDiscord,
    streamer.muteBrowsers,
    streamer.autoEarProtection,
    streamer.autoMicNoiseGate,
  ])

  useEffect(() => {
    if (isSettingsWindow) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.metaKey) return
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return

      const key = e.key.toLowerCase()
      if (e.shiftKey && (key === 's' || key === 'ы')) {
        e.preventDefault()
        updateStreamer({ enabled: !streamer.enabled })
        return
      }
      if (e.shiftKey && (key === 'm' || key === 'ь')) {
        e.preventDefault()
        const nextMuted = !streamer.micMuted
        updateStreamer({ micMuted: nextMuted })
        void pushMicMute(nextMuted)
        return
      }
      if (e.shiftKey) return

      if (key === '1') {
        e.preventDefault()
        setView('equalizer')
      } else if (key === '2') {
        e.preventDefault()
        setView('mixer')
      } else if (key === '3') {
        e.preventDefault()
        setView('devices')
      } else if (key === '4') {
        e.preventDefault()
        setView('microphone')
      } else if (key === '5') {
        e.preventDefault()
        setView('soundboard')
      } else if (key === ',' || key === 'б') {
        e.preventDefault()
        handleOpenSettings()
      } else if (key === 'e' || key === 'у') {
        e.preventDefault()
        eq.setEnabled(!eq.enabled)
      } else if (key === 'r' || key === 'к') {
        e.preventDefault()
        eq.applyPreset('flat')
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        eq.setOutputGain(Math.min(12, Number((eq.outputGain + 1).toFixed(1))))
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        eq.setOutputGain(Math.max(-12, Number((eq.outputGain - 1).toFixed(1))))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isSettingsWindow, eq, streamer.enabled, streamer.micMuted, updateStreamer])

  if (isSettingsWindow) {
    return <SettingsDialog open standalone onClose={() => {}} eq={eq} />
  }

  const handleNavigate = (next: ViewId) => {
    setSettingsOpen(false)
    setView(next)
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden flex-col bg-base">
      <TitleBar />
      <FestiveOverlay />
      <div className="flex min-h-0 flex-1">
        <Sidebar
          active={view}
          onNavigate={handleNavigate}
          settingsOpen={settingsOpen}
          onOpenSettings={handleOpenSettings}
          enabled={eq.enabled}
          presetName={eq.presetName}
          telemetry={eq.telemetry}
        />
        <main className="min-w-0 flex-1 overflow-auto">
          {view === 'equalizer' && <EqualizerView eq={eq} />}
          {view === 'mixer' && <MixerView eq={eq} />}
          {view === 'devices' && <DevicesView eq={eq} />}
          {view === 'microphone' && <MicrophoneView eq={eq} />}
          {view === 'soundboard' && <SoundboardView eq={eq} onOpenMic={() => setView('microphone')} />}
        </main>
      </div>
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} eq={eq} />
    </div>
  )
}
