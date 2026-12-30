export const SAVE_CONFIRMATION_WINDOW_MS = 3000

export interface SaveConfirmationKey {
  command: string
  uri: string
  version: number
}

interface PendingConfirmation extends SaveConfirmationKey {
  at: number
}

// Tracks a single pending double-invocation save confirmation with lazy timestamp expiry (no background timers).
export class SaveConfirmationGate {
  private pending: PendingConfirmation | undefined

  public constructor(
    private readonly windowMs = SAVE_CONFIRMATION_WINDOW_MS,
    private readonly now: () => number = Date.now
  ) {}

  public confirmOrArm(key: SaveConfirmationKey): boolean {
    const timestamp = this.now()
    const current = this.pending
    if (current && current.command === key.command && current.uri === key.uri && current.version === key.version && timestamp >= current.at && timestamp - current.at <= this.windowMs) {
      this.pending = undefined
      return true
    }

    this.pending = { ...key, at: timestamp }
    return false
  }

  public clear(): void {
    this.pending = undefined
  }
}
