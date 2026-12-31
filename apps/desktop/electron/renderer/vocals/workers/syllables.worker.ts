import { analyzeSyllables } from './syllableCore'
import type { SyllableTask } from './syllables'

self.onmessage = async ({ data }: MessageEvent<SyllableTask>) => {
  try {
    self.postMessage(await analyzeSyllables(data))
  } catch {
    self.postMessage(null)
  }
}
