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
        'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-[3px] border transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
        checked ? 'border-accent/70 bg-accent/20 shadow-[0_0_12px_-4px_rgba(169,155,255,0.65)]' : 'border-line bg-base',
        className,
      )}
    >
      <span
        className={cn(
          'size-3.5 rounded-[2px] transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform',
          checked ? 'translate-x-4 bg-accent shadow-[0_0_8px] shadow-accent/80' : 'translate-x-0.5 bg-muted',
        )}
      />
    </button>
  )
}
