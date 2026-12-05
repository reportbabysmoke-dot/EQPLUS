import type { ReactNode } from 'react'

export function PageHeader({ title, description, actions }: { title: ReactNode; description: string; actions?: ReactNode }) {
  return (
    <header className="flex items-end justify-between gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="flex items-center gap-2.5 text-xl font-semibold tracking-tight text-fg">{title}</h1>
        <p className="font-light text-[13px] leading-tight text-fg/65">{description}</p>
      </div>
      {actions}
    </header>
  )
}
