import { readFileSync } from 'node:fs'
import { expect, vi } from 'vitest'
import { prepareGrand } from '../../../src/piano/sound/grand'

export function samples() {
  return new Uint8Array(readFileSync(new URL('../../../src/assets/Grand.bin', import.meta.url)))
}

export async function loadSamples() {
  const loader = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(samples()))
  try {
    expect(await prepareGrand()).toBe(true)
  } finally {
    loader.mockRestore()
  }
}
