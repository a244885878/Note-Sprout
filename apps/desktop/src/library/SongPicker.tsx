import { useEffect, useId, useState } from 'react'
import {
  ExpandOutlined,
  PlusOutlined,
  CheckOutlined,
  DownOutlined,
  InfoCircleOutlined,
  SearchOutlined,
} from '@ant-design/icons'
import { Button, Input, Popover, Tag, Typography, Tooltip } from 'antd'
import { lyricLabel, useCollection } from '../collection/context'
import type { View } from '../collection/LibraryDialog'
import { library, matches, sprout, type Song } from './catalog'
import './picker.css'

function Source({ song, stamp }: { song: Song; stamp?: boolean }) {
  return (
    <Tag variant="filled" className={song.source === 'original' ? 'original-tag' : 'external-tag'}>
      {song.source !== 'original' ? '第三方' : stamp ? '原创' : '原创 · 自己作曲'}
    </Tag>
  )
}

function Search({
  current,
  select,
  manage,
}: {
  current: Song
  select: (song?: Song) => void
  manage: (view: View) => void
}) {
  const { entries, issue } = useCollection()
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(() =>
    Math.max(
      0,
      entries.findIndex((row) => row.song.title === current.title),
    ),
  )
  const results = entries.filter(({ song }) => matches(song, query))
  const active = Math.min(cursor, results.length - 1)
  const id = useId()
  return (
    <div className="library-search">
      <Input
        prefix={<SearchOutlined aria-hidden="true" />}
        autoFocus
        allowClear
        placeholder="搜索曲名、作者或拼音"
        aria-label="搜索曲目"
        role="combobox"
        aria-expanded
        aria-controls={id}
        aria-autocomplete="list"
        aria-activedescendant={results.length ? id + '-' + active : undefined}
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
            select(results[active]?.song)
          }
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            const next =
              (active + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length
            setCursor(next)
            document.getElementById(id + '-' + next)?.scrollIntoView({ block: 'nearest' })
          }
        }}
      />
      <div role="listbox" id={id} aria-label="曲库">
        {results.map((entry, i) => {
          const { song } = entry
          const words = lyricLabel(entry)
          return (
            <Button
              id={id + '-' + i}
              type="text"
              key={entry.id}
              role="option"
              aria-selected={current.title === song.title}
              data-cursor={i === active}
              onMouseMove={() => setCursor(i)}
              onClick={() => select(song)}
            >
              <span>
                <strong>{song.title}</strong>
                <small>
                  {song.preset && '原作者 '}
                  {song.author || '作者未知'} · {song.solo.bpm} BPM
                  {words !== '有歌词' && <em>{words}</em>}
                </small>
              </span>
              <Source song={song} />
              {song.title === current.title && <CheckOutlined aria-hidden="true" />}
            </Button>
          )
        })}
      </div>
      {issue && <p role="alert">{issue}</p>}
      <div className="shelf-links">
        <Button
          type="text"
          icon={<ExpandOutlined aria-hidden="true" />}
          onClick={() => manage('list')}
        >
          大窗口查看
        </Button>
        <Button
          type="text"
          icon={<PlusOutlined aria-hidden="true" />}
          onClick={() => manage('add')}
        >
          添加曲子
        </Button>
      </div>
      {!results.length && <p role="status">没有找到曲目，试试输入部分曲名。</p>}
      {library.invalid > 0 && (
        <p role="alert">有 {library.invalid} 份本地曲谱未载入，请检查格式或曲名是否重复。</p>
      )}
    </div>
  )
}

export default function SongPicker({
  song,
  choose,
  manage,
}: {
  song: Song
  choose: (song: Song) => void
  manage: (view: View) => void
}) {
  const { entries, ready } = useCollection()
  useEffect(() => {
    if (
      ready &&
      !entries.some((row) => (song.localId ? row.id === song.localId : row.song === song))
    )
      choose(sprout)
  }, [entries, ready, song, choose])
  const [open, setOpen] = useState(false)
  const [searchId, setSearchId] = useState(0)
  const [rights, setRights] = useState(false)
  const trigger = useId()
  const author = song.source !== 'original' && song.author !== '作者未知' ? song.author.trim() : ''
  // 仅在作者字段能确认前缀时拆分文件名，曲库索引、搜索和读屏仍用完整曲名。
  const suffix = author && song.title.startsWith(author) ? song.title.slice(author.length) : ''
  const title = suffix.match(/^\s*[-–—]\s*(\S.*)$/)?.[1] ?? song.title
  return (
    <div className="piece-title">
      <Typography.Title
        level={2}
        id="piece-name"
        className={title.length > 8 ? 'long-title' : undefined}
      >
        <Popover
          open={open}
          onOpenChange={(value) => {
            // 在退出动画结束前再次打开时，也要清空上次的搜索并聚焦输入框。
            if (value) setSearchId((id) => id + 1)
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
              key={searchId}
              current={song}
              manage={(next) => {
                setOpen(false)
                document.getElementById(trigger)?.focus({ preventScroll: true })
                manage(next)
              }}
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
            <span>{title}</span>
            <DownOutlined aria-hidden="true" />
          </Button>
        </Popover>
      </Typography.Title>
      {author &&
        (song.preset ? (
          <Tag variant="filled" className="song-author" data-preset={song.preset}>
            <span className="credit-label">原作者</span> {author}
          </Tag>
        ) : (
          <span className="song-author">{author}</span>
        ))}
      {song.source === 'original' ? (
        <Tooltip title="音芽原创 · 自己作曲" trigger={['hover', 'click']}>
          <span className="seal">
            <Source song={song} stamp />
          </span>
        </Tooltip>
      ) : (
        <Source song={song} />
      )}
      {song.source !== 'original' && (
        <Popover
          open={rights}
          onOpenChange={(value) => {
            setRights(value)
            setOpen(false)
          }}
          placement="bottom"
          classNames={{ root: 'song-popover' }}
          content={
            <div className="rights-copy">
              <strong>
                《{song.title}》{song.author && (song.preset ? ' · 原作者 ' : ' · ') + song.author}
              </strong>
              <p>本练习谱仅供个人学习与练习，请勿商用或公开传播。</p>
              <p>作品版权归原权利人所有，项目的开源许可不涵盖本作品。</p>
            </div>
          }
        >
          <Button
            className="rights"
            type="text"
            aria-expanded={rights}
            aria-label="学习用谱 · 非商用"
          >
            <span>
              <span className="rights-prefix">学习用谱 · </span>非商用
            </span>
            <InfoCircleOutlined aria-hidden="true" />
          </Button>
        </Popover>
      )}
    </div>
  )
}
