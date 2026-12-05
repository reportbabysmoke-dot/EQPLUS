import type { Equalizer } from '../hooks/use-equalizer'
import { PageHeader } from '../components/shell/page-header'
import { Panel } from '../components/ui/panel'
import { SelectField } from '../components/ui/select-field'
import { Switch } from '../components/ui/switch'

const TOGGLES = [
  { key: 'startup', label: 'Launch at Windows startup', detail: 'Start minimized and apply the last preset' },
  { key: 'tray', label: 'Minimize to system tray', detail: 'Keep processing when the window is closed' },
  { key: 'limiter', label: 'Output safety limiter', detail: 'Prevents clipping when boosting above 100% volume' },
  { key: 'perDevice', label: 'Remember preset per device', detail: 'Switch presets when the output changes' },
] as const

export function SettingsView({ eq }: { eq: Equalizer }) {
  const prefs = eq.preferences

  return (
    <div className="flex flex-col gap-4 p-5">
      <PageHeader title="Settings" description="Application and audio engine preferences (saved automatically)" />
      <div className="grid grid-cols-2 gap-4">
        <Panel title="General" bodyClassName="flex flex-col">
          {TOGGLES.map((t) => (
            <div key={t.key} className="flex items-center justify-between gap-4 border-b border-line px-4 py-3 last:border-b-0">
              <div className="flex flex-col">
                <span className="text-sm text-fg">{t.label}</span>
                <span className="text-sm text-muted">{t.detail}</span>
              </div>
              <Switch
                checked={prefs[t.key]}
                onChange={(v) => eq.setPreferences({ ...prefs, [t.key]: v })}
                label={t.label}
              />
            </div>
          ))}
        </Panel>
        <Panel title="Audio engine" bodyClassName="flex flex-col gap-4 p-4">
          <SelectField
            label="Sample rate"
            value={String(prefs.sampleRate)}
            onChange={(v) => eq.setPreferences({ ...prefs, sampleRate: Number(v) })}
            options={[
              { value: '44100', label: '44.1 kHz' },
              { value: '48000', label: '48 kHz' },
              { value: '96000', label: '96 kHz' },
            ]}
          />
          <SelectField
            label="Buffer size"
            value={String(prefs.bufferSize)}
            onChange={(v) => eq.setPreferences({ ...prefs, bufferSize: Number(v) })}
            options={['128', '256', '512', '1024'].map((v) => ({ value: v, label: `${v} samples` }))}
          />
          <p className="text-sm leading-relaxed text-muted">
            Latency at current settings: {((prefs.bufferSize / prefs.sampleRate) * 1000).toFixed(1)} ms
          </p>
        </Panel>
      </div>
    </div>
  )
}
