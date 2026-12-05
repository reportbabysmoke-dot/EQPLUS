import { useEffect, useRef, useState } from 'react'

export type MeterReading = { left: number; right: number; peakLeft: number; peakRight: number }

const FLOOR = -60

/** Simulated stereo program level in dBFS, so the UI behaves like it is fed by a live engine. */
export function useMeterSignal(gainDb: number, boostDb = 0, baseDb = -15) {
  const [reading, setReading] = useState<MeterReading>({ left: FLOOR, right: FLOOR, peakLeft: FLOOR, peakRight: FLOOR })
  const params = useRef({ gainDb, boostDb, baseDb })
  params.current = { gainDb, boostDb, baseDb }

  useEffect(() => {
    let frame = 0
    let last = 0
    let t = 0
    const level = { left: FLOOR, right: FLOOR }
    const peaks = { left: { v: FLOOR, at: 0 }, right: { v: FLOOR, at: 0 } }

    const step = (current: number, target: number) => (target > current ? target : Math.max(target, current - 1.8))
    const hold = (p: { v: number; at: number }, value: number, now: number) => {
      if (value >= p.v) {
        p.v = value
        p.at = now
      } else if (now - p.at > 1200) {
        p.v = Math.max(value, p.v - 0.9)
      }
    }

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick)
      if (now - last < 50) return
      last = now
      t += 0.05
      const { gainDb, boostDb, baseDb } = params.current
      const base = baseDb + gainDb + boostDb * 0.5
      const beat = Math.max(0, Math.sin(t * 7.6)) ** 8 * 7
      const phrase = Math.sin(t * 0.6) * 3
      const target = (spread: number) => Math.min(0, base + beat + phrase + (Math.random() - 0.5) * spread)
      level.left = step(level.left, target(6))
      level.right = step(level.right, target(7))
      hold(peaks.left, level.left, now)
      hold(peaks.right, level.right, now)
      setReading({ left: level.left, right: level.right, peakLeft: peaks.left.v, peakRight: peaks.right.v })
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [])

  return reading
}
