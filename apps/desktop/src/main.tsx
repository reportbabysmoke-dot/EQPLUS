import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { App } from './App'
import { GlobalTooltip } from './components/ui/global-tooltip'
import { initAppearance } from './lib/appearance'
import './index.css'

initAppearance()

document.addEventListener('contextmenu', (e) => {
  e.preventDefault()
})

const ZOOM_KEY = 'eqplus.uiZoom.v1'
const ZOOM_MIN = 0.85
const ZOOM_MAX = 1.25
const ZOOM_STEP = 0.05

function isTauri() {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

let currentZoom = 1
try {
  const saved = Number(window.localStorage.getItem(ZOOM_KEY))
  if (Number.isFinite(saved) && saved >= ZOOM_MIN && saved <= ZOOM_MAX) {
    currentZoom = saved
  }
} catch {
  // Игнорируем ошибку localStorage
}

const applyZoom = (next: number) => {
  currentZoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(next.toFixed(2))))
  if (isTauri()) {
    void getCurrentWebview().setZoom(currentZoom).catch(() => {})
  }
  try {
    window.localStorage.setItem(ZOOM_KEY, String(currentZoom))
  } catch {
    // Игнорируем ошибку localStorage
  }
  window.dispatchEvent(new CustomEvent('eqplus-zoom-changed', { detail: currentZoom }))
}

applyZoom(currentZoom)

;(window as Window & { __EQPLUS_SET_ZOOM__?: (z: number) => void; __EQPLUS_GET_ZOOM__?: () => number }).__EQPLUS_SET_ZOOM__ = applyZoom
;(window as Window & { __EQPLUS_GET_ZOOM__?: () => number }).__EQPLUS_GET_ZOOM__ = () => currentZoom

window.addEventListener('storage', (e) => {
  if (e.key !== ZOOM_KEY || !e.newValue) return
  const next = Number(e.newValue)
  if (Number.isFinite(next) && next >= ZOOM_MIN && next <= ZOOM_MAX) {
    currentZoom = next
    if (isTauri()) {
      void getCurrentWebview().setZoom(currentZoom).catch(() => {})
    }
  }
})

window.addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey) return
    e.preventDefault()
    const dir = e.deltaY < 0 ? 1 : -1
    applyZoom(currentZoom + dir * ZOOM_STEP)
  },
  { passive: false },
)

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key === '0') {
    e.preventDefault()
    applyZoom(1)
  }
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <GlobalTooltip />
  </StrictMode>,
)
