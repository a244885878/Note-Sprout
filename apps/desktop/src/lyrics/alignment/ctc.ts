import { tokenize, type Unit } from './tokens'

// 每 40 ms 一帧。允许歌词只覆盖原曲的一部分，自由选择起止时间。
// 保留最优路径上的消耗标记，不保存完整的浮点代价矩阵。
function align(
  probs: Float32Array,
  tokens: number[],
  lines: Unit[][],
  glides: Map<number, number>,
) {
  const frames = Math.floor(probs.length / 1000)
  const n = tokens.length
  if (!n || n > frames || n > 3000 || frames > 9000) return
  const isBreak = new Uint8Array(n + 1)
  const repeated = new Uint8Array(n)
  for (const line of lines) {
    isBreak[line[0]!.from] = 1
    for (const [i, unit] of line.entries()) {
      const prev = line[i - 1]
      if (
        prev &&
        prev.to - prev.from === 1 &&
        unit.to - unit.from === 1 &&
        tokens[unit.from] === tokens[prev.from]
      )
        repeated[unit.from] = 1
    }
  }
  const back = new Uint8Array(frames * n)
  const score = new Float64Array(n + 1).fill(-Infinity)
  const last = new Int32Array(n + 1)
  score[0] = 0
  let best = -Infinity,
    end = 0
  for (let t = 0; t < frames; t++) {
    score[0] = -t * 0.0015
    const offset = t * 1000
    const blank = Math.max(-2.5, probs[offset]!) - 0.012
    for (let k = Math.min(n, t + 1); k > 0; k--) {
      let logp = probs[offset + tokens[k - 1]!]!
      const glide = isBreak[k - 1] ? glides.get(k - 1) : undefined
      if (glide !== undefined && logp > -6) logp = Math.max(logp, probs[offset + glide]! - 0.8)
      // 跨行允许间奏，但跳到下一遍副歌要付出随时间累积的代价。
      // 仅在发音证据足够强时跨过较长间隔。
      const skip = score[k]! + (isBreak[k] ? -0.022 : Math.max(blank, logp))
      // 同一个识别峰可以连续亮几帧，不能把两次同音演唱挤在一次起音里。
      const duplicate = repeated[k - 1] && t - last[k - 1]! < 3
      const consume = duplicate ? -Infinity : score[k - 1]! + logp
      if (consume > skip) {
        score[k] = consume
        last[k] = t
        back[t * n + k - 1] = 1
      } else score[k] = skip
    }
    if (score[n]! > best) {
      best = score[n]!
      end = t
    }
  }
  const path = new Int32Array(n)
  let token = n - 1
  for (let t = end; t >= 0 && token >= 0; t--) if (back[t * n + token]) path[token--] = t
  if (token >= 0) return
  return path
}
function tag(at: number) {
  const cs = Math.round(100 * at)
  const two = (v: number) => String(v).padStart(2, '0')
  return two(Math.floor(cs / 6000)) + ':' + two(Math.floor(cs / 100) % 60) + '.' + two(cs % 100)
}

export function placeLyrics(raw: string, dict: string, probs: Float32Array) {
  if (raw.length > 65536 || /[[\]<>]/.test(raw)) return
  const matched = matchText(raw, dict, probs)
  if (matched || !/[喔噢]/u.test(raw)) return matched
  return matchText(raw, dict, probs, true)
}

function matchText(raw: string, dict: string, probs: Float32Array, alternateVowels = false) {
  const seq = tokenize(raw, dict, alternateVowels)
  if (!seq) return
  const { tokens, lines, glides } = seq
  const path = align(probs, tokens, lines, glides)
  if (!path) return
  const quality = (u: Unit) => {
    let sum = 0
    for (let i = u.from; i < u.to; i++) sum += probs[path[i]! * 1000 + tokens[i]!]!
    return sum / (u.to - u.from)
  }
  const timed = lines.map((line) =>
    line.map((unit) => ({
      text: unit.text,
      at: path[unit.from]! * 0.04 + 0.06,
      score: quality(unit),
    })),
  )
  const chars = timed.flat()
  const reliable = chars.filter((c) => c.score >= -3.5).length / chars.length
  if (chars.length < 3 || reliable < 0.5) return
  const result: string[] = []
  for (const line of timed) {
    const first = line[0]!.at,
      last = line.at(-1)!.at
    const avg = line.reduce((sum, c) => sum + c.score, 0) / line.length
    // 整段有足够证据且句内仍有锚点时，允许夹杂几个不清晰的唱字。
    const supported = chars.length >= 24 && reliable >= 0.6 && line.some((c) => c.score >= -3.5)
    if (avg < (supported ? -7.2 : -6) || last - first > Math.max(5, line.length * 1.1)) return
    result.push('[' + tag(first) + ']' + line.map((c) => '<' + tag(c.at) + '>' + c.text).join(''))
  }
  const value = result.join('\n')
  return value.length <= 65536 ? value : undefined
}
