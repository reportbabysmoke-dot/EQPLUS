import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Mic, ShieldCheck, ShieldOff, Sparkles } from 'lucide-react'
import type { Equalizer } from '../hooks/use-equalizer'
import { useMeterSignal } from '../hooks/use-meter-signal'
import { cn } from '../lib/cn'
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
  const [confirmUninstall, setConfirmUninstall] = useState(false)

  useEffect(() => {
    void setMicCaptureActive(true)
    void eq.refreshMicApoStatus()
    return () => {
      void setMicCaptureActive(false)
    }
  }, [eq.refreshMicApoStatus])

  const left = useLive ? eq.telemetry.micLeftDb : sim.left
  const right = useLive ? eq.telemetry.micRightDb : sim.right
  const device = eq.inputDevices.find((d) => d.id === mic.deviceId) ?? eq.inputDevices[0]
  const activePreset = MIC_PRESETS.find((p) => p.id === selectedPresetId) ?? MIC_PRESETS[0]
  const isLinux = eq.backendName === 'linux-pipewire'
  const micApoActive = eq.micApoStatus.attachedToDevice || eq.micApoStatus.processingLive
  const micModeSuffix = eq.micApoStatus.attachedMode ? ` (${eq.micApoStatus.attachedMode})` : ''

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
        title={t('Микрофон', 'Microphone')}
        description={`${t('Системная обработка входа для Discord, OBS и игр', 'System-wide input processing for Discord, OBS & games')} · ${formattedSpec}`}
        actions={
          <SelectField
            label={t('Устройство ввода', 'Input device')}
            value={device?.id ?? ''}
            onChange={(deviceId) => {
              eq.setMic({ ...mic, deviceId })
              window.setTimeout(() => void eq.refreshMicApoStatus(), 150)
            }}
            options={eq.inputDevices.map((d) => ({ value: d.id, label: d.name }))}
            icon={<Mic className="size-4" aria-hidden="true" />}
            className="w-72"
          />
        }
      />

      <Panel
        title={
          isLinux
            ? t('Системный микрофон PipeWire (Discord / OBS / Игры)', 'PipeWire System Microphone (Discord / OBS / Games)')
            : t('Системная обработка микрофона EQPlus Mic APO (Discord / OBS / Игры)', 'EQPlus Mic APO System Processing (Discord / OBS / Games)')
        }
        bodyClassName="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
        actions={
          <span
            className={cn(
              'border px-2 py-0.5 font-pixel text-[11px] uppercase',
              micApoActive
                ? 'border-ok/50 bg-ok/15 text-ok'
                : 'border-warn/50 bg-warn/10 text-warn',
            )}
          >
            {eq.micApoStatus.processingLive
              ? `${t('Активно обрабатывает микрофон', 'Processing mic live')}${micModeSuffix}`
              : eq.micApoStatus.attachedToDevice
                ? `${t('Подключён к микрофону', 'Attached to mic')}${micModeSuffix}`
                : t('Не активирован', 'Not activated')}
          </span>
        }
      >
        <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm text-fg/75">
          <p className="text-[14px] font-semibold text-accent">
            {isLinux
              ? t(
                  'Создаёт виртуальный микрофон «EQPlus Microphone» (PipeWire) с фильтром гула и усилением.',
                  'Creates a virtual "EQPlus Microphone" (PipeWire) with rumble filter and gain boost.',
                )
              : t(
                  'Применяет усиление (+24 дБ), гейт, фильтр шума и лимитер прямо к микрофону Windows во всех программах.',
                  'Applies gain (+24 dB), noise gate, rumble filter, and limiter directly to your Windows microphone across all apps.',
                )}
            <span className="group relative ml-2 inline-flex align-middle">
              <button
                type="button"
                aria-label={t('Подробнее о модуле микрофона', 'More about the mic module')}
                className="inline-flex size-5 items-center justify-center rounded-full border border-accent/50 bg-accent/10 text-[11px] font-bold leading-none text-accent transition-colors hover:border-accent hover:bg-accent/20"
              >
                <span aria-hidden="true">?</span>
              </button>
              <div className="pointer-events-none absolute top-full left-0 z-50 mt-2 w-96 rounded-md border border-accent/45 bg-[#12121a] p-3.5 text-left text-[13px] font-normal leading-relaxed text-fg/95 opacity-0 shadow-[0_12px_30px_-8px_rgba(0,0,0,0.95),0_0_18px_-8px_rgba(169,155,255,0.45)] transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
                <p className="mb-1.5 text-[13px] font-bold text-accent">
                  {t('Как работает системный микрофон?', 'How does system mic processing work?')}
                </p>
                <p className="text-fg/80">
                  {isLinux
                    ? t(
                        'EQPlus создаёт виртуальный источник «EQPlus Microphone» в PipeWire с фильтром низких частот 85 Гц и усилением. Выберите его в Discord, OBS или игре.',
                        'EQPlus creates a virtual "EQPlus Microphone" source in PipeWire with an 85 Hz rumble filter and gain. Select it in Discord, OBS, or your game.',
                      )
                    : t(
                        'Модуль встраивается прямо в драйвер выбранного микрофона Windows и обрабатывает голос в реальном времени (усиление, гейт, срез гула 85 Гц и лимитер) для Discord, OBS, Telegram и игр без VB-Cable.',
                        'The module attaches directly to your selected Windows microphone driver and processes voice in real time (gain, gate, 85 Hz rumble cut, and limiter) for Discord, OBS, Telegram, and games without VB-Cable.',
                      )}
                </p>
                {!isLinux && (
                  <p className="mt-1.5 text-fg/80">
                    <span className="font-semibold text-white">{t('Когда переустанавливать:', 'When to reinstall:')}</span>{' '}
                    {t(
                      'после обновлений Windows, переустановки аудиодрайвера или при подключении нового USB-микрофона.',
                      'after Windows updates, audio driver updates, or when plugging in a new USB microphone.',
                    )}
                  </p>
                )}
              </div>
            </span>
          </p>
          <span className="text-xs leading-relaxed text-fg/65">
            {micApoActive
              ? t(
                  `Активен для «${device?.name ?? 'Микрофон'}»${micModeSuffix}. Все настройки ниже работают в Discord, OBS, Telegram и играх в реальном времени.`,
                  `Active for "${device?.name ?? 'Microphone'}"${micModeSuffix}. All settings below apply to Discord, OBS, Telegram, and games in real time.`,
                )
              : isLinux
                ? t(
                    'Нажмите «Активировать», чтобы включить виртуальный микрофон PipeWire без прав root.',
                    'Click "Activate" to enable the PipeWire virtual microphone without root privileges.',
                  )
                : t(
                    'Нажмите «Активировать» и подтвердите UAC — EQPlus встроит Mic APO на выбранный микрофон без VB-Cable.',
                    'Click "Activate" and approve UAC — EQPlus will attach Mic APO to your selected microphone without VB-Cable.',
                  )}
          </span>
          {eq.micApoMessage && <span className="pt-0.5 text-xs font-medium text-ok">{eq.micApoMessage}</span>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={eq.micApoBusy}
            onClick={() => void eq.installMicApo()}
            className="btn-pixel flex h-9 items-center gap-2 border border-accent bg-accent px-3 font-pixel text-xs uppercase text-base disabled:opacity-50"
          >
            <ShieldCheck className="size-4" aria-hidden="true" />
            {eq.micApoBusy
              ? t('Установка...', 'Installing...')
              : micApoActive
                ? t('Переустановить', 'Reinstall')
                : t('Активировать', 'Activate')}
          </button>
          {micApoActive && (
            <button
              type="button"
              disabled={eq.micApoBusy}
              onClick={() => setConfirmUninstall(true)}
              className="btn-pixel-red flex h-9 items-center gap-2 border border-hot/60 bg-hot/15 px-3 font-pixel text-xs uppercase text-hot hover:bg-hot/25 disabled:opacity-50"
            >
              <ShieldOff className="size-3.5" aria-hidden="true" />
              {t('Отключить', 'Disable')}
            </button>
          )}
        </div>
      </Panel>

      {confirmUninstall && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="mic-apo-uninstall-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
          onClick={() => setConfirmUninstall(false)}
        >
          <div
            className="w-full max-w-md rounded-lg border border-hot/40 bg-panel p-5 shadow-[0_20px_50px_-10px_rgba(0,0,0,0.9),0_0_24px_-8px_rgba(239,68,68,0.35)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-md border border-hot/40 bg-hot/15 text-hot">
                <AlertTriangle className="size-5" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-1.5">
                <h2 id="mic-apo-uninstall-title" className="text-base font-semibold text-fg">
                  {t('Отключить обработку микрофона?', 'Disable microphone processing?')}
                </h2>
                <p className="text-sm leading-relaxed text-muted">
                  {t(
                    'После отключения усиление (+24 дБ), гейт и шумоподавление перестанут работать в Discord, OBS и играх. Вернуть модуль можно в любой момент кнопкой «Активировать».',
                    'Once disabled, gain (+24 dB), noise gate, and noise suppression will stop processing in Discord, OBS, and games. You can re-enable it anytime by clicking "Activate".',
                  )}
                </p>
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-2 rounded-md border border-accent/30 bg-accent/10 px-3.5 py-2.5 text-xs leading-relaxed text-fg/90">
              <div>
                <span className="font-semibold text-accent-soft">{t('Совет:', 'Tip:')}</span>{' '}
                {t(
                  'если вы просто хотите вернуть чистый звук без удаления драйвера — выберите пресет «Стандартный (чистый)» (0 дБ, без гейта и шумодава).',
                  'if you only want clean sound without uninstalling the driver — select the "Default (Clean)" preset (0 dB, gate and noise suppression off).',
                )}
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmUninstall(false)}
                className="btn-pixel flex h-9 items-center border border-line bg-raised px-4 font-pixel text-xs uppercase text-fg hover:border-accent/50"
              >
                {t('Отмена', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmUninstall(false)
                  void eq.uninstallMicApo()
                }}
                className="btn-pixel-red flex h-9 items-center gap-2 border border-hot/60 bg-hot/20 px-4 font-pixel text-xs uppercase text-hot hover:bg-hot/30"
              >
                <ShieldOff className="size-3.5" aria-hidden="true" />
                {t('Всё равно отключить', 'Disable anyway')}
              </button>
            </div>
          </div>
        </div>
      )}

      <Panel title={t('Пресеты микрофона', 'Microphone presets')} bodyClassName="flex flex-wrap items-end justify-between gap-4 px-5 py-3.5">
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
