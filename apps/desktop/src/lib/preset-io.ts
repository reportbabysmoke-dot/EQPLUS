import { BAND_FREQS, BAND_LIMIT } from './eq'

export type ImportedPreset = {
  name: string
  bands: number[]
  outputGainDb?: number
}

type ParametricFilter = {
  kind: 'PK' | 'LSC' | 'HSC'
  freq: number
  gainDb: number
  q: number
}

function evalBiquadDb(f: ParametricFilter, evalFreq: number, sr = 48000): number {
  if (Math.abs(f.gainDb) < 0.01 || f.freq <= 1 || f.freq >= sr * 0.49) return 0
  const A = 10 ** (f.gainDb / 40)
  const w0 = (2 * Math.PI * f.freq) / sr
  const cos0 = Math.cos(w0)
  const sin0 = Math.sin(w0)

  let b0 = 1
  let b1 = 0
  let b2 = 0
  let a0 = 1
  let a1 = 0
  let a2 = 0

  if (f.kind === 'PK') {
    const q = Math.max(0.1, f.q || 1.41)
    const alpha = sin0 / (2 * q)
    b0 = 1 + alpha * A
    b1 = -2 * cos0
    b2 = 1 - alpha * A
    a0 = 1 + alpha / A
    a1 = -2 * cos0
    a2 = 1 - alpha / A
  } else if (f.kind === 'LSC') {
    const alpha = (sin0 / 2) * Math.SQRT2
    const k = 2 * Math.sqrt(A) * alpha
    b0 = A * (A + 1 - (A - 1) * cos0 + k)
    b1 = 2 * A * (A - 1 - (A + 1) * cos0)
    b2 = A * (A + 1 - (A - 1) * cos0 - k)
    a0 = A + 1 + (A - 1) * cos0 + k
    a1 = -2 * (A - 1 + (A + 1) * cos0)
    a2 = A + 1 + (A - 1) * cos0 - k
  } else {
    const alpha = (sin0 / 2) * Math.SQRT2
    const k = 2 * Math.sqrt(A) * alpha
    b0 = A * (A + 1 + (A - 1) * cos0 + k)
    b1 = -2 * A * (A - 1 + (A + 1) * cos0)
    b2 = A * (A + 1 + (A - 1) * cos0 - k)
    a0 = A + 1 - (A - 1) * cos0 + k
    a1 = 2 * (A - 1 - (A + 1) * cos0)
    a2 = A + 1 - (A - 1) * cos0 - k
  }

  const w = (2 * Math.PI * evalFreq) / sr
  const c1 = Math.cos(w)
  const c2 = Math.cos(2 * w)
  const s1 = Math.sin(w)
  const s2 = Math.sin(2 * w)
  const nr = b0 + b1 * c1 + b2 * c2
  const ni = -(b1 * s1 + b2 * s2)
  const dr = a0 + a1 * c1 + a2 * c2
  const di = -(a1 * s1 + a2 * s2)
  const magSq = (nr * nr + ni * ni) / Math.max(1e-12, dr * dr + di * di)
  return 10 * Math.log10(Math.max(1e-12, magSq))
}

function roundHalf(v: number): number {
  return Math.max(-BAND_LIMIT, Math.min(BAND_LIMIT, Math.round(v * 2) / 2))
}

/**
 * Парсит пресет из:
 * 1) EQPlus JSON (`{ name, bands: [...], outputGainDb? }`),
 * 2) AutoEQ / Equalizer APO ParametricEQ `.txt` (`Preamp: ...`, `Filter N: ON PK Fc ... Hz Gain ... dB Q ...`),
 * 3) Equalizer APO `GraphicEQ: freq db; freq db; ...`.
 */
export function parseImportedPreset(rawText: string, fallbackName = 'AutoEQ Preset'): ImportedPreset | null {
  const trimmed = rawText.trim()
  if (!trimmed) return null

  // 1. Попытка разобрать EQPlus JSON
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Partial<{
        name: string
        bands: number[]
        outputGainDb: number
      }>
      if (Array.isArray(obj.bands) && obj.bands.length === 10) {
        const bands = obj.bands.map((v) => roundHalf(Number(v) || 0))
        return {
          name: (typeof obj.name === 'string' && obj.name.trim()) || fallbackName,
          bands,
          outputGainDb:
            typeof obj.outputGainDb === 'number' && Number.isFinite(obj.outputGainDb)
              ? Math.max(-18, Math.min(18, Number(obj.outputGainDb.toFixed(1))))
              : undefined,
        }
      }
    } catch {
      // Переходим к текстовым форматам AutoEQ / Equalizer APO
    }
  }

  // 2. Разбор GraphicEQ: 25 -1.2; 31.5 -0.8; ...
  const graphicMatch = trimmed.match(/GraphicEQ\s*:\s*([^\r\n]+)/i)
  if (graphicMatch) {
    const pts: Array<{ freq: number; db: number }> = []
    for (const pair of graphicMatch[1].split(';')) {
      const m = pair.trim().match(/^(\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)$/)
      if (m) {
        pts.push({ freq: Number(m[1]), db: Number(m[2]) })
      }
    }
    if (pts.length >= 2) {
      pts.sort((a, b) => a.freq - b.freq)
      const bands = BAND_FREQS.map((targetF) => {
        if (targetF <= pts[0].freq) return roundHalf(pts[0].db)
        if (targetF >= pts[pts.length - 1].freq) return roundHalf(pts[pts.length - 1].db)
        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i]
          const b = pts[i + 1]
          if (targetF >= a.freq && targetF <= b.freq) {
            const t = (Math.log(targetF) - Math.log(a.freq)) / Math.max(1e-6, Math.log(b.freq) - Math.log(a.freq))
            return roundHalf(a.db + (b.db - a.db) * t)
          }
        }
        return 0
      })
      const preampMatch = trimmed.match(/Preamp\s*:\s*(-?\d+(?:\.\d+)?)\s*dB/i)
      return {
        name: fallbackName,
        bands,
        outputGainDb: preampMatch ? Math.max(-18, Math.min(18, Number(preampMatch[1]))) : undefined,
      }
    }
  }

  // 3. Разбор AutoEQ / Equalizer APO ParametricEQ (`Filter N: ON PK Fc 62 Hz Gain 3.5 dB Q 1.41`)
  let outputGainDb: number | undefined
  const filters: ParametricFilter[] = []
  for (const line of trimmed.split(/\r?\n/)) {
    const preamp = line.match(/^\s*Preamp\s*:\s*(-?\d+(?:\.\d+)?)\s*dB/i)
    if (preamp) {
      outputGainDb = Math.max(-18, Math.min(18, Number(preamp[1])))
      continue
    }
    const fm = line.match(
      /Filter\s+\d+\s*:\s*ON\s+(PK|LSC|HSC|LS|HS)\s+Fc\s+(\d+(?:\.\d+)?)\s*Hz\s+Gain\s+(-?\d+(?:\.\d+)?)\s*dB(?:\s+Q\s+(\d+(?:\.\d+)?))?/i,
    )
    if (fm) {
      const rawKind = fm[1].toUpperCase()
      const kind: ParametricFilter['kind'] =
        rawKind === 'LSC' || rawKind === 'LS' ? 'LSC' : rawKind === 'HSC' || rawKind === 'HS' ? 'HSC' : 'PK'
      filters.push({
        kind,
        freq: Number(fm[2]),
        gainDb: Number(fm[3]),
        q: fm[4] ? Number(fm[4]) : 1.41,
      })
    }
  }

  if (filters.length > 0) {
    const bands = BAND_FREQS.map((f) => {
      const sum = filters.reduce((acc, flt) => acc + evalBiquadDb(flt, f), 0)
      return roundHalf(sum)
    })
    return { name: fallbackName, bands, outputGainDb }
  }

  return null
}

export function exportPresetToJson(name: string, bands: number[], outputGainDb: number): string {
  return JSON.stringify(
    {
      format: 'eqplus-preset-v1',
      name,
      bands: bands.map((b) => Number(b.toFixed(1))),
      outputGainDb: Number(outputGainDb.toFixed(1)),
    },
    null,
    2,
  )
}

export function exportPresetToAutoEqTxt(name: string, bands: number[], outputGainDb: number): string {
  const lines = [
    `# EQPlus Preset: ${name}`,
    `Preamp: ${outputGainDb.toFixed(1)} dB`,
  ]
  BAND_FREQS.forEach((freq, i) => {
    const g = bands[i] ?? 0
    lines.push(`Filter ${i + 1}: ON PK Fc ${freq} Hz Gain ${g.toFixed(1)} dB Q 1.41`)
  })
  return lines.join('\n')
}

export function triggerTextDownload(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
