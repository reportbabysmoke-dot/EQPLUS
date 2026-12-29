import { ShieldCheck, X, Zap } from 'lucide-react'
import type { Equalizer } from '../hooks/use-equalizer'
import { translateApoMessage, translateDeviceName, useLang, useT } from '../lib/i18n'
import { BandSliders } from '../components/eq/band-sliders'
import { EqToolbar } from '../components/eq/eq-toolbar'
import { OutputPanel } from '../components/eq/output-panel'
import { QuickControls } from '../components/eq/quick-controls'
import { ResponseGraph } from '../components/eq/response-graph'
import { SpectrumAnalyzer } from '../components/eq/spectrum-analyzer'
import { Panel } from '../components/ui/panel'

export function EqualizerView({ eq }: { eq: Equalizer }) {
  const [lang] = useLang()
  const t = useT()
  const needsApoActivation = eq.backendReady && !eq.apoStatus.attachedToDevice && !eq.telemetry.apoActive
  const deviceName = translateDeviceName(eq.device.name, lang)

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 p-5">
      <EqToolbar eq={eq} />

      {needsApoActivation && (
        <div className="flex items-center justify-between gap-4 rounded-lg border border-accent/40 bg-accent/10 px-4 py-2.5">
          <div className="flex items-center gap-3 text-xs text-fg">
            <Zap className="size-4 shrink-0 text-accent" aria-hidden="true" />
            <span>
              {lang === 'en' ? (
                <>
                  <strong className="font-pixel text-accent-soft">EQPLUS SYSTEM DRIVER:</strong> click &ldquo;Activate&rdquo;
                  so the equalizer, bass, and &gt;100% boost work across Windows (YouTube, Spotify, games) on{' '}
                  <strong>{deviceName}</strong> without third-party apps.
                </>
              ) : (
                <>
                  <strong className="font-pixel text-accent-soft">СИСТЕМНЫЙ ДРАЙВЕР EQPLUS:</strong> нажмите «Активировать»,
                  чтобы эквалайзер, басы и усиление &gt;100% заработали во всей Windows (YouTube, Spotify, игры) на{' '}
                  <strong>{deviceName}</strong> без сторонних программ.
                </>
              )}
            </span>
          </div>
          <button
            type="button"
            disabled={eq.apoBusy}
            onClick={() => void eq.installApo()}
            className="btn-pixel flex h-8 shrink-0 items-center gap-2 border border-accent bg-accent px-3 font-pixel text-xs uppercase text-base disabled:opacity-50"
          >
            <ShieldCheck className="size-4" aria-hidden="true" />
            {eq.apoBusy
              ? t('Установка...', 'Installing...')
              : t('Активировать системный EQ', 'Activate System EQ')}
          </button>
        </div>
      )}

      {eq.apoMessage && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-ok/40 bg-ok/10 px-4 py-2 text-xs text-fg">
          <span>{translateApoMessage(eq.apoMessage, lang)}</span>
          <button
            type="button"
            onClick={eq.clearApoMessage}
            aria-label={t('Скрыть уведомление', 'Dismiss notification')}
            className="flex size-5 shrink-0 items-center justify-center rounded text-fg/70 transition-colors hover:bg-ok/20 hover:text-fg"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-[1fr_19rem] gap-4">
        <div className="flex min-h-0 flex-col gap-4">
          <Panel
            title={t('АЧХ (Кривая частот)', 'Frequency Response')}
            bodyClassName="px-4 pb-2 pt-4"
            actions={<span className="text-sm text-muted">{t('Тяните точки для изменения кривой', 'Drag points to shape the curve')}</span>}
          >
            <ResponseGraph settings={eq.settings} enabled={eq.enabled} onBandChange={eq.setBand} className="h-60" />
          </Panel>
          <BandSliders bands={eq.settings.bands} enabled={eq.enabled} onChange={eq.setBand} className="min-h-64 flex-1" />
        </div>
        <div className="flex min-h-0 flex-col gap-4">
          <OutputPanel
            gain={eq.outputGain}
            onGainChange={eq.setOutputGain}
            boost={eq.averageBoost}
            enabled={eq.enabled}
            telemetry={eq.telemetry}
            className="min-h-56 flex-1"
          />
          <QuickControls
            settings={eq.settings}
            enabled={eq.enabled}
            onChange={eq.setQuick}
            onReset={eq.resetQuick}
          />
          <SpectrumAnalyzer
            settings={eq.settings}
            enabled={eq.enabled}
            gain={eq.outputGain}
            liveSpectrum={eq.telemetry.spectrum}
            className="h-44"
          />
        </div>
      </div>
    </div>
  )
}
