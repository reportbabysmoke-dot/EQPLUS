// Управление «Режимом стримера»: приватность, авто-мут уведомлений, авто-детект OBS и Panic Mute микрофона
import { useCallback, useEffect, useState } from 'react'
import { loadLang } from './i18n'

export type StreamerSettings = {
  /** Ручное включение Режима стримера */
  enabled: boolean
  /** Автоматически включать Режим стримера при запуске OBS / Streamlabs / Twitch Studio / XSplit */
  autoDetectObs: boolean
  /** Автоматически глушить системные звуки и мессенджеры (Telegram, AyuGram, WhatsApp, Viber, Teams, Slack) */
  muteNotifications: boolean
  /** Дополнительно глушить Discord (вынесено отдельно, чтобы при желании оставить голосовой чат на стриме) */
  muteDiscord: boolean
  /** Дополнительно глушить браузеры (Firefox, Chrome, Edge, Opera, Яндекс) */
  muteBrowsers: boolean
  /** Маскировать имя пользователя Windows в путях (C:\Users\***\...) */
  maskPaths: boolean
  /** Скрывать реальные названия приложений в микшере и мини-микшере */
  hideAppNames: boolean
  /** Скрывать модели аудиоустройств (наушников, звуковых карт, микрофонов) */
  hideDeviceNames: boolean
  /** Автоматически активировать «Защиту ушей» и лимитер во время стрима */
  autoEarProtection: boolean
  /** Автоматически включать шумоподавление микрофона во время стрима */
  autoMicNoiseGate: boolean
  /** Показывать индикатор «СТРИМ» в сайдбаре и мини-микшере */
  showStatusBanner: boolean
  /** Внутреннее поле: название обнаруженной программы стриминга (синхронизируется между окнами) */
  detectedApp: string | null
  /** Внутреннее поле: системный Panic Mute микрофона */
  micMuted: boolean
}

export const STREAMER_KEY = 'eqplus.streamer.v1'
export const STREAMER_EVENT = 'eqplus-streamer-changed'

export const DEFAULT_STREAMER_SETTINGS: StreamerSettings = {
  enabled: false,
  autoDetectObs: true,
  muteNotifications: true,
  muteDiscord: false,
  muteBrowsers: false,
  maskPaths: true,
  hideAppNames: false,
  hideDeviceNames: false,
  autoEarProtection: true,
  autoMicNoiseGate: true,
  showStatusBanner: true,
  detectedApp: null,
  micMuted: false,
}

export function loadStreamerSettings(): StreamerSettings {
  try {
    const raw = window.localStorage.getItem(STREAMER_KEY)
    if (!raw) return DEFAULT_STREAMER_SETTINGS
    const parsed = JSON.parse(raw) as Partial<StreamerSettings>
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_STREAMER_SETTINGS.enabled,
      autoDetectObs: typeof parsed.autoDetectObs === 'boolean' ? parsed.autoDetectObs : DEFAULT_STREAMER_SETTINGS.autoDetectObs,
      muteNotifications: typeof parsed.muteNotifications === 'boolean' ? parsed.muteNotifications : DEFAULT_STREAMER_SETTINGS.muteNotifications,
      muteDiscord: typeof parsed.muteDiscord === 'boolean' ? parsed.muteDiscord : DEFAULT_STREAMER_SETTINGS.muteDiscord,
      muteBrowsers: typeof parsed.muteBrowsers === 'boolean' ? parsed.muteBrowsers : DEFAULT_STREAMER_SETTINGS.muteBrowsers,
      maskPaths: typeof parsed.maskPaths === 'boolean' ? parsed.maskPaths : DEFAULT_STREAMER_SETTINGS.maskPaths,
      hideAppNames: typeof parsed.hideAppNames === 'boolean' ? parsed.hideAppNames : DEFAULT_STREAMER_SETTINGS.hideAppNames,
      hideDeviceNames: typeof parsed.hideDeviceNames === 'boolean' ? parsed.hideDeviceNames : DEFAULT_STREAMER_SETTINGS.hideDeviceNames,
      autoEarProtection: typeof parsed.autoEarProtection === 'boolean' ? parsed.autoEarProtection : DEFAULT_STREAMER_SETTINGS.autoEarProtection,
      autoMicNoiseGate: typeof parsed.autoMicNoiseGate === 'boolean' ? parsed.autoMicNoiseGate : DEFAULT_STREAMER_SETTINGS.autoMicNoiseGate,
      showStatusBanner: typeof parsed.showStatusBanner === 'boolean' ? parsed.showStatusBanner : DEFAULT_STREAMER_SETTINGS.showStatusBanner,
      detectedApp: typeof parsed.detectedApp === 'string' ? parsed.detectedApp : null,
      micMuted: typeof parsed.micMuted === 'boolean' ? parsed.micMuted : false,
    }
  } catch {
    return DEFAULT_STREAMER_SETTINGS
  }
}

export function saveStreamerSettings(next: StreamerSettings): void {
  try {
    window.localStorage.setItem(STREAMER_KEY, JSON.stringify(next))
  } catch {
    // игнорируем ошибки хранилища
  }
  window.dispatchEvent(new CustomEvent<StreamerSettings>(STREAMER_EVENT, { detail: next }))
}

export function updateStreamerSettings(patch: Partial<StreamerSettings>): StreamerSettings {
  const next = { ...loadStreamerSettings(), ...patch }
  saveStreamerSettings(next)
  return next
}

/** Истинно, когда Режим стримера активен (единый тумблер — авто-детект OBS просто включает его) */
export function isStreamerModeActive(s: StreamerSettings): boolean {
  return s.enabled
}

/** React-хук с мгновенной синхронизацией Режима стримера между всеми окнами (главное, настройки, мини-микшер) */
export function useStreamerSettings() {
  const [settings, setSettings] = useState<StreamerSettings>(() => loadStreamerSettings())

  useEffect(() => {
    const onEvt = (e: Event) => {
      const detail = (e as CustomEvent<StreamerSettings>).detail
      if (detail) setSettings(detail)
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === STREAMER_KEY) {
        setSettings(loadStreamerSettings())
      }
    }
    window.addEventListener(STREAMER_EVENT, onEvt)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(STREAMER_EVENT, onEvt)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  const update = useCallback((patch: Partial<StreamerSettings>) => {
    const next = updateStreamerSettings(patch)
    setSettings(next)
  }, [])

  const active = isStreamerModeActive(settings)

  return { settings, active, update }
}

/** Скрывает имя пользователя Windows в пути (C:\Users\Admin\... -> C:\Users\***\...) */
export function maskUserPath(path: string, shouldMask: boolean): string {
  if (!shouldMask) return path
  return path.replace(/([A-Za-z]:\\Users\\)([^\\]+)/gi, '$1***')
}

/** Заменяет реальное название приложения в микшере на нейтральное для стрима */
export function maskAppName(name: string, iconHint: string, shouldMask: boolean): string {
  if (!shouldMask) return name
  const en = loadLang() === 'en'
  const lower = name.toLowerCase()
  if (iconHint === 'system' || lower.includes('системн') || lower.includes('system')) return en ? 'System Sounds' : 'Системные звуки'
  if (iconHint === 'browser' || /firefox|chrome|edge|opera|yandex|brave|vivaldi/.test(lower)) return en ? 'Browser' : 'Браузер'
  if (iconHint === 'chat' || /telegram|ayugram|kotatogram|discord|whatsapp|viber|skype|teams|slack/.test(lower)) return en ? 'Messenger' : 'Мессенджер'
  if (iconHint === 'music' || /spotify|aimp|foobar|vlc|yandexmusic/.test(lower)) return en ? 'Music' : 'Музыка'
  return en ? 'Application' : 'Приложение'
}

/** Заменяет модель аудиоустройства на нейтральное название для стрима */
export function maskDeviceName(name: string, kind: string | undefined, shouldMask: boolean): string {
  if (!shouldMask) return name
  const en = loadLang() === 'en'
  switch (kind) {
    case 'headphones':
      return en ? 'Headphones' : 'Наушники'
    case 'display':
      return en ? 'Monitor (audio)' : 'Монитор (аудио)'
    case 'bluetooth':
      return en ? 'Bluetooth Device' : 'Bluetooth-устройство'
    case 'mic':
      return en ? 'Microphone' : 'Микрофон'
    default:
      return en ? 'Speakers' : 'Динамики'
  }
}

const NOTIFY_APP_KEYWORDS = [
  'системн',
  'system',
  'telegram',
  'ayugram',
  'kotatogram',
  'viber',
  'whatsapp',
  'skype',
  'teams',
  'slack',
]

const BROWSER_KEYWORDS = ['firefox', 'chrome', 'msedge', 'edge', 'opera', 'yandex', 'brave', 'vivaldi', 'arc']

/** Определяет, должно ли приложение быть автоматически заглушено в Режиме стримера */
export function shouldAutoMuteChannel(channelId: string, channelName: string, s: StreamerSettings): boolean {
  const lower = channelName.toLowerCase()
  if (s.muteNotifications) {
    if (channelId === 'system' || NOTIFY_APP_KEYWORDS.some((kw) => lower.includes(kw))) {
      return true
    }
  }
  if (s.muteDiscord && lower.includes('discord')) {
    return true
  }
  if (s.muteBrowsers && BROWSER_KEYWORDS.some((kw) => lower.includes(kw))) {
    return true
  }
  return false
}
