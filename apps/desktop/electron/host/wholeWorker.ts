import { offlineSide } from './wholeEngine'
let stream: ReturnType<typeof offlineSide> | undefined
process.parentPort?.on('message', ({ data }) => {
  try {
    if (!stream) {
      stream = offlineSide(data)
      process.parentPort.postMessage(stream.scan())
    } else process.parentPort.postMessage(stream.read(data))
  } catch {
    stream?.close()
    process.parentPort.postMessage(null)
  }
})
