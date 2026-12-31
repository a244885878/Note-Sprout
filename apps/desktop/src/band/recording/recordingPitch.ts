import { destination, mediaSource, releaseMedia } from '../../../electron/renderer/media/route'
import type createStretch from 'signalsmith-stretch'

// 一个媒体元素只能创建一次音源节点。复用到切歌，原调直接输出，移调才加载处理器。
const routes = new WeakMap<HTMLAudioElement, ReturnType<typeof createRoute>>()
function createRoute(player: HTMLAudioElement, context: AudioContext) {
  const source =
    import.meta.env.MODE === 'desktop'
      ? mediaSource(player, context)
      : context.createMediaElementSource(player)
  let node: Awaited<ReturnType<typeof createStretch>> | undefined
  let steps = 0
  let latency = 0
  let released = false
  let failed = false
  function fail() {
    if (released || failed) return
    failed = true
    node?.disconnect()
    player.dispatchEvent(new Event('pitcherror'))
  }
  function connect() {
    source.disconnect()
    node?.disconnect()
    if (!steps)
      source.connect(
        import.meta.env.MODE === 'desktop' ? destination(player, context) : context.destination,
      )
    else if (node && !failed) {
      void node.schedule({ active: true, semitones: steps })
      source
        .connect(node)
        .connect(
          import.meta.env.MODE === 'desktop' ? destination(player, context) : context.destination,
        )
    }
  }
  void import('signalsmith-stretch')
    .then(async ({ default: stretch }) => {
      if (released) return
      const worklet = await stretch(context)
      await worklet.configure({ blockMs: 50, intervalMs: 12.5 })
      latency = await worklet.latency()
      if (released || failed) return worklet.disconnect()
      node = worklet
      node.onprocessorerror = fail
      connect()
    })
    .catch(fail)
  const timeout = setTimeout(() => {
    if (!node) fail()
  }, 8000)
  return {
    setPitch(value: number) {
      if (steps === value) return
      steps = value
      connect()
    },
    delay: () => (steps ? latency : 0),
    preparing: () => !!steps && !node && !failed && !released,
    dispose() {
      clearTimeout(timeout)
      released = true
      source.disconnect()
      node?.disconnect()
    },
  }
}

export function setRecordingPitch(player: HTMLAudioElement, context: AudioContext, steps: number) {
  let route = routes.get(player)
  if (steps && !route) {
    route = createRoute(player, context)
    routes.set(player, route)
  }
  route?.setPitch(steps)
  return route
}

// 桌面调度在起播时扣除处理器本身已经引入的延迟。
export function pitchDelay(player: HTMLAudioElement) {
  return routes.get(player)?.delay() ?? 0
}
export function releaseRecording(player: HTMLAudioElement) {
  routes.get(player)?.dispose()
  routes.delete(player)
  if (import.meta.env.MODE === 'desktop') releaseMedia(player)
}
