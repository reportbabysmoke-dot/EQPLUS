// Автопрофили по запущенным играм и приложениям (синхронизируются между всеми окнами)
import { useCallback, useEffect, useState } from 'react'

export type AppProfileRule = {
  id: string
  /** Имя процесса в нижнем регистре, например "cs2.exe" или "cs2" */
  processName: string
  /** Отображаемое название игры/программы */
  label: string
  /** ID пресета EQPlus, который нужно включить */
  presetId: string
  enabled: boolean
}

export const APP_PROFILES_KEY = 'eqplus.app-profiles.v1'
export const APP_PROFILES_EVENT = 'eqplus-app-profiles-changed'

export const QUICK_GAME_TEMPLATES: Array<{ processName: string; label: string; suggestedPresetId: string }> = [
  { processName: 'cs2.exe', label: 'Counter-Strike 2', suggestedPresetId: 'gaming-steps' },
  { processName: 'valorant-win64-shipping.exe', label: 'VALORANT', suggestedPresetId: 'gaming-steps' },
  { processName: 'dota2.exe', label: 'Dota 2', suggestedPresetId: 'gaming-steps' },
  { processName: 'spotify.exe', label: 'Spotify', suggestedPresetId: 'bass' },
  { processName: 'vlc.exe', label: 'VLC Media Player', suggestedPresetId: 'movies' },
  { processName: 'discord.exe', label: 'Discord', suggestedPresetId: 'vocal' },
]

export function loadAppProfiles(): AppProfileRule[] {
  try {
    const raw = window.localStorage.getItem(APP_PROFILES_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (r): r is AppProfileRule =>
          Boolean(r) &&
          typeof r.id === 'string' &&
          typeof r.processName === 'string' &&
          typeof r.presetId === 'string',
      )
      .map((r) => ({
        id: r.id,
        processName: r.processName.trim().toLowerCase(),
        label: typeof r.label === 'string' && r.label.trim() ? r.label.trim() : r.processName,
        presetId: r.presetId,
        enabled: typeof r.enabled === 'boolean' ? r.enabled : true,
      }))
  } catch {
    return []
  }
}

export function saveAppProfiles(rules: AppProfileRule[]): void {
  try {
    window.localStorage.setItem(APP_PROFILES_KEY, JSON.stringify(rules))
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent<AppProfileRule[]>(APP_PROFILES_EVENT, { detail: rules }))
}

export function useAppProfiles() {
  const [rules, setRules] = useState<AppProfileRule[]>(() => loadAppProfiles())

  useEffect(() => {
    const onEvt = (e: Event) => {
      const detail = (e as CustomEvent<AppProfileRule[]>).detail
      if (Array.isArray(detail)) setRules(detail)
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === APP_PROFILES_KEY) setRules(loadAppProfiles())
    }
    window.addEventListener(APP_PROFILES_EVENT, onEvt)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener(APP_PROFILES_EVENT, onEvt)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  const save = useCallback((next: AppProfileRule[]) => {
    setRules(next)
    saveAppProfiles(next)
  }, [])

  const addRule = useCallback(
    (processName: string, label: string, presetId: string) => {
      const norm = processName.trim().toLowerCase()
      if (!norm) return
      const cur = loadAppProfiles()
      const existsIdx = cur.findIndex((r) => r.processName === norm)
      const nextRule: AppProfileRule = {
        id: existsIdx >= 0 ? cur[existsIdx].id : `rule-${Date.now()}`,
        processName: norm,
        label: label.trim() || norm,
        presetId,
        enabled: true,
      }
      const next =
        existsIdx >= 0
          ? cur.map((r, i) => (i === existsIdx ? nextRule : r))
          : [...cur, nextRule]
      save(next)
    },
    [save],
  )

  const removeRule = useCallback(
    (id: string) => {
      save(loadAppProfiles().filter((r) => r.id !== id))
    },
    [save],
  )

  const toggleRule = useCallback(
    (id: string, enabled: boolean) => {
      save(loadAppProfiles().map((r) => (r.id === id ? { ...r, enabled } : r)))
    },
    [save],
  )

  const updateRulePreset = useCallback(
    (id: string, presetId: string) => {
      save(loadAppProfiles().map((r) => (r.id === id ? { ...r, presetId } : r)))
    },
    [save],
  )

  return { rules, addRule, removeRule, toggleRule, updateRulePreset }
}

/** Сопоставляет имя процесса с правилом (поддерживает с `.exe` и без `.exe` для кроссплатформенности Windows/Linux). */
export function matchProcessRule(runningProcs: string[], rules: AppProfileRule[]): AppProfileRule | null {
  if (runningProcs.length === 0 || rules.length === 0) return null
  const procSet = new Set(runningProcs.map((p) => p.toLowerCase()))
  for (const rule of rules) {
    if (!rule.enabled) continue
    const base = rule.processName.replace(/\.exe$/i, '')
    if (procSet.has(rule.processName) || procSet.has(base) || procSet.has(`${base}.exe`)) {
      return rule
    }
  }
  return null
}
