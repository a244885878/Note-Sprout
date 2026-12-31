import { useLayoutEffect, useRef, useState, type ComponentRef } from 'react'
import {
  ReadOutlined,
  ArrowLeftOutlined,
  DatabaseOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons'
import { Alert, Button, Empty, Input, Modal, Segmented } from 'antd'
import { matches, type Song } from '../../library/catalog/catalog'
import LyricEditor from '../../lyrics/LyricEditor'
import { useCollection, canRemove, hasWords, type Entry } from '../store/context'
import SongRow from './SongRow'
import ImportForm from '../import/ImportForm'
import './LibraryDialog.scss'
import CompareButton from '../../../electron/renderer/compare/CompareButton'

export type View = 'list' | 'add'
interface Props {
  initial: View
  current: Song
  choose: (song: Song) => void
  close: () => void
}
export default function LibraryDialog({ initial, current, choose, close }: Props) {
  const { entries, ready, issue, reload, saveWords } = useCollection()
  const [open, setOpen] = useState(true)
  const [listeningId, setListeningId] = useState<string>()
  const [editing, setEditing] = useState<Entry>()
  const [source, setSource] = useState<Entry>()
  const [view, setView] = useState(initial)
  const list = useRef<HTMLDivElement>(null)
  const addButton = useRef<ComponentRef<typeof Button>>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('全部')
  const [busy, setBusy] = useState(false)
  const adding = view === 'add'
  const heading = source ? '重新识别' : '添加曲子'
  useLayoutEffect(() => {
    // 取消添加后原按钮随表单卸载，焦点留在弹窗内，Esc 才能继续关闭曲库。
    if (!adding && document.activeElement === document.body)
      addButton.current?.focus({ preventScroll: true })
  }, [adding])
  const rows = entries.filter(
    (row) =>
      matches(row.song, query) && (filter === '全部' || hasWords(row) === (filter === '有歌词')),
  )
  function search(text: string, mode: string) {
    setListeningId(undefined)
    setQuery(text)
    setFilter(mode)
    if (list.current) list.current.scrollTop = 0
  }
  function select(song: Song) {
    if (current !== song) choose(song)
    setOpen(false)
  }
  return (
    <Modal
      open={open}
      afterClose={close}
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
          {adding ? heading : '我的曲库'}
          {!adding && <small>{entries.length} 首</small>}
        </div>
      }
      className="music-dialog collection"
      width={adding ? 'min(64rem, 94vw)' : 'min(55rem, 94vw)'}
      keyboard={!busy}
      closable={!busy}
      mask={{ closable: false }}
      onCancel={() => setOpen(false)}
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
          <ImportForm
            source={source}
            back={() => setView('list')}
            select={select}
            setBusy={setBusy}
            busy={busy}
          />
        ) : (
          <>
            <div className="shelf-tools">
              <Input
                aria-label="在曲库中搜索"
                placeholder="搜索曲名、作者或拼音"
                allowClear
                prefix={<SearchOutlined aria-hidden="true" />}
                value={query}
                onChange={(e) => search(e.target.value, filter)}
              />
              <Segmented
                options={['全部', '有歌词', '无歌词']}
                value={filter}
                onChange={(value) => search(query, value)}
              />
              <Button
                ref={addButton}
                type="primary"
                icon={<PlusOutlined aria-hidden="true" />}
                disabled={!ready}
                onClick={() => {
                  setListeningId(undefined)
                  setSource(undefined)
                  setView('add')
                }}
              >
                添加曲子
              </Button>
            </div>
            <div className="shelf-list" ref={list} data-removable={entries.some(canRemove)}>
              {rows.map((entry) => (
                <SongRow
                  key={entry.id}
                  entry={entry}
                  listening={open && listeningId === entry.id}
                  toggleOriginal={() =>
                    setListeningId((id) => (id === entry.id ? undefined : entry.id))
                  }
                  openSource={() => {
                    setListeningId(undefined)
                    setSource(entry)
                    setView('add')
                  }}
                  edit={() => {
                    setListeningId(undefined)
                    setEditing(entry)
                  }}
                  selected={entry.song === current}
                  choose={() => select(entry.song)}
                />
              ))}
              {!rows.length && (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有符合条件的曲子">
                  <Button onClick={() => search('', '全部')}>查看全部</Button>
                </Empty>
              )}
            </div>
          </>
        )}
      </div>
      {!adding && (
        <div className="collection-foot">
          <DatabaseOutlined aria-hidden="true" />
          {import.meta.env.MODE === 'desktop' ? (
            <CompareButton current={current} stop={() => setListeningId(undefined)} />
          ) : (
            '导入的曲目仅保存在当前浏览器，请保留原文件。'
          )}
        </div>
      )}
      {editing && (
        <LyricEditor
          song={editing.song}
          raw={editing.raw}
          aligned={editing.aligned}
          save={(value, aligned) => saveWords(editing, value, aligned)}
          close={() => setEditing(undefined)}
        />
      )}
    </Modal>
  )
}
