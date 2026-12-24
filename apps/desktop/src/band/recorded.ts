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
    starting = false,
    practicing = false
  function cancel() {
    // WebKit 在极短按键或刚按播放就停止时，可能还没完成首次跳转。
    // 此时同步暂停会卡住播放器。定位完成后再停，正常播放仍立即响应。
    if (player.seeking && !player.paused && (practicing || starting || pendingPause.has(player))) {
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
    // play() 的 Promise 可能早于 seeked 完成，以媒体元素实际定位为准。
    if (!player.seeking) starting = player.paused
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
