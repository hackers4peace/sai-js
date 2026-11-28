import type { MultiPermissionMap, PermissionReaderInput } from '@solid/community-server'
import { IdentifierMap, PermissionReader } from '@solid/community-server'
import { PERMISSIONS } from '@solidlab/policy-engine'
import { getLoggerFor } from 'global-logger-factory'

import type { SaiPermissionsEngine } from './SaiPermissionsEngine.js'

export class PublicPermissionReader extends PermissionReader {
  protected readonly logger = getLoggerFor(this)

  public constructor(private readonly engine: SaiPermissionsEngine) {
    super()
  }

  public async canHandle(): Promise<void> {}

  public async handle(input: PermissionReaderInput): Promise<MultiPermissionMap> {
    const result: MultiPermissionMap = new IdentifierMap()
    for (const identifier of input.requestedModes.distinctKeys()) {
      const permissions = await this.engine.getPublicPermissions(identifier.path)
      if (permissions[PERMISSIONS.Read] === true) {
        result.set(identifier, { [PERMISSIONS.Read]: true })
      }
    }
    return result
  }
}
