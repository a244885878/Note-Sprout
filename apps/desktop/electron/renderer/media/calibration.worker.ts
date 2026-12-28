import { estimate } from '../../host/takes/calibration'
self.onmessage = ({ data }: MessageEvent<{ input: Float32Array; reference: Float32Array }>) => {
  try {
    self.postMessage(estimate(data.input, data.reference))
  } finally {
    data.input.fill(0)
  }
}
