import { UploadOutlined } from '@ant-design/icons'
import { Button } from 'antd'

export default function ImportLyrics({
  disabled,
  onClick,
}: {
  disabled: boolean
  onClick: () => void
}) {
  return (
    <Button
      className="import-lyrics"
      icon={<UploadOutlined aria-hidden="true" />}
      disabled={disabled}
      onClick={onClick}
    >
      <span>导入歌词</span>
      <small>TXT / LRC</small>
    </Button>
  )
}
