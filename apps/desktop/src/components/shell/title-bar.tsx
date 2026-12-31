import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { getVersion } from '@tauri-apps/api/app'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import eqplusLogo from '../../assets/eqplus-logo.png'
import { useT } from '../../lib/i18n'
import { openSettingsWindow, type UpdateInfo } from '../../services/tauri'

function isTauri() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export function TitleBar() {
  const t = useT()
  const [version, setVersion] = useState('0.1.0')
  const [pendingUpdate, setPendingUpdate] = useState<UpdateInfo | null>(null)

  useEffect(() => {
    if (!isTauri()) return
    void getVersion()
      .then((v) => setVersion(v))
      .catch(() => {})
    let unlisten: (() => void) | undefined
    void listen<UpdateInfo>('update-available', (ev) => {
      setPendingUpdate(ev.payload)
    }).then((fn) => {
      unlisten = fn
    })
    return () => {
      unlisten?.()
    }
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
        <img src={eqplusLogo} alt="" className="size-4 shrink-0 rounded-[4px]" aria-hidden="true" />
        <span className="font-pixel text-fg">EQPlus</span>
        <span className="font-pixel">{version}</span>
        {pendingUpdate && (
          <button
            type="button"
            onClick={() => void openSettingsWindow()}
            title={t('Доступно обновление — откройте «О программе» для установки', 'Update available — open About to install')}
            className="ml-2 inline-flex items-center gap-1 rounded border border-accent/60 bg-accent/15 px-2 py-0.5 font-pixel text-[10px] uppercase text-accent-soft transition-colors hover:bg-accent hover:text-base"
          >
            <Download className="size-3" aria-hidden="true" />
            {t('Обновление', 'Update')} v{pendingUpdate.version}
          </button>
        )}
      </div>
      <div className="flex h-full">
        <button
          type="button"
          aria-label={t('Свернуть', 'Minimize')}
          onClick={handleMinimize}
          className="flex h-full w-12 items-center justify-center text-muted transition-colors hover:bg-raised hover:text-fg"
        >
          <svg className="size-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M1.5 6h9" />
          </svg>
        </button>
        <button
          type="button"
          aria-label={t('Развернуть', 'Maximize')}
          onClick={handleToggleMaximize}
          className="flex h-full w-12 items-center justify-center text-muted transition-colors hover:bg-raised hover:text-fg"
        >
          <svg className="size-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <rect x="2" y="2" width="8" height="8" />
          </svg>
        </button>
        <button
          type="button"
          aria-label={t('Закрыть', 'Close')}
          onClick={handleClose}
          className="flex h-full w-12 items-center justify-center text-muted transition-colors hover:bg-hot hover:text-fg"
        >
          <svg className="size-3.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" />
          </svg>
        </button>
      </div>
    </div>
  )
}
