import { useState } from 'react'
import { useEqualizer } from './hooks/use-equalizer'
import { Sidebar, type ViewId } from './components/shell/sidebar'
import { TitleBar } from './components/shell/title-bar'
import { DevicesView } from './views/devices-view'
import { EqualizerView } from './views/equalizer-view'
import { MicrophoneView } from './views/microphone-view'
import { MixerView } from './views/mixer-view'
import { OverviewView } from './views/overview-view'
import { SettingsView } from './views/settings-view'
import { AboutView } from './views/about-view'

export function App() {
  const [view, setView] = useState<ViewId>('equalizer')
  const eq = useEqualizer()

  return (
    <div className="flex h-screen w-screen overflow-hidden flex-col bg-base">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <Sidebar
          active={view}
          onNavigate={setView}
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
          {view === 'settings' && <SettingsView eq={eq} />}
          {view === 'about' && <AboutView />}
        </main>
      </div>
    </div>
  )
}
