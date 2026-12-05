import { cn } from '../../lib/cn'

type SwitchProps = {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  className?: string
}

export function Switch({ checked, onChange, label, className }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-[2px] border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
        checked ? 'border-ok/60 bg-ok/15' : 'border-line bg-base',
        className,
      )}
    >
      <span
        className={cn(
          'size-3.5 rounded-[1px] transition-transform duration-150 ease-[steps(3)]',
          checked ? 'translate-x-4 bg-ok shadow-[0_0_8px] shadow-ok/70' : 'translate-x-0.5 bg-muted',
        )}
      />
    </button>
  )
}
