// 只在用户刚选了录人声时短暂接受一次纯音频请求。预览、转谱工具及隐藏测试不得使用设备。
export class MicrophoneAccess {
  private expires = 0
  private accepted = false
  constructor(
    private readonly url: string,
    private readonly foreground: (wc: Electron.WebContents | null) => boolean,
  ) {}
  arm() {
    this.expires = performance.now() + 60000
    this.accepted = false
  }
  reset() {
    this.expires = 0
    this.accepted = false
  }
  private enabled(
    wc: Electron.WebContents | null,
    permission: string,
    details: { isMainFrame: boolean; requestingUrl?: string },
  ) {
    return (
      permission === 'media' &&
      !!wc &&
      details.isMainFrame &&
      details.requestingUrl === this.url &&
      performance.now() < this.expires &&
      this.foreground(wc)
    )
  }
  attach(session: Electron.Session) {
    session.setPermissionCheckHandler(
      (wc, permission, origin, details) =>
        this.enabled(wc, permission, details) &&
        details.mediaType === 'audio' &&
        (origin === this.url || origin + '/' === this.url),
    )
    session.setPermissionRequestHandler((wc, permission, answer, details) => {
      const types = 'mediaTypes' in details ? details.mediaTypes : undefined
      const allow =
        !this.accepted &&
        this.enabled(wc, permission, details) &&
        types?.length === 1 &&
        types[0] === 'audio'
      if (allow) this.accepted = true
      answer(allow)
    })
  }
}
