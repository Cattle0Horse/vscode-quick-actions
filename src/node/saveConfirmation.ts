export const DEFAULT_SAVE_CONFIRMATION_WINDOW_MS = 3000

export interface SaveConfirmationKey {
  command: string
  uri: string
  version: number
}

interface PendingConfirmation extends SaveConfirmationKey {
  at: number
  windowMs: number
}

export function resolveSaveConfirmationWindowMs(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_SAVE_CONFIRMATION_WINDOW_MS
  if (value <= 0) return 0
  return Math.max(1, Math.round(value))
}

export function formatSaveConfirmationWindow(windowMs: number): string {
  if (windowMs >= 1000 && windowMs % 100 === 0) {
    return `${Number((windowMs / 1000).toFixed(1))} 秒`
  }
  return `${windowMs} 毫秒`
}

// Tracks a single pending double-invocation save confirmation with lazy timestamp expiry (no background timers).
export class SaveConfirmationGate {
  private pending: PendingConfirmation | undefined

  public constructor(
    private readonly defaultWindowMs = DEFAULT_SAVE_CONFIRMATION_WINDOW_MS,
    private readonly now: () => number = Date.now
  ) {}

  public confirmOrArm(key: SaveConfirmationKey, windowMs = this.defaultWindowMs): boolean {
    if (windowMs <= 0) {
      this.pending = undefined
      return false
    }

    const timestamp = this.now()
    const current = this.pending
    const effectiveWindowMs = current ? Math.min(current.windowMs, windowMs) : windowMs
    if (
      current &&
      current.command === key.command &&
      current.uri === key.uri &&
      current.version === key.version &&
      timestamp >= current.at &&
      timestamp - current.at <= effectiveWindowMs
    ) {
      this.pending = undefined
      return true
    }

    this.pending = { ...key, at: timestamp, windowMs }
    return false
  }

  public clear(): void {
    this.pending = undefined
  }
}
