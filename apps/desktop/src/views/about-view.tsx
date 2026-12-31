import { useEffect, useState } from 'react'
import { CheckCircle2, Download, ExternalLink, FolderOpen, RefreshCw, X } from 'lucide-react'
import { listen } from '@tauri-apps/api/event'
import eqplusLogo from '../assets/eqplus-logo.png'
import { useT } from '../lib/i18n'
import { maskUserPath, useStreamerSettings } from '../lib/streamer'
import {
  checkForUpdate,
  fetchAboutInfo,
  installUpdate,
  isTauriRuntime,
  openPath,
  type AboutInfo,
  type UpdateInfo,
  type UpdateProgress,
} from '../services/tauri'

type OssLib = {
  name: string
  license: string
  url: string
  summary: string
}

type PersonEntry = {
  name: string
  role: string
  url: string
  avatarUrl?: string
}

const PEOPLE: PersonEntry[] = [
  {
    name: 'reportbabysmoke',
    role: 'Разработчик',
    url: 'https://t.me/reportbabysmoke',
  },
]

const MIT_TEXT = (holder: string) =>
  `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED.\n\n© ${holder}`

const APACHE_MIT_TEXT = (holder: string) =>
  `Dual-licensed under the MIT License and the Apache License, Version 2.0.\n\nYou may choose either license when using or redistributing this component.\n\n• Apache-2.0: https://www.apache.org/licenses/LICENSE-2.0\n• MIT: https://opensource.org/licenses/MIT\n\n© ${holder}`

const OSS_LIBS: OssLib[] = [
  { name: 'Tauri v2', license: 'MIT / Apache-2.0', url: 'https://tauri.app', summary: APACHE_MIT_TEXT('Tauri Programme within The Commons Conservancy') },
  { name: 'Rust Standard Library', license: 'MIT / Apache-2.0', url: 'https://www.rust-lang.org', summary: APACHE_MIT_TEXT('The Rust Project Developers') },
  { name: 'React & ReactDOM', license: 'MIT', url: 'https://react.dev', summary: MIT_TEXT('Meta Platforms, Inc. and affiliates') },
  { name: 'Tailwind CSS', license: 'MIT', url: 'https://tailwindcss.com', summary: MIT_TEXT('Tailwind Labs, Inc.') },
  { name: 'Lucide Icons', license: 'ISC', url: 'https://lucide.dev', summary: MIT_TEXT('Lucide Contributors (ISC License)') },
  { name: 'windows-rs', license: 'MIT / Apache-2.0', url: 'https://github.com/microsoft/windows-rs', summary: APACHE_MIT_TEXT('Microsoft Corporation') },
  { name: 'rustfft', license: 'MIT / Apache-2.0', url: 'https://github.com/ejmahler/RustFFT', summary: APACHE_MIT_TEXT('Elliott Mahler & Contributors') },
  { name: 'serde & serde_json', license: 'MIT / Apache-2.0', url: 'https://serde.rs', summary: APACHE_MIT_TEXT('Erick Tryzelaar & David Tolnay') },
  { name: 'png & base64', license: 'MIT / Apache-2.0', url: 'https://crates.io', summary: APACHE_MIT_TEXT('Image-rs & Marshall Pierce') },
]

export function AboutView() {
  const t = useT()
  const { settings: streamer, active: streamerActive } = useStreamerSettings()
  const [info, setInfo] = useState<AboutInfo>({
    version: '0.1.0',
    commit: 'dev',
    osInfo: 'Windows (x64 Core Audio / WASAPI)',
    arch: 'x86_64',
    configDir: '%APPDATA%\\EQPlus',
    apoDataDir: 'C:\\ProgramData\\EQPLUS',
    debugLogPath: '%APPDATA%\\EQPlus\\logs\\eqplus-debug.log',
  })
  const [selectedLib, setSelectedLib] = useState<OssLib | null>(null)
  const [updateState, setUpdateState] = useState<'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'error'>('idle')
  const [availableUpdate, setAvailableUpdate] = useState<UpdateInfo | null>(null)
  const [updateError, setUpdateError] = useState<string | null>(null)
  const [downloadPct, setDownloadPct] = useState<number>(0)

  useEffect(() => {
    void fetchAboutInfo().then((data) => {
      if (data) setInfo(data)
    })
  }, [])

  useEffect(() => {
    if (!isTauriRuntime()) return
    let unlistenProgress: (() => void) | undefined
    void listen<UpdateProgress>('update-download-progress', (ev) => {
      const { downloaded, total } = ev.payload
      if (total && total > 0) {
        setDownloadPct(Math.min(100, Math.round((downloaded / total) * 100)))
      }
    }).then((fn) => {
      unlistenProgress = fn
    })
    return () => {
      unlistenProgress?.()
    }
  }, [])

  const handleCheckUpdate = async () => {
    if (updateState === 'checking' || updateState === 'downloading') return
    setUpdateState('checking')
    setUpdateError(null)
    try {
      const res = await checkForUpdate()
      if (res) {
        setAvailableUpdate(res)
        setUpdateState('available')
      } else {
        setAvailableUpdate(null)
        setUpdateState('latest')
      }
    } catch (err) {
      setUpdateState('error')
      setUpdateError(typeof err === 'string' ? err : t('Не удалось проверить обновления (проверьте интернет).', 'Failed to check for updates (check your internet connection).'))
    }
  }

  const handleInstallUpdate = async () => {
    if (updateState === 'downloading') return
    setUpdateState('downloading')
    setDownloadPct(0)
    setUpdateError(null)
    try {
      await installUpdate()
    } catch (err) {
      setUpdateState('error')
      setUpdateError(typeof err === 'string' ? err : t('Не удалось скачать или установить обновление.', 'Failed to download or install the update.'))
    }
  }

  return (
    <div className="flex flex-col gap-4 p-5 text-[10pt] font-semibold">
      <header className="flex flex-col gap-0.5">
        <span className="text-[10pt] text-fg/60">{t('Настройки › О программе', 'Settings › About')}</span>
        <h1 className="text-2xl font-semibold tracking-tight text-fg">{t('О программе', 'About')}</h1>
      </header>

      <div className="flex flex-col gap-4 pl-3">
        <div className="flex items-center gap-4 py-2">
          <img src={eqplusLogo} alt="" className="size-12 shrink-0 rounded-xl" aria-hidden="true" />
          <span className="text-5xl font-bold tracking-wide text-fg">
            EQ<span className="text-[#a99bff]">Plus</span>
          </span>
        </div>

      <section>
        <h2 className="mb-1.5 text-[15px] font-medium text-fg/90">{t('Версия', 'Version')}</h2>
        <div className="flex flex-col gap-2.5 rounded-lg border border-line bg-panel px-5 py-4 text-[10pt]">
          <p className="font-mono text-[10pt] leading-tight text-fg/90">
            EQPlus {info.version} (commit{' '}
            <button
              type="button"
              onClick={() => void openPath(`https://github.com/reportbabysmoke-dot/EQPLUS/commit/${info.commit}`)}
              className="text-accent underline decoration-accent/40 underline-offset-2 hover:text-accent-soft"
            >
              {info.commit}
            </button>
            ) built with Rust, Tauri v2 &amp; React 19 ({info.arch})
            <br />
            Running on {info.osInfo}
          </p>

          <p className="font-normal text-[10pt] leading-tight text-fg/80">
            {t(
              'EQPlus — современная улучшенная альтернатива Equalizer APO и EarTrumpet с собственным модулем Windows APO на Rust. Объединяет 10-полосный эквалайзер, живую кривую АЧХ и спектр, усиление басов, разгон громкости выше 100% с защитным лимитером, системную обработку микрофона и голосовые эффекты в реальном времени (усиление, компрессор, де-эссер, 3-полосный EQ, гейт, срез гула, Рация и Мегафон для Discord, OBS и игр), мини-микшер приложений в трее, автопереключение наушников и автопрофили для игр и программ.',
              'EQPlus is a modern enhanced alternative to Equalizer APO and EarTrumpet with its own native Windows APO module written in Rust. It combines a 10-band equalizer, live frequency response curve and spectrum analyzer, bass boost, volume boost above 100% with a protective limiter, system-wide microphone processing and real-time voice effects (gain, compressor, de-esser, 3-band EQ, gate, rumble cut, Radio and Megaphone for Discord, OBS & games), a tray mini-mixer for apps, automatic headphone switching, and game/app auto-profiles.',
            )}
          </p>

          <div className="flex flex-col gap-1.5 pt-0.5 text-[10pt] leading-tight text-fg/85">
            <div className="flex flex-wrap items-center gap-1.5">
              <span>{t('Папка с настройками находится здесь:', 'Settings folder is located here:')}</span>
              <button
                type="button"
                onClick={() => void openPath(info.configDir)}
                className="inline-flex items-center gap-1.5 font-mono text-[10pt] text-accent underline decoration-accent/40 underline-offset-2 hover:text-accent-soft"
              >
                <FolderOpen className="size-4" aria-hidden="true" />
                {maskUserPath(info.configDir, streamerActive && streamer.maskPaths)}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span>{t('Журнал работы (пришлите этот файл, если что-то не работает):', 'Debug log (send this file if something is not working):')}</span>
              <button
                type="button"
                onClick={() => void openPath(info.debugLogPath)}
                className="font-mono text-[10pt] text-accent underline decoration-accent/40 underline-offset-2 hover:text-accent-soft"
              >
                eqplus-debug.log
              </button>
            </div>
          </div>
        </div>
      </section>

      <section>
        <h2 className="mb-1 text-[10pt] font-semibold text-fg/90">{t('О EQPlus...', 'About EQPlus...')}</h2>
        <div className="flex flex-col gap-1.5 rounded-lg border border-line bg-panel px-5 py-3.5 text-[10pt] leading-tight text-fg/85">
          <div className="flex items-center gap-2">
            <span>{t('Исходный код и обновления на', 'Source code and updates on')}</span>
            <button
              type="button"
              onClick={() => void openPath('https://github.com/reportbabysmoke-dot/EQPLUS')}
              className="inline-flex items-center gap-1.5 text-accent underline decoration-accent/40 underline-offset-2 hover:text-accent-soft"
            >
              GitHub
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </button>
          </div>
          <div>
            <span>{t('Автор и мейнтейнер:', 'Author & maintainer:')} </span>
            <span className="font-semibold text-accent-soft">reportbabysmoke-dot</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 font-normal text-fg/75">
            <span>{t('Лицензия проекта: MIT License (открытый исходный код) —', 'Project license: MIT License (open source) —')}</span>
            <button
              type="button"
              onClick={() => void openPath('https://github.com/reportbabysmoke-dot/EQPLUS/blob/main/LICENSE')}
              className="inline-flex items-center gap-1 font-semibold text-accent underline decoration-accent/40 underline-offset-2 hover:text-accent-soft"
            >
              {t('показать лицензию', 'view license')}
              <ExternalLink className="size-3.5" aria-hidden="true" />
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/70 pt-2.5">
            <div className="flex items-center gap-2 text-[10pt]">
              {updateState === 'idle' && (
                <span className="text-fg/70">
                  {t(`Автообновления: через GitHub Releases (установлена v${info.version})`, `Auto-updates: via GitHub Releases (installed v${info.version})`)}
                </span>
              )}
              {updateState === 'checking' && (
                <span className="text-accent-soft">{t('Проверка обновлений на GitHub...', 'Checking GitHub for updates...')}</span>
              )}
              {updateState === 'latest' && (
                <span className="inline-flex items-center gap-1.5 text-ok">
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                  {t(`Установлена последняя версия (v${info.version})`, `You have the latest version (v${info.version})`)}
                </span>
              )}
              {updateState === 'available' && availableUpdate && (
                <span className="font-semibold text-accent-soft">
                  {t(`Доступна новая версия v${availableUpdate.version}!`, `New version v${availableUpdate.version} available!`)}
                </span>
              )}
              {updateState === 'downloading' && (
                <span className="text-accent-soft">
                  {t('Скачивание обновления...', 'Downloading update...')} {downloadPct > 0 ? `${downloadPct}%` : ''}
                </span>
              )}
              {updateState === 'error' && (
                <span className="text-hot">{updateError}</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {updateState === 'available' && availableUpdate ? (
                <button
                  type="button"
                  onClick={() => void handleInstallUpdate()}
                  className="btn-pixel inline-flex h-8 items-center gap-1.5 border border-accent bg-accent px-3 font-pixel text-[11px] uppercase text-base hover:bg-accent-soft"
                >
                  <Download className="size-3.5" aria-hidden="true" />
                  {t(`Обновить до v${availableUpdate.version}`, `Update to v${availableUpdate.version}`)}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={updateState === 'checking' || updateState === 'downloading'}
                  onClick={() => void handleCheckUpdate()}
                  className="btn-pixel inline-flex h-8 items-center gap-1.5 border border-line bg-raised px-3 font-pixel text-[11px] uppercase text-fg hover:border-accent/60 disabled:opacity-50"
                >
                  <RefreshCw className={`size-3.5 text-accent ${updateState === 'checking' ? 'animate-spin' : ''}`} aria-hidden="true" />
                  {updateState === 'downloading'
                    ? `${t('Загрузка', 'Loading')} ${downloadPct}%`
                    : t('Проверить обновления', 'Check for updates')}
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      <section>
        <h2 className="mb-1 text-[10pt] font-semibold text-fg/90">{t('Используемое ПО с открытым исходным кодом...', 'Open-source software used...')}</h2>
        <div className="rounded-lg border border-line bg-panel px-5 py-3">
          <div className="flex flex-col gap-1.5">
            {OSS_LIBS.map((lib) => (
              <div key={lib.name} className="grid grid-cols-[165px_auto] items-center gap-x-2 py-0.5 text-[10pt] leading-tight">
                <button
                  type="button"
                  onClick={() => void openPath(lib.url)}
                  className="justify-self-start text-left font-semibold text-accent underline decoration-accent/35 underline-offset-2 hover:text-accent-soft"
                >
                  {lib.name}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedLib(lib)}
                  className="justify-self-start font-normal text-accent underline decoration-accent/40 underline-offset-2 hover:text-accent-soft"
                >
                  {t('показать лицензию', 'view license')}
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section>
        <h2 className="mb-1 text-[10pt] font-semibold text-fg/90">{t('Люди...', 'People...')}</h2>
        <div className="flex flex-wrap gap-6 rounded-lg border border-line bg-panel px-6 py-5">
          {PEOPLE.map((person) => (
            <button
              key={person.name}
              type="button"
              onClick={() => void openPath(person.url)}
              className="group flex flex-col items-center gap-2.5 text-center outline-none"
            >
              {person.avatarUrl ? (
                <img
                  src={person.avatarUrl}
                  alt={person.name}
                  className="size-16 rounded-2xl object-cover transition-transform duration-150 group-hover:scale-105"
                />
              ) : (
                <div className="flex size-16 items-center justify-center overflow-hidden rounded-2xl border border-[#a99bff]/35 bg-[#a99bff]/10 transition-transform duration-150 group-hover:scale-105 group-hover:border-[#a99bff]/65">
                  <img src={eqplusLogo} alt="" className="size-16 object-cover" aria-hidden="true" />
                </div>
              )}
              <div className="flex flex-col items-center gap-0.5">
                <span className="inline-flex items-center gap-1 text-[10pt] font-semibold text-accent underline decoration-accent/40 underline-offset-2 group-hover:text-accent-soft">
                  {person.name}
                  <ExternalLink className="size-3" aria-hidden="true" />
                </span>
                <span className="text-xs font-normal text-muted">{person.role}</span>
              </div>
            </button>
          ))}
        </div>
      </section>
      </div>

      {selectedLib && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
          onClick={() => setSelectedLib(null)}
        >
          <div
            className="w-full max-w-lg rounded-lg border border-accent/40 bg-panel p-5 shadow-[0_20px_50px_-10px_rgba(0,0,0,0.9)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-4 border-b border-line pb-2.5">
              <div>
                <h3 className="text-base font-semibold text-fg">{selectedLib.name}</h3>
                <span className="font-mono text-xs text-accent-soft">{selectedLib.license}</span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLib(null)}
                className="flex size-8 items-center justify-center rounded border border-line bg-raised text-muted hover:text-fg"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded border border-line bg-base p-3 font-mono text-xs leading-relaxed text-fg/80">
              {selectedLib.summary}
            </pre>
          </div>
        </div>
      )}
    </div>
  )
}
