import { useMemo } from 'react'
import { Button, Flex, Slider } from 'antd'
import type { WholeClip } from './playback/whole'
import { stamp } from './listening/plan'

function score(clip: WholeClip) {
  const a = clip.reference,
    b = clip.candidate
  const width = 250
  let d = ''
  for (let j = 0; j < width; j++) {
    let peak = 0
    for (
      let k = Math.floor((j * a.length) / width);
      k < Math.floor(((j + 1) * a.length) / width);
      k++
    )
      peak = Math.max(peak, a[k]!, b[k]!)
    const h = peak ? Math.max(1, Math.sqrt(peak) * 1.9) : 0.38
    d += 'M' + (j * 2 + 1) + ' ' + (31 - h) + 'v' + 2 * h
  }
  const phrases: number[] = []
  for (let i = 0; i < clip.shape.line.length; i += 4) {
    if (!i || clip.shape.plan[i] !== clip.shape.plan[i - 4])
      phrases.push(Math.max(0, clip.shape.line[i]! / 1000 - 0.45))
  }
  return { d, phrases }
}

export function WholeStrip({
  clip,
  cursor,
  seek,
}: {
  clip: WholeClip
  cursor: number
  seek: (at: number) => void
}) {
  const { d, phrases } = useMemo(() => score(clip), [clip])
  const next = phrases.find((t) => t > cursor + 0.25)
  const prior = phrases
    .slice()
    .reverse()
    .find((t) => t < cursor - 0.6)
  return (
    <div className="comparison-strip whole-strip">
      <svg
        viewBox="0 0 500 62"
        role="img"
        aria-label="整曲琴声分布与播放位置"
        preserveAspectRatio="none"
      >
        <path d={d} stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" />
        <path
          className="comparison-cursor"
          stroke="currentColor"
          strokeWidth="2"
          d={'M' + (500 * cursor) / clip.duration + ' 0v62'}
        />
      </svg>
      <Slider
        min={0}
        max={clip.duration}
        step={0.1}
        ariaLabelForHandle="整曲播放位置"
        value={cursor}
        onChange={seek}
        ariaValueTextFormatterForHandle={(v) => stamp(v) + ' / ' + stamp(clip.duration)}
        tooltip={{ open: false }}
      />
      <Flex justify="space-between" gap={8} align="center" wrap>
        <span>
          {stamp(cursor)}.{Math.floor(cursor * 10) % 10} / {stamp(clip.duration)}.
          {Math.floor(clip.duration * 10) % 10}
        </span>
        <span>定位后点播放</span>
        <Flex gap={6}>
          <Button size="small" disabled={prior === undefined} onClick={() => seek(prior ?? 0)}>
            上一句
          </Button>
          <Button size="small" disabled={next === undefined} onClick={() => seek(next ?? 0)}>
            下一句
          </Button>
        </Flex>
      </Flex>
    </div>
  )
}
