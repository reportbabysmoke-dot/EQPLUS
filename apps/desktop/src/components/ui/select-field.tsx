import { useId, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '../../lib/cn'

type Option = { value: string; label: string }

type SelectFieldProps = {
  label: string
  value: string
  options: Option[]
  onChange: (value: string) => void
  icon?: ReactNode
  className?: string
}

export function SelectField({ label, value, options, onChange, icon, className }: SelectFieldProps) {
  const id = useId()
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <label htmlFor={id} className="font-mono text-xs uppercase tracking-[0.12em] text-muted">
        {label}
      </label>
      <div className="relative flex items-center">
        {icon && <span className="pointer-events-none absolute left-3 text-muted">{icon}</span>}
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={cn(
            'h-9 w-full cursor-pointer appearance-none rounded-sm border border-line bg-raised pr-9 text-sm text-fg outline-none transition-[border-color,box-shadow] duration-200 hover:border-accent/40 hover:shadow-[0_0_14px_-6px] hover:shadow-accent/60 focus-visible:ring-2 focus-visible:ring-accent/60',
            icon ? 'pl-9' : 'pl-3',
          )}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 size-4 text-muted" aria-hidden="true" />
      </div>
    </div>
  )
}
