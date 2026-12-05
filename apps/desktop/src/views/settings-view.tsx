import type { Equalizer } from '../hooks/use-equalizer'
import { PageHeader } from '../components/shell/page-header'
import { Panel } from '../components/ui/panel'
import { SelectField } from '../components/ui/select-field'
import { Switch } from '../components/ui/switch'

const TOGGLES = [
  { key: 'startup', label: 'Запускать вместе с Windows', detail: 'Стартовать свёрнутым и сразу применять последний пресет' },
  { key: 'tray', label: 'Сворачивать в системный трей', detail: 'Продолжать обработку звука при закрытии окна' },
  { key: 'limiter', label: 'Защитный лимитер выхода', detail: 'Предотвращает хрип и клиппинг при разгоне громкости >100%' },
  { key: 'perDevice', label: 'Запоминать пресет для устройства', detail: 'Автоматически переключать пресет при смене устройства' },
] as const

export function SettingsView({ eq }: { eq: Equalizer }) {
  const prefs = eq.preferences

  return (
    <div className="flex flex-col gap-4 p-5">
      <PageHeader title="Настройки" description="Параметры приложения и аудиодвижка (сохраняются автоматически)" />
      <div className="grid grid-cols-2 gap-4">
        <Panel title="Основные" bodyClassName="flex flex-col">
          {TOGGLES.map((t) => (
            <div key={t.key} className="flex items-center justify-between gap-4 border-b border-line px-4 py-3 last:border-b-0">
              <div className="flex flex-col gap-0.5">
                <span className="text-[15px] font-medium text-fg">{t.label}</span>
                <span className="font-light text-[14px] leading-relaxed text-fg/65">{t.detail}</span>
              </div>
              <Switch
                checked={prefs[t.key]}
                onChange={(v) => eq.setPreferences({ ...prefs, [t.key]: v })}
                label={t.label}
              />
            </div>
          ))}
        </Panel>
        <Panel title="Аудиодвижок" bodyClassName="flex flex-col gap-4 p-4">
          <SelectField
            label="Частота дискретизации"
            value={String(prefs.sampleRate)}
            onChange={(v) => eq.setPreferences({ ...prefs, sampleRate: Number(v) })}
            options={[
              { value: '44100', label: '44.1 кГц' },
              { value: '48000', label: '48 кГц' },
              { value: '96000', label: '96 кГц' },
            ]}
          />
          <SelectField
            label="Размер буфера"
            value={String(prefs.bufferSize)}
            onChange={(v) => eq.setPreferences({ ...prefs, bufferSize: Number(v) })}
            options={['128', '256', '512', '1024'].map((v) => ({ value: v, label: `${v} сэмплов` }))}
          />
          <p className="font-light text-[13px] leading-relaxed text-fg/65">
            Задержка при текущих параметрах: {((prefs.bufferSize / prefs.sampleRate) * 1000).toFixed(1)} мс
          </p>
        </Panel>
      </div>
    </div>
  )
}
