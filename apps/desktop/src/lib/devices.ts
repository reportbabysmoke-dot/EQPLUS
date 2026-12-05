export type DeviceKind = 'speakers' | 'headphones' | 'display' | 'bluetooth'

export type OutputDevice = {
  id: string
  name: string
  driver: string
  format: string
  kind: DeviceKind
}

export const OUTPUT_DEVICES: OutputDevice[] = [
  { id: 'scarlett', name: 'Headphones', driver: 'Focusrite Scarlett 2i2 USB', format: '48 kHz · 24-bit', kind: 'headphones' },
  { id: 'realtek', name: 'Speakers', driver: 'Realtek High Definition Audio', format: '48 kHz · 24-bit', kind: 'speakers' },
  { id: 'dell', name: 'DELL U2723QE', driver: 'NVIDIA High Definition Audio', format: '48 kHz · 16-bit', kind: 'display' },
  { id: 'xm5', name: 'WH-1000XM5', driver: 'Bluetooth A2DP · LDAC', format: '44.1 kHz · 16-bit', kind: 'bluetooth' },
]

export const INPUT_DEVICES = [
  { id: 'scarlett-in', name: 'Scarlett 2i2 — Input 1', format: '48 kHz · 24-bit' },
  { id: 'webcam', name: 'Brio 4K Webcam Microphone', format: '48 kHz · 16-bit' },
  { id: 'array', name: 'Realtek Microphone Array', format: '44.1 kHz · 16-bit' },
]
