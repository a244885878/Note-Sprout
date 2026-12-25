declare module 'signalsmith-stretch' {
  interface StretchNode extends AudioWorkletNode {
    configure(options: { blockMs: number; intervalMs: number }): Promise<void>
    latency(): Promise<number>
    schedule(options: { active: boolean; semitones: number }): Promise<void>
  }
  export default function createStretch(context: AudioContext): Promise<StretchNode>
}
