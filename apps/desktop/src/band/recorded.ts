// 三种模式共用播放器。定位完成时只执行尚未被下一次播放撤销的暂停。
const pendingPause = new WeakSet<HTMLAudioElement>()
function pauseAfterSeek(this: HTMLAudioElement) {
  if (this.seeking) return
  this.removeEventListener('seeked', pauseAfterSeek)
  if (pendingPause.delete(this)) this.pause()
}

// 与曲谱共用原速时间轴。媒体元素负责变速保调，不将整段伴奏再次解码到内存。
export function recordedBand(player: HTMLAudioElement, eighth: number) {
  let first = 0,
    waiting = false,
    failed = false
  function cancel() {
    // WebKit 在定位时同步 pause 可能卡住整个页面。播放中重新校准
    // 时间轴也会触发定位，不能只保护首次播放和跟练中的短音。
    if (player.seeking && !player.paused) {
      pendingPause.add(player)
      player.addEventListener('seeked', pauseAfterSeek)
      return
    }
    pendingPause.delete(player)
    player.pause()
  }
  function reset(start = 0) {
    first = start
    cancel()
  }
  function schedule(_now: number, slot: number, seconds: number, until?: number) {
    const at = slot * eighth
    if (slot < first || failed || at >= player.duration) return
    const resumed = pendingPause.delete(player)
    const rate = eighth / seconds
    if (player.playbackRate !== rate) player.playbackRate = rate
    // 逐音跟练的短音快结束时，再次跳转可能还未完成就要停声。
    // 首次落键总要定位。示范与正式演奏没有 until，仍按原时间轴校准。
    const ending = until !== undefined && (until - slot) * seconds <= 0.1
    if (
      resumed ||
      (!player.seeking && (player.paused || (!ending && Math.abs(player.currentTime - at) > 0.08)))
    )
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
