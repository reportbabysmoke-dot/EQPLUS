import { useEffect, useState } from 'react'
import { useEqualizer } from './hooks/use-equalizer'
import { isTauriRuntime, openSettingsWindow } from './services/tauri'
import { SettingsDialog } from './components/settings/settings-dialog'
import { Sidebar, type ViewId } from './components/shell/sidebar'
import { TitleBar } from './components/shell/title-bar'
import { DevicesView } from './views/devices-view'
import { EqualizerView } from './views/equalizer-view'
import { MicrophoneView } from './views/microphone-view'
import { MixerView } from './views/mixer-view'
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

  const handleOpenSettings = () => {
    if (isTauriRuntime()) {
      void openSettingsWindow()
    } else {
      setSettingsOpen(true)
    }
  }

  useEffect(() => {
    if (isSettingsWindow) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.metaKey) return
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return

      const key = e.key.toLowerCase()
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
  }, [isSettingsWindow, eq])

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
        </main>
      </div>
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} eq={eq} />
    </div>
  )
}
