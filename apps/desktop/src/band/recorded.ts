import { setRecordingPitch } from './recordingPitch'
import { recordedPcm, type BackingInput } from './recordingPcm'

// 三种模式共用播放器。定位完成时只执行尚未被下一次播放撤销的暂停。
const pendingPause = new WeakSet<HTMLAudioElement>()
const mutedForSeek = new WeakSet<HTMLAudioElement>()
function restoreVolume(player: HTMLAudioElement) {
  if (mutedForSeek.delete(player)) player.muted = false
}
function pauseAfterSeek(this: HTMLAudioElement) {
  if (this.seeking) return
  this.removeEventListener('seeked', pauseAfterSeek)
  if (pendingPause.delete(this)) {
    this.pause()
    restoreVolume(this)
  }
}

// 与曲谱共用原速时间轴。变速保调、手动移调及其他格式仍通过媒体元素播放。
export function recordedBand(
  player: HTMLAudioElement,
  eighth: number,
  context?: AudioContext,
  input?: BackingInput,
) {
  const direct = context && input && recordedPcm(context, input)
  let pitch = 0
  let route: ReturnType<typeof setRecordingPitch>
  let first = 0,
    waiting = false,
    failed = false,
    driftSince: number | undefined
  function cancel() {
    direct?.cancel()
    driftSince = undefined
    // WebKit 在定位时同步 pause 可能卡住整个页面。播放中重新校准
    // 时间轴也会触发定位，不能只保护首次播放和跟练中的短音。
    if (player.seeking && !player.paused) {
      // 等待定位结束期间可能已经切回原速。先让旧媒体静音，防止双路叠播。
      if (!player.muted) {
        mutedForSeek.add(player)
        player.muted = true
      }
      pendingPause.add(player)
      player.addEventListener('seeked', pauseAfterSeek)
      return
    }
    pendingPause.delete(player)
    player.pause()
    restoreVolume(player)
  }
  function reset(start = 0) {
    first = start
    cancel()
  }
  function setSpeed(rate: number) {
    if (Math.abs(rate - 1) >= 1e-6) direct?.cancel()
    if (Math.abs(player.playbackRate - rate) < 1e-6) return
    driftSince = undefined
    player.playbackRate = rate
  }
  function schedule(now: number, slot: number, seconds: number, until?: number) {
    const rate = eighth / seconds
    if (slot < first) return
    if (direct && !pitch && Math.abs(rate - 1) < 1e-6) {
      if (!player.paused && !pendingPause.has(player)) cancel()
      direct.schedule(now, slot * eighth)
      return
    }
    // 变调处理器存在固定延时。按速度换算到原曲时间，首拍仍从选点完整播放。
    const at = slot * eighth + (player.paused ? 0 : (route?.delay() ?? 0) * rate)
    if (failed || at >= player.duration) return
    const resumed = pendingPause.delete(player)
    setSpeed(rate)
    // 逐音跟练的短音快结束时，再次跳转可能还未完成就要停声。
    // 首次落键对准起点，已停在原位时无需再触发 seek。
    const ending = until !== undefined && (until - slot) * seconds <= 0.1
    // 快放时，同样的设备延迟对应更长的原曲时间。忽略个别帧的抖动，
    // 避免反复清空保调缓冲。大幅错位仍在这一帧纠正。
    const gap = Math.abs(player.currentTime - at)
    const drift = gap / Math.max(1, rate)
    if (player.paused || player.seeking || ending || drift <= 0.08) driftSince = undefined
    else driftSince ??= now
    const slipped = driftSince !== undefined && (drift >= 0.16 || now - driftSince >= 0.06)
    const starting = player.paused && gap > 0.0001
    if (resumed || (!player.seeking && (starting || slipped))) {
      player.currentTime = at
      if (resumed) restoreVolume(player)
      driftSince = undefined
    }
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
    setSpeed,
    setPitch(steps: number) {
      pitch = steps
      if (pitch) direct?.cancel()
      if (context) route = setRecordingPitch(player, context, steps)
    },
    preparing: () => !!route?.preparing(),
    // 录音启播要填充媒体管线。变速保调还需等待处理和读入一小段原速采样。
    startDelay: (rate: number) => (rate === 1 ? 0.03 : 0.05 + 0.01 / rate) + (route?.delay() ?? 0),
    switchBand(enabled: boolean) {
      if (!enabled) reset()
    },
  }
}
