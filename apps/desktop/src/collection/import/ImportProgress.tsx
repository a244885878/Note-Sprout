import {
  audioPercent,
  audioStage,
  downloadSize,
  type AudioProgress,
} from '../../importer/files/audioModes'
import { Button, Progress, Spin, Tooltip } from 'antd'

interface Props {
  file: Pick<File, 'name'>
  progress?: AudioProgress
  cancel: () => void
}

export default function ImportProgress({ file, progress, cancel }: Props) {
  const percent = progress === undefined ? undefined : audioPercent(progress)
  const stage = progress === undefined ? '正在本机读取文件' : audioStage(progress)
  return (
    <div className="analyzing">
      <Spin aria-hidden="true" />
      <div className="analysis-detail">
        <div className="analysis-stage">
          <strong role="status">{stage}</strong>
          {progress !== undefined && <b aria-hidden="true">{percent}%</b>}
        </div>
        {progress !== undefined && (
          <Progress
            aria-label="曲子解析进度"
            percent={percent}
            showInfo={false}
            strokeColor="var(--accent)"
            railColor="#dbe7d5"
          />
        )}
        <small>
          <Tooltip title={file.name}>
            <span>{file.name}</span>
          </Tooltip>
          {progress !== undefined && (
            <span>
              {downloadSize(progress) ||
                (progress === 'review' ? '即将完成' : '分轨可能需要几分钟')}
              ，请保持页面打开
            </span>
          )}
        </small>
      </div>
      <Button onClick={cancel}>取消读取</Button>
    </div>
  )
}
