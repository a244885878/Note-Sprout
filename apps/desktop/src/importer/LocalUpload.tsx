import type { ReactElement } from 'react'
import { Upload } from 'antd'

interface Props {
  accept: string
  multiple?: boolean
  disabled?: boolean
  children: ReactElement
  onFiles: (files: File[]) => void
}

export default function LocalUpload({ onFiles, children, ...props }: Props) {
  return (
    <Upload
      {...props}
      hasControlInside
      showUploadList={false}
      beforeUpload={(file, batch) => {
        // Upload 逐个回调，一次选中的曲谱和歌词只交给本地解析器一次。
        if (file === batch[0]) onFiles(batch)
        return Upload.LIST_IGNORE
      }}
    >
      {children}
    </Upload>
  )
}
