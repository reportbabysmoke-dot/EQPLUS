import type { Equalizer } from '../hooks/use-equalizer'
import { BandSliders } from '../components/eq/band-sliders'
import { EqToolbar } from '../components/eq/eq-toolbar'
import { OutputPanel } from '../components/eq/output-panel'
import { QuickControls } from '../components/eq/quick-controls'
import { ResponseGraph } from '../components/eq/response-graph'
import { SpectrumAnalyzer } from '../components/eq/spectrum-analyzer'
import { Panel } from '../components/ui/panel'

export function EqualizerView({ eq }: { eq: Equalizer }) {
  return (
    <div className="flex h-full min-h-[660px] flex-col gap-4 p-5">
      <EqToolbar eq={eq} />
      <div className="grid min-h-0 flex-1 grid-cols-[1fr_19rem] gap-4">
        <div className="flex min-h-0 flex-col gap-4">
          <Panel
            title="АЧХ (Кривая частот)"
            bodyClassName="px-4 pb-2 pt-4"
            actions={<span className="text-sm text-muted">Тяните точки для изменения кривой</span>}
          >
            <ResponseGraph settings={eq.settings} enabled={eq.enabled} onBandChange={eq.setBand} className="h-60" />
          </Panel>
          <BandSliders bands={eq.settings.bands} enabled={eq.enabled} onChange={eq.setBand} className="min-h-64 flex-1" />
        </div>
        <div className="flex min-h-0 flex-col gap-4">
          <OutputPanel
            gain={eq.outputGain}
            onGainChange={eq.setOutputGain}
            boost={eq.averageBoost}
            enabled={eq.enabled}
            telemetry={eq.telemetry}
            className="min-h-56 flex-1"
          />
          <QuickControls settings={eq.settings} enabled={eq.enabled} onChange={eq.setQuick} />
          <SpectrumAnalyzer
            settings={eq.settings}
            enabled={eq.enabled}
            gain={eq.outputGain}
            liveSpectrum={eq.telemetry.spectrum}
            className="h-44"
          />
        </div>
      </div>
    </div>
  )
}
