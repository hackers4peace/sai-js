import type { Journey } from '../app/lib/journey.ts'
import { shareProject } from './share-project.ts'

export const JOURNEYS: Record<string, Journey> = {
  [shareProject.id]: shareProject,
}

export function journey(id: string): Journey {
  const found = JOURNEYS[id]
  if (!found) {
    throw new Error(`unknown journey "${id}" (known: ${Object.keys(JOURNEYS).join(', ')})`)
  }
  return found
}
