// 模拟本机模型。每次复核用 2 秒，末段观察不到会在卷帘图中留下空白。
export async function estimate(voice) {
  if (!voice.length) throw new Error('缺少基频模型')
  return Float32Array.of(1)
}

export async function verifyKeys(voice, harmony, singing, instrumental, deadline) {
  if (!harmony.length) throw new Error('缺少复核模型')
  const complete = performance.now() + 2000 < deadline
  return {
    voiceModel: Uint8Array.of(1, complete ? 1 : 0),
    harmonyModel: complete ? Uint8Array.of(1) : undefined,
  }
}
