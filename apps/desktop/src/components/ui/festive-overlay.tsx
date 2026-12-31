import { useEffect, useState } from 'react'
import { APPEARANCE_EVENT, loadAppearance, type AppearanceSettings } from '../../lib/appearance'

const BULB_COLORS = ['#ffd166', '#ff5c77', '#4ade80', '#60a5fa', '#c4b5fd'] as const

const SNOWFLAKES = [
  { left: '4%', size: 3, dur: '13s', delay: '-2s', drift: '18px', op: 0.28 },
  { left: '12%', size: 4, dur: '17s', delay: '-9s', drift: '-14px', op: 0.22 },
  { left: '21%', size: 2.5, dur: '11s', delay: '-4s', drift: '12px', op: 0.3 },
  { left: '30%', size: 3.5, dur: '15s', delay: '-11s', drift: '-18px', op: 0.2 },
  { left: '39%', size: 3, dur: '12.5s', delay: '-6s', drift: '15px', op: 0.26 },
  { left: '48%', size: 4.5, dur: '19s', delay: '-14s', drift: '-12px', op: 0.18 },
  { left: '57%', size: 2.5, dur: '10.5s', delay: '-1s', drift: '16px', op: 0.3 },
  { left: '66%', size: 3.5, dur: '16s', delay: '-7s', drift: '-20px', op: 0.22 },
  { left: '75%', size: 3, dur: '13.5s', delay: '-10s', drift: '14px', op: 0.26 },
  { left: '84%', size: 4, dur: '18s', delay: '-5s', drift: '-16px', op: 0.2 },
  { left: '92%', size: 2.5, dur: '12s', delay: '-8s', drift: '10px', op: 0.28 },
  { left: '97%', size: 3.5, dur: '14.5s', delay: '-3s', drift: '-12px', op: 0.24 },
]

// 24 огонька вдоль 6 плавных дуг провода (viewBox 0 0 1200 32)
const GARLAND_BULBS = Array.from({ length: 24 }, (_, i) => {
  const seg = Math.floor(i / 4)
  const local = (i % 4) + 0.5 // 0.5, 1.5, 2.5, 3.5 out of 4
  const t = local / 4
  const x = seg * 200 + t * 200
  // Парабола провисания провода y(t) = 2 + 16 * 4 * t * (1 - t)
  const y = 2 + 14 * 4 * t * (1 - t)
  const color = BULB_COLORS[i % BULB_COLORS.length]
  const delay = `${((i * 0.37) % 2.4).toFixed(2)}s`
  return { x, y, color, delay }
})

export function FestiveOverlay() {
  const [appearance, setAppearance] = useState<AppearanceSettings>(() => loadAppearance())

  useEffect(() => {
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<AppearanceSettings>).detail
      setAppearance(detail ?? loadAppearance())
    }
    window.addEventListener(APPEARANCE_EVENT, onChange)
    return () => window.removeEventListener(APPEARANCE_EVENT, onChange)
  }, [])

  if (!appearance.festiveMode) return null

  const animate = appearance.animations

  return (
    <>
      {/* Верхняя светящаяся гирлянда прямо под шапкой окна */}
      <div
        className="pointer-events-none fixed inset-x-0 top-8 z-40 h-8 overflow-visible select-none"
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 1200 34"
          preserveAspectRatio="none"
          className="h-full w-full overflow-visible"
        >
          {/* Тёмный провод гирлянды из 6 мягких дуг */}
          <path
            d="M 0 2 Q 100 30 200 2 Q 300 30 400 2 Q 500 30 600 2 Q 700 30 800 2 Q 900 30 1000 2 Q 1100 30 1200 2"
            fill="none"
            stroke="#2a2d42"
            strokeWidth="1.6"
          />

          {/* Цоколи и мерцающие лампочки */}
          {GARLAND_BULBS.map((b, idx) => (
            <g key={idx} transform={`translate(${b.x.toFixed(1)}, ${b.y.toFixed(1)})`}>
              <rect x="-1.6" y="-1" width="3.2" height="3.2" rx="0.6" fill="#3a3f5c" />
              {/* Мягкий ореол свечения */}
              <circle
                cx="0"
                cy="5.2"
                r="7.5"
                fill={b.color}
                className={animate ? 'eq-garland-halo' : ''}
                style={{
                  opacity: 0.24,
                  animationDelay: b.delay,
                }}
              />
              {/* Сама лампочка */}
              <ellipse
                cx="0"
                cy="5.2"
                rx="2.6"
                ry="3.6"
                fill={b.color}
                className={animate ? 'eq-garland-bulb' : ''}
                style={{
                  animationDelay: b.delay,
                }}
              />
              {/* Блик на стекле */}
              <circle cx="-0.8" cy="4.1" r="0.8" fill="#ffffff" opacity="0.75" />
            </g>
          ))}
        </svg>
      </div>

      {/* Лёгкий редкий падающий снежок (0% JS-нагрузки, только CSS) */}
      {animate && (
        <div
          className="pointer-events-none fixed inset-0 z-30 overflow-hidden select-none"
          aria-hidden="true"
        >
          {SNOWFLAKES.map((s, idx) => (
            <span
              key={idx}
              className="eq-snowflake absolute -top-3 rounded-full bg-white"
              style={
                {
                  left: s.left,
                  width: `${s.size}px`,
                  height: `${s.size}px`,
                  opacity: s.op,
                  animationDuration: s.dur,
                  animationDelay: s.delay,
                  '--snow-drift': s.drift,
                } as React.CSSProperties
              }
            />
          ))}
        </div>
      )}
    </>
  )
}
