import { useEffect, useMemo, useRef, useState } from 'react'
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

type SpectrumStyle = 'wave' | 'bars' | 'mirror' | 'led'

const SPECTRUM_STYLE_KEY = 'eqplus-spectrum-style'
const SPECTRUM_STYLES: { id: SpectrumStyle; ru: string; en: string }[] = [
  { id: 'wave', ru: 'Волна', en: 'Wave' },
  { id: 'bars', ru: 'Столбики', en: 'Bars' },
  { id: 'mirror', ru: 'Зеркало', en: 'Mirror' },
  { id: 'led', ru: 'LED', en: 'LED' },
]

function loadSpectrumStyle(): SpectrumStyle {
  try {
    const raw = localStorage.getItem(SPECTRUM_STYLE_KEY)
    if (raw === 'wave' || raw === 'bars' || raw === 'mirror' || raw === 'led') return raw
  } catch {
    // ignore storage errors
  }
  return 'wave'
}

const BARS = 48
const FLOOR = -72
const LED_SEGMENTS = 18
const COLORS = {
  accent: '#a99bff',
  soft: '#b8acff',
  deep: '#5b4bc4',
  hot: '#f59e0b',
  clip: '#ef4444',
  peak: '#ecebf5',
  line: '#252536',
}

function readSpectrumThemeColors() {
  const styles = getComputedStyle(document.documentElement)
  const accent = styles.getPropertyValue('--color-accent').trim() || COLORS.accent
  const soft = styles.getPropertyValue('--color-accent-soft').trim() || COLORS.soft
  const deep = styles.getPropertyValue('--color-accent-deep').trim() || COLORS.deep
  const peak = styles.getPropertyValue('--color-fg').trim() || COLORS.peak
  const line = styles.getPropertyValue('--color-line').trim() || COLORS.line
  return { ...COLORS, accent, soft, deep, peak, line }
}
const LABELS = ['50', '200', '1k', '5k', '15k']

function drawSmoothCurve(ctx: CanvasRenderingContext2D, points: { x: number; y: number }[]) {
  if (points.length === 0) return
  ctx.moveTo(points[0].x, points[0].y)
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i]
    const p1 = points[i + 1]
    const cx = (p0.x + p1.x) * 0.5
    const cy = (p0.y + p1.y) * 0.5
    ctx.quadraticCurveTo(p0.x, p0.y, cx, cy)
  }
  const last = points[points.length - 1]
  ctx.lineTo(last.x, last.y)
}

export function SpectrumAnalyzer({ settings, enabled, gain, liveSpectrum, className }: SpectrumAnalyzerProps) {
  const t = useT()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [styleMode, setStyleMode] = useState<SpectrumStyle>(loadSpectrumStyle)
  const filters = useMemo(() => buildFilters(settings), [settings])
  const params = useRef({ filters, enabled, gain, liveSpectrum, styleMode })
  params.current = { filters, enabled, gain, liveSpectrum, styleMode }

  const cycleStyle = () => {
    setStyleMode((prev) => {
      const idx = SPECTRUM_STYLES.findIndex((s) => s.id === prev)
      const next = SPECTRUM_STYLES[(idx + 1) % SPECTRUM_STYLES.length].id
      try {
        localStorage.setItem(SPECTRUM_STYLE_KEY, next)
      } catch {
        // ignore storage errors
      }
      return next
    })
  }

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
      const { filters, enabled, gain, liveSpectrum, styleMode } = params.current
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
      }

      if (styleMode === 'wave') {
        const points = Array.from({ length: BARS }, (_, i) => {
          const norm = Math.max(0, Math.min(1, 1 - levels[i] / FLOOR))
          return { x: (i + 0.5) * slot, y: h - norm * (h - 4) - 2 }
        })
        const peakPoints = Array.from({ length: BARS }, (_, i) => {
          const norm = Math.max(0, Math.min(1, 1 - peaks[i] / FLOOR))
          return { x: (i + 0.5) * slot, y: h - norm * (h - 4) - 2 }
        })

        // Заливка под кривой с градиентом прозрачности
        const areaGrad = ctx.createLinearGradient(0, 0, 0, h)
        areaGrad.addColorStop(0, themeColors.soft)
        areaGrad.addColorStop(0.55, themeColors.accent)
        areaGrad.addColorStop(1, 'transparent')

        ctx.save()
        ctx.globalAlpha = 0.35
        ctx.beginPath()
        drawSmoothCurve(ctx, points)
        ctx.lineTo(w, h)
        ctx.lineTo(0, h)
        ctx.closePath()
        ctx.fillStyle = areaGrad
        ctx.fill()
        ctx.restore()

        // Тонкая линия пиков
        ctx.save()
        ctx.globalAlpha = 0.3
        ctx.beginPath()
        drawSmoothCurve(ctx, peakPoints)
        ctx.strokeStyle = themeColors.peak
        ctx.lineWidth = 1
        ctx.stroke()
        ctx.restore()

        // Основная светящаяся линия волны
        ctx.save()
        ctx.beginPath()
        drawSmoothCurve(ctx, points)
        ctx.strokeStyle = themeColors.accent
        ctx.lineWidth = 2
        ctx.shadowColor = themeColors.accent
        ctx.shadowBlur = 10
        ctx.stroke()
        ctx.restore()
      } else if (styleMode === 'bars') {
        const barGrad = ctx.createLinearGradient(0, h, 0, 0)
        barGrad.addColorStop(0, themeColors.deep)
        barGrad.addColorStop(0.55, themeColors.accent)
        barGrad.addColorStop(0.88, themeColors.soft)
        barGrad.addColorStop(1, themeColors.peak)

        for (let i = 0; i < BARS; i++) {
          const x = Math.round(i * slot + 1)
          const norm = Math.max(0, Math.min(1, 1 - levels[i] / FLOOR))
          const barH = Math.max(1.5, norm * (h - 3))
          const y = h - barH

          ctx.fillStyle = barGrad
          ctx.beginPath()
          ctx.roundRect(x, y, barW, barH, [2, 2, 0, 0])
          ctx.fill()

          const peakNorm = Math.max(0, Math.min(1, 1 - peaks[i] / FLOOR))
          if (peakNorm > 0.03) {
            ctx.fillStyle = themeColors.peak
            ctx.fillRect(x, Math.max(1, h - peakNorm * h - 2), barW, 1.5)
          }
        }
      } else if (styleMode === 'mirror') {
        const cy = h * 0.5
        ctx.strokeStyle = themeColors.line
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(0, Math.round(cy) + 0.5)
        ctx.lineTo(w, Math.round(cy) + 0.5)
        ctx.stroke()

        const mirrorGrad = ctx.createLinearGradient(0, 0, 0, h)
        mirrorGrad.addColorStop(0, themeColors.deep)
        mirrorGrad.addColorStop(0.25, themeColors.accent)
        mirrorGrad.addColorStop(0.5, themeColors.soft)
        mirrorGrad.addColorStop(0.75, themeColors.accent)
        mirrorGrad.addColorStop(1, themeColors.deep)

        for (let i = 0; i < BARS; i++) {
          const x = Math.round(i * slot + 1)
          const norm = Math.max(0, Math.min(1, 1 - levels[i] / FLOOR))
          const halfH = Math.max(1, norm * (cy - 3))
          ctx.fillStyle = mirrorGrad
          ctx.beginPath()
          ctx.roundRect(x, cy - halfH, barW, halfH * 2, 2)
          ctx.fill()
        }
      } else {
        for (let i = 0; i < BARS; i++) {
          const x = Math.round(i * slot + 1)
          const norm = Math.max(0, Math.min(1, 1 - levels[i] / FLOOR))
          const litSegments = Math.round(norm * LED_SEGMENTS)

          for (let s = 0; s < litSegments; s++) {
            const ratio = s / LED_SEGMENTS
            ctx.fillStyle =
              ratio > 0.9
                ? themeColors.clip
                : ratio > 0.78
                  ? themeColors.hot
                  : ratio > 0.52
                    ? themeColors.soft
                    : ratio > 0.25
                      ? themeColors.accent
                      : themeColors.deep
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
    }
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener(APPEARANCE_EVENT, refreshColors)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  const currentStyleMeta = SPECTRUM_STYLES.find((s) => s.id === styleMode) ?? SPECTRUM_STYLES[0]

  return (
    <Panel
      title={t('Спектр', 'Spectrum')}
      className={className}
      bodyClassName="flex flex-col gap-1.5 px-4 pb-3 pt-3"
      actions={
        <div className="flex items-center gap-2 font-mono text-xs text-muted">
          <button
            type="button"
            onClick={cycleStyle}
            title={t('Нажмите, чтобы сменить стиль спектра', 'Click to switch spectrum style')}
            className="rounded border border-line/80 bg-base/80 px-1.5 py-0.5 text-[10px] text-fg/85 transition-colors hover:border-accent/50 hover:text-accent"
          >
            {t(currentStyleMeta.ru, currentStyleMeta.en)}
          </button>
          <span>{enabled ? t('После EQ', 'Post EQ') : t('До EQ', 'Pre EQ')}</span>
        </div>
      }
    >
      <canvas
        ref={canvasRef}
        onClick={cycleStyle}
        title={t('Нажмите на спектр, чтобы сменить стиль', 'Click spectrum to switch style')}
        className="min-h-0 w-full flex-1 cursor-pointer rounded border border-line bg-base transition-colors hover:border-accent/40"
        role="img"
        aria-label={t('Анализатор спектра в реальном времени (нажмите для смены стиля)', 'Real-time spectrum analyzer (click to switch style)')}
      />
      <div className="flex justify-between font-mono text-xs text-muted" aria-hidden="true">
        {LABELS.map((l) => (
          <span key={l}>{l}</span>
        ))}
      </div>
    </Panel>
  )
}
