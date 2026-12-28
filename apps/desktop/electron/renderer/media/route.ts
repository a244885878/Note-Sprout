import type { Studio } from '../../host/bridge'
import { listen } from './tap'

// 原速原调的标准 PCM 在原生设备内录制。其他伴奏只从应用自身的媒体节点分出一路，
// 在移调之后、监听音量之前采集，和外部音频设备、系统声音无关。
type Route = {
  latency: number
  source: MediaElementAudioSourceNode
  input: GainNode
  monitor: GainNode
  gate: GainNode
  delay: DelayNode
  dispose: () => void
}
const routes = new WeakMap<HTMLAudioElement, Route>()
export function prepareMedia(player: HTMLAudioElement, context: AudioContext, api: Studio) {
  if (routes.has(player)) return
  const source = context.createMediaElementSource(player)
  const input = context.createGain()
  const monitor = context.createGain()
  monitor.gain.value = player.volume
  player.volume = 1
  const delay = context.createDelay(0.2)
  const gate = context.createGain()
  source.connect(input).connect(delay).connect(gate).connect(monitor).connect(context.destination)
  const detach = listen(context, gate, api)
  routes.set(player, {
    latency: context.baseLatency,
    source,
    input,
    monitor,
    delay,
    gate,
    dispose() {
      detach()
      source.disconnect()
      input.disconnect()
      delay.disconnect()
      gate.disconnect()
      monitor.disconnect()
    },
  })
}

// 媒体可能在示范预滚期间就开始输出，不能让它抢在原生首键前。
// 只在起播时调整一次，持续播放中不拉伸时间，也不会跳过伴奏原本的前奏。
export function alignMedia(player: HTMLAudioElement, seconds: number, level = 1) {
  const route = routes.get(player)
  if (!route) return
  const { delay, gate } = route
  const now = delay.context.currentTime
  const wait = Math.max(0, Math.min(0.15, seconds - route.latency))
  delay.delayTime.setValueAtTime(wait, now)
  gate.gain.cancelScheduledValues(now)
  gate.gain.setValueAtTime(0, now)
  gate.gain.setValueAtTime(level, now + wait)
}
export function stopMedia(player: HTMLAudioElement) {
  const gate = routes.get(player)?.gate
  if (!gate) return
  const now = gate.context.currentTime
  gate.gain.cancelAndHoldAtTime(now)
  gate.gain.linearRampToValueAtTime(0, now + 0.005)
}

export function mediaSource(player: HTMLAudioElement, context: AudioContext) {
  const route = routes.get(player)
  if (!route) return context.createMediaElementSource(player)
  route.source.disconnect()
  return route.source
}
export function destination(player: HTMLAudioElement, context: AudioContext) {
  return routes.get(player)?.input ?? context.destination
}
export function releaseMedia(player: HTMLAudioElement) {
  routes.get(player)?.dispose()
  routes.delete(player)
}
export function setMonitor(player: HTMLAudioElement, gain: number) {
  const route = routes.get(player)
  if (!route) return false
  route.monitor.gain.setTargetAtTime(gain, route.monitor.context.currentTime, 0.005)
  return true
}
