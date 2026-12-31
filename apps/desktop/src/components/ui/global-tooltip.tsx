import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

type TipState = {
  text: string
  rect: DOMRect
  mouseX: number
  mouseY: number
  danger: boolean
}

const SHOW_DELAY_MS = 2500
const EDGE_MARGIN = 10
const GAP = 8

function isDangerTip(el: HTMLElement, text: string): boolean {
  if (el.dataset.tipDanger === 'true') return true
  const cls = typeof el.className === 'string' ? el.className : ''
  if (cls.includes('text-hot') || cls.includes('border-hot') || cls.includes('text-red')) return true
  const low = text.toLowerCase()
  return (
    low.startsWith('удалить') ||
    low.startsWith('delete') ||
    low.startsWith('закрыть eqplus') ||
    low.startsWith('quit eqplus')
  )
}

export function GlobalTooltip() {
  const [tip, setTip] = useState<TipState | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number; ready: boolean }>({ left: 0, top: 0, ready: false })
  const tipRef = useRef<HTMLDivElement>(null)
  const activeElRef = useRef<HTMLElement | null>(null)
  const suppressedElRef = useRef<HTMLElement | null>(null)
  const pointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 })
  const isPointerDownRef = useRef(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }

    const hide = () => {
      clearTimer()
      activeElRef.current = null
      setTip(null)
    }

    // Поддерживаем SVGElement (иконки Lucide, крутилки) через Element -> parentElement
    const findTipTarget = (start: EventTarget | null): HTMLElement | null => {
      let node: Element | null = start instanceof Element ? start : null
      while (node && node !== document.body) {
        if (node instanceof HTMLElement && (node.getAttribute('title') || node.getAttribute('data-eq-tip'))) {
          return node
        }
        node = node.parentElement
      }
      return null
    }

    const scheduleFor = (target: HTMLElement) => {
      const nativeTitle = target.getAttribute('title')
      if (nativeTitle) {
        target.setAttribute('data-eq-tip', nativeTitle)
        target.removeAttribute('title')
      }

      if (isPointerDownRef.current || suppressedElRef.current === target) {
        hide()
        return
      }

      const text = (target.getAttribute('data-eq-tip') || '').trim()
      if (!text) {
        hide()
        return
      }

      if (activeElRef.current === target) return

      clearTimer()
      setTip(null)
      activeElRef.current = target
      const danger = isDangerTip(target, text)

      timerRef.current = window.setTimeout(() => {
        timerRef.current = null
        if (isPointerDownRef.current || activeElRef.current !== target || !target.isConnected) return
        const rect = target.getBoundingClientRect()
        if (rect.width === 0 && rect.height === 0) return
        const { x, y } = pointerRef.current
        if (x < rect.left - 2 || x > rect.right + 2 || y < rect.top - 2 || y > rect.bottom + 2) {
          hide()
          return
        }
        setPos((prev) => ({ ...prev, ready: false }))
        setTip({ text, rect, mouseX: x, mouseY: y, danger })
      }, SHOW_DELAY_MS)
    }

    const onMouseMove = (e: MouseEvent) => {
      pointerRef.current = { x: e.clientX, y: e.clientY }
      if (e.buttons !== 0 || isPointerDownRef.current) {
        hide()
        return
      }

      const target = findTipTarget(e.target)
      if (suppressedElRef.current && target !== suppressedElRef.current) {
        suppressedElRef.current = null
      }

      const current = activeElRef.current
      if (!target) {
        if (current) hide()
        return
      }

      if (current && current !== target) {
        scheduleFor(target)
        return
      }

      if (current && !current.isConnected) {
        hide()
        return
      }

      if (!current) {
        scheduleFor(target)
      }
    }

    const onMouseOver = (e: MouseEvent) => {
      pointerRef.current = { x: e.clientX, y: e.clientY }
      const target = findTipTarget(e.target)
      if (suppressedElRef.current && target !== suppressedElRef.current) {
        suppressedElRef.current = null
      }
      if (e.buttons !== 0 || isPointerDownRef.current) {
        if (target) {
          const nativeTitle = target.getAttribute('title')
          if (nativeTitle) {
            target.setAttribute('data-eq-tip', nativeTitle)
            target.removeAttribute('title')
          }
        }
        hide()
        return
      }
      if (!target) {
        if (activeElRef.current) hide()
        return
      }
      scheduleFor(target)
    }

    const onMouseOut = (e: MouseEvent) => {
      if (!e.relatedTarget) {
        suppressedElRef.current = null
        hide()
        return
      }
      const current = activeElRef.current
      const next = e.relatedTarget instanceof Node ? e.relatedTarget : null
      if (suppressedElRef.current && (!next || !suppressedElRef.current.contains(next))) {
        suppressedElRef.current = null
      }
      if (!current) return
      if (next && current.contains(next)) return
      hide()
    }

    const onPointerDown = (e: PointerEvent) => {
      isPointerDownRef.current = true
      const target = findTipTarget(e.target)
      if (target) {
        suppressedElRef.current = target
      }
      hide()
    }

    const onPointerUp = () => {
      isPointerDownRef.current = false
    }

    const onWindowMouseOut = (e: MouseEvent) => {
      if (!e.relatedTarget) {
        suppressedElRef.current = null
        hide()
      }
    }

    const onBlur = () => {
      isPointerDownRef.current = false
      suppressedElRef.current = null
      hide()
    }

    document.addEventListener('mousemove', onMouseMove, true)
    document.addEventListener('mouseover', onMouseOver, true)
    document.addEventListener('mouseout', onMouseOut, true)
    document.addEventListener('mouseleave', hide)
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('pointerup', onPointerUp, true)
    window.addEventListener('pointercancel', onPointerUp, true)
    document.addEventListener('wheel', hide, true)
    document.addEventListener('scroll', hide, true)
    document.addEventListener('keydown', hide, true)
    window.addEventListener('mouseout', onWindowMouseOut)
    window.addEventListener('blur', onBlur)

    return () => {
      clearTimer()
      document.removeEventListener('mousemove', onMouseMove, true)
      document.removeEventListener('mouseover', onMouseOver, true)
      document.removeEventListener('mouseout', onMouseOut, true)
      document.removeEventListener('mouseleave', hide)
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('pointerup', onPointerUp, true)
      window.removeEventListener('pointercancel', onPointerUp, true)
      document.removeEventListener('wheel', hide, true)
      document.removeEventListener('scroll', hide, true)
      document.removeEventListener('keydown', hide, true)
      window.removeEventListener('mouseout', onWindowMouseOut)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  useLayoutEffect(() => {
    if (!tip || !tipRef.current) return
    const tipRect = tipRef.current.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight

    const isTall = tip.rect.height > 56
    const anchorX = isTall ? tip.mouseX : tip.rect.left + tip.rect.width / 2
    let left = anchorX - tipRect.width / 2
    left = Math.max(EDGE_MARGIN, Math.min(vw - tipRect.width - EDGE_MARGIN, left))

    let top: number
    if (isTall) {
      top = tip.mouseY - tipRect.height - 14
      if (top < EDGE_MARGIN) {
        top = tip.mouseY + 18
      }
    } else {
      top = tip.rect.bottom + GAP
      if (top + tipRect.height > vh - EDGE_MARGIN) {
        const above = tip.rect.top - tipRect.height - GAP
        top = above >= EDGE_MARGIN ? above : Math.max(EDGE_MARGIN, vh - tipRect.height - EDGE_MARGIN)
      }
    }

    setPos({ left: Math.round(left), top: Math.round(top), ready: true })
  }, [tip])

  if (!tip) return null

  return createPortal(
    <div
      ref={tipRef}
      role="tooltip"
      style={{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        opacity: pos.ready ? 1 : 0,
      }}
      className={
        'pointer-events-none fixed z-[9999] flex max-w-[260px] items-center gap-1.5 border bg-base/95 px-2.5 py-1.5 font-pixel text-[10px] leading-snug uppercase tracking-wide backdrop-blur-sm transition-opacity duration-100 ' +
        (tip.danger
          ? 'border-hot/75 text-hot shadow-[2px_2px_0_0_#7f1d1d]'
          : 'border-accent/70 text-fg shadow-[2px_2px_0_0_var(--color-accent-deep)]')
      }
    >
      <span
        className={
          'size-1.5 shrink-0 ' +
          (tip.danger ? 'bg-hot shadow-[0_0_4px] shadow-hot' : 'bg-accent shadow-[0_0_4px] shadow-accent')
        }
        aria-hidden="true"
      />
      <span>{tip.text}</span>
    </div>,
    document.body,
  )
}
