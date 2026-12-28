import { useCallback, useEffect, useState } from 'react'

export type AppLang = 'ru' | 'en'

const LANG_KEY = 'eqplus.lang.v1'
export const LANG_EVENT = 'eqplus-lang-changed'

export function loadLang(): AppLang {
  try {
    const raw = window.localStorage.getItem(LANG_KEY)
    return raw === 'en' ? 'en' : 'ru'
  } catch {
    return 'ru'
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
        setLangState(e.newValue === 'en' ? 'en' : 'ru')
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
