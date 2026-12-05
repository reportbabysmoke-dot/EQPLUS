import { ArrowRight } from 'lucide-react'
import type { Equalizer } from '../hooks/use-equalizer'
import { ResponseGraph } from '../components/eq/response-graph'
import { OutputPanel } from '../components/eq/output-panel'
import { SpectrumAnalyzer } from '../components/eq/spectrum-analyzer'
import { PageHeader } from '../components/shell/page-header'
import { Panel } from '../components/ui/panel'
import { Switch } from '../components/ui/switch'
import { formatDb } from '../lib/eq'

type OverviewViewProps = { eq: Equalizer; onOpenEqualizer: () => void }

export function OverviewView({ eq, onOpenEqualizer }: OverviewViewProps) {
  const boostPct = Math.round(10 ** (eq.outputGain / 20) * 100)
  const status = [
    { label: 'Output device', value: eq.device.name, detail: eq.device.driver },
    { label: 'Active preset', value: eq.presetName, detail: '10 bands · 3 quick controls' },
    {
      label: 'Output gain',
      value: `${formatDb(eq.outputGain)} dB (${boostPct}%)`,
      detail: eq.preferences.limiter ? 'Safety limiter active' : 'Limiter bypassed',
    },
  ]

  return (
    <div className="flex h-full min-h-[660px] flex-col gap-4 p-5">
      <PageHeader
        title="Overview"
        description="Current signal chain at a glance"
        actions={
          <button
            type="button"
            onClick={onOpenEqualizer}
            className="btn-pixel flex h-9 items-center gap-2 border border-accent/40 bg-raised px-3 font-pixel text-xs uppercase text-fg outline-none hover:border-accent/70 focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            Open equalizer
            <ArrowRight className="size-4 text-accent" aria-hidden="true" />
          </button>
        }
      />

      <div className="grid grid-cols-4 gap-4">
        {status.map((s) => (
          <div key={s.label} className="glow-hover flex flex-col gap-1 rounded-lg border border-line bg-panel p-4">
            <span className="font-mono text-xs uppercase tracking-[0.12em] text-muted">{s.label}</span>
            <span className="truncate text-base font-medium text-fg">{s.value}</span>
            <span className="truncate text-sm text-muted">{s.detail}</span>
          </div>
        ))}
        <div className="glow-hover flex flex-col gap-1 rounded-lg border border-line bg-panel p-4">
          <span className="font-mono text-xs uppercase tracking-[0.12em] text-muted">Processing</span>
          <div className="flex items-center justify-between">
            <span className="text-base font-medium text-fg">{eq.enabled ? 'On' : 'Bypassed'}</span>
            <Switch checked={eq.enabled} onChange={eq.setEnabled} label="Audio processing" />
          </div>
          <span className="truncate text-sm text-muted">
            {eq.device.format} · {eq.telemetry.engineMode}
          </span>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[1fr_19rem] gap-4">
        <div className="flex min-h-0 flex-col gap-4">
          <Panel title="Frequency response" bodyClassName="px-4 pb-2 pt-4">
            <ResponseGraph settings={eq.settings} enabled={eq.enabled} className="h-56" />
          </Panel>
          <SpectrumAnalyzer
            settings={eq.settings}
            enabled={eq.enabled}
            gain={eq.outputGain}
            liveSpectrum={eq.telemetry.spectrum}
            className="min-h-40 flex-1"
          />
        </div>
        <OutputPanel
          gain={eq.outputGain}
          onGainChange={eq.setOutputGain}
          boost={eq.averageBoost}
          enabled={eq.enabled}
          telemetry={eq.telemetry}
          className="min-h-0"
        />
      </div>
    </div>
  )
}
