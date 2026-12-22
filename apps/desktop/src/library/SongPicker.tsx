import { useId, useState } from 'react'
import { CheckOutlined, DownOutlined, InfoCircleOutlined, SearchOutlined } from '@ant-design/icons'
import { Button, Input, Popover, Tag, Typography } from 'antd'
import { library, matches, type Song } from './catalog'
import './picker.css'

function Source({ song }: { song: Song }) {
  return (
    <Tag variant="filled" className={song.source === 'personal' ? 'external-tag' : 'original-tag'}>
      {song.source === 'personal' ? '第三方' : '原创 · 自己作曲'}
    </Tag>
  )
}

function Search({ current, select }: { current: Song; select: (song?: Song) => void }) {
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(() => Math.max(0, library.songs.indexOf(current)))
  const results = library.songs.filter((song) => matches(song, query))
  const id = useId()
  return (
    <div className="library-search">
      <Input
        prefix={<SearchOutlined />}
        autoFocus
        allowClear
        placeholder="搜索曲名、作者或拼音"
        aria-label="搜索曲目"
        role="combobox"
        aria-expanded
        aria-controls={id}
        aria-autocomplete="list"
        aria-activedescendant={results.length ? id + '-' + cursor : undefined}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value)
          setCursor(0)
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return
          if (event.key === 'Escape') select()
          if (!results.length) return
          if (event.key === 'Enter') {
            event.preventDefault()
            select(results[cursor])
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            const next =
              (cursor + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length
            setCursor(next)
            document.getElementById(id + '-' + next)?.scrollIntoView({ block: 'nearest' })
          }
        }}
      />
      <div role="listbox" id={id} aria-label="曲库">
        {results.map((song, i) => (
          <button
            id={id + '-' + i}
            type="button"
            key={song.title}
            role="option"
            aria-selected={current === song}
            data-cursor={i === cursor}
            onMouseMove={() => setCursor(i)}
            onClick={() => select(song)}
          >
            <span>
              <strong>{song.title}</strong>
              <small>
                {song.source === 'personal' ? song.author + ' · 个人学习用谱' : song.author} ·{' '}
                {song.solo.bpm} BPM
              </small>
            </span>
            <Source song={song} />
            {song === current && <CheckOutlined />}
          </button>
        ))}
      </div>
      {!results.length && <p role="status">没有找到曲目，试试输入部分曲名。</p>}
      {library.invalid > 0 && (
        <p role="alert">有 {library.invalid} 份本地曲谱未载入，请检查格式或曲名是否重复。</p>
      )}
    </div>
  )
}

export default function SongPicker({ song, choose }: { song: Song; choose: (song: Song) => void }) {
  const [open, setOpen] = useState(false)
  const [rights, setRights] = useState(false)
  const trigger = useId()
  return (
    <div className="piece-title">
      <Typography.Title level={2} id="piece-name">
        <Popover
          open={open}
          onOpenChange={(value) => {
            setOpen(value)
            setRights(false)
          }}
          placement="bottomLeft"
          trigger="click"
          arrow={false}
          destroyOnHidden
          classNames={{ root: 'song-popover' }}
          content={
            <Search
              current={song}
              select={(next) => {
                setOpen(false)
                if (next && next !== song) choose(next)
                document.getElementById(trigger)?.focus({ preventScroll: true })
              }}
            />
          }
        >
          <Button
            id={trigger}
            className="song-picker"
            type="text"
            aria-label={'选曲，当前' + song.title}
            aria-expanded={open}
            aria-haspopup="listbox"
          >
            <span>{song.title}</span>
            <DownOutlined />
          </Button>
        </Popover>
      </Typography.Title>
      <Source song={song} />
      {song.source === 'personal' && (
        <Popover
          open={rights}
          onOpenChange={(value) => {
            setRights(value)
            setOpen(false)
          }}
          placement="bottom"
          trigger={['click', 'hover']}
          classNames={{ root: 'song-popover' }}
          content={
            <div className="rights-copy">
              <strong>
                《{song.title}》 · {song.author} 词曲
              </strong>
              <p>本练习谱仅供个人学习与练习，请勿商用或公开传播。</p>
              <p>作品版权归原权利人所有，项目的开源许可不涵盖本作品。</p>
            </div>
          }
        >
          <Button className="rights" type="text" aria-expanded={rights}>
            学习用谱 · 非商用 <InfoCircleOutlined />
          </Button>
        </Popover>
      )}
    </div>
  )
}
