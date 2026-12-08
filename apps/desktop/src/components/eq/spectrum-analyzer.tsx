import { useEffect, useMemo, useRef } from 'react'
import { APPEARANCE_EVENT, APPEARANCE_KEY } from '../../lib/appearance'
import { buildFilters, responseDb, type EqSettings } from '../../lib/eq'
import { useT } from '../../lib/i18n'
import { isTauriRuntime } from '../../services/tauri'
import { Panel } from '../ui/panel'

type SpectrumAnalyzerProps = {
  settings: EqSettings
  enabled: boolean
  gain: number
  liveSpectrum?: number[]
  className?: string
}

const BARS = 48
const FLOOR = -72
const LED_SEGMENTS = 18
const COLORS = {
  low: '#a99bff',
  mid: '#2ee59d',
  hot: '#f59e0b',
  clip: '#ef4444',
  peak: '#ecebf5',
  line: '#252536',
}

function readSpectrumThemeColors() {
  const styles = getComputedStyle(document.documentElement)
  const low = styles.getPropertyValue('--color-accent').trim() || COLORS.low
  const peak = styles.getPropertyValue('--color-fg').trim() || COLORS.peak
  const line = styles.getPropertyValue('--color-line').trim() || COLORS.line
  const mid = low.toLowerCase() === COLORS.mid.toLowerCase() ? '#38bdf8' : COLORS.mid
  return { ...COLORS, low, mid, peak, line }
}
const LABELS = ['50', '200', '1k', '5k', '15k']

export function SpectrumAnalyzer({ settings, enabled, gain, liveSpectrum, className }: SpectrumAnalyzerProps) {
  const t = useT()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const filters = useMemo(() => buildFilters(settings), [settings])
  const params = useRef({ filters, enabled, gain, liveSpectrum })
  params.current = { filters, enabled, gain, liveSpectrum }

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    const freqs = Array.from({ length: BARS }, (_, i) => 30 * (18000 / 30) ** (i / (BARS - 1)))
    const levels = new Float32Array(BARS).fill(FLOOR)
    const peaks = new Float32Array(BARS).fill(FLOOR)
    const isDesktop = isTauriRuntime()
    let themeColors = readSpectrumThemeColors()
    const refreshColors = () => {
      // Обновляем цвета после применения CSS-переменных к :root
      requestAnimationFrame(() => {
        themeColors = readSpectrumThemeColors()
      })
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === APPEARANCE_KEY) refreshColors()
    }
    window.addEventListener(APPEARANCE_EVENT, refreshColors)
    window.addEventListener('storage', onStorage)

    let frame = 0
    let last = 0
    let t = 0

    const resize = () => {
      const dpr = window.devicePixelRatio || 1
      canvas.width = canvas.clientWidth * dpr
      canvas.height = canvas.clientHeight * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)
    resize()

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw)
      if (now - last < 33) return
      last = now
      t += 0.033
      const { filters, enabled, gain, liveSpectrum } = params.current
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (w <= 0 || h <= 0) return
      ctx.clearRect(0, 0, w, h)

      ctx.strokeStyle = themeColors.line
      ctx.lineWidth = 1
      for (let db = -12; db > FLOOR; db -= 12) {
        const y = Math.round((db / FLOOR) * h) + 0.5
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(w, y)
        ctx.stroke()
      }

      const beat = Math.max(0, Math.sin(t * 7.6)) ** 8
      const slot = w / BARS
      const barW = Math.max(2, Math.floor(slot - 2))
      const segStep = h / LED_SEGMENTS
      const segH = Math.max(1.5, segStep - 1.5)

      for (let i = 0; i < BARS; i++) {
        let target: number
        if (isDesktop && liveSpectrum && liveSpectrum.length === BARS) {
          target = Math.max(FLOOR, Math.min(0, liveSpectrum[i]))
        } else {
          const f = freqs[i]
          const tilt = f > 200 ? -4.5 * Math.log2(f / 200) : -2 * Math.log2(200 / f)
          const motion = Math.sin(t * (1.3 + i * 0.07) + i) * 4 + (Math.random() - 0.5) * 7
          const kick = f < 160 ? beat * 12 : f > 6000 ? beat * 5 : beat * 2
          const eq = enabled ? responseDb(filters, f) : 0
          target = Math.min(0, -20 + tilt + motion + kick + eq + gain)
        }

        levels[i] = target > levels[i] ? levels[i] + (target - levels[i]) * 0.68 : Math.max(target, levels[i] - 2.6)
        peaks[i] = levels[i] > peaks[i] ? levels[i] : Math.max(levels[i], peaks[i] - 0.65)

        const x = Math.round(i * slot + 1)
        const norm = Math.max(0, Math.min(1, 1 - levels[i] / FLOOR))
        const litSegments = Math.round(norm * LED_SEGMENTS)

        for (let s = 0; s < litSegments; s++) {
          const ratio = s / LED_SEGMENTS
          ctx.fillStyle =
            ratio > 0.88
              ? themeColors.clip
              : ratio > 0.72
                ? themeColors.hot
                : ratio > 0.48
                  ? themeColors.mid
                  : themeColors.low
          const y = h - (s + 1) * segStep + 0.5
          ctx.fillRect(x, y, barW, segH)
        }

        const peakNorm = Math.max(0, Math.min(1, 1 - peaks[i] / FLOOR))
        if (peakNorm > 0.03) {
          ctx.fillStyle = themeColors.peak
          ctx.fillRect(x, Math.max(1, h - peakNorm * h - 2), barW, 2)
        }
      }
    }
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener(APPEARANCE_EVENT, refreshColors)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  return (
    <Panel
      title={t('Спектр', 'Spectrum')}
      className={className}
      bodyClassName="flex flex-col gap-1.5 px-4 pb-3 pt-3"
      actions={<span className="font-mono text-xs text-muted">{enabled ? t('После EQ', 'Post EQ') : t('До EQ', 'Pre EQ')}</span>}
    >
      <canvas
        ref={canvasRef}
        className="min-h-0 w-full flex-1 rounded border border-line bg-base"
        role="img"
        aria-label="Анализатор спектра в реальном времени"
      />
      <div className="flex justify-between font-mono text-xs text-muted" aria-hidden="true">
        {LABELS.map((l) => (
          <span key={l}>{l}</span>
        ))}
      </div>
    </Panel>
  )
}
