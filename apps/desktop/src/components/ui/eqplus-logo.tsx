import { cn } from '../../lib/cn'

type EqPlusLogoProps = {
  className?: string
}

/**
 * Векторное лого EQPlus v2 (5 объёмных полос + «+»), автоматически
 * подстраивающееся под текущую тему и акцентный цвет (--color-accent / --color-accent-deep).
 */
export function EqPlusLogo({ className }: EqPlusLogoProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn('shrink-0', className)}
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

      {/* Центральная высокая полоса + знак «+» (светлый акцент / fg) */}
      <rect x="28.9" y="12.0" width="5.4" height="39.4" rx="2.7" fill="var(--color-fg)" />
      <path
        d="M48.5 11.5V19.5M44.5 15.5H52.5"
        stroke="var(--color-fg)"
        strokeWidth="2.4"
        strokeLinecap="square"
      />
    </svg>
  )
}
