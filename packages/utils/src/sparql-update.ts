import { discoverDescriptionResource } from './discovery.ts'
import { toNQuads } from './jsonld.ts'
import type { WhatwgFetch } from './whatwg-fetch.ts'

export async function insertPatch(doc: Record<string, unknown>, base?: string): Promise<string> {
  return `INSERT DATA { ${await toNQuads(doc, base)} }`
}

export async function deletePatch(doc: Record<string, unknown>, base?: string): Promise<string> {
  return `DELETE DATA { ${await toNQuads(doc, base)} }`
}

export async function applyPatch(
  containerIri: string,
  fetch: WhatwgFetch,
  sparqlUpdate: string,
  descriptionResourceIri?: string
): Promise<void> {
  let resourceIri = descriptionResourceIri
  if (!resourceIri) {
    const discovered = await discoverDescriptionResource(containerIri, fetch)
    if (!discovered) {
      throw new Error(`could not discover description resource of ${containerIri}`)
    }
    resourceIri = discovered
  }
  const response = await fetch(resourceIri, {
    method: 'PATCH',
    body: sparqlUpdate,
    headers: { 'Content-Type': 'application/sparql-update' },
  })
  if (!response.ok) {
    const body = response.text ? await response.text().catch(() => '') : ''
    throw new Error(`failed to patch ${resourceIri}: ${response.status} - ${body}`)
  }
}

export async function addStatement(
  containerIri: string,
  fetch: WhatwgFetch,
  doc: Record<string, unknown>
): Promise<void> {
  await applyPatch(containerIri, fetch, await insertPatch(doc))
}

export async function removeStatement(
  containerIri: string,
  fetch: WhatwgFetch,
  doc: Record<string, unknown>
): Promise<void> {
  await applyPatch(containerIri, fetch, await deletePatch(doc))
}

export async function replaceStatement(
  containerIri: string,
  fetch: WhatwgFetch,
  whichDoc: Record<string, unknown>,
  withDoc: Record<string, unknown>
): Promise<void> {
  const sparqlUpdate = [await deletePatch(whichDoc), await insertPatch(withDoc)].join(';')
  await applyPatch(containerIri, fetch, sparqlUpdate)
}
