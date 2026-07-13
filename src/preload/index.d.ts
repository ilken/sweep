import type { SweepApi } from '../common/types'

declare global {
  interface Window {
    sweep: SweepApi
  }
}

export {}
