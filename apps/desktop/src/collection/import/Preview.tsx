import { leadSection } from '../../lyrics/timing/singing'
import { recommendScore } from '../../piano/tones/recommendation'
import { useContext, useEffect, useRef, useState } from 'react'
import { CustomerServiceOutlined } from '@ant-design/icons'
import { Button } from 'antd'
import { createSynth } from '../../piano/sound/sound'
import { prepareGrand, usesGrand } from '../../piano/sound/grand'
import { PreviewSettings } from '../store/context'
import type { Song } from '../../library/catalog/catalog'

// 预听至多十二秒，离开表单或重新选曲时停止并释放资源。
export default function Preview({ song }: { song: Song }) {
  const { volume, tone } = useContext(PreviewSettings)
  const playing = useRef<AudioContext | null>(null)
  const loading = useRef<AbortController | null>(null)
  const [active, setActive] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(
    () => () => {
      loading.current?.abort()
      void playing.current?.close()
      playing.current = null
    },
    [],
  )
  function stop() {
    loading.current?.abort()
    loading.current = null
    void playing.current?.close()
    playing.current = null
    setActive(false)
  }
  async function start() {
    if (playing.current) return stop()
    setFailed(false)
    let context: AudioContext | undefined
    try {
      const { register } = recommendScore(song.solo)
      const player = createSynth(tone)
      context = player.context
      playing.current = context
      setActive(true)
      await player.context.resume()
      if (playing.current !== player.context) return
      if (tone === 'piano' && !song.solo.instrumental && usesGrand(song.solo.demo)) {
        const download = new AbortController()
        loading.current = download
        await prepareGrand(download.signal)
        if (loading.current === download) loading.current = null
      }
      if (playing.current !== player.context) return
      const anchor = player.context.currentTime + 0.025
      player.volume.value = volume
      const { demo, notes, eighth, totalSlots } = song.solo
      const track =
        demo ??
        notes
          .filter((n) => !n.rest)
          .map((n) => ({ ...n, midi: n.key.midi + 12 * register, start: n.start * eighth }))
      const offset = (demo && leadSection(demo)[0]?.start) ?? track[0]?.start ?? 0
      for (const [index, note] of track.entries()) {
        const start = note.start - offset
        if (start < 0) continue
        if (start >= 12) break
        if (demo)
          player.playDemo(
            demo,
            index,
            anchor + start,
            0,
            1,
            song.solo.instrumental,
            !!song.solo.picking,
          )
        else
          player.play(note.midi, anchor + start, note.seconds + 0.65, note.velocity, note.seconds)
      }
      const length = Math.min(12, totalSlots * eighth - offset)
      setTimeout(
        () => {
          if (playing.current === player.context) stop()
        },
        length * 1000 + 350,
      )
    } catch {
      if (!context || playing.current === context) {
        stop()
        setFailed(true)
      }
    }
  }
  return (
    <Button type="text" onClick={start} icon={<CustomerServiceOutlined aria-hidden="true" />}>
      {active ? '停止试听' : failed ? '重试试听' : '试听练习谱'}
    </Button>
  )
}
