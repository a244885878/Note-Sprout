import { audioStage } from '../importer/audioModes'
import { Button, Progress, Spin, Tooltip } from 'antd'

interface Props {
  file: Pick<File, 'name'>
  progress?: number | 'review'
  cancel: () => void
}

export default function ImportProgress({ file, progress, cancel }: Props) {
  const reviewing = progress === 'review'
  const percent = reviewing ? 99 : progress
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
              {reviewing ? '即将完成，请保持页面打开' : '分轨可能需要几分钟，请保持页面打开'}
            </span>
          )}
        </small>
      </div>
      <Button onClick={cancel}>取消读取</Button>
    </div>
  )
}
