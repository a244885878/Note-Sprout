import { useContext, useEffect, useRef, useState } from 'react'
import { CustomerServiceOutlined } from '@ant-design/icons'
import { Button } from 'antd'
import { createSynth } from '../piano/sound'
import { PreviewVolume } from './context'
import type { Song } from '../library/catalog'

// 预听至多十二秒，离开表单或重新选曲时停止并释放资源。
export default function Preview({ song }: { song: Song }) {
  const volume = useContext(PreviewVolume)
  const playing = useRef<AudioContext | null>(null)
  const [active, setActive] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(
    () => () => {
      void playing.current?.close()
      playing.current = null
    },
    [],
  )
  function stop() {
    void playing.current?.close()
    playing.current = null
    setActive(false)
  }
  async function start() {
    if (playing.current) return stop()
    setFailed(false)
    let context: AudioContext | undefined
    try {
      const player = createSynth('piano')
      context = player.context
      playing.current = context
      setActive(true)
      await player.context.resume()
      if (playing.current !== player.context) return
      const anchor = player.context.currentTime + 0.025
      player.volume.value = volume
      const offset = song.solo.notes.find((n) => !n.rest)?.start ?? 0
      for (const note of song.solo.notes) {
        if (note.rest) continue
        const start = (note.start - offset) * song.solo.eighth
        if (start >= 12) break
        player.play(note.key.midi, anchor + start, note.seconds + 0.65, note.velocity, note.seconds)
      }
      const length = Math.min(12, (song.solo.totalSlots - offset) * song.solo.eighth)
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
