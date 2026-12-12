import { useState } from 'react'
import { Check, Headphones, Play, Plus, Power, RotateCcw, SlidersHorizontal, Square, Trash2, X } from 'lucide-react'
import { CUSTOM_PRESET_ID, type Equalizer } from '../../hooks/use-equalizer'
import { useT } from '../../lib/i18n'
import { maskDeviceName, useStreamerSettings } from '../../lib/streamer'
import { cn } from '../../lib/cn'
import { SelectField } from '../ui/select-field'

type EqToolbarProps = { eq: Equalizer }

export function EqToolbar({ eq }: EqToolbarProps) {
  const t = useT()
  const { settings: streamer, active: streamerActive } = useStreamerSettings()
  const hideDevices = streamerActive && streamer.hideDeviceNames
  const [creating, setCreating] = useState(false)
  const [draftName, setDraftName] = useState('')

  const presetOptions = [
    ...(eq.presetId === CUSTOM_PRESET_ID ? [{ value: CUSTOM_PRESET_ID, label: t('Свой', 'Custom') }] : []),
    ...eq.allPresets.map((p) => ({
      value: p.id,
      label: p.name,
      star: p.id.startsWith('user-'),
      featured: p.id === 'flat',
    })),
  ]

  const isUserPreset = eq.presetId.startsWith('user-')

  const handleSave = () => {
    if (!draftName.trim()) return
    eq.saveCustomPreset(draftName)
    setDraftName('')
    setCreating(false)
  }

  return (
    <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2.5">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight text-fg">{t('Эквалайзер', 'Equalizer')}</h1>
        <p className="text-sm text-muted">
          {eq.telemetry.engineMode} · {eq.device.format} · {eq.enabled ? t('Обработка', 'Processing') : t('Обход', 'Bypass')}
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <SelectField
          label={t('Устройство вывода', 'Output device')}
          value={eq.device.id}
          onChange={eq.setDeviceId}
          options={eq.devices.map((d) => ({
            value: d.id,
            label: hideDevices ? maskDeviceName(d.name, d.kind, true) : `${d.name} — ${d.driver}`,
          }))}
          icon={<Headphones className="size-4" aria-hidden="true" />}
          className="w-60"
        />

        <div className="flex items-end gap-1.5">
          {creating ? (
            <div className="flex flex-col gap-1">
              <span className="font-mono text-xs uppercase tracking-[0.12em] text-muted">
                {t('Новый пресет', 'New preset')}
              </span>
              <div className="flex h-9 items-center gap-1.5">
                <input
                  type="text"
                  autoFocus
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSave()
                    if (e.key === 'Escape') {
                      setCreating(false)
                      setDraftName('')
                    }
                  }}
                  placeholder={t('Название...', 'Name...')}
                  className="h-9 w-36 rounded-md border border-accent/70 bg-raised px-2.5 text-sm text-fg outline-none shadow-[0_0_14px_-6px] shadow-accent/50 placeholder:text-muted"
                />
                <button
                  type="button"
                  onClick={handleSave}
                  title={t('Сохранить пресет', 'Save preset')}
                  className="flex h-9 w-9 items-center justify-center rounded-md border border-ok/50 bg-ok/15 text-ok transition-all duration-150 hover:border-ok hover:bg-ok/25 active:scale-95"
                >
                  <Check className="size-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreating(false)
                    setDraftName('')
                  }}
                  title={t('Отмена', 'Cancel')}
                  className="flex h-9 w-9 items-center justify-center rounded-md border border-line bg-raised text-muted transition-all duration-150 hover:border-accent/40 hover:text-fg active:scale-95"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : (
            <>
              <SelectField
                label={t('Пресет', 'Preset')}
                value={eq.presetId}
                onChange={eq.applyPreset}
                options={presetOptions}
                icon={<SlidersHorizontal className="size-4" aria-hidden="true" />}
                className="w-44"
              />
              <button
                type="button"
                onClick={() => setCreating(true)}
                title={t('Сохранить текущие настройки как свой пресет', 'Save current settings as a custom preset')}
                aria-label={t('Сохранить свой пресет', 'Save custom preset')}
                className="flex h-9 w-9 items-center justify-center rounded-md border border-line bg-raised text-accent outline-none transition-all duration-150 hover:border-accent/60 hover:bg-accent/12 hover:text-accent-soft hover:shadow-[0_0_16px_-6px] hover:shadow-accent/60 active:scale-95 focus-visible:ring-2 focus-visible:ring-accent/60"
              >
                <Plus className="size-4" aria-hidden="true" />
              </button>
              {isUserPreset && (
                <button
                  type="button"
                  onClick={() => eq.deleteCustomPreset(eq.presetId)}
                  title={t('Удалить выбранный пресет', 'Delete selected preset')}
                  aria-label={t('Удалить выбранный пресет', 'Delete selected preset')}
                  className="flex h-9 w-9 items-center justify-center rounded-md border border-hot/35 bg-raised text-hot outline-none transition-all duration-150 hover:border-hot/75 hover:bg-hot/15 hover:shadow-[0_0_16px_-6px] hover:shadow-hot/60 active:scale-95 focus-visible:ring-2 focus-visible:ring-hot/60"
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </button>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5 rounded-lg border border-line/80 bg-panel/70 p-1">
          <button
            type="button"
            onClick={() => void eq.toggleTestSound()}
            title={t('Включить встроенный тест DSP-движка (бас + аккорд + хэт)', 'Play built-in DSP test loop (bass + chord + hi-hat)')}
            className={cn(
              'flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-xs font-semibold tracking-wide outline-none transition-all duration-150 active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-accent/60',
              eq.testSoundPlaying
                ? 'bg-ok/20 text-ok shadow-[inset_0_0_0_1px_rgba(52,211,153,0.45)]'
                : 'text-fg/85 hover:bg-raised hover:text-fg',
            )}
          >
            {eq.testSoundPlaying ? (
              <Square className="size-3 shrink-0 fill-current" aria-hidden="true" />
            ) : (
              <Play className="size-3 shrink-0 fill-current text-accent" aria-hidden="true" />
            )}
            <span>{eq.testSoundPlaying ? t('Стоп', 'Stop') : t('Тест', 'Test')}</span>
          </button>

          <span className="h-4 w-px bg-line/80" aria-hidden="true" />

          <button
            type="button"
            onClick={() => eq.applyPreset('flat')}
            title={t('Сбросить кривую эквалайзера в 0.0 дБ', 'Reset equalizer curve to 0.0 dB')}
            className="flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-xs font-semibold tracking-wide text-fg/85 outline-none transition-all duration-150 hover:bg-raised hover:text-fg active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <RotateCcw className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span>{t('Сброс', 'Reset')}</span>
          </button>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={eq.enabled}
          onClick={() => eq.setEnabled(!eq.enabled)}
          className={cn(
            'flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-md border px-3.5 text-xs font-semibold tracking-wide outline-none transition-all duration-150 active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-accent/60',
            eq.enabled
              ? 'border-accent/80 bg-gradient-to-b from-accent to-accent/85 text-base shadow-[0_0_20px_-6px] shadow-accent/85 hover:brightness-110'
              : 'border-line bg-raised text-muted hover:border-accent/50 hover:text-fg',
          )}
        >
          <Power className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{eq.enabled ? t('EQ Вкл', 'EQ On') : t('EQ Выкл', 'EQ Off')}</span>
          <span
            className={cn(
              'size-2 shrink-0 rounded-full transition-colors',
              eq.enabled ? 'bg-ok shadow-[0_0_8px_var(--color-ok)]' : 'bg-line',
            )}
            aria-hidden="true"
          />
        </button>
      </div>
    </header>
  )
}
