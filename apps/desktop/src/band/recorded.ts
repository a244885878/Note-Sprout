// 同一播放器可从跟练切回示范。定位完成时只执行尚未被下一次落键撤销的暂停。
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
    failed = false,
    practicing = false
  function cancel() {
    // WebKit 在跟练极短按键时可能还没完成第一次跳转。此时同步暂停
    // 会卡住播放器，等 seeked 再暂停。正常抬手和连续播放仍立即响应。
    if (practicing && player.seeking && !player.paused) {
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
    practicing = until !== undefined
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
