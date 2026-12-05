import { Mic } from 'lucide-react'
import type { Equalizer } from '../hooks/use-equalizer'
import { useMeterSignal } from '../hooks/use-meter-signal'
import { isTauriRuntime } from '../services/tauri'
import { PageHeader } from '../components/shell/page-header'
import { Knob } from '../components/ui/knob'
import { LevelMeter } from '../components/ui/level-meter'
import { Panel } from '../components/ui/panel'
import { SelectField } from '../components/ui/select-field'
import { Switch } from '../components/ui/switch'

export function MicrophoneView({ eq }: { eq: Equalizer }) {
  const mic = eq.mic
  const sim = useMeterSignal(mic.inputGainDb, 0, -24)
  const useLive = isTauriRuntime()

  const left = useLive ? eq.telemetry.micLeftDb : sim.left
  const right = useLive ? eq.telemetry.micRightDb : sim.right
  const device = eq.inputDevices.find((d) => d.id === mic.deviceId) ?? eq.inputDevices[0]

  const toggles = [
    { key: 'noiseSuppression', label: 'Шумоподавление', detail: 'Убирает шум вентиляторов, клавиатуры и фона комнаты' },
    { key: 'echoCancellation', label: 'Подавление эха', detail: 'Для звонков и игр без наушников' },
    { key: 'listenToDevice', label: 'Прослушивать микрофон', detail: 'Направлять сигнал микрофона на выбранный выход' },
  ] as const

  return (
    <div className="flex h-full min-h-[560px] flex-col gap-4 p-5">
      <PageHeader
        title="Микрофон"
        description={`Обработка входа · ${device?.format ?? '48 кГц · 24-бит'}`}
        actions={
          <SelectField
            label="Устройство ввода"
            value={device?.id ?? ''}
            onChange={(deviceId) => eq.setMic({ ...mic, deviceId })}
            options={eq.inputDevices.map((d) => ({ value: d.id, label: d.name }))}
            icon={<Mic className="size-4" aria-hidden="true" />}
            className="w-72"
          />
        }
      />
      <div className="grid min-h-0 flex-1 grid-cols-[1fr_14rem] gap-4">
        <div className="flex flex-col gap-4">
          <Panel title="Входной каскад" bodyClassName="flex gap-10 px-6 py-5">
            <Knob
              label="Усиление входа"
              value={mic.inputGainDb}
              min={-24}
              max={24}
              defaultValue={0}
              onChange={(inputGainDb) => eq.setMic({ ...mic, inputGainDb })}
            />
            <Knob
              label="Порог гейта"
              value={mic.gateThresholdDb}
              min={-24}
              max={24}
              defaultValue={0}
              onChange={(gateThresholdDb) => eq.setMic({ ...mic, gateThresholdDb })}
            />
          </Panel>
          <Panel title="Обработка" bodyClassName="flex flex-col">
            {toggles.map((t) => (
              <div key={t.key} className="flex items-center justify-between gap-4 border-b border-line px-4 py-3 last:border-b-0">
                <div className="flex flex-col gap-0.5">
                  <span className="text-[15px] font-medium text-fg">{t.label}</span>
                  <span className="font-light text-[14px] leading-relaxed text-fg/65">{t.detail}</span>
                </div>
                <Switch
                  checked={mic[t.key]}
                  onChange={(v) => eq.setMic({ ...mic, [t.key]: v })}
                  label={t.label}
                />
              </div>
            ))}
          </Panel>
        </div>
        <Panel title="Уровень входа" bodyClassName="flex justify-center gap-3 py-5">
          <LevelMeter label="L" level={left} peak={left} />
          <LevelMeter label="R" level={right} peak={right} />
        </Panel>
      </div>
    </div>
  )
}
