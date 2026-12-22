import { Button, Progress, Spin, Tooltip } from 'antd'

interface Props {
  file: File
  progress?: number
  cancel: () => void
}

export default function ImportProgress({ file, progress, cancel }: Props) {
  const stage =
    progress === undefined
      ? '正在本机读取文件'
      : progress < 14
        ? '正在加载分轨模型'
        : progress < 97
          ? '正在分离人声与伴奏'
          : '正在识别音符与和弦'
  return (
    <div className="analyzing">
      <Spin aria-hidden="true" />
      <div className="analysis-detail">
        <div className="analysis-stage">
          <strong role="status">{stage}</strong>
          {progress !== undefined && <b aria-hidden="true">{progress}%</b>}
        </div>
        {progress !== undefined && (
          <Progress
            aria-label="曲子解析进度"
            percent={progress}
            showInfo={false}
            strokeColor="var(--accent)"
            railColor="#dbe7d5"
          />
        )}
        <small>
          <Tooltip title={file.name}>
            <span>{file.name}</span>
          </Tooltip>
          {progress !== undefined && <span>分轨可能需要几分钟，请保持页面打开</span>}
        </small>
      </div>
      <Button onClick={cancel}>取消读取</Button>
    </div>
  )
}
