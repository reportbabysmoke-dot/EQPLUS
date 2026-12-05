import { useEffect, useState } from 'react'
import { AudioWaveform, ExternalLink, FolderOpen, X } from 'lucide-react'
import { PageHeader } from '../components/shell/page-header'
import { fetchAboutInfo, openPath, type AboutInfo } from '../services/tauri'

type OssLib = {
  name: string
  license: string
  url: string
  summary: string
}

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
  const [info, setInfo] = useState<AboutInfo>({
    version: '0.1.0',
    commit: 'dev',
    osInfo: 'Windows (x64 Core Audio / WASAPI)',
    arch: 'x86_64',
    configDir: 'C:\\Users\\Admin\\AppData\\Roaming\\EQPLUS',
    apoDataDir: 'C:\\ProgramData\\EQPLUS',
    debugLogPath: 'C:\\Users\\Admin\\AppData\\Roaming\\EQPLUS\\eqplus-debug.log',
  })
  const [selectedLib, setSelectedLib] = useState<OssLib | null>(null)

  useEffect(() => {
    void fetchAboutInfo().then((data) => {
      if (data) setInfo(data)
    })
  }, [])

  return (
    <div className="flex flex-col gap-4 p-5">
      <PageHeader title="О программе" description="Настройки › О программе" />

      <div className="flex items-center gap-4 py-2">
        <div className="flex size-16 shrink-0 items-center justify-center rounded-2xl bg-accent/10 shadow-[0_0_32px_-4px_rgba(169,155,255,0.8)]">
          <AudioWaveform
            className="size-10 text-accent drop-shadow-[0_0_10px_rgba(169,155,255,0.9)]"
            aria-hidden="true"
          />
        </div>
        <span className="text-5xl font-bold tracking-wide text-fg">
          EQ<span className="text-accent">PLUS</span>
        </span>
      </div>

      <section>
        <h2 className="mb-1.5 text-[15px] font-medium text-fg/90">Версия</h2>
        <div className="flex flex-col gap-2.5 rounded-lg border border-line bg-panel px-5 py-4 text-sm">
          <p className="font-mono text-xs leading-relaxed text-fg/90">
            EQPLUS {info.version} (commit{' '}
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

          <p className="font-light text-[13px] leading-relaxed text-fg/75">
            EQPLUS — современная улучшенная альтернатива Equalizer APO с собственным модулем Windows APO на Rust.
            Объединяет 10-полосный эквалайзер, живую кривую АЧХ и спектр, усиление басов, разгон громкости выше 100%
            с защитным лимитером, поприложенческий микшер и автопамять пресетов для каждого устройства.
          </p>

          <div className="flex flex-col gap-1.5 pt-1 text-[13px] text-fg/80">
            <div className="flex flex-wrap items-center gap-1.5">
              <span>Папка с настройками находится здесь:</span>
              <button
                type="button"
                onClick={() => void openPath(info.configDir)}
                className="inline-flex items-center gap-1 font-mono text-xs text-accent underline decoration-accent/40 underline-offset-2 hover:text-accent-soft"
              >
                <FolderOpen className="size-3.5" aria-hidden="true" />
                {info.configDir}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span>Данные системного модуля APO:</span>
              <button
                type="button"
                onClick={() => void openPath(info.apoDataDir)}
                className="inline-flex items-center gap-1 font-mono text-xs text-accent underline decoration-accent/40 underline-offset-2 hover:text-accent-soft"
              >
                <FolderOpen className="size-3.5" aria-hidden="true" />
                {info.apoDataDir}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span>Журнал работы (пришлите этот файл, если что-то не работает):</span>
              <button
                type="button"
                onClick={() => void openPath(info.debugLogPath)}
                className="font-mono text-xs text-accent underline decoration-accent/40 underline-offset-2 hover:text-accent-soft"
              >
                eqplus-debug.log
              </button>
            </div>
          </div>
        </div>
      </section>

      <section>
        <h2 className="mb-1.5 text-[15px] font-medium text-fg/90">О EQPLUS...</h2>
        <div className="flex flex-col gap-2 rounded-lg border border-line bg-panel px-5 py-4 text-[13px] text-fg/80">
          <div className="flex items-center gap-2">
            <span>Исходный код и обновления на</span>
            <button
              type="button"
              onClick={() => void openPath('https://github.com/reportbabysmoke-dot/EQPLUS')}
              className="inline-flex items-center gap-1 text-accent underline decoration-accent/40 underline-offset-2 hover:text-accent-soft"
            >
              GitHub
              <ExternalLink className="size-3" aria-hidden="true" />
            </button>
          </div>
          <div>
            <span>Автор и мейнтейнер: </span>
            <span className="font-medium text-accent-soft">reportbabysmoke-dot</span>
          </div>
          <div className="font-light text-fg/65">Лицензия проекта: MIT License (открытый исходный код)</div>
        </div>
      </section>

      <section>
        <h2 className="mb-1.5 text-[15px] font-medium text-fg/90">Используемое ПО с открытым исходным кодом...</h2>
        <div className="rounded-lg border border-line bg-panel px-5 py-3">
          <div className="flex flex-col gap-1.5">
            {OSS_LIBS.map((lib) => (
              <div key={lib.name} className="grid grid-cols-[190px_auto] items-center gap-x-4 py-0.5 text-[13px]">
                <button
                  type="button"
                  onClick={() => void openPath(lib.url)}
                  className="justify-self-start text-left font-medium text-accent underline decoration-accent/35 underline-offset-2 hover:text-accent-soft"
                >
                  {lib.name}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedLib(lib)}
                  className="justify-self-start text-xs text-accent underline decoration-accent/40 underline-offset-2 hover:text-accent-soft"
                >
                  показать лицензию
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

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
