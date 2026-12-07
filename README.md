<div align="center">

<img src="apps/desktop/src-tauri/icons/icon.png" alt="EQPlus Logo" width="96" height="96" />

# 🎧 EQPlus

**Современный системный аудиоэквалайзер, усилитель громкости и микшер для Windows**

[![Rust](https://img.shields.io/badge/Rust-DSP%20%26%20APO-a99bff?style=flat-square&logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-a99bff?style=flat-square&logo=tauri&logoColor=white)](https://tauri.app/)
[![React 19](https://img.shields.io/badge/React-19-a99bff?style=flat-square&logo=react&logoColor=white)](https://react.dev/)
[![Platform](https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-5b4bc4?style=flat-square&logo=windows&logoColor=white)](#)
[![License: MIT](https://img.shields.io/badge/License-MIT-2ee59d?style=flat-square)](#лицензия)

*Лёгкая, быстрая и красивая альтернатива **Equalizer APO** и **EarTrumpet** в одном приложении — с собственным системным драйвером Windows APO на Rust и мини-микшером громкости в трее.*

</div>

---

## ✨ Возможности

- 🎚️ **10-полосный системный эквалайзер (`31 Гц – 16 кГц`)**
  - Интерактивная кривая АЧХ и живой 48-полосный анализатор спектра.
  - Быстрые макро-регуляторы **Бас**, **Чёткость** и **Верха** + пользовательские пресеты с автопамятью для каждого устройства.
- 🔊 **Разгон громкости >100% и защита ушей**
  - Усиление выхода от `-18 дБ` до `+18 дБ` с мягким защитным лимитером от клиппинга и хрипа.
  - 🛡️ **Защита ушей (автоприглушение)** — встроенный быстрый автокомпрессор (`4 мс`), который автоматически приглушает резкие громкие звуки и музыку в играх и видео.
- 🎛️ **Мини-микшер в трее (как EarTrumpet) и поприложенческий микшер Windows**
  - Левый клик по значку в трее открывает быстрый компактный микшер с громкостью приложений, живыми индикаторами уровня, выбором устройства вывода и общим ползунком Windows; динамическая иконка в трее меняется в зависимости от громкости.
  - ⚡ Разгон отдельных программ до `200%` (кнопка **`×2`** для тихих голосовых сообщений в Telegram / AyuGram).
  - Режим **Соло**, быстрая кнопка **«Без увед.»**, **Моно (2 уха)** и **Баланс Л / П** через Windows Core Audio.
  - 🎧 **Автопереключение на подключённые наушники** — звук Windows сразу переходит на новые проводные или Bluetooth-наушники при подключении.
- 🎙️ **Микрофон (Beta)**
  - Захват в реальном времени с живым индикатором уровня, усилением входа, порогом гейта, шумоподавлением, подавлением эха, прослушиванием и пресетами.
- ⚙️ **Удобство на каждый день**
  - Работает в системном трее, поддерживает автозапуск с Windows, одиночный экземпляр (без дублей в трее), масштабирование (`Ctrl + колесо`), журнал отладки `eqplus-debug.log` и раздел **Данные и кэш** с очисткой временных файлов.

---

## ⌨️ Горячие клавиши

| Сочетание | Действие |
| :--- | :--- |
| `Ctrl + 1..5` | Переключение вкладок (`Обзор`, `Эквалайзер`, `Микшер`, `Устройства`, `Микрофон`) |
| `Ctrl + ,` | Открыть окно **«Настройки EQPlus»** |
| `Ctrl + E` | Включить / отключить обработку эквалайзера (обход) |
| `Ctrl + R` | Сбросить полосы эквалайзера в `0.0 дБ` |
| `Ctrl + ↑` / `↓` | Изменить усиление выхода на `±1 дБ` |
| `Ctrl + Колесо` / `Ctrl + 0` | Масштаб интерфейса (`85%–125%`) / сброс на `100%` |
| `ПКМ` / `2×Клик` | Сбросить ползунок или крутилку в исходное положение |

---

## 🧩 Архитектура проекта

```text
EQPLUS/
├── apps/desktop/          # Tauri v2 + React 19 + Tailwind CSS интерфейс
├── crates/
│   ├── eqplus-core/       # Конфигурация, пресеты, IPC-структуры (LiveDspConfig)
│   ├── eqplus-dsp/        # DSP-математика на чистом Rust (EQ, лимитер, автокомпрессор, FFT)
│   ├── eqplus-audio/      # Windows WASAPI / Core Audio, микшер, микрофон, установщик APO
│   └── eqplus-apo/        # Нативный системный Windows COM APO драйвер (eqplus_apo.dll)
└── docs/                  # Документация по архитектуре и аудиопайплайну
```

---

## 🛠️ Сборка из исходников (Windows x64)

### Требования
- **Rust** (stable MSVC toolchain)
- **Node.js 20+** и **pnpm**
- **Visual Studio Build Tools 2022** (C++ x64) — только при пересборке `eqplus_apo.dll`

### Команды

```powershell
# Установка зависимостей фронтенда
pnpm install

# Запуск всех Rust-тестов
cargo test --workspace

# Сборка установщика Windows 10/11 (target\release\bundle\nsis\EQPlus_0.1.0_x64-setup.exe)
pnpm --filter @eqplus/desktop tauri build --bundles nsis

# Сборка только бинарника (target\release\eqplus by rbs.exe)
pnpm --filter @eqplus/desktop tauri build --no-bundle
```

### 📂 Структура папок после установки (Windows 10/11)

```text
C:\Program Files\EQPlus\            # Установленное приложение
├── eqplus by rbs.exe               # Исполняемый файл EQPlus
├── drivers\eqplus_apo.dll          # Системный драйвер Windows COM APO (x64)
├── LICENSE                         # Лицензия MIT
└── uninstall.exe                   # Деинсталлятор Windows

%APPDATA%\EQPlus\                   # Пользовательские данные (Roaming)
├── settings\state.json             # Настройки, эквалайзер, устройства, микрофон
├── presets\                        # Пользовательские пресеты
├── logs\eqplus-debug.log           # Журнал работы и диагностики
└── backups\                        # Резервные копии настроек

%LOCALAPPDATA%\EQPlus\temp\         # Временные рабочие файлы
C:\ProgramData\EQPLUS\              # Общие IPC-данные и бэкапы для Windows Audio APO
```

---

## 📄 Лицензия

Проект распространяется под лицензией **MIT** — подробности в файле [LICENSE](LICENSE) (или в разделе **Настройки → Система → О программе**).
