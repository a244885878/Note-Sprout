import { useEffect, useState } from 'react'
import type { Song } from '../library/catalog'
import { originalFile } from '../collection/cache'

function volumeOf(audio: HTMLAudioElement, volume: number) {
  audio.volume = volume / 100
}
export function useBacking(song: Song, volume: number) {
  const id = song.backing ? song.localId : undefined
  const [state, setState] = useState<{ id: string; audio?: HTMLAudioElement; error?: boolean }>()
  useEffect(() => {
    if (!id) return
    let active = true,
      url = ''
    const player = new Audio()
    const failed = () => {
      if (active) setState({ id, error: true })
    }
    player.onerror = failed
    player.oncanplay = () => {
      if (active) setState({ id, audio: player })
    }
    void originalFile('backing:' + id)
      .then((blob) => {
        if (!active) return
        if (!blob) return failed()
        url = URL.createObjectURL(blob)
        player.src = url
      })
      .catch(failed)
    return () => {
      active = false
      player.pause()
      player.removeAttribute('src')
      player.load()
      if (url) URL.revokeObjectURL(url)
    }
  }, [id])
  useEffect(() => {
    if (state?.audio) volumeOf(state.audio, volume)
  }, [state, volume])
  return state?.id === id && state ? state : { audio: undefined, error: false }
}
