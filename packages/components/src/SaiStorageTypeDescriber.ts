import { SAI_CONTEXT_URI } from '@janeirodigital/interop-utils'
import type { LwsStorageDescriberInput } from '@solid/community-server'
import { LwsStorageDescriber } from '@solid/community-server'

export class SaiStorageTypeDescriber extends LwsStorageDescriber {
  public constructor(private readonly storageType: string) {
    super()
  }

  public async handle({ description }: LwsStorageDescriberInput): Promise<void> {
    const current = Array.isArray(description.type)
      ? description.type
      : description.type
        ? [description.type]
        : []
    if (!current.includes(this.storageType)) {
      description.type = [...current, this.storageType]
    }

    const contexts = Array.isArray(description['@context'])
      ? description['@context']
      : description['@context']
        ? [description['@context']]
        : []
    if (!contexts.includes(SAI_CONTEXT_URI)) {
      description['@context'] = [...contexts, SAI_CONTEXT_URI]
    }
  }
}
