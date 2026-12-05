import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './index.css'

document.addEventListener('contextmenu', (e) => {
  e.preventDefault()
})

const ZOOM_KEY = 'eqplus.uiZoom.v1'
const ZOOM_MIN = 0.85
const ZOOM_MAX = 1.25
const ZOOM_STEP = 0.05

let currentZoom = 1
try {
  const saved = Number(window.localStorage.getItem(ZOOM_KEY))
  if (Number.isFinite(saved) && saved >= ZOOM_MIN && saved <= ZOOM_MAX) {
    currentZoom = saved
  }
} catch {
  // Ignore
}

const applyZoom = (next: number) => {
  currentZoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(next.toFixed(2))))
  document.documentElement.style.zoom = String(currentZoom)
  try {
    window.localStorage.setItem(ZOOM_KEY, String(currentZoom))
  } catch {
    // Ignore
  }
}

applyZoom(currentZoom)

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
  </StrictMode>,
)
