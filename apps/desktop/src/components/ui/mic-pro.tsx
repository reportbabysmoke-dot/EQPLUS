import { Check, Sparkles, Volume2, Waves, X } from 'lucide-react'
import { cn } from '../../lib/cn'
import { useT } from '../../lib/i18n'
import { Switch } from './switch'

/** Глобальный рубильник UI подписки MicPro (false — скрыта, весь функционал открыт). */
export const MIC_PRO_PAYWALL_ENABLED = false

/** Хромированная кристаллическая иконка-эмблема MicPro. */
export function MicProCrystalIcon({ className, active = false }: { className?: string; active?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="micproChromeGrad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="35%" stopColor={active ? '#BAE6FD' : '#CBD5E1'} />
          <stop offset="68%" stopColor="#F8FAFC" />
          <stop offset="100%" stopColor={active ? '#38BDF8' : '#64748B'} />
        </linearGradient>
      </defs>
      {/* Внешний кристальный осколок */}
      <polygon
        points="12,1.5 21,7.5 18.5,18.5 12,22.5 5.5,18.5 3,7.5"
        stroke="url(#micproChromeGrad)"
        strokeWidth="1.6"
        fill="rgba(226, 232, 240, 0.09)"
      />
      {/* Внутренние грани кристалла */}
      <polygon
        points="12,5.2 17,9 15.3,16.6 12,19 8.7,16.6 7,9"
        stroke="url(#micproChromeGrad)"
        strokeWidth="1"
        strokeOpacity="0.7"
        fill={active ? 'rgba(186, 230, 253, 0.2)' : 'rgba(248, 250, 252, 0.1)'}
      />
      <path d="M12 1.5V22.5M3 7.5L12 11L21 7.5" stroke="url(#micproChromeGrad)" strokeWidth="0.9" strokeOpacity="0.65" />
    </svg>
  )
}

type MicProBadgeProps = {
  active: boolean
  onClick: () => void
  className?: string
  compact?: boolean
}

/**
 * Рваный кристаллический лого-бейдж MicPro в хромированном исполнении
 * с двойной рамкой и ступенчатой тенью в стиле btn-pixel.
 */
export function MicProBadge({ active, onClick, className, compact = false }: MicProBadgeProps) {
  const t = useT()

  return (
    <button
      type="button"
      onClick={onClick}
      title={
        active
          ? t('Подписка MicPro активна — нажмите для деталей', 'MicPro active — click for details')
          : t('Открыть подписку MicPro (голос + саундборд)', 'Open MicPro subscription (voice + soundboard)')
      }
      className={cn(
        'group relative inline-flex cursor-pointer items-center select-none transition-transform duration-100 hover:translate-x-[1px] hover:translate-y-[1px] active:translate-x-[2px] active:translate-y-[2px]',
        className,
      )}
      style={{
        filter: active
          ? 'drop-shadow(3px 3px 0 #1e3a5f) drop-shadow(0 0 12px rgba(186,230,253,0.22))'
          : 'drop-shadow(3px 3px 0 #1e293b)',
      }}
    >
      {/* Внешняя рваная хромовая грань (рамка 1) */}
      <span
        className={cn(
          'micpro-crystal-badge relative block p-[1.5px]',
          active
            ? 'bg-gradient-to-br from-white via-sky-200 to-slate-400'
            : 'bg-gradient-to-br from-white via-slate-300 to-slate-600',
        )}
      >
        {/* Тёмный зазор между двумя рамками */}
        <span className="micpro-crystal-badge block bg-[#07090e] p-[2px]">
          {/* Внутренняя кристаллическая грань (рамка 2) */}
          <span
            className={cn(
              'micpro-crystal-badge relative block p-[1px]',
              active
                ? 'bg-gradient-to-r from-sky-200/80 via-white/90 to-slate-400/70'
                : 'bg-gradient-to-r from-slate-200/60 via-slate-400/40 to-slate-500/60',
            )}
          >
            {/* Тело логотипа */}
            <span
              className={cn(
                'micpro-crystal-badge relative flex items-center gap-2 overflow-hidden bg-[#0c1018]',
                compact ? 'h-7 px-2.5' : 'h-8 px-3.5',
              )}
            >
              <span className="micpro-shimmer-layer pointer-events-none absolute inset-0 opacity-70 transition-opacity group-hover:opacity-100" />
              <MicProCrystalIcon active={active} className={cn('relative shrink-0', compact ? 'size-3.5' : 'size-4')} />
              <span className={cn('micpro-chrome-text relative font-pixel uppercase tracking-[0.14em]', compact ? 'text-[10px]' : 'text-[11px]')}>
                MicPro
              </span>
              {active && (
                <span className="relative rounded-[2px] border border-sky-200/45 bg-sky-200/15 px-1.5 py-0.5 font-pixel text-[8px] uppercase tracking-wider text-sky-100">
                  ON
                </span>
              )}
            </span>
          </span>
        </span>
      </span>
    </button>
  )
}

type MicProModalProps = {
  open: boolean
  onClose: () => void
  active: boolean
  onTogglePreview: (next: boolean) => void
  customPadsCount?: number
}

/** Модальное окно подписки MicPro в рваной двойной хромированной рамке. */
export function MicProModal({ open, onClose, active, onTogglePreview, customPadsCount }: MicProModalProps) {
  const t = useT()
  if (!open) return null

  const perks = [
    {
      icon: Waves,
      title: t('Питч, Делей и Реверб в реальном времени', 'Real-time Pitch, Delay & Reverb'),
      desc: t(
        'Изменение тональности голоса, эхо и объём пространства для Discord, OBS, Telegram и игр',
        'Live vocal pitch shifting, delay & room reverb for Discord, OBS, Telegram and games',
      ),
    },
    {
      icon: Volume2,
      title: t('Саундборд до 20 звуков · до 60 сек', 'Soundboard up to 20 Clips · up to 60s'),
      desc: t(
        'В 4 раза больше своих звуков и полная длина треков до минуты вместо 5 / 10 сек',
        '4x more custom audio pads & full 60s clip playback instead of 5 pads / 10s',
      ),
    },
    {
      icon: Sparkles,
      title: t('Все будущие эффекты MicPro', 'All upcoming MicPro FX'),
      desc: t(
        'Новые голосовые модуляции и фишки саундборда автоматически откроются в подписке',
        'New voice effects and soundboard features unlock automatically',
      ),
    },
  ]

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[490px]"
        onClick={(e) => e.stopPropagation()}
        style={{
          filter:
            'drop-shadow(6px 6px 0 #0f172a) drop-shadow(0 0 32px rgba(186, 230, 253, 0.16))',
        }}
      >
        {/* Внешняя рваная кристаллическая рамка 1 */}
        <div className="micpro-crystal-card bg-gradient-to-br from-white via-slate-300 to-slate-600 p-[2px]">
          {/* Зазор между двойными рамками */}
          <div className="micpro-crystal-card bg-[#06080c] p-[3px]">
            {/* Внутренняя кристаллическая рамка 2 */}
            <div className="micpro-crystal-card bg-gradient-to-r from-sky-100/80 via-slate-400/50 to-white/75 p-[1px]">
              {/* Контент карточки */}
              <div className="micpro-crystal-card relative overflow-hidden bg-[#0a0d14] p-6">
                {/* Холодный верхний отблеск */}
                <div
                  className="pointer-events-none absolute -top-24 left-1/2 h-44 w-96 -translate-x-1/2 rounded-full opacity-35 blur-3xl"
                  style={{
                    background: 'radial-gradient(circle, rgba(224,242,254,0.65) 0%, rgba(148,163,184,0.12) 55%, transparent 75%)',
                  }}
                />

                {/* Шапка с хромированным лого */}
                <div className="relative flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3.5">
                    <div
                      className="micpro-crystal-badge bg-gradient-to-br from-white via-slate-300 to-slate-600 p-[1.5px]"
                      style={{ filter: 'drop-shadow(2px 2px 0 #1e293b)' }}
                    >
                      <div className="micpro-crystal-badge flex size-11 items-center justify-center bg-[#0d121c]">
                        <MicProCrystalIcon active={active} className="size-6" />
                      </div>
                    </div>
                    <div>
                      <div className="flex items-center gap-2.5">
                        <h3 className="micpro-chrome-text font-pixel text-lg uppercase tracking-[0.16em]">
                          MicPro
                        </h3>
                        {active && (
                          <span className="inline-flex items-center gap-1 rounded-[2px] border border-sky-200/45 bg-sky-200/15 px-2 py-0.5 font-pixel text-[9px] uppercase tracking-wider text-sky-100">
                            <Check className="size-2.5" />
                            {t('Активна', 'Active')}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-300/75">
                        {t('Расширение для микрофона и саундборда', 'Microphone & soundboard expansion')}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-sm border border-slate-700/70 bg-slate-900/80 p-1.5 text-slate-400 transition-colors hover:border-slate-400 hover:text-white"
                  >
                    <X className="size-4" />
                  </button>
                </div>

                {/* Список преимуществ — коротко и по делу */}
                <div className="relative mt-5 space-y-2.5">
                  {perks.map(({ icon: Icon, title, desc }) => (
                    <div
                      key={title}
                      className="flex items-start gap-3 rounded-sm border border-slate-700/60 bg-slate-900/55 px-3.5 py-2.5"
                    >
                      <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-sm border border-slate-400/35 bg-gradient-to-br from-slate-200/15 to-slate-500/10 text-slate-100">
                        <Icon className="size-3.5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-100">{title}</div>
                        <div className="mt-0.5 text-[11px] leading-snug text-slate-400">{desc}</div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Что уже доступно без подписки */}
                <div className="relative mt-4 rounded-sm border border-slate-800/90 bg-black/40 px-3 py-2 text-[11px] leading-relaxed text-slate-400">
                  {t(
                    'Студийный каскад (EQ голоса, компрессор, де-эссер, AI-шумодав, Рация, Мегафон, пресеты) и 5 звуков (10с) доступны без подписки.',
                    'Studio voice EQ, Compressor, De-esser, AI Noise Suppression, Radio, Megaphone, presets & 5 pads (10s) are unlocked without a plan.',
                  )}
                  {typeof customPadsCount === 'number' && !active && (
                    <span className="ml-1 font-mono text-slate-300">({customPadsCount}/5)</span>
                  )}
                </div>

                {/* Переключатель предпросмотра для теста */}
                <div className="relative mt-3 flex items-center justify-between gap-3 rounded-sm border border-slate-700/70 bg-slate-900/70 px-3.5 py-2.5">
                  <div className="text-[11px] text-slate-300/85">
                    {t('Тест-режим MicPro (до подключения оплаты на сайте)', 'MicPro preview toggle (before web billing)')}
                  </div>
                  <Switch
                    checked={active}
                    onChange={(next) => onTogglePreview(next)}
                    label="MicPro"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
