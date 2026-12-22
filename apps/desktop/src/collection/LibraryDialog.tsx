import { useState } from 'react'
import {
  ReadOutlined,
  ArrowLeftOutlined,
  DatabaseOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons'
import { Alert, Button, Empty, Input, Modal, Segmented } from 'antd'
import { matches, type Song } from '../library/catalog'
import { useCollection, hasWords } from './context'
import SongRow from './SongRow'
import ImportForm from './ImportForm'
import './library.css'

export type View = 'list' | 'add'
interface Props {
  initial: View
  current: Song
  choose: (song: Song) => void
  close: () => void
}
export default function LibraryDialog({ initial, current, choose, close }: Props) {
  const { entries, ready, issue, reload } = useCollection()
  const [view, setView] = useState(initial)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('全部')
  const [busy, setBusy] = useState(false)
  const adding = view === 'add'
  const rows = entries.filter(
    (row) =>
      matches(row.song, query) && (filter === '全部' || hasWords(row) === (filter === '有歌词')),
  )
  function select(song: Song) {
    if (current !== song) choose(song)
    close()
  }
  return (
    <Modal
      open
      centered
      title={
        <div className="collection-heading">
          {adding ? (
            <Button
              disabled={busy}
              type="text"
              aria-label="返回曲库"
              icon={<ArrowLeftOutlined aria-hidden="true" />}
              onClick={() => setView('list')}
            />
          ) : (
            <ReadOutlined aria-hidden="true" />
          )}
          {adding ? '添加曲子' : '我的曲库'}
          {!adding && <small>{entries.length} 首</small>}
        </div>
      }
      className="music-dialog collection"
      width={adding ? 'min(64rem, 94vw)' : 'min(55rem, 94vw)'}
      keyboard={!busy}
      closable={!busy}
      mask={{ closable: false }}
      onCancel={close}
      footer={null}
    >
      <div className="collection-body">
        {issue && (
          <Alert
            showIcon
            type="warning"
            title={issue}
            action={
              <Button size="small" onClick={reload}>
                重试
              </Button>
            }
          />
        )}
        {adding ? (
          <ImportForm back={() => setView('list')} select={select} setBusy={setBusy} busy={busy} />
        ) : (
          <>
            <div className="shelf-tools">
              <Input
                aria-label="在曲库中搜索"
                placeholder="搜索曲名、作者或拼音"
                allowClear
                prefix={<SearchOutlined aria-hidden="true" />}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <Segmented
                options={['全部', '有歌词', '无歌词']}
                value={filter}
                onChange={setFilter}
              />
              <Button
                type="primary"
                icon={<PlusOutlined aria-hidden="true" />}
                disabled={!ready}
                onClick={() => setView('add')}
              >
                添加曲子
              </Button>
            </div>
            <div className="shelf-list">
              {rows.map((entry) => (
                <SongRow
                  key={entry.id}
                  entry={entry}
                  selected={entry.song.title === current.title}
                  choose={() => select(entry.song)}
                />
              ))}
              {!rows.length && (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有符合条件的曲子">
                  <Button
                    onClick={() => {
                      setFilter('全部')
                      setQuery('')
                    }}
                  >
                    查看全部
                  </Button>
                </Empty>
              )}
            </div>
          </>
        )}
      </div>
      {!adding && (
        <div className="collection-foot">
          <DatabaseOutlined aria-hidden="true" />
          导入的曲目仅保存在当前浏览器，请保留原文件。
        </div>
      )}
    </Modal>
  )
}
