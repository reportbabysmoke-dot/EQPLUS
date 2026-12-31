import { useEffect, useState } from 'react'
import { APPEARANCE_EVENT, loadAppearance, type AppearanceSettings } from '../../lib/appearance'
import { cn } from '../../lib/cn'

type EqPlusLogoProps = {
  className?: string
  showHat?: boolean
}

/**
 * Векторное лого EQPlus v2 (5 объёмных полос + «+»), автоматически
 * подстраивающееся под текущую тему и акцентный цвет (--color-accent / --color-accent-deep).
 * В новогоднем режиме добавляет праздничный колпак Санты.
 */
export function EqPlusLogo({ className, showHat = true }: EqPlusLogoProps) {
  const [festive, setFestive] = useState(() => loadAppearance().festiveMode)

  useEffect(() => {
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<AppearanceSettings>).detail
      if (detail) setFestive(Boolean(detail.festiveMode))
      else setFestive(loadAppearance().festiveMode)
    }
    window.addEventListener(APPEARANCE_EVENT, onChange)
    return () => window.removeEventListener(APPEARANCE_EVENT, onChange)
  }, [])

  const hatVisible = showHat && festive

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn('shrink-0 overflow-visible', className)}
      aria-hidden="true"
    >
      {/* Тёмная скруглённая карточка + тонкая акцентная рамка */}
      <rect
        x="1"
        y="1"
        width="62"
        height="62"
        rx="14"
        fill="var(--color-base)"
        stroke="var(--color-accent)"
        strokeOpacity="0.42"
        strokeWidth="1.6"
      />

      {/* Задний объёмный слой (тень полос в цвет --color-accent-deep) */}
      <g fill="var(--color-accent-deep)" opacity="0.92">
        <rect x="14.2" y="26.8" width="5.4" height="14.4" rx="2.7" />
        <rect x="22.4" y="19.6" width="5.4" height="27.8" rx="2.7" />
        <rect x="30.6" y="13.8" width="5.4" height="39.4" rx="2.7" />
        <rect x="38.8" y="22.4" width="5.4" height="24.2" rx="2.7" />
        <rect x="47.0" y="27.4" width="5.4" height="13.8" rx="2.7" />
      </g>

      {/* Боковые полосы (основной цвет акцента --color-accent) */}
      <g fill="var(--color-accent)">
        <rect x="12.5" y="25.0" width="5.4" height="14.4" rx="2.7" />
        <rect x="20.7" y="17.8" width="5.4" height="27.8" rx="2.7" />
        <rect x="37.1" y="20.6" width="5.4" height="24.2" rx="2.7" />
        <rect x="45.3" y="25.6" width="5.4" height="13.8" rx="2.7" />
      </g>

      {/* Центральная высокая полоса + знак «+» */}
      <rect x="28.9" y="12.0" width="5.4" height="39.4" rx="2.7" fill="var(--color-fg)" />
      <path
        d="M48.5 11.5V19.5M44.5 15.5H52.5"
        stroke="var(--color-fg)"
        strokeWidth="2.4"
        strokeLinecap="square"
      />

      {/* Новогодний колпак Санты на левом верхнем углу карточки */}
      {hatVisible && (
        <g transform="translate(-8, -11) rotate(-22 18 18)">
          {/* Мягкая тень под колпаком */}
          <ellipse cx="18" cy="20.5" rx="14.5" ry="3.2" fill="#000000" opacity="0.35" />
          {/* Красный конус колпака */}
          <path
            d="M5.5 19 C7.5 6.5, 17 0.5, 29.5 4.2 C25.5 8.5, 28 14.5, 31 19 Z"
            fill="#ef4444"
            stroke="#991b1b"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
          {/* Светлый блик на ткани */}
          <path
            d="M9.5 16.5 C11.2 9.2, 16.8 5.2, 23.5 5.4"
            stroke="#fca5a5"
            strokeWidth="2.1"
            strokeLinecap="round"
            opacity="0.55"
          />
          {/* Белая пушистая опушка */}
          <rect
            x="3.2"
            y="16.4"
            width="29.6"
            height="6.4"
            rx="3.2"
            fill="#f8fafc"
            stroke="#cbd5e1"
            strokeWidth="1"
          />
          {/* Белый помпон на кончике */}
          <circle cx="31.2" cy="5.4" r="4.3" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1" />
        </g>
      )}
    </svg>
  )
}
