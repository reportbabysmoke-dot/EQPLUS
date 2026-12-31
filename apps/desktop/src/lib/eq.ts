export const BAND_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const
export const BAND_LIMIT = 12
export const QUICK_LIMIT = 12

export const QUICK_BAND_GROUPS: Record<QuickKey, readonly number[]> = {
  bass: [0, 1, 2],      // 31, 62, 125 Hz
  clarity: [5, 6, 7],   // 1k, 2k, 4k Hz
  treble: [8, 9],       // 8k, 16k Hz
}

const SAMPLE_RATE = 48000

export type EqSettings = {
  bands: number[]
  bass: number
  clarity: number
  treble: number
}

export type QuickKey = 'bass' | 'clarity' | 'treble'

export type Preset = EqSettings & { id: string; name: string; nameEn?: string }

export const PRESETS: Preset[] = [
  { id: 'flat', name: 'Стоковый', nameEn: 'Flat', bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], bass: 0, clarity: 0, treble: 0 },
  { id: 'studio', name: 'Студийное тепло', nameEn: 'Studio Warmth', bands: [2.5, 2, 1, 0, -0.5, 0, 0.5, 1, 1.5, 1], bass: 1, clarity: 0.5, treble: 0 },
  { id: 'gaming-steps', name: 'CS2 / Valorant (Шаги)', nameEn: 'CS2 / Valorant (Footsteps)', bands: [-4, -3, -1.5, 0, 1, 2.5, 4.5, 5.5, 3.5, 1], bass: -2, clarity: 4, treble: 2 },
  { id: 'movies', name: 'Фильмы и кино', nameEn: 'Movies & Cinema', bands: [4.5, 3.5, 2, 0.5, 0, 1.5, 2.5, 2, 1.5, 2], bass: 3, clarity: 2, treble: 1.5 },
  { id: 'bass', name: 'Усиление баса', nameEn: 'Bass Boost', bands: [7, 6, 4.5, 2, 0, 0, 0, 0, 0, 0], bass: 4, clarity: 0, treble: 0 },
  { id: 'vocal', name: 'Чистый вокал', nameEn: 'Clear Vocals', bands: [-2, -1.5, -1, 0.5, 2, 3.5, 4, 3, 1.5, 0], bass: 0, clarity: 1.5, treble: 0 },
  { id: 'rock', name: 'Рок', nameEn: 'Rock', bands: [4.5, 3.5, 2, 0, -1.5, -1, 1.5, 3, 4, 4.5], bass: 0, clarity: 0, treble: 1 },
  { id: 'electronic', name: 'Электроника', nameEn: 'Electronic', bands: [6, 5, 2, 0, -2, 0, 1, 2.5, 4.5, 5], bass: 2, clarity: 0, treble: 1 },
  { id: 'acoustic', name: 'Акустика', nameEn: 'Acoustic', bands: [2, 2, 1.5, 1, 1, 0.5, 1.5, 2.5, 2, 1.5], bass: 0, clarity: 1, treble: 0 },
  { id: 'podcast', name: 'Подкаст и речь', nameEn: 'Podcast & Speech', bands: [-6, -4, -1, 1, 2.5, 3, 3, 2, 0, -2], bass: -1, clarity: 2, treble: 0 },
  { id: 'night', name: 'Ночной режим', nameEn: 'Night Mode', bands: [5, 4, 2, 0, 0, 0, 0, 1.5, 3, 4], bass: 0, clarity: 0, treble: -1 },
  { id: 'autoeq-hyperx-cloud', name: 'AutoEQ · HyperX Cloud II/III', nameEn: 'AutoEQ · HyperX Cloud II/III', bands: [3.5, 2.5, 0.5, -1.5, 0.5, 1.0, 2.0, -1.0, -2.5, 1.5], bass: 2, clarity: 0.5, treble: -0.5 },
  { id: 'autoeq-logitech-gpro', name: 'AutoEQ · Logitech G Pro X', nameEn: 'AutoEQ · Logitech G Pro X', bands: [4.0, 2.0, -1.5, -2.0, 0.5, 1.5, 3.0, 2.0, -1.0, 2.5], bass: 1.5, clarity: 2, treble: 0.5 },
  { id: 'autoeq-dt770', name: 'AutoEQ · Beyerdynamic DT 770', nameEn: 'AutoEQ · Beyerdynamic DT 770', bands: [4.5, 2.0, -1.0, 1.0, 1.5, 0.5, 2.5, 3.0, -4.5, -1.5], bass: 2, clarity: 2, treble: -3 },
  { id: 'autoeq-sony-xm4', name: 'AutoEQ · Sony WH-1000XM4/5', nameEn: 'AutoEQ · Sony WH-1000XM4/5', bands: [-1.5, -3.5, -4.0, -2.0, 0.5, 1.5, 3.0, 3.5, 2.0, 3.0], bass: -3, clarity: 2.5, treble: 2.5 },
  { id: 'autoeq-airpods-pro', name: 'AutoEQ · AirPods Pro 2', nameEn: 'AutoEQ · AirPods Pro 2', bands: [1.5, 1.0, 0.0, -1.0, 0.0, 0.5, 1.5, 1.0, 2.0, 1.5], bass: 1, clarity: 1, treble: 1.5 },
]

export function getPresetName(preset: { name: string; nameEn?: string }, lang: 'ru' | 'en'): string {
  return lang === 'en' ? (preset.nameEn ?? preset.name) : preset.name
}

export function deriveQuickFromBands(bands: number[]): { bass: number; clarity: number; treble: number } {
  const avg = (indices: readonly number[]) => {
    const sum = indices.reduce((acc, idx) => acc + (bands[idx] ?? 0), 0)
    return Number((Math.round((sum / indices.length) * 2) / 2).toFixed(1))
  }
  return {
    bass: avg(QUICK_BAND_GROUPS.bass),
    clarity: avg(QUICK_BAND_GROUPS.clarity),
    treble: avg(QUICK_BAND_GROUPS.treble),
  }
}

export function settingsFromPreset(preset: Preset): EqSettings {
  const bands = [...preset.bands]
  return { bands, ...deriveQuickFromBands(bands) }
}

type Coeffs = { b0: number; b1: number; b2: number; a0: number; a1: number; a2: number }

function peaking(freq: number, gainDb: number, q: number): Coeffs {
  const A = 10 ** (gainDb / 40)
  const w0 = (2 * Math.PI * freq) / SAMPLE_RATE
  const alpha = Math.sin(w0) / (2 * q)
  const cos = Math.cos(w0)
  return { b0: 1 + alpha * A, b1: -2 * cos, b2: 1 - alpha * A, a0: 1 + alpha / A, a1: -2 * cos, a2: 1 - alpha / A }
}

function shelf(freq: number, gainDb: number, type: 'low' | 'high'): Coeffs {
  const A = 10 ** (gainDb / 40)
  const w0 = (2 * Math.PI * freq) / SAMPLE_RATE
  const cos = Math.cos(w0)
  const alpha = (Math.sin(w0) / 2) * Math.SQRT2
  const k = 2 * Math.sqrt(A) * alpha
  if (type === 'low') {
    return {
      b0: A * (A + 1 - (A - 1) * cos + k),
      b1: 2 * A * (A - 1 - (A + 1) * cos),
      b2: A * (A + 1 - (A - 1) * cos - k),
      a0: A + 1 + (A - 1) * cos + k,
      a1: -2 * (A - 1 + (A + 1) * cos),
      a2: A + 1 + (A - 1) * cos - k,
    }
  }
  return {
    b0: A * (A + 1 + (A - 1) * cos + k),
    b1: -2 * A * (A - 1 + (A + 1) * cos),
    b2: A * (A + 1 + (A - 1) * cos - k),
    a0: A + 1 - (A - 1) * cos + k,
    a1: 2 * (A - 1 - (A + 1) * cos),
    a2: A + 1 - (A - 1) * cos - k,
  }
}

function magnitudeDb(c: Coeffs, freq: number) {
  const w = (2 * Math.PI * freq) / SAMPLE_RATE
  const cos1 = Math.cos(w)
  const cos2 = Math.cos(2 * w)
  const sin1 = Math.sin(w)
  const sin2 = Math.sin(2 * w)
  const nr = c.b0 + c.b1 * cos1 + c.b2 * cos2
  const ni = -(c.b1 * sin1 + c.b2 * sin2)
  const dr = c.a0 + c.a1 * cos1 + c.a2 * cos2
  const di = -(c.a1 * sin1 + c.a2 * sin2)
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di))
}

export type FilterChain = Coeffs[]

export function buildFilters(settings: EqSettings): FilterChain {
  // Быстрые регуляторы (Бас, Чёткость, Верха) связаны с 10 полосами,
  // поэтому строим фильтры только по 10 полосам без двойного усиления.
  return BAND_FREQS.map((freq, i) => peaking(freq, settings.bands[i] ?? 0, 1.41))
}

export function responseDb(chain: FilterChain, freq: number) {
  let total = 0
  for (const c of chain) total += magnitudeDb(c, freq)
  return total
}

export function formatFreq(freq: number) {
  if (freq >= 1000) return `${Number.isInteger(freq / 1000) ? freq / 1000 : (freq / 1000).toFixed(1)}k`
  return `${freq}`
}

export function formatDb(value: number, digits = 1) {
  const rounded = Number(value.toFixed(digits))
  if (rounded === 0) return (0).toFixed(digits)
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(digits)}`
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}
