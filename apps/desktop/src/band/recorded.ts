// 与曲谱共用原速时间轴。媒体元素负责变速保调，不将整段伴奏再次解码到内存。
export function recordedBand(player: HTMLAudioElement, eighth: number) {
  let first = 0,
    waiting = false,
    failed = false
  function cancel() {
    player.pause()
  }
  function reset(start = 0) {
    first = start
    cancel()
  }
  function schedule(_now: number, slot: number, seconds: number) {
    const at = slot * eighth
    if (slot < first || failed || at >= player.duration) return
    const rate = eighth / seconds
    if (player.playbackRate !== rate) player.playbackRate = rate
    if (!player.seeking && (player.paused || Math.abs(player.currentTime - at) > 0.14))
      player.currentTime = at
    if (player.paused && !waiting) {
      waiting = true
      void player
        .play()
        .catch((reason: unknown) => {
          if (!(reason instanceof DOMException && reason.name === 'AbortError')) {
            failed = true
            player.dispatchEvent(new Event('error'))
          }
        })
        .finally(() => {
          waiting = false
        })
    }
  }
  return {
    schedule,
    cancel,
    reset,
    switchBand(enabled: boolean) {
      if (!enabled) reset()
    },
  }
}
