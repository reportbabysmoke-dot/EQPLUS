import { useEffect, useState } from 'react'
import { AudioWaveform } from 'lucide-react'
import { getVersion } from '@tauri-apps/api/app'
import { getCurrentWindow } from '@tauri-apps/api/window'

function isTauri() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export function TitleBar() {
  const [version, setVersion] = useState('0.1.0')

  useEffect(() => {
    if (!isTauri()) return
    void getVersion()
      .then((v) => setVersion(v))
      .catch(() => {})
  }, [])

  const handleMinimize = () => {
    if (isTauri()) void getCurrentWindow().minimize()
  }

  const handleToggleMaximize = () => {
    if (isTauri()) void getCurrentWindow().toggleMaximize()
  }

  const handleClose = () => {
    if (isTauri()) void getCurrentWindow().close()
  }

  return (
    <div
      data-tauri-drag-region
      className="flex h-8 shrink-0 items-center justify-between border-b border-line bg-base pl-3"
    >
      <div data-tauri-drag-region className="flex items-center gap-2 text-xs text-muted">
        <AudioWaveform className="size-3.5 text-accent" aria-hidden="true" />
        <span className="font-pixel text-fg">EQPLUS</span>
        <span className="font-pixel">{version}</span>
      </div>
      <div className="flex h-full">
        <button
          type="button"
          aria-label="Свернуть"
          onClick={handleMinimize}
          className="flex h-full w-11 items-center justify-center text-muted transition-colors hover:bg-raised hover:text-fg"
        >
          <svg className="size-2.5" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden="true">
            <path d="M1 5h8" />
          </svg>
        </button>
        <button
          type="button"
          aria-label="Развернуть"
          onClick={handleToggleMaximize}
          className="flex h-full w-11 items-center justify-center text-muted transition-colors hover:bg-raised hover:text-fg"
        >
          <svg className="size-2.5" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden="true">
            <rect x="1.5" y="1.5" width="7" height="7" />
          </svg>
        </button>
        <button
          type="button"
          aria-label="Закрыть"
          onClick={handleClose}
          className="flex h-full w-11 items-center justify-center text-muted transition-colors hover:bg-hot hover:text-fg"
        >
          <svg className="size-2.5" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden="true">
            <path d="M1.5 1.5l7 7M8.5 1.5l-7 7" />
          </svg>
        </button>
      </div>
    </div>
  )
}
