export type RevocationErrorCode =
  | 'unknown'
  | 'wrong-data-owner'
  | 'unauthorized'
  | 'not-delegable'
  | 'mixed-owner'

export class RevocationError extends Error {
  readonly code: RevocationErrorCode
  readonly grants: Array<string>

  constructor(code: RevocationErrorCode, grants: ReadonlyArray<string>, message: string) {
    super(message)
    this.name = 'RevocationError'
    this.code = code
    this.grants = [...grants]
  }
}

export function isRevocationError(value: unknown): value is RevocationError {
  return value instanceof RevocationError
}
