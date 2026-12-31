import { useCallback, useEffect, useState } from 'react'

export type AppLang = 'ru' | 'en'

const LANG_KEY = 'eqplus.lang.v1'
export const LANG_EVENT = 'eqplus-lang-changed'

function detectDefaultLang(): AppLang {
  try {
    const nav = (window.navigator?.language || '').toLowerCase()
    return nav.startsWith('ru') ? 'ru' : 'en'
  } catch {
    return 'en'
  }
}

export function loadLang(): AppLang {
  try {
    const raw = window.localStorage.getItem(LANG_KEY)
    if (raw === 'ru' || raw === 'en') return raw
    return detectDefaultLang()
  } catch {
    return detectDefaultLang()
  }
}

export function setAppLang(lang: AppLang): void {
  try {
    window.localStorage.setItem(LANG_KEY, lang)
  } catch {
    // Игнорируем ограничения localStorage
  }
  window.dispatchEvent(new CustomEvent<AppLang>(LANG_EVENT, { detail: lang }))
}

export function useLang(): [AppLang, (lang: AppLang) => void] {
  const [lang, setLangState] = useState<AppLang>(() => loadLang())

  useEffect(() => {
    const onCustom = (e: Event) => {
      const next = (e as CustomEvent<AppLang>).detail
      if (next === 'ru' || next === 'en') {
        setLangState(next)
      }
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === LANG_KEY) {
        setLangState(e.newValue === 'ru' || e.newValue === 'en' ? e.newValue : detectDefaultLang())
      }
    }
    window.addEventListener(LANG_EVENT, onCustom)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(LANG_EVENT, onCustom)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  return [lang, setAppLang]
}

export function useT() {
  const [lang] = useLang()
  return useCallback((ru: string, en: string) => (lang === 'en' ? en : ru), [lang])
}

export function translateEngineMode(mode: string, lang: AppLang): string {
  if (lang !== 'en') return mode
  return mode
    .replace(/\(Активен\)/g, '(Active)')
    .replace(/\(Готов\)/g, '(Ready)')
    .replace(/\(Неактивен\)/g, '(Inactive)')
    .replace(/WASAPI DSP-роутер/g, 'WASAPI DSP Router')
    .replace(/APO Системный EQ/g, 'APO System EQ')
    .replace(/WASAPI Монитор/g, 'WASAPI Monitor')
}

export function translateSystemChannelName(name: string, lang: AppLang): string {
  if (lang === 'en' && name === 'Системные звуки') return 'System Sounds'
  return name
}

export function translateDeviceName(name: string, lang: AppLang): string {
  if (lang !== 'en' || !name) return name
  return name
    .replace(/^Динамики$/i, 'Speakers')
    .replace(/^Динамики \(/, 'Speakers (')
    .replace(/^Наушники$/i, 'Headphones')
    .replace(/^Наушники \(/, 'Headphones (')
    .replace(/^Микрофон$/i, 'Microphone')
    .replace(/^Микрофон \(/, 'Microphone (')
    .replace(/^Головной телефон$/i, 'Headset')
    .replace(/^Головной телефон \(/, 'Headset (')
    .replace(/^Линейный вход$/i, 'Line In')
    .replace(/^Линейный выход$/i, 'Line Out')
}

export function translateAudioFormat(fmt: string, lang: AppLang): string {
  if (lang !== 'en' || !fmt) return fmt
  return fmt.replace(/кГц/g, 'kHz').replace(/Гц/g, 'Hz').replace(/-бит/g, '-bit').replace(/бит/g, 'bit')
}

export function translateApoMessage(msg: string, lang: AppLang): string {
  if (lang !== 'en' || !msg) return msg
  const m1 = msg.match(/Системный драйвер EQPLUS APO активирован \(режим ([^)]+)\)/)
  if (m1) {
    return `EQPLUS APO system driver activated (${m1[1]} mode) and verified on the device! Equalizer, bass, and >100% boost work in real time.`
  }
  const m2 = msg.match(/Драйвер привязан в режиме ([^.]+)\./)
  if (m2) {
    return `Driver attached in ${m2[1]} mode. Play audio and check "Audio Enhancements" in Windows settings (if sound doesn't change, try GFX or EFX mode).`
  }
  if (msg.includes('Системный драйвер EQPLUS APO отключён')) {
    return 'EQPLUS APO system driver disabled, Windows settings restored.'
  }
  if (msg.includes('Удаление драйвера было отменено')) {
    return 'Driver uninstallation was cancelled.'
  }
  if (msg.includes('Драйвер не удалось привязать')) {
    return 'Failed to attach driver to the selected device. Please try again.'
  }
  const m3 = msg.match(/Системная обработка микрофона \(режим ([^)]+)\) активирована/)
  if (m3) {
    return `System mic processing (${m3[1]} mode) activated and verified! Effects work in OBS, Discord, and games.`
  }
  const m4 = msg.match(/Mic APO подключён в режиме ([^.]+)\./)
  if (m4) {
    return `Mic APO attached in ${m4[1]} mode. Select this microphone in OBS/Discord (non-ASIO) and check "Audio Enhancements" in Windows.`
  }
  if (msg.includes('Системная обработка микрофона отключена')) {
    return 'System mic processing disabled.'
  }
  if (msg.includes('Отключение обработки микрофона было отменено')) {
    return 'Disabling mic processing was cancelled.'
  }
  if (msg.includes('Установка системной обработки микрофона отменена')) {
    return 'Mic processing installation was cancelled or failed.'
  }
  return msg
}
