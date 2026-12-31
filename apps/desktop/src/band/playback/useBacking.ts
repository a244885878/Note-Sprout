import { setMonitor } from '../../../electron/renderer/media/route'
import { needsVoiceReview, restoreScore, type Recovered } from '../../transcribe/pipeline/restore'
import { useEffect, useMemo, useState } from 'react'
import type { Song } from '../../library/catalog/catalog'
import { originalFile } from '../../collection/store/cache'
import { prepareGrand, usesGrand } from '../../piano/sound/grand'
import { readBacking } from '../recording/recordingPcm'
import { releaseRecording } from '../recording/recordingPitch'

function volumeOf(audio: HTMLAudioElement, volume: number) {
  if (import.meta.env.MODE === 'desktop' && setMonitor(audio, volume / 100)) return
  audio.volume = volume / 100
}
export function useBacking(song: Song, volume: number) {
  const id = song.backing ? song.localId : undefined
  // 切离又切回同一首时，不能复用已释放 URL 的旧播放器。
  const selection = useMemo(() => ({ song }), [song])
  const standalone = !song.backing && !song.solo.instrumental && usesGrand(song.solo.demo)
  const [pitchError, setPitchError] = useState<HTMLAudioElement>()
  const [state, setState] = useState<{
    selection: typeof selection
    audio?: HTMLAudioElement
    samples?: DataView
    error?: boolean
    restored?: Recovered
  }>()
  useEffect(() => {
    const abort = new AbortController()
    if (standalone) {
      // 转谱工具导出的 JSON 可以只有人声表情。首次启播前决定音源，
      // 避免前半句用备用钢琴，采样下载完成后又在同一乐句里换琴。
      void prepareGrand(abort.signal)
        .catch(() => false)
        .then(() => {
          if (!abort.signal.aborted) setState({ selection })
        })
      return () => abort.abort()
    }
    if (!id) return
    let active = true,
      url = ''
    const player = new Audio()
    player.addEventListener('pitcherror', () => setPitchError(player))
    // 命中本地缓存时通常很快就绪，避免加载图标和准备提示一闪而过。
    const preparing = window.setTimeout(() => {
      if (active) setState({ selection })
    }, 180)
    let restored: Recovered | undefined
    let samples: DataView | undefined
    const failed = () => {
      window.clearTimeout(preparing)
      // 播放器故障不应回退已经还原的曲谱，否则当前音符索引可能失效。
      if (active) setState({ selection, error: true, restored })
    }
    player.onerror = failed
    player.oncanplay = () => {
      window.clearTimeout(preparing)
      if (active) setState({ selection, audio: player, restored, samples })
    }
    void originalFile('backing:' + id)
      .then(async (blob) => {
        if (!active) return
        if (!blob) return failed()
        if (needsVoiceReview(song)) {
          // 旧库若未保留原音频，继续使用原谱，不写回或覆盖曲库。
          restored = await restoreScore(song, blob, abort.signal).catch(() => undefined)
          if (!active) return
        }
        const lead = restored?.solo ?? song.solo
        // 能直接读的伴奏共用演奏时钟和峰值保护，只有分轨人声需要额外的钢琴采样。
        const [pcm] = await Promise.all([
          readBacking(blob).catch(() => undefined),
          !lead.instrumental && usesGrand(lead.demo) && prepareGrand(abort.signal),
        ])
        if (!active) return
        samples = pcm
        url = URL.createObjectURL(blob)
        player.src = url
      })
      .catch(failed)
    return () => {
      active = false
      window.clearTimeout(preparing)
      abort.abort()
      if (samples) setState((old) => (old?.selection === selection ? undefined : old))
      samples = undefined
      player.oncanplay = null
      player.onerror = null
      player.pause()
      releaseRecording(player)
      player.removeAttribute('src')
      player.load()
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, song, selection, standalone])
  useEffect(() => {
    if (state?.audio) volumeOf(state.audio, volume)
  }, [state, volume])
  const current = state?.selection === selection ? state : undefined
  return {
    ...current,
    waitingForSamples: standalone && !current,
    reviewFallback:
      !!current?.audio &&
      needsVoiceReview(song) &&
      (!current.restored || !!current.restored.fallback),
    pitchError: !!current?.audio && current.audio === pitchError,
    preparing: standalone ? !current : !!current && !current.audio && !current.error,
  }
}
