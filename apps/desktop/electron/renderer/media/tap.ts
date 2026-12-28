import type { Studio } from '../../host/bridge'

// 工作线程只复制本应用的输入，输出端保持静音。传递固定长度的小块，停止时交出末块。
const processor = `
class FrameTap extends AudioWorkletProcessor {
  constructor() {
    super()
    this.offset=0
    this.data=new Float32Array(4096)
    this.open=true
    this.port.onmessage=()=>{
      this.flush()
      this.open=false
      this.port.postMessage(null)
    }
  }
  flush(){
    if(this.active){
      const samples=this.data.slice(0,this.offset)
      this.port.postMessage({frame:this.first,samples},[samples.buffer])
    }
    this.active=false
    this.offset=0
  }
  process(inputs,outputs){
    if(!this.open)return false
    const left=inputs[0][0], right=inputs[0][1]||left
    if(!left){
      this.flush()
      return true
    }
    for(let i=0;i<left.length;i++){
      if(!this.offset)this.first=currentFrame+i
      const l=left[i], r=right[i]
      this.data[this.offset++]=l
      this.data[this.offset++]=r
      if(l||r)this.active=true
      if(this.offset===this.data.length)this.flush()
    }
    return true
  }
}
registerProcessor('sprout-frames',FrameTap)
`
const modules = new WeakMap<AudioContext, Promise<void>>()
export function install(context: AudioContext) {
  let ready = modules.get(context)
  if (ready) return ready
  const url = URL.createObjectURL(new Blob([processor], { type: 'text/javascript' }))
  ready = context.audioWorklet
    .addModule(url)
    .catch((error) => {
      modules.delete(context)
      throw error
    })
    .finally(() => URL.revokeObjectURL(url))
  modules.set(context, ready)
  return ready
}
type Input = { start: () => void; stop: () => Promise<void> }
const inputs = new Set<Input>()
let armed = false

export type Trial = { receive: (at: number, data: Float32Array) => void; lost: () => void }
export function listen(
  context: AudioContext,
  source: AudioNode,
  api: Studio,
  voice = false,
  trial?: Trial,
) {
  let current: AudioWorkletNode | undefined
  let revision = 0
  const endpoint: Input = {
    start() {
      const id = ++revision
      void install(context)
        .then(() => {
          if (id !== revision || (!armed && !trial)) return
          const node = new AudioWorkletNode(context, 'sprout-frames', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [1],
          })
          current = node
          let anchor: number | undefined
          let last = -1
          node.onprocessorerror = () =>
            trial ? trial.lost() : voice ? api.takes.lostInput() : api.takes.media(null)
          node.port.onmessage = ({ data }) => {
            if (!data) return
            // 先把处理器的帧时钟映射到原生时钟，连续信号按实际帧数推进，
            // 不用每个 IPC 消息的到达时间决定起音。
            const { frame, samples } = data as { frame: number; samples: Float32Array }
            if (anchor === undefined || frame - last > 4800)
              anchor = Math.round((api.time() - context.currentTime) * 48000)
            last = frame + samples.length / 2
            if (trial) trial.receive(anchor + frame, samples)
            else api.takes.media({ at: anchor + frame, samples, voice })
          }
          source.connect(node)
          node.connect(context.destination)
        })
        .catch(() => {
          if (id === revision) {
            if (trial) trial.lost()
            else if (voice) api.takes.lostInput()
            else api.takes.media(null)
          }
        })
    },
    async stop() {
      revision++
      const node = current
      current = undefined
      if (!node) return
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 140)
        node.port.addEventListener('message', ({ data }) => {
          if (data === null) {
            clearTimeout(timer)
            resolve()
          }
        })
        node.port.postMessage('stop')
      })
      node.port.close()
      try {
        source.disconnect(node)
      } catch {
        /* 切歌时音源可能已经释放 */
      }
      node.disconnect()
    },
  }
  if (!trial) inputs.add(endpoint)
  if (armed || trial) endpoint.start()
  return () => {
    inputs.delete(endpoint)
    void endpoint.stop()
  }
}
export function beginMedia() {
  if (armed) return
  armed = true
  for (const input of inputs) input.start()
}
export async function endMedia() {
  armed = false
  await Promise.all([...inputs].map((input) => input.stop()))
}
