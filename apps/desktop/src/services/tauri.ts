import { invoke } from '@tauri-apps/api/core'
import type { OutputDevice } from '../lib/devices'

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

export type BackendEqSettings = {
  enabled: boolean
  bands: number[]
  bass: number
  clarity: number
  treble: number
  outputGainDb: number
  limiterEnabled: boolean
  earProtection?: boolean
  mono: boolean
  balance: number
}

export type BackendInputDevice = {
  id: string
  name: string
  format: string
  isDefault: boolean
}

export type BackendOutputDevice = OutputDevice & {
  isDefault: boolean
  sampleRate: number
  channels: number
}

export type BackendMixerChannel = {
  id: string
  pid: number
  name: string
  iconHint: string
  iconDataUrl?: string | null
  volume: number
  muted: boolean
  peakLeftDb: number
  peakRightDb: number
}

export type VoiceFxMode = 'none' | 'radio' | 'megaphone'
export type MicChannelMode = 'auto' | 'mono' | 'stereo'

export type BackendMicSettings = {
  deviceId: string
  inputGainDb: number
  gateThresholdDb: number
  noiseSuppression: boolean
  echoCancellation: boolean
  listenToDevice: boolean
  compressor: number
  deesser: number
  warmthDb: number
  presenceDb: number
  airDb: number
  hpfHz: number
  voiceFx: VoiceFxMode
  channelMode: MicChannelMode
  pitchSemitones: number
  delayMix: number
  reverbMix: number
}

export type BackendPreferences = {
  startup: boolean
  tray: boolean
  trayMixer?: boolean
  autoSwitchDevice?: boolean
  limiter: boolean
  earProtection?: boolean
  perDevice: boolean
  sampleRate: number
  bufferSize: number
}

export type BackendPersistedState = {
  eq: BackendEqSettings
  presetId: string
  selectedDeviceId: string
  preferences: BackendPreferences
  mic: BackendMicSettings
  devicePresets?: Record<string, string>
  micPro?: boolean
}

export type InitialPayload = {
  state: BackendPersistedState
  outputDevices: BackendOutputDevice[]
  inputDevices: BackendInputDevice[]
  backend: string
}

export type TelemetrySnapshot = {
  leftDb: number
  rightDb: number
  peakLeftDb: number
  peakRightDb: number
  clipping: boolean
  micLeftDb: number
  micRightDb: number
  spectrum: number[]
  latencyMs: number
  cpuPercent: number
  engineMode: string
  apoActive: boolean
  liveAudioActive: boolean
}

export async function getInitialState(): Promise<InitialPayload | null> {
  if (!isTauriRuntime()) return null
  return invoke<InitialPayload>('get_initial_state')
}

export type BackendEqUpdatedPayload = BackendEqSettings & {
  presetId?: string
  source?: string
}

export async function pushEqSettings(
  settings: BackendEqSettings,
  presetId: string,
  source: 'main' | 'tray' = 'main',
): Promise<void> {
  if (!isTauriRuntime()) return
  await invoke('set_eq_settings', { settings, presetId, source })
}

export async function toggleEqEnabled(): Promise<BackendEqSettings | null> {
  if (!isTauriRuntime()) return null
  return invoke<BackendEqSettings>('toggle_eq_enabled')
}

export async function pushOutputDevice(deviceId: string): Promise<void> {
  if (!isTauriRuntime()) return
  await invoke('set_output_device', { deviceId })
}

export async function fetchOutputDevices(): Promise<BackendOutputDevice[]> {
  if (!isTauriRuntime()) return []
  return invoke<BackendOutputDevice[]>('get_output_devices')
}

export async function fetchInputDevices(): Promise<BackendInputDevice[]> {
  if (!isTauriRuntime()) return []
  return invoke<BackendInputDevice[]>('get_input_devices')
}

export async function fetchMixerChannels(): Promise<BackendMixerChannel[]> {
  if (!isTauriRuntime()) return []
  return invoke<BackendMixerChannel[]>('get_mixer_channels')
}

export async function pushMixerChannel(channelId: string, volume: number, muted: boolean): Promise<void> {
  if (!isTauriRuntime()) return
  await invoke('set_mixer_channel', { channelId, volume, muted })
}

export async function fetchTelemetry(): Promise<TelemetrySnapshot | null> {
  if (!isTauriRuntime()) return null
  return invoke<TelemetrySnapshot>('get_telemetry')
}

export async function pushMicSettings(mic: BackendMicSettings): Promise<void> {
  if (!isTauriRuntime()) return
  await invoke('set_mic_settings', { mic })
}

export async function pushPreferences(prefs: BackendPreferences): Promise<void> {
  if (!isTauriRuntime()) return
  await invoke('set_preferences', { prefs })
}

export async function toggleTestSound(): Promise<boolean> {
  if (!isTauriRuntime()) return false
  return invoke<boolean>('toggle_test_sound')
}

export type ApoInstallMode = 'auto' | 'efx' | 'gfx' | 'mfx'

export type NativeApoStatus = {
  dllBundled: boolean
  dllInstalled: boolean
  dllOutdated?: boolean
  attachedToDevice: boolean
  attachedMode: string
  processingLive: boolean
  activeSampleRate: number
  activeChannels: number
  deviceGuid: string
}

export async function fetchApoStatus(): Promise<NativeApoStatus | null> {
  if (!isTauriRuntime()) return null
  return invoke<NativeApoStatus>('get_apo_status')
}

export async function installEqplusApo(mode: ApoInstallMode = 'auto'): Promise<string> {
  if (!isTauriRuntime()) return 'Доступно только в Windows-приложении EQPLUS.'
  return invoke<string>('install_eqplus_apo', { mode })
}

export async function uninstallEqplusApo(): Promise<string> {
  if (!isTauriRuntime()) return 'Доступно только в Windows-приложении EQPLUS.'
  return invoke<string>('uninstall_eqplus_apo')
}

export type AboutInfo = {
  version: string
  commit: string
  osInfo: string
  arch: string
  configDir: string
  apoDataDir: string
  debugLogPath: string
}

export async function fetchAboutInfo(): Promise<AboutInfo | null> {
  if (!isTauriRuntime()) return null
  return invoke<AboutInfo>('get_about_info')
}

export type UpdateInfo = {
  version: string
  date?: string | null
  body?: string | null
}

export type UpdateProgress = {
  downloaded: number
  total?: number | null
}

export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (!isTauriRuntime()) return null
  return invoke<UpdateInfo | null>('check_for_update')
}

export async function installUpdate(): Promise<void> {
  if (!isTauriRuntime()) return
  await invoke('install_update')
}

export async function openPath(target: string): Promise<void> {
  if (!isTauriRuntime()) {
    if (target.startsWith('http')) window.open(target, '_blank', 'noopener,noreferrer')
    return
  }
  await invoke('open_path', { target })
}

export type StorageEntry = {
  id: 'config' | 'logs' | 'apo' | 'cache' | 'temp'
  label: string
  description: string
  path: string
  sizeBytes: number
  exists: boolean
  clearable: boolean
}

export type StorageInfo = {
  entries: StorageEntry[]
  totalBytes: number
}

export async function fetchStorageInfo(): Promise<StorageInfo | null> {
  if (!isTauriRuntime()) return null
  return invoke<StorageInfo>('get_storage_info')
}

export async function clearAppCache(target: 'logs' | 'cache' | 'temp'): Promise<number> {
  if (!isTauriRuntime()) return 0
  return invoke<number>('clear_app_cache', { target })
}

export async function openSettingsWindow(): Promise<void> {
  if (!isTauriRuntime()) return
  await invoke('open_settings_window')
}

export async function showMainWindow(): Promise<void> {
  if (!isTauriRuntime()) return
  await invoke('show_main_window')
}

export async function quitApp(): Promise<void> {
  if (!isTauriRuntime()) return
  await invoke('quit_app')
}

export type MasterVolumeInfo = {
  volume: number
  muted: boolean
}

export async function fetchMasterVolume(): Promise<MasterVolumeInfo | null> {
  if (!isTauriRuntime()) return null
  return invoke<MasterVolumeInfo>('get_master_volume')
}

export async function pushMasterVolume(volume: number, muted: boolean): Promise<void> {
  if (!isTauriRuntime()) return
  await invoke('set_master_volume', { volume, muted })
}

export async function setMicCaptureActive(active: boolean): Promise<void> {
  if (!isTauriRuntime()) return
  await invoke('set_mic_capture_active', { active })
}

export async function detectStreamingSoftware(): Promise<string | null> {
  if (!isTauriRuntime()) return null
  return invoke<string | null>('detect_streaming_software')
}

export async function fetchMicMute(): Promise<boolean> {
  if (!isTauriRuntime()) return false
  return invoke<boolean>('get_mic_mute')
}

export async function pushMicMute(muted: boolean): Promise<void> {
  if (!isTauriRuntime()) return
  await invoke('set_mic_mute', { muted })
}

export async function fetchMicApoStatus(): Promise<NativeApoStatus | null> {
  if (!isTauriRuntime()) return null
  return invoke<NativeApoStatus>('get_mic_apo_status')
}

export async function installEqplusMicApo(): Promise<string> {
  if (!isTauriRuntime()) return 'Только в десктопной версии EQPlus.'
  return invoke<string>('install_eqplus_mic_apo')
}

export async function uninstallEqplusMicApo(): Promise<string> {
  if (!isTauriRuntime()) return 'Только в десктопной версии EQPlus.'
  return invoke<string>('uninstall_eqplus_mic_apo')
}

export async function fetchRunningProcesses(): Promise<string[]> {
  if (!isTauriRuntime()) return []
  return invoke<string[]>('get_running_processes')
}

export type BackendUserPreset = {
  id: string
  name: string
  bands: number[]
  bass: number
  clarity: number
  treble: number
  outputGainDb?: number
}

export async function fetchUserPresetFiles(): Promise<BackendUserPreset[]> {
  if (!isTauriRuntime()) return []
  return invoke<BackendUserPreset[]>('list_user_preset_files')
}

export async function saveUserPresetFile(preset: BackendUserPreset): Promise<string | null> {
  if (!isTauriRuntime()) return null
  return invoke<string>('save_user_preset_file', { preset })
}

export async function deleteUserPresetFile(id: string): Promise<void> {
  if (!isTauriRuntime()) return
  await invoke('delete_user_preset_file', { id })
}

export async function exportPresetToDownloads(filename: string, content: string): Promise<string | null> {
  if (!isTauriRuntime()) return null
  return invoke<string>('export_preset_to_downloads', { filename, content })
}

export type BackendUserMicPreset = {
  id: string
  name: string
  inputGainDb: number
  gateThresholdDb: number
  noiseSuppression: boolean
  echoCancellation: boolean
  compressor: number
  deesser: number
  warmthDb: number
  presenceDb: number
  airDb: number
  hpfHz: number
  voiceFx: VoiceFxMode
  pitchSemitones?: number
  delayMix?: number
  reverbMix?: number
}

export async function fetchMicPresetFiles(): Promise<BackendUserMicPreset[]> {
  if (!isTauriRuntime()) return []
  return invoke<BackendUserMicPreset[]>('list_mic_preset_files')
}

export async function saveMicPresetFile(preset: BackendUserMicPreset): Promise<string | null> {
  if (!isTauriRuntime()) return null
  return invoke<string>('save_mic_preset_file', { preset })
}

export async function deleteMicPresetFile(id: string): Promise<void> {
  if (!isTauriRuntime()) return
  await invoke('delete_mic_preset_file', { id })
}

export type MicVoiceTestStatus = {
  state: 'idle' | 'recording' | 'playing'
  hasRecording: boolean
  progress: number
  durationSec: number
  error?: string | null
}

export async function startMicVoiceTest(): Promise<void> {
  if (!isTauriRuntime()) return
  await invoke('start_mic_voice_test')
}

export async function stopMicVoiceTest(): Promise<void> {
  if (!isTauriRuntime()) return
  await invoke('stop_mic_voice_test')
}

export async function playMicVoiceTest(): Promise<void> {
  if (!isTauriRuntime()) return
  await invoke('play_mic_voice_test')
}

export async function fetchMicVoiceTestStatus(): Promise<MicVoiceTestStatus | null> {
  if (!isTauriRuntime()) return null
  return invoke<MicVoiceTestStatus>('get_mic_voice_test_status')
}

export type SoundboardPad = {
  id: string
  name: string
  filePath: string
  volume: number
  hotkey: string
  durationMs: number
  builtin: boolean
}

export type SoundboardState = {
  masterVolume: number
  playLocally: boolean
  stopHotkey: string
  proUnlocked: boolean
  pads: SoundboardPad[]
}

export async function fetchSoundboardState(): Promise<SoundboardState | null> {
  if (!isTauriRuntime()) return null
  return invoke<SoundboardState>('get_soundboard_state')
}

export async function saveSoundboardState(next: SoundboardState): Promise<SoundboardState | null> {
  if (!isTauriRuntime()) return next
  return invoke<SoundboardState>('save_soundboard_state', { next })
}

export async function pickAndAddSoundboardPads(): Promise<SoundboardState | null> {
  if (!isTauriRuntime()) return null
  return invoke<SoundboardState>('pick_and_add_soundboard_pads')
}

export async function deleteSoundboardPad(padId: string): Promise<SoundboardState | null> {
  if (!isTauriRuntime()) return null
  return invoke<SoundboardState>('delete_soundboard_pad', { padId })
}

export async function playSoundboardPad(padId: string): Promise<number> {
  if (!isTauriRuntime()) return 800
  return invoke<number>('play_soundboard_pad', { padId })
}

export async function stopSoundboard(): Promise<void> {
  if (!isTauriRuntime()) return
  await invoke('stop_soundboard')
}

export async function pushMicPro(enabled: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return enabled
  return invoke<boolean>('set_mic_pro', { enabled })
}

export async function fetchDeviceBattery(deviceName: string, deviceDriver: string): Promise<number | null> {
  if (!isTauriRuntime()) return null
  try {
    const val = await invoke<number | null>('get_device_battery', { deviceName, deviceDriver })
    return typeof val === 'number' && val >= 0 && val <= 100 ? val : null
  } catch {
    return null
  }
}
