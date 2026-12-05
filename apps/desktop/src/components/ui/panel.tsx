import type { ReactNode } from 'react'
import { cn } from '../../lib/cn'

type PanelProps = {
  title: string
  actions?: ReactNode
  className?: string
  bodyClassName?: string
  children: ReactNode
}

export function Panel({ title, actions, className, bodyClassName, children }: PanelProps) {
  return (
    <section aria-label={title} className={cn('glow-hover flex flex-col rounded-sm border border-line bg-panel', className)}>
      <header className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-line bg-raised/50 px-4">
        <h2 className="flex items-center gap-2 font-pixel text-xs uppercase tracking-[0.12em] text-muted">
          <span className="size-1 bg-accent" aria-hidden="true" />
          {title}
        </h2>
        {actions}
      </header>
      <div className={cn('min-h-0 flex-1', bodyClassName ?? 'p-4')}>{children}</div>
    </section>
  )
}
