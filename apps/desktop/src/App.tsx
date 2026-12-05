import { useState } from 'react'
import { useEqualizer } from './hooks/use-equalizer'
import { SettingsDialog } from './components/settings/settings-dialog'
import { Sidebar, type ViewId } from './components/shell/sidebar'
import { TitleBar } from './components/shell/title-bar'
import { DevicesView } from './views/devices-view'
import { EqualizerView } from './views/equalizer-view'
import { MicrophoneView } from './views/microphone-view'
import { MixerView } from './views/mixer-view'
import { OverviewView } from './views/overview-view'

export function App() {
  const [view, setView] = useState<ViewId>('equalizer')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const eq = useEqualizer()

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
          onOpenSettings={() => setSettingsOpen(true)}
          enabled={eq.enabled}
          presetName={eq.presetName}
          telemetry={eq.telemetry}
        />
        <main className="min-w-0 flex-1 overflow-auto">
          {view === 'overview' && <OverviewView eq={eq} onOpenEqualizer={() => setView('equalizer')} />}
          {view === 'equalizer' && <EqualizerView eq={eq} />}
          {view === 'mixer' && <MixerView />}
          {view === 'devices' && <DevicesView eq={eq} />}
          {view === 'microphone' && <MicrophoneView eq={eq} />}
        </main>
      </div>
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} eq={eq} />
    </div>
  )
}
