// Управление темами оформления, акцентными цветами и параметрами отображения EQPlus

export type SurfaceThemeId = 'midnight' | 'graphite' | 'obsidian' | 'slate' | 'newyear'
export type AccentColorId = 'violet' | 'mint' | 'cyan' | 'amber' | 'rose' | 'mono'

export type AppearanceSettings = {
  surface: SurfaceThemeId
  accent: AccentColorId
  showDotGrid: boolean
  animations: boolean
  showZoomHint: boolean
  compactMode: boolean
  festiveMode: boolean
}

export const APPEARANCE_KEY = 'eqplus.appearance.v1'
export const APPEARANCE_EVENT = 'eqplus-appearance-changed'

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  surface: 'midnight',
  accent: 'violet',
  showDotGrid: true,
  animations: true,
  showZoomHint: true,
  compactMode: false,
  festiveMode: true,
}

export const SURFACE_THEMES: {
  id: SurfaceThemeId
  name: string
  nameEn: string
  description: string
  descriptionEn: string
  vars: {
    base: string
    panel: string
    raised: string
    line: string
    fg: string
    muted: string
  }
}[] = [
  {
    id: 'midnight',
    name: 'Тёмная ночь',
    nameEn: 'Midnight Dark',
    description: 'Фирменная глубокая тёмно-фиолетовая палитра EQPlus',
    descriptionEn: 'Signature deep dark-violet EQPlus palette',
    vars: {
      base: '#09090d',
      panel: '#111118',
      raised: '#161620',
      line: '#252536',
      fg: '#ecebf5',
      muted: '#8d8ba3',
    },
  },
  {
    id: 'graphite',
    name: 'Графит',
    nameEn: 'Graphite',
    description: 'Нейтральная студийная палитра в стиле Ableton Live',
    descriptionEn: 'Neutral studio palette inspired by Ableton Live',
    vars: {
      base: '#141416',
      panel: '#1c1c20',
      raised: '#26262c',
      line: '#363640',
      fg: '#f0f0f3',
      muted: '#9b9ba8',
    },
  },
  {
    id: 'obsidian',
    name: 'AMOLED Чёрный',
    nameEn: 'AMOLED Black',
    description: 'Максимальный контраст с чистым чёрным фоном',
    descriptionEn: 'Maximum contrast with pure black background',
    vars: {
      base: '#000000',
      panel: '#0a0a0e',
      raised: '#13131a',
      line: '#232332',
      fg: '#f4f4fa',
      muted: '#8b8b9e',
    },
  },
  {
    id: 'slate',
    name: 'Холодный сланец',
    nameEn: 'Cool Slate',
    description: 'Спокойные сине-серые тона для долгой работы',
    descriptionEn: 'Calm blue-gray tones for long sessions',
    vars: {
      base: '#0c1118',
      panel: '#131a24',
      raised: '#1b2432',
      line: '#2a374b',
      fg: '#ebf1f8',
      muted: '#8b9db5',
    },
  },
  {
    id: 'newyear',
    name: 'Новогодняя ночь ❄',
    nameEn: 'New Year Night ❄',
    description: 'Глубокая морозно-зимняя палитра с гирляндой и снегом',
    descriptionEn: 'Deep frosty winter palette with garland lights & snow',
    vars: {
      base: '#070b14',
      panel: '#0c1324',
      raised: '#131e36',
      line: '#223456',
      fg: '#f0f5ff',
      muted: '#8ca3c8',
    },
  },
]

export const ACCENT_COLORS: {
  id: AccentColorId
  name: string
  nameEn: string
  accent: string
  soft: string
  deep: string
}[] = [
  { id: 'violet', name: 'Лаванда (сток)', nameEn: 'Lavender (default)', accent: '#a99bff', soft: '#b8acff', deep: '#5b4bc4' },
  { id: 'mint', name: 'Мята', nameEn: 'Mint', accent: '#2ee59d', soft: '#6ff2be', deep: '#148056' },
  { id: 'cyan', name: 'Кибер-синий', nameEn: 'Cyber Blue', accent: '#38bdf8', soft: '#7dd3fc', deep: '#0369a1' },
  { id: 'amber', name: 'Янтарь', nameEn: 'Amber', accent: '#f59e0b', soft: '#fbbf24', deep: '#92400e' },
  { id: 'rose', name: 'Рубин', nameEn: 'Ruby', accent: '#fb7185', soft: '#fda4af', deep: '#9f1239' },
  { id: 'mono', name: 'Монохром', nameEn: 'Monochrome', accent: '#d4d4e0', soft: '#ecebf5', deep: '#525266' },
]

export function loadAppearance(): AppearanceSettings {
  try {
    const raw = window.localStorage.getItem(APPEARANCE_KEY)
    if (!raw) return DEFAULT_APPEARANCE
    const parsed = JSON.parse(raw) as Partial<AppearanceSettings>
    const surface = SURFACE_THEMES.some((t) => t.id === parsed.surface) ? (parsed.surface as SurfaceThemeId) : DEFAULT_APPEARANCE.surface
    const accent = ACCENT_COLORS.some((c) => c.id === parsed.accent) ? (parsed.accent as AccentColorId) : DEFAULT_APPEARANCE.accent
    return {
      surface,
      accent,
      showDotGrid: typeof parsed.showDotGrid === 'boolean' ? parsed.showDotGrid : DEFAULT_APPEARANCE.showDotGrid,
      animations: typeof parsed.animations === 'boolean' ? parsed.animations : DEFAULT_APPEARANCE.animations,
      showZoomHint: typeof parsed.showZoomHint === 'boolean' ? parsed.showZoomHint : DEFAULT_APPEARANCE.showZoomHint,
      compactMode: typeof parsed.compactMode === 'boolean' ? parsed.compactMode : DEFAULT_APPEARANCE.compactMode,
      festiveMode: typeof parsed.festiveMode === 'boolean' ? parsed.festiveMode : DEFAULT_APPEARANCE.festiveMode,
    }
  } catch {
    return DEFAULT_APPEARANCE
  }
}

export function applyAppearanceToDom(settings: AppearanceSettings): void {
  const root = document.documentElement
  const surface = SURFACE_THEMES.find((t) => t.id === settings.surface) ?? SURFACE_THEMES[0]
  const accent = ACCENT_COLORS.find((c) => c.id === settings.accent) ?? ACCENT_COLORS[0]

  root.style.setProperty('--color-base', surface.vars.base)
  root.style.setProperty('--color-panel', surface.vars.panel)
  root.style.setProperty('--color-raised', surface.vars.raised)
  root.style.setProperty('--color-line', surface.vars.line)
  root.style.setProperty('--color-fg', surface.vars.fg)
  root.style.setProperty('--color-muted', surface.vars.muted)

  root.style.setProperty('--color-accent', accent.accent)
  root.style.setProperty('--color-accent-soft', accent.soft)
  root.style.setProperty('--color-accent-deep', accent.deep)

  root.dataset.dotGrid = settings.showDotGrid ? 'true' : 'false'
  root.dataset.reducedMotion = settings.animations ? 'false' : 'true'
  root.dataset.compact = settings.compactMode ? 'true' : 'false'
  root.dataset.festive = settings.festiveMode ? 'true' : 'false'
}

export function saveAppearance(next: AppearanceSettings): void {
  applyAppearanceToDom(next)
  try {
    window.localStorage.setItem(APPEARANCE_KEY, JSON.stringify(next))
  } catch {
    // игнорируем ошибки хранилища
  }
  window.dispatchEvent(new CustomEvent<AppearanceSettings>(APPEARANCE_EVENT, { detail: next }))
}

export function initAppearance(): void {
  applyAppearanceToDom(loadAppearance())
  window.addEventListener('storage', (e) => {
    if (e.key === APPEARANCE_KEY) {
      const latest = loadAppearance()
      applyAppearanceToDom(latest)
      window.dispatchEvent(new CustomEvent<AppearanceSettings>(APPEARANCE_EVENT, { detail: latest }))
    }
  })
}
