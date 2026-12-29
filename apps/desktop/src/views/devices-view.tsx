import { useState } from 'react'
import { AlertTriangle, Bluetooth, Check, ChevronUp, Headphones, Monitor, Power, RefreshCw, Settings, ShieldCheck, ShieldOff, Speaker, type LucideIcon } from 'lucide-react'
import type { Equalizer } from '../hooks/use-equalizer'
import type { DeviceKind } from '../lib/devices'
import { translateApoMessage, translateAudioFormat, translateDeviceName, translateEngineMode, useLang, useT } from '../lib/i18n'
import type { ApoInstallMode } from '../services/tauri'
import { PageHeader } from '../components/shell/page-header'
import { Panel } from '../components/ui/panel'
import { maskDeviceName, useStreamerSettings } from '../lib/streamer'
import { cn } from '../lib/cn'

const APO_MODES: { id: ApoInstallMode; label: string; labelEn: string; hint: string; hintEn: string }[] = [
  {
    id: 'auto',
    label: 'Авто',
    labelEn: 'Auto',
    hint: 'Автоматический подбор и проверка рабочего режима (рекомендуется)',
    hintEn: 'Automatic detection and verification of working mode (recommended)',
  },
  {
    id: 'efx',
    label: 'EFX',
    labelEn: 'EFX',
    hint: 'Endpoint Effect — лучше всего для внешних USB-звуковух (MiniFuse, Focusrite, DAC)',
    hintEn: 'Endpoint Effect — best for external USB audio interfaces (MiniFuse, Focusrite, DAC)',
  },
  {
    id: 'gfx',
    label: 'GFX',
    labelEn: 'GFX',
    hint: 'Классический Post-Mix — запасной режим для студийных USB-интерфейсов без MFX/EFX',
    hintEn: 'Classic Post-Mix — fallback mode for studio USB interfaces without MFX/EFX',
  },
  {
    id: 'mfx',
    label: 'MFX',
    labelEn: 'MFX',
    hint: 'Mode Effect — для встроенных карт Realtek, игровых гарнитур и Windows-драйверов',
    hintEn: 'Mode Effect — for onboard Realtek audio, gaming headsets, and standard Windows drivers',
  },
]

const ICONS: Record<DeviceKind, LucideIcon> = {
  speakers: Speaker,
  headphones: Headphones,
  display: Monitor,
  bluetooth: Bluetooth,
}

export function DevicesView({ eq }: { eq: Equalizer }) {
  const [lang] = useLang()
  const t = useT()
  const [confirmUninstall, setConfirmUninstall] = useState(false)
  const [showApoManage, setShowApoManage] = useState(false)
  const [apoMode, setApoMode] = useState<ApoInstallMode>('auto')
  const { settings: streamer, active: streamerActive } = useStreamerSettings()
  const hideDevices = streamerActive && streamer.hideDeviceNames
  const isLinux = eq.backendName === 'linux-pipewire'
  const apoActive = eq.apoStatus.attachedToDevice || eq.apoStatus.processingLive
  const modeSuffix = eq.apoStatus.attachedMode ? ` (${eq.apoStatus.attachedMode})` : ''

  return (
    <div className="flex flex-col gap-4 p-5">
      <PageHeader
        title={t('Устройства', 'Devices')}
        description={`${t('Активный режим:', 'Active mode:')} ${translateEngineMode(eq.telemetry.engineMode, lang)} — ${t('выберите устройство вывода звука', 'select your audio output device')}`}
        actions={
          <button
            type="button"
            onClick={() => {
              void eq.refreshDevices()
              void eq.refreshApoStatus()
            }}
            className="btn-pixel flex h-9 items-center gap-2 border border-accent/40 bg-raised px-3 font-pixel text-xs uppercase text-fg outline-none hover:border-accent/70"
          >
            <RefreshCw className="size-3.5 text-accent" aria-hidden="true" />
            {t('Обновить список', 'Refresh')}
          </button>
        }
      />

      {apoActive && !eq.apoStatus.dllOutdated && !showApoManage ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-panel px-4 py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <span className="size-2 shrink-0 rounded-full bg-ok shadow-[0_0_8px_var(--color-ok)]" aria-hidden="true" />
            <span className="text-sm font-medium text-fg">
              {isLinux ? t('PipeWire EQ активен', 'PipeWire EQ active') : t('Системный драйвер активен', 'System driver active')}
            </span>
            {modeSuffix && (
              <span className="rounded border border-ok/40 bg-ok/12 px-1.5 py-0.5 font-mono text-[10px] uppercase text-ok">
                {eq.apoStatus.attachedMode}
              </span>
            )}
            <span className="truncate text-xs text-muted">· {translateDeviceName(eq.device.name, lang)}</span>
            {eq.apoMessage && <span className="text-xs font-medium text-ok">· {translateApoMessage(eq.apoMessage, lang)}</span>}
          </div>
          <button
            type="button"
            onClick={() => setShowApoManage(true)}
            className="flex h-7 shrink-0 items-center gap-1.5 rounded border border-line bg-raised px-2.5 text-xs font-medium text-fg/80 transition-colors hover:border-accent/50 hover:text-fg"
          >
            <Settings className="size-3.5 text-muted" aria-hidden="true" />
            {t('Управление', 'Manage')}
          </button>
        </div>
      ) : (
      <Panel
        title={
          isLinux
            ? t('Системный модуль PipeWire EQ', 'PipeWire EQ System Module')
            : t('Системный драйвер EQPLUS APO', 'EQPLUS APO System Driver')
        }
        bodyClassName="flex items-center justify-between gap-4 px-4 py-3.5"
        actions={
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'border px-2 py-0.5 font-pixel text-[11px] uppercase',
                apoActive
                  ? 'border-ok/50 bg-ok/15 text-ok'
                  : 'border-warn/50 bg-warn/10 text-warn',
              )}
            >
              {eq.apoStatus.processingLive
                ? `${t('Активно обрабатывает звук', 'Processing audio live')}${modeSuffix}`
                : eq.apoStatus.attachedToDevice
                  ? `${t('Подключён к устройству', 'Attached to device')}${modeSuffix}`
                  : t('Не активирован', 'Not activated')}
            </span>
            {apoActive && !eq.apoStatus.dllOutdated && (
              <button
                type="button"
                onClick={() => setShowApoManage(false)}
                title={t('Свернуть панель драйвера', 'Collapse driver panel')}
                className="inline-flex size-6 items-center justify-center rounded border border-line bg-base text-muted hover:border-accent/50 hover:text-fg"
              >
                <ChevronUp className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        }
      >
        <div className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm leading-relaxed text-fg/75">
          <p className="text-[15px] font-semibold text-accent">
            {isLinux
              ? t(
                  'Встроенный фильтр PipeWire Filter-Chain — работает на Arch/Linux без прав root и без EasyEffects.',
                  'Built-in PipeWire Filter-Chain — works on Arch/Linux with no root privileges and no EasyEffects.',
                )
              : t(
                  'Собственный встроенный модуль Windows APO — работает без Equalizer APO и без VB-Cable.',
                  'Native built-in Windows APO module — works without Equalizer APO or VB-Cable.',
                )}
            <span className="group relative ml-2 inline-flex align-middle">
              <button
                type="button"
                aria-label={t('Подробнее о системном модуле', 'More about the system module')}
                className="inline-flex size-5 items-center justify-center rounded-full border border-accent/50 bg-accent/10 text-[11px] font-bold leading-none text-accent transition-colors hover:border-accent hover:bg-accent/20"
              >
                <span aria-hidden="true">?</span>
              </button>
              <div className="pointer-events-none absolute top-full left-0 z-50 mt-2 w-96 rounded-md border border-accent/45 bg-[#12121a] p-3.5 text-left text-[13px] font-normal leading-relaxed text-fg/95 opacity-0 shadow-[0_12px_30px_-8px_rgba(0,0,0,0.95),0_0_18px_-8px_rgba(169,155,255,0.45)] transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
                <p className="mb-1.5 text-[13px] font-bold text-accent">{t('Зачем нужен этот модуль?', 'What does this module do?')}</p>
                <p className="text-fg/80">
                  {isLinux
                    ? t(
                        'Создаёт виртуальный аудиовыход PipeWire с 10-полосным эквалайзером, басами и усилением и маршрутизирует звук на выбранную карту в реальном времени.',
                        'Creates a PipeWire virtual sink with 10-band EQ, bass, and gain and routes processed audio to your selected output device in real time.',
                      )
                    : t(
                        'Он встраивается в аудиостек Windows и применяет эквалайзер, басы и усиление ко всем программам и играм в реальном времени.',
                        'It integrates into the Windows audio stack and applies equalizer, bass, and gain to all apps and games in real time.',
                      )}
                </p>
                {!isLinux && (
                  <p className="mt-1.5 text-fg/80">
                    <span className="font-semibold text-white">{t('Когда переустанавливать:', 'When to reinstall:')}</span>{' '}
                    {t(
                      'после обновлений Windows, драйвера звука или при переключении на новые наушники/колонки.',
                      'after Windows updates, audio driver updates, or when switching to new headphones/speakers.',
                    )}
                  </p>
                )}
              </div>
            </span>
          </p>
          <span className="font-light text-[13px] leading-relaxed text-fg/65">
            {isLinux
              ? apoActive
                ? t(
                    `Активен на устройстве «${eq.device.name}» (PipeWire). Все полосы эквалайзера, басы и усиление меняют звук системы в реальном времени.`,
                    `Active on "${eq.device.name}" (PipeWire). All equalizer bands, bass, and gain process system audio in real time.`,
                  )
                : t(
                    `Нажмите «Активировать» — EQPlus запустит встроенный PipeWire Filter-Chain для «${eq.device.name}» без перезапуска звука и без пароля sudo.`,
                    `Click "Activate" — EQPlus will start the built-in PipeWire Filter-Chain for "${eq.device.name}" without restarting audio or needing sudo.`,
                  )
              : apoActive
                ? t(
                    `Установлен на устройстве «${eq.device.name}»${modeSuffix}. Все полосы эквалайзера, басы и усиление >100% меняют звук всей Windows в реальном времени.`,
                    `Installed on "${eq.device.name}"${modeSuffix}. All equalizer bands, bass, and >100% gain process all Windows audio in real time.`,
                  )
                : t(
                    `Нажмите «Активировать», подтвердите окно прав администратора (UAC) — EQPLUS сам подберёт и проверит рабочий режим для «${eq.device.name}» за несколько секунд.`,
                    `Click "Activate" and approve the UAC administrator prompt — EQPlus will automatically detect and verify the working mode for "${eq.device.name}" in a few seconds.`,
                  )}
          </span>
          {!isLinux && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="font-pixel text-[10px] uppercase tracking-wider text-muted">{t('Режим APO:', 'APO Mode:')}</span>
              <div className="inline-flex border border-line bg-base p-0.5">
                {APO_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    disabled={eq.apoBusy}
                    title={t(m.hint, m.hintEn)}
                    onClick={() => setApoMode(m.id)}
                    className={cn(
                      'px-2 py-0.5 font-pixel text-[10px] uppercase transition-colors disabled:opacity-50',
                      apoMode === m.id
                        ? 'bg-accent text-base'
                        : 'text-muted hover:text-fg',
                    )}
                  >
                    {t(m.label, m.labelEn)}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-muted">
                {(() => {
                  const mode = APO_MODES.find((m) => m.id === apoMode)
                  return mode ? t(mode.hint, mode.hintEn) : ''
                })()}
              </span>
            </div>
          )}
          {apoActive && eq.apoStatus.dllOutdated && (
            <span className="mt-1 inline-flex items-center gap-1.5 rounded border border-warn/50 bg-warn/12 px-2.5 py-1 text-xs font-medium text-warn">
              {t(
                'Доступна новая версия системного драйвера EQPlus — нажмите «Обновить драйвер», чтобы применить исправления.',
                'A newer EQPlus system driver is available — click "Update driver" to apply the latest fixes.',
              )}
            </span>
          )}
          {eq.apoMessage && <span className="pt-0.5 text-xs font-medium text-ok">{translateApoMessage(eq.apoMessage, lang)}</span>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={eq.apoBusy}
            onClick={() => void eq.installApo(apoMode)}
            className={cn(
              'btn-pixel flex h-9 items-center gap-2 border px-3 font-pixel text-xs uppercase text-base disabled:opacity-50',
              apoActive && eq.apoStatus.dllOutdated
                ? 'border-warn bg-warn'
                : 'border-accent bg-accent',
            )}
          >
            <ShieldCheck className="size-4" aria-hidden="true" />
            {eq.apoBusy
              ? t('Проверка...', 'Checking...')
              : apoActive
                ? eq.apoStatus.dllOutdated
                  ? t('Обновить драйвер', 'Update driver')
                  : t('Переустановить', 'Reinstall')
                : t('Активировать', 'Activate')}
          </button>
          {apoActive && (
            <button
              type="button"
              disabled={eq.apoBusy}
              onClick={() => setConfirmUninstall(true)}
              className="btn-pixel-red flex h-9 items-center gap-2 border border-hot/60 bg-hot/15 px-3 font-pixel text-xs uppercase text-hot hover:bg-hot/25 disabled:opacity-50"
            >
              <ShieldOff className="size-4" aria-hidden="true" />
              {t('Отключить', 'Uninstall')}
            </button>
          )}
        </div>
      </Panel>
      )}

      {confirmUninstall && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="apo-uninstall-title"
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
                <h2 id="apo-uninstall-title" className="text-base font-semibold text-fg">
                  {t('Отключить системный модуль?', 'Disable system module?')}
                </h2>
                <p className="text-sm leading-relaxed text-muted">
                  {t(
                    'После отключения эквалайзер, басы и усиление громкости перестанут влиять на звук Windows. Вернуть модуль можно в любой момент кнопкой «Активировать».',
                    'Once disabled, the equalizer, bass, and gain boost will stop processing Windows audio. You can re-enable the module anytime by clicking "Activate".',
                  )}
                </p>
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-2.5 rounded-md border border-accent/30 bg-accent/10 px-3.5 py-2.5 text-xs leading-relaxed text-fg/90">
              <div>
                <span className="font-semibold text-accent-soft">{t('Совет:', 'Tip:')}</span>{' '}
                {t(
                  'если вы хотите просто временно убрать эквализацию и сравнить звук без обработки — нажмите эту кнопку в правом верхнем углу раздела «Эквалайзер»:',
                  'if you only want to bypass EQ temporarily and A/B compare without processing — click this button in the top-right corner of the Equalizer tab:',
                )}
              </div>
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="btn-pixel pointer-events-none inline-flex h-6 shrink-0 select-none items-center gap-1.5 whitespace-nowrap border border-accent bg-accent px-2 font-pixel text-[10px] uppercase leading-none text-base"
                >
                  <Power className="size-3 shrink-0" />
                  {t('EQ Вкл', 'EQ On')}
                  <span className="size-1.5 shrink-0 bg-ok shadow-[0_0_5px] shadow-ok" />
                </span>
                <span className="text-[11px] leading-snug text-muted">{t('→ переключает обработку без удаления драйвера', '→ toggles processing without uninstalling the driver')}</span>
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
                  void eq.uninstallApo()
                }}
                className="btn-pixel-red flex h-9 items-center gap-2 border border-hot/60 bg-hot/20 px-4 font-pixel text-xs uppercase text-hot hover:bg-hot/30"
              >
                <ShieldOff className="size-3.5" aria-hidden="true" />
                {t('Всё равно отключить', 'Uninstall anyway')}
              </button>
            </div>
          </div>
        </div>
      )}

      <div role="radiogroup" aria-label={t('Устройство вывода', 'Output device')} className="flex flex-col gap-2">
        {eq.devices.map((d) => {
          const Icon = ICONS[d.kind] ?? Speaker
          const selected = d.id === eq.device.id
          return (
            <button
              key={d.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => {
                eq.setDeviceId(d.id)
                window.setTimeout(() => void eq.refreshApoStatus(), 150)
              }}
              className={cn(
                'glow-hover flex cursor-pointer items-center gap-4 rounded-lg border bg-panel px-4 py-3 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/60',
                selected ? 'border-accent/60 bg-accent/5' : 'border-line hover:border-muted/60',
              )}
            >
              <div className="flex size-10 items-center justify-center rounded-md border border-line bg-raised">
                <Icon className={cn('size-5', selected ? 'text-accent' : 'text-muted')} aria-hidden="true" />
              </div>
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-fg">
                    {translateDeviceName(maskDeviceName(d.name, d.kind, hideDevices), lang)}
                  </span>
                  {d.isDefault && (
                    <span className="border border-ok/40 bg-ok/10 px-1.5 font-pixel text-[10px] uppercase text-ok">
                      {t('По умолчанию', 'Default')}
                    </span>
                  )}
                </div>
                <span className="truncate text-sm text-muted">
                  {hideDevices ? t('Аудиоустройство скрыто (Режим стримера)', 'Audio device hidden (Streamer Mode)') : d.driver}
                </span>
              </div>
              <span className="font-mono text-xs text-muted">
                {translateAudioFormat(d.format, lang)}
              </span>
              <span
                className={cn(
                  'flex size-5 items-center justify-center rounded-full border',
                  selected ? 'border-accent bg-accent text-base' : 'border-line',
                )}
                aria-hidden="true"
              >
                {selected && <Check className="size-3" strokeWidth={3} />}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
