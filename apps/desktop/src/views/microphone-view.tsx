import { useEffect, useState } from 'react'
import { Check, Mic, Sparkles } from 'lucide-react'
import type { Equalizer } from '../hooks/use-equalizer'
import { useMeterSignal } from '../hooks/use-meter-signal'
import { useT } from '../lib/i18n'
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
  labelEn: string
  detail: string
  detailEn: string
  inputGainDb: number
  gateThresholdDb: number
  noiseSuppression: boolean
  echoCancellation: boolean
}

const MIC_PRESETS: MicPreset[] = [
  {
    id: 'default',
    label: 'Стандартный (чистый)',
    labelEn: 'Default (Clean)',
    detail: '0 дБ усиления, шумоподавление выключено',
    detailEn: '0 dB gain, noise suppression off',
    inputGainDb: 0,
    gateThresholdDb: 0,
    noiseSuppression: false,
    echoCancellation: false,
  },
  {
    id: 'discord',
    label: 'Игровой чат (Discord)',
    labelEn: 'Game Chat (Discord)',
    detail: '+3 дБ, гейт -6 дБ, шумодав и подавление эха',
    detailEn: '+3 dB, gate -6 dB, noise suppression & echo cancellation',
    inputGainDb: 3,
    gateThresholdDb: -6,
    noiseSuppression: true,
    echoCancellation: true,
  },
  {
    id: 'stream',
    label: 'Стрим / Подкаст',
    labelEn: 'Stream / Podcast',
    detail: '+6 дБ плотный голос, мягкий гейт -10 дБ, шумодав',
    detailEn: '+6 dB punchy voice, soft gate -10 dB, noise suppression',
    inputGainDb: 6,
    gateThresholdDb: -10,
    noiseSuppression: true,
    echoCancellation: false,
  },
  {
    id: 'quiet',
    label: 'Тихий микрофон (+12 дБ)',
    labelEn: 'Quiet Mic (+12 dB)',
    detail: 'Усиление тихого микрофона с отсечением фона',
    detailEn: 'Boosts quiet microphones while cutting background noise',
    inputGainDb: 12,
    gateThresholdDb: -4,
    noiseSuppression: true,
    echoCancellation: true,
  },
]

export function MicrophoneView({ eq }: { eq: Equalizer }) {
  const t = useT()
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
    {
      key: 'noiseSuppression',
      label: t('Шумоподавление', 'Noise suppression'),
      detail: t('Убирает шум вентиляторов, клавиатуры и фона комнаты', 'Removes fan, keyboard, and room background noise'),
    },
    {
      key: 'echoCancellation',
      label: t('Подавление эха', 'Echo cancellation'),
      detail: t('Для звонков и игр без наушников', 'For calls and gaming without headphones'),
    },
    {
      key: 'listenToDevice',
      label: t('Прослушивать микрофон', 'Listen to microphone'),
      detail: t('Направлять сигнал микрофона на выбранный выход', 'Route microphone signal to the selected output device'),
    },
  ] as const

  const rawFormat = device?.format ?? t('48 кГц · 24-бит', '48 kHz · 24-bit')
  const formattedSpec = rawFormat.replace(/кГц/g, t('кГц', 'kHz')).replace(/бит/g, t('бит', 'bit'))

  return (
    <div className="flex h-full min-h-[560px] flex-col gap-4 p-5">
      <PageHeader
        title={
          <>
            <span>{t('Микрофон', 'Microphone')}</span>
            <span className="group relative inline-flex align-middle">
              <button
                type="button"
                aria-label={t('Информация о тестовом режиме', 'Beta mode information')}
                className="cursor-help rounded border border-hot/60 bg-hot/15 px-2 py-0.5 text-xs font-semibold uppercase tracking-wider text-hot transition-colors hover:border-hot hover:bg-hot/25"
              >
                BETA
              </button>
              <div className="pointer-events-none absolute top-full left-0 z-50 mt-2 w-80 rounded-md border border-hot/45 bg-[#12121a] p-3.5 text-left text-[13px] font-normal leading-relaxed text-fg/95 opacity-0 shadow-[0_12px_30px_-8px_rgba(0,0,0,0.95),0_0_18px_-8px_rgba(239,68,68,0.35)] transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
                <p className="mb-1 text-[13px] font-bold text-hot">
                  {t('Тестовый режим (Beta)', 'Test mode (Beta)')}
                </p>
                <p className="text-fg/85">
                  {t(
                    'Сейчас эффекты микрофона (усиление, гейт и шумодав) работают только для прослушивания и проверки уровня внутри EQPlus.',
                    'Currently, mic effects (gain, gate, and noise suppression) only apply to in-app monitoring and level metering.',
                  )}
                </p>
                <p className="mt-1.5 text-fg/70">
                  {t(
                    'Глобальная обработка звука микрофона для Discord, OBS и игр пока не подключена (в работе).',
                    'Global system-wide mic processing for Discord, OBS, and games is not yet active (work in progress).',
                  )}
                </p>
              </div>
            </span>
          </>
        }
        description={`${t('Обработка входа', 'Input processing')} · ${formattedSpec}`}
        actions={
          <SelectField
            label={t('Устройство ввода', 'Input device')}
            value={device?.id ?? ''}
            onChange={(deviceId) => eq.setMic({ ...mic, deviceId })}
            options={eq.inputDevices.map((d) => ({ value: d.id, label: d.name }))}
            icon={<Mic className="size-4" aria-hidden="true" />}
            className="w-72"
          />
        }
      />

      <Panel title={t('Пресеты микрофона (Beta)', 'Microphone presets (Beta)')} bodyClassName="flex flex-wrap items-end justify-between gap-4 px-5 py-3.5">
        <div className="flex min-w-0 flex-1 flex-wrap items-end gap-4">
          <SelectField
            label={t('Профиль обработки', 'Processing profile')}
            value={selectedPresetId}
            onChange={setSelectedPresetId}
            options={MIC_PRESETS.map((p) => ({ value: p.id, label: t(p.label, p.labelEn) }))}
            className="w-72"
          />
          <span className="pb-2 text-xs leading-tight text-fg/65">{t(activePreset.detail, activePreset.detailEn)}</span>
        </div>

        <button
          type="button"
          onClick={applySelectedPreset}
          className="btn-pixel flex h-9 shrink-0 items-center gap-2 border border-accent bg-accent px-4 font-pixel text-xs uppercase text-base"
        >
          {appliedPresetId === activePreset.id ? (
            <>
              <Check className="size-3.5" aria-hidden="true" />
              {t('Установлен', 'Applied')}
            </>
          ) : (
            <>
              <Sparkles className="size-3.5" aria-hidden="true" />
              {t('Установить пресет', 'Apply preset')}
            </>
          )}
        </button>
      </Panel>

      <div className="grid min-h-0 flex-1 grid-cols-[1fr_14rem] gap-4">
        <div className="flex flex-col gap-4">
          <Panel title={t('Входной каскад', 'Input stage')} bodyClassName="flex gap-10 px-6 py-5">
            <Knob
              label={t('Усиление входа', 'Input gain')}
              value={mic.inputGainDb}
              min={-24}
              max={24}
              defaultValue={0}
              onChange={(inputGainDb) => eq.setMic({ ...mic, inputGainDb })}
            />
            <Knob
              label={t('Порог гейта', 'Gate threshold')}
              value={mic.gateThresholdDb}
              min={-24}
              max={24}
              defaultValue={0}
              onChange={(gateThresholdDb) => eq.setMic({ ...mic, gateThresholdDb })}
            />
          </Panel>
          <Panel title={t('Обработка', 'Processing')} bodyClassName="flex flex-col">
            {toggles.map((item) => (
              <div key={item.key} className="flex items-center justify-between gap-4 border-b border-line px-4 py-3 last:border-b-0">
                <div className="flex flex-col gap-0.5">
                  <span className="text-[15px] font-medium text-fg">{item.label}</span>
                  <span className="text-[14px] leading-tight text-fg/65">{item.detail}</span>
                </div>
                <Switch
                  checked={mic[item.key]}
                  onChange={(v) => eq.setMic({ ...mic, [item.key]: v })}
                  label={item.label}
                />
              </div>
            ))}
          </Panel>
        </div>
        <Panel title={t('Уровень входа', 'Input level')} bodyClassName="flex justify-center gap-3 py-5">
          <LevelMeter label="L" level={left} peak={left} />
          <LevelMeter label="R" level={right} peak={right} />
        </Panel>
      </div>
    </div>
  )
}
