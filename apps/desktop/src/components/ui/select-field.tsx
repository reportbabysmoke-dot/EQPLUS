import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Star } from 'lucide-react'
import { cn } from '../../lib/cn'
import { useT } from '../../lib/i18n'

export type SelectOption = {
  value: string
  label: string
  star?: boolean
  featured?: boolean
}

type SelectFieldProps = {
  label?: string
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
  icon?: ReactNode
  className?: string
}

export function SelectField({ label, value, options, onChange, icon, className }: SelectFieldProps) {
  const t = useT()
  const id = useId()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  const selected = options.find((o) => o.value === value) ?? options[0]
  const hasAnyStar = options.some((o) => o.star)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={rootRef} className={cn('relative flex flex-col gap-1', className)}>
      {label && (
        <label htmlFor={id} className="font-mono text-xs uppercase tracking-[0.12em] text-muted">
          {label}
        </label>
      )}
      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'relative flex h-9 w-full cursor-pointer items-center rounded-sm border border-line bg-raised pr-9 text-left text-sm text-fg outline-none transition-[border-color,box-shadow] duration-200 hover:border-accent/40 hover:shadow-[0_0_14px_-6px] hover:shadow-accent/60 focus-visible:ring-2 focus-visible:ring-accent/60',
          icon ? 'pl-9' : 'pl-3',
          open && 'border-accent/60 shadow-[0_0_16px_-6px] shadow-accent/70',
        )}
      >
        {icon && <span className="pointer-events-none absolute left-3 text-muted">{icon}</span>}
        <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate">
          {selected?.star && (
            <Star className="size-3.5 shrink-0 fill-pink-400 text-pink-400" aria-hidden="true" />
          )}
          <span className="truncate">{selected?.label ?? ''}</span>
        </span>
        <ChevronDown
          className={cn(
            'pointer-events-none absolute right-3 size-4 text-muted transition-transform duration-150',
            open && 'rotate-180 text-accent',
          )}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute top-full left-0 z-50 mt-1 max-h-72 w-full min-w-[12rem] overflow-y-auto rounded-md border border-accent/35 bg-panel py-1 shadow-[0_12px_32px_-8px_rgba(0,0,0,0.85),0_0_18px_-8px_rgba(169,155,255,0.45)]"
        >
          {options.map((o) => {
            const active = o.value === value
            return (
              <button
                key={o.value}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  onChange(o.value)
                  setOpen(false)
                }}
                className={cn(
                  'flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-sm transition-colors',
                  active
                    ? 'bg-accent/15 text-fg'
                    : 'text-fg/90 hover:bg-raised hover:text-fg',
                  o.featured && 'mb-1 border-b border-line pb-2 bg-accent/5',
                )}
              >
                {hasAnyStar && (
                  <span className="flex w-4 shrink-0 items-center justify-center" aria-hidden="true">
                    {o.star && (
                      <Star className="size-3.5 fill-pink-400 text-pink-400 drop-shadow-[0_0_6px_rgba(244,114,182,0.75)]" />
                    )}
                  </span>
                )}
                <span className={cn('min-w-0 flex-1 truncate', o.featured && 'font-semibold text-accent-soft')}>
                  {o.label}
                </span>
                {o.featured && (
                  <span className="shrink-0 rounded border border-accent/35 bg-accent/10 px-1.5 py-0.5 font-mono text-[10px] uppercase text-accent-soft">
                    {t('База', 'Base')}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
