import { useRef, useState } from 'react'
import { Check, Download, FileUp, FolderOpen, Headphones, Play, Plus, Power, RotateCcw, SlidersHorizontal, Square, Trash2, Upload, X } from 'lucide-react'
import { CUSTOM_PRESET_ID, type Equalizer } from '../../hooks/use-equalizer'
import { getPresetName } from '../../lib/eq'
import { translateAudioFormat, translateDeviceName, translateEngineMode, useLang, useT } from '../../lib/i18n'
import {
  exportPresetToAutoEqTxt,
  exportPresetToJson,
  parseImportedPreset,
  triggerTextDownload,
} from '../../lib/preset-io'
import { exportPresetToDownloads, isTauriRuntime, openPath } from '../../services/tauri'
import { maskDeviceName, useStreamerSettings } from '../../lib/streamer'
import { cn } from '../../lib/cn'
import { SelectField } from '../ui/select-field'

type EqToolbarProps = { eq: Equalizer }

export function EqToolbar({ eq }: EqToolbarProps) {
  const [lang] = useLang()
  const t = useT()
  const { settings: streamer, active: streamerActive } = useStreamerSettings()
  const hideDevices = streamerActive && streamer.hideDeviceNames
  const [creating, setCreating] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [ioOpen, setIoOpen] = useState(false)
  const [importText, setImportText] = useState('')
  const [importName, setImportName] = useState('')
  const [importError, setImportError] = useState<string | null>(null)
  const [exportedPath, setExportedPath] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const presetOptions = [
    ...(eq.presetId === CUSTOM_PRESET_ID ? [{ value: CUSTOM_PRESET_ID, label: t('Свой', 'Custom') }] : []),
    ...eq.allPresets.map((p) => ({
      value: p.id,
      label: getPresetName(p, lang),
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

  const handleImportApply = () => {
    const parsed = parseImportedPreset(importText, importName.trim() || 'AutoEQ Preset')
    if (!parsed) {
      setImportError(
        t(
          'Не удалось распознать пресет. Вставьте текст AutoEQ / Equalizer APO (.txt) или JSON пресета EQPlus.',
          'Could not parse preset. Paste AutoEQ / Equalizer APO (.txt) or EQPlus JSON text.',
        ),
      )
      return
    }
    eq.importCustomPreset(importName.trim() || parsed.name, parsed.bands, parsed.outputGainDb)
    setImportError(null)
    setImportText('')
    setImportName('')
    setIoOpen(false)
  }

  const handleExportFile = async (filename: string, content: string, mime: string) => {
    setImportError(null)
    if (isTauriRuntime()) {
      try {
        const saved = await exportPresetToDownloads(filename, content)
        if (saved) {
          setExportedPath(saved)
          return
        }
      } catch (err) {
        setImportError(typeof err === 'string' ? err : t('Не удалось сохранить файл', 'Failed to save file'))
        return
      }
    }
    triggerTextDownload(filename, content, mime)
    setExportedPath(filename)
  }

  const handleFilePick = (file: File | undefined) => {
    if (!file) return
    const baseName = file.name.replace(/\.(txt|json)$/i, '')
    if (!importName.trim()) setImportName(baseName)
    const reader = new FileReader()
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : ''
      setImportText(content)
      setImportError(null)
    }
    reader.readAsText(file)
  }

  return (
    <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2.5">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-tight text-fg">{t('Эквалайзер', 'Equalizer')}</h1>
        <p className="text-sm text-muted">
          {translateEngineMode(eq.telemetry.engineMode, lang)} · {translateAudioFormat(eq.device.format, lang)} · {eq.enabled ? t('Обработка', 'Processing') : t('Обход', 'Bypass')}
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <SelectField
          label={t('Устройство вывода', 'Output device')}
          value={eq.device.id}
          onChange={eq.setDeviceId}
          options={eq.devices.map((d) => ({
            value: d.id,
            label: hideDevices ? maskDeviceName(d.name, d.kind, true) : `${translateDeviceName(d.name, lang)} — ${d.driver}`,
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
                  aria-label={t('Сохранить пресет', 'Save preset')}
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
                  aria-label={t('Отмена', 'Cancel')}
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
                title={t('Сохранить как свой пресет', 'Save as custom preset')}
                aria-label={t('Сохранить свой пресет', 'Save custom preset')}
                className="btn-pixel flex h-9 w-9 items-center justify-center border border-accent/40 bg-raised text-accent outline-none hover:border-accent hover:text-fg focus-visible:ring-2 focus-visible:ring-accent/60"
              >
                <Plus className="size-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setImportError(null)
                  setExportedPath(null)
                  setIoOpen(true)
                }}
                title={t('Импорт / Экспорт (AutoEQ .txt / .json)', 'Import / Export (AutoEQ .txt / .json)')}
                aria-label={t('Импорт и экспорт пресетов', 'Import and export presets')}
                className="btn-pixel flex h-9 w-9 items-center justify-center border border-accent/40 bg-raised text-accent outline-none hover:border-accent hover:text-fg focus-visible:ring-2 focus-visible:ring-accent/60"
              >
                <Upload className="size-4" aria-hidden="true" />
              </button>
              {isUserPreset && (
                <button
                  type="button"
                  onClick={() => eq.deleteCustomPreset(eq.presetId)}
                  title={t('Удалить пресет', 'Delete preset')}
                  data-tip-danger="true"
                  aria-label={t('Удалить выбранный пресет', 'Delete selected preset')}
                  className="btn-pixel-red flex h-9 w-9 items-center justify-center border border-hot/40 bg-raised text-hot outline-none hover:border-hot focus-visible:ring-2 focus-visible:ring-hot/60"
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </button>
              )}
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => void eq.toggleTestSound()}
          title={
            eq.testSoundPlaying
              ? t('Остановить тест звука', 'Stop test loop')
              : t('Тест DSP (бас + аккорд + хэт)', 'DSP test loop (bass + chord + hi-hat)')
          }
          aria-label={t('Включить встроенный тест DSP-движка', 'Play built-in DSP test loop')}
          className={cn(
            'btn-pixel flex h-9 shrink-0 items-center gap-2 whitespace-nowrap border px-3 font-pixel text-xs uppercase outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
            eq.testSoundPlaying
              ? 'border-ok bg-ok/20 text-ok'
              : 'border-accent/40 bg-raised text-fg hover:border-accent/70',
          )}
        >
          {eq.testSoundPlaying ? (
            <Square className="size-3.5 shrink-0 fill-current" aria-hidden="true" />
          ) : (
            <Play className="size-3.5 shrink-0 fill-current text-accent" aria-hidden="true" />
          )}
          {eq.testSoundPlaying ? t('Стоп', 'Stop') : t('Тест', 'Test')}
        </button>
        <button
          type="button"
          onClick={() => eq.applyPreset('flat')}
          title={t('Сбросить полосы в 0 дБ', 'Reset bands to 0 dB')}
          aria-label={t('Сбросить эквалайзер', 'Reset equalizer')}
          className="btn-pixel flex h-9 shrink-0 items-center gap-2 whitespace-nowrap border border-accent/40 bg-raised px-3 font-pixel text-xs uppercase text-fg outline-none hover:border-accent/70 focus-visible:ring-2 focus-visible:ring-accent/60"
        >
          <RotateCcw className="size-4 shrink-0 text-accent" aria-hidden="true" />
          {t('Сброс', 'Reset')}
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={eq.enabled}
          title={eq.enabled ? t('Выключить обработку EQ', 'Bypass EQ processing') : t('Включить обработку EQ', 'Enable EQ processing')}
          onClick={() => eq.setEnabled(!eq.enabled)}
          className={cn(
            'btn-pixel flex h-9 shrink-0 items-center gap-2 whitespace-nowrap border px-3 font-pixel text-xs uppercase outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
            eq.enabled ? 'border-accent bg-accent text-base' : 'border-line bg-raised text-muted hover:border-accent/50',
          )}
        >
          <Power className="size-4 shrink-0" aria-hidden="true" />
          {eq.enabled ? t('EQ Вкл', 'EQ On') : t('EQ Выкл', 'EQ Off')}
          <span
            className={cn('size-2 shrink-0', eq.enabled ? 'bg-ok shadow-[0_0_6px] shadow-ok' : 'bg-line')}
            aria-hidden="true"
          />
        </button>
      </div>

      {ioOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
          onClick={() => setIoOpen(false)}
        >
          <div
            className="flex w-full max-w-lg flex-col gap-4 rounded-lg border border-accent/40 bg-panel p-5 shadow-[0_20px_50px_-10px_rgba(0,0,0,0.9)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-line pb-2.5">
              <div>
                <h2 className="text-base font-semibold text-fg">
                  {t('Импорт / Экспорт пресетов (AutoEQ)', 'Import / Export Presets (AutoEQ)')}
                </h2>
                <p className="text-xs text-muted">
                  {t(
                    'Поддерживаются EQPlus .json и профили наушников AutoEQ / Equalizer APO (.txt)',
                    'Supports EQPlus .json and AutoEQ / Equalizer APO headphone profiles (.txt)',
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIoOpen(false)}
                className="flex size-8 items-center justify-center rounded border border-line bg-raised text-muted hover:text-fg"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex flex-col gap-2.5">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={importName}
                  onChange={(e) => setImportName(e.target.value)}
                  placeholder={t('Название пресета (например, DT 770 Pro)', 'Preset name (e.g., DT 770 Pro)')}
                  className="h-9 flex-1 rounded border border-line bg-raised px-3 text-sm text-fg outline-none placeholder:text-muted focus:border-accent"
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,.json"
                  className="hidden"
                  onChange={(e) => handleFilePick(e.target.files?.[0])}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-9 items-center gap-1.5 rounded border border-accent/40 bg-raised px-3 text-xs font-semibold text-fg hover:border-accent"
                >
                  <FileUp className="size-3.5 text-accent" aria-hidden="true" />
                  {t('Файл .txt/.json', 'Pick .txt/.json')}
                </button>
              </div>

              <textarea
                rows={6}
                value={importText}
                onChange={(e) => {
                  setImportText(e.target.value)
                  setImportError(null)
                }}
                placeholder={t(
                  'Вставьте сюда текст AutoEQ / Equalizer APO:\nPreamp: -4.2 dB\nFilter 1: ON PK Fc 62 Hz Gain 3.5 dB Q 1.41\n...',
                  'Paste AutoEQ / Equalizer APO text here:\nPreamp: -4.2 dB\nFilter 1: ON PK Fc 62 Hz Gain 3.5 dB Q 1.41\n...',
                )}
                className="w-full rounded border border-line bg-base p-2.5 font-mono text-xs text-fg outline-none placeholder:text-muted/70 focus:border-accent"
              />

              {importError && <p className="text-xs text-hot">{importError}</p>}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handleImportApply}
                  disabled={!importText.trim()}
                  className="inline-flex h-9 items-center gap-1.5 rounded border border-accent bg-accent px-4 text-xs font-semibold text-base disabled:opacity-45"
                >
                  <Check className="size-3.5" aria-hidden="true" />
                  {t('Импортировать и применить', 'Import & Apply')}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
              <span className="text-xs text-muted">{t('Экспорт текущей кривой:', 'Export current curve:')}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const base = (eq.presetName || 'eqplus-preset').replace(/[^\wа-яА-ЯёЁ-]+/g, '_')
                    void handleExportFile(
                      `${base}.json`,
                      exportPresetToJson(eq.presetName || 'Custom', eq.settings.bands, eq.outputGain),
                      'application/json;charset=utf-8',
                    )
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded border border-line bg-raised px-3 text-xs text-fg hover:border-accent/60"
                >
                  <Download className="size-3.5 text-accent" aria-hidden="true" />
                  EQPlus .json
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const base = (eq.presetName || 'eqplus-preset').replace(/[^\wа-яА-ЯёЁ-]+/g, '_')
                    void handleExportFile(
                      `${base}_AutoEQ.txt`,
                      exportPresetToAutoEqTxt(eq.presetName || 'Custom', eq.settings.bands, eq.outputGain),
                      'text/plain;charset=utf-8',
                    )
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded border border-line bg-raised px-3 text-xs text-fg hover:border-accent/60"
                >
                  <Download className="size-3.5 text-accent" aria-hidden="true" />
                  AutoEQ .txt
                </button>
              </div>
            </div>

            {exportedPath && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-ok/40 bg-ok/10 px-3 py-2 text-xs text-ok">
                <span className="min-w-0 truncate">
                  {t('Сохранено в Загрузки:', 'Saved to Downloads:')} <span className="font-mono">{exportedPath}</span>
                </span>
                {isTauriRuntime() && (
                  <button
                    type="button"
                    onClick={() => {
                      const dir = exportedPath.replace(/[/\\][^/\\]+$/, '')
                      void openPath(dir || exportedPath)
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-ok/50 bg-ok/15 px-2 py-0.5 text-[11px] font-semibold text-ok hover:bg-ok/25"
                  >
                    <FolderOpen className="size-3" aria-hidden="true" />
                    {t('Открыть папку', 'Open folder')}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </header>
  )
}
