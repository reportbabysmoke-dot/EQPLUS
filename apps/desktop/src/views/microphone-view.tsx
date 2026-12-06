import { useEffect, useState } from 'react'
import { Check, Mic, Sparkles } from 'lucide-react'
import type { Equalizer } from '../hooks/use-equalizer'
import { useMeterSignal } from '../hooks/use-meter-signal'
import { isTauriRuntime, setMicCaptureActive } from '../services/tauri'
import { PageHeader } from '../components/shell/page-header'
import { Knob } from '../components/ui/knob'
import { LevelMeter } from '../components/ui/level-meter'
import { Panel } from '../components/ui/panel'
import { SelectField } from '../components/ui/select-field'
import { Switch } from '../components/ui/switch'

type MicPreset = {
  id: string
  label: string
  detail: string
  inputGainDb: number
  gateThresholdDb: number
  noiseSuppression: boolean
  echoCancellation: boolean
}

const MIC_PRESETS: MicPreset[] = [
  {
    id: 'default',
    label: 'Стандартный (чистый)',
    detail: '0 дБ усиления, шумоподавление выключено',
    inputGainDb: 0,
    gateThresholdDb: 0,
    noiseSuppression: false,
    echoCancellation: false,
  },
  {
    id: 'discord',
    label: 'Игровой чат (Discord)',
    detail: '+3 дБ, гейт -6 дБ, шумодав и подавление эха',
    inputGainDb: 3,
    gateThresholdDb: -6,
    noiseSuppression: true,
    echoCancellation: true,
  },
  {
    id: 'stream',
    label: 'Стрим / Подкаст',
    detail: '+6 дБ плотный голос, мягкий гейт -10 дБ, шумодав',
    inputGainDb: 6,
    gateThresholdDb: -10,
    noiseSuppression: true,
    echoCancellation: false,
  },
  {
    id: 'quiet',
    label: 'Тихий микрофон (+12 дБ)',
    detail: 'Усиление тихого микрофона с отсечением фона',
    inputGainDb: 12,
    gateThresholdDb: -4,
    noiseSuppression: true,
    echoCancellation: true,
  },
]

export function MicrophoneView({ eq }: { eq: Equalizer }) {
  const mic = eq.mic
  const sim = useMeterSignal(mic.inputGainDb, 0, -24)
  const useLive = isTauriRuntime()
  const [selectedPresetId, setSelectedPresetId] = useState(MIC_PRESETS[0].id)
  const [appliedPresetId, setAppliedPresetId] = useState<string | null>(null)

  useEffect(() => {
    void setMicCaptureActive(true)
    return () => {
      void setMicCaptureActive(false)
    }
  }, [])

  const left = useLive ? eq.telemetry.micLeftDb : sim.left
  const right = useLive ? eq.telemetry.micRightDb : sim.right
  const device = eq.inputDevices.find((d) => d.id === mic.deviceId) ?? eq.inputDevices[0]
  const activePreset = MIC_PRESETS.find((p) => p.id === selectedPresetId) ?? MIC_PRESETS[0]

  const applySelectedPreset = () => {
    eq.setMic({
      ...mic,
      inputGainDb: activePreset.inputGainDb,
      gateThresholdDb: activePreset.gateThresholdDb,
      noiseSuppression: activePreset.noiseSuppression,
      echoCancellation: activePreset.echoCancellation,
    })
    setAppliedPresetId(activePreset.id)
    window.setTimeout(() => setAppliedPresetId(null), 2000)
  }

  const toggles = [
    { key: 'noiseSuppression', label: 'Шумоподавление', detail: 'Убирает шум вентиляторов, клавиатуры и фона комнаты' },
    { key: 'echoCancellation', label: 'Подавление эха', detail: 'Для звонков и игр без наушников' },
    { key: 'listenToDevice', label: 'Прослушивать микрофон', detail: 'Направлять сигнал микрофона на выбранный выход' },
  ] as const

  return (
    <div className="flex h-full min-h-[560px] flex-col gap-4 p-5">
      <PageHeader
        title={
          <>
            <span>Микрофон</span>
            <span className="rounded border border-hot/60 bg-hot/15 px-2 py-0.5 text-xs font-semibold uppercase tracking-wider text-hot">
              BETA
            </span>
          </>
        }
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

      <Panel title="Пресеты микрофона (Beta)" bodyClassName="flex flex-wrap items-end justify-between gap-4 px-5 py-3.5">
        <div className="flex min-w-0 flex-1 flex-wrap items-end gap-4">
          <SelectField
            label="Профиль обработки"
            value={selectedPresetId}
            onChange={setSelectedPresetId}
            options={MIC_PRESETS.map((p) => ({ value: p.id, label: p.label }))}
            className="w-72"
          />
          <span className="pb-2 text-xs leading-tight text-fg/65">{activePreset.detail}</span>
        </div>

        <button
          type="button"
          onClick={applySelectedPreset}
          className="btn-pixel flex h-9 shrink-0 items-center gap-2 border border-accent bg-accent px-4 font-pixel text-xs uppercase text-base"
        >
          {appliedPresetId === activePreset.id ? (
            <>
              <Check className="size-3.5" aria-hidden="true" />
              Установлен
            </>
          ) : (
            <>
              <Sparkles className="size-3.5" aria-hidden="true" />
              Установить пресет
            </>
          )}
        </button>
      </Panel>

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
                  <span className="text-[14px] leading-tight text-fg/65">{t.detail}</span>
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
