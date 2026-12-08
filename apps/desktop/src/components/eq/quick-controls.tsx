import { QUICK_LIMIT, type EqSettings, type QuickKey } from '../../lib/eq'
import { useT } from '../../lib/i18n'
import { Knob } from '../ui/knob'
import { Panel } from '../ui/panel'

type QuickControlsProps = {
  settings: EqSettings
  enabled: boolean
  onChange: (key: QuickKey, value: number) => void
  onReset: (key: QuickKey) => void
}

const CONTROLS: { key: QuickKey; label: string; labelEn: string }[] = [
  { key: 'bass', label: 'Бас', labelEn: 'Bass' },
  { key: 'clarity', label: 'Чёткость', labelEn: 'Clarity' },
  { key: 'treble', label: 'Верха', labelEn: 'Treble' },
]

export function QuickControls({ settings, enabled, onChange, onReset }: QuickControlsProps) {
  const t = useT()
  return (
    <Panel title={t('Быстрая настройка', 'Quick Tone')} bodyClassName="flex justify-between px-5 py-4">
      {CONTROLS.map(({ key, label, labelEn }) => (
        <Knob
          key={key}
          label={t(label, labelEn)}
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
