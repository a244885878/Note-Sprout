import { UploadOutlined } from '@ant-design/icons'
import { Button } from 'antd'
import LocalUpload from '../importer/LocalUpload'
import { lyricFiles } from '../importer/read'

export default function ImportLyrics({
  disabled,
  onFile,
}: {
  disabled: boolean
  onFile: (file: File) => void
}) {
  return (
    <LocalUpload
      disabled={disabled}
      accept={lyricFiles}
      onFiles={([file]) => {
        if (file) onFile(file)
      }}
    >
      <Button
        className="import-lyrics"
        icon={<UploadOutlined aria-hidden="true" />}
        disabled={disabled}
      >
        <span>导入歌词</span>
        <small>TXT / LRC</small>
      </Button>
    </LocalUpload>
  )
}
