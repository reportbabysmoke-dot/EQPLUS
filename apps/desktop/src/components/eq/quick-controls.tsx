import { QUICK_LIMIT, type EqSettings, type QuickKey } from '../../lib/eq'
import { Knob } from '../ui/knob'
import { Panel } from '../ui/panel'

type QuickControlsProps = {
  settings: EqSettings
  enabled: boolean
  onChange: (key: QuickKey, value: number) => void
  onReset: (key: QuickKey) => void
}

const CONTROLS: { key: QuickKey; label: string }[] = [
  { key: 'bass', label: 'Бас' },
  { key: 'clarity', label: 'Чёткость' },
  { key: 'treble', label: 'Верха' },
]

export function QuickControls({ settings, enabled, onChange, onReset }: QuickControlsProps) {
  return (
    <Panel title="Быстрая настройка" bodyClassName="flex justify-between px-5 py-4">
      {CONTROLS.map(({ key, label }) => (
        <Knob
          key={key}
          label={label}
          value={settings[key]}
          min={-QUICK_LIMIT}
          max={QUICK_LIMIT}
          disabled={!enabled}
          onChange={(v) => onChange(key, v)}
          onReset={() => onReset(key)}
        />
      ))}
    </Panel>
  )
}
