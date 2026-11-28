import type { Readable } from 'node:stream'

import { BasicRepresentation } from '@solid/community-server'
import type {
  DataAccessor,
  Guarded,
  RepresentationConverter,
  ResourceIdentifier,
} from '@solid/community-server'
import { CONTENT_TYPE, INTERNAL_QUADS, RepresentationMetadata } from '@solid/community-server'
export class HybridDataAccessor implements DataAccessor {
  public constructor(
    private binaryAccessor: DataAccessor,
    private sparqlAccessor: DataAccessor,
    private converter: RepresentationConverter
  ) {}

  public async canHandle(): Promise<void> {}

  public async getData(identifier: ResourceIdentifier): Promise<Guarded<Readable>> {
    const metadata = await this.getMetadata(identifier)
    if (metadata.contentType === INTERNAL_QUADS) {
      return this.sparqlAccessor.getData(identifier)
    }
    return this.binaryAccessor.getData(identifier)
  }
  public async getMetadata(identifier: ResourceIdentifier): Promise<RepresentationMetadata> {
    return this.sparqlAccessor.getMetadata(identifier)
  }
  public getChildren(
    identifier: ResourceIdentifier
  ): AsyncIterableIterator<RepresentationMetadata> {
    return this.sparqlAccessor.getChildren(identifier)
  }
  public async writeDocument(
    identifier: ResourceIdentifier,
    data: Guarded<Readable>,
    metadata: RepresentationMetadata
  ): Promise<void> {
    if (metadata.contentType === INTERNAL_QUADS) {
      await this.sparqlAccessor.writeDocument(identifier, data, metadata)
      return
    }
    try {
      const converted = await this.converter.handle({
        representation: new BasicRepresentation(data, metadata),
        identifier,
        preferences: { type: { [INTERNAL_QUADS]: 1 } },
      })
      if (converted.metadata.contentType === INTERNAL_QUADS) {
        await this.sparqlAccessor.writeDocument(identifier, converted.data, converted.metadata)
        return
      }
      throw new Error('Conversion did not result in internal/quads')
    } catch {
      const fileMetadata = new RepresentationMetadata({ [CONTENT_TYPE]: metadata.contentType })
      await this.binaryAccessor.writeDocument(identifier, data, fileMetadata)
      await this.sparqlAccessor.writeMetadata(identifier, metadata)
    }
  }
  public async writeContainer(
    identifier: ResourceIdentifier,
    metadata: RepresentationMetadata
  ): Promise<void> {
    await this.sparqlAccessor.writeContainer(identifier, metadata)
  }
  public async writeMetadata(
    identifier: ResourceIdentifier,
    metadata: RepresentationMetadata
  ): Promise<void> {
    if (metadata.contentType === INTERNAL_QUADS) {
      const originalMetadata = await this.getMetadata(identifier).catch(() => undefined)
      if (originalMetadata?.contentType) {
        metadata.contentType = originalMetadata.contentType
      }
    }
    await this.sparqlAccessor.writeMetadata(identifier, metadata)
  }
  public async deleteResource(identifier: ResourceIdentifier): Promise<void> {
    await this.binaryAccessor.deleteResource(identifier).catch(() => undefined)
    await this.sparqlAccessor.deleteResource(identifier).catch(() => undefined)
  }
}
