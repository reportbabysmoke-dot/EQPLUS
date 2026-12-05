import { QUICK_LIMIT, type EqSettings, type QuickKey } from '../../lib/eq'
import { Knob } from '../ui/knob'
import { Panel } from '../ui/panel'

type QuickControlsProps = {
  settings: EqSettings
  enabled: boolean
  onChange: (key: QuickKey, value: number) => void
}

const CONTROLS: { key: QuickKey; label: string }[] = [
  { key: 'bass', label: 'Bass' },
  { key: 'clarity', label: 'Clarity' },
  { key: 'treble', label: 'Treble' },
]

export function QuickControls({ settings, enabled, onChange }: QuickControlsProps) {
  return (
    <Panel title="Quick controls" bodyClassName="flex justify-between px-5 py-4">
      {CONTROLS.map(({ key, label }) => (
        <Knob
          key={key}
          label={label}
          value={settings[key]}
          min={-QUICK_LIMIT}
          max={key === 'bass' ? 12 : QUICK_LIMIT}
          disabled={!enabled}
          onChange={(v) => onChange(key, v)}
        />
      ))}
    </Panel>
  )
}
