import assert from 'node:assert/strict'
export function checkPermission(load) {
  const { MicrophoneAccess } = load('./takes/capture/permission.js')
  const url = 'sprout://studio/'
  const main = {}
  let visible = true,
    check,
    request
  const guard = new MicrophoneAccess(url, (wc) => visible && wc === main)
  guard.attach({
    setPermissionCheckHandler(callback) {
      check = callback
    },
    setPermissionRequestHandler(callback) {
      request = callback
    },
  })
  const frame = { isMainFrame: true, requestingUrl: url, mediaType: 'audio' }
  const ask = (types = ['audio'], wc = main, overrides = {}, name = 'media') => {
    let answer
    request(
      wc,
      name,
      (value) => {
        answer = value
      },
      { ...frame, mediaTypes: types, ...overrides },
    )
    return answer
  }
  assert.equal(ask(), false)
  guard.arm()
  assert.equal(check(main, 'media', 'sprout://studio', frame), true)
  assert.equal(check(main, 'media', 'sprout://studio', { ...frame, mediaType: 'video' }), false)
  assert.equal(check(main, 'media', 'https://example.invalid', frame), false)
  assert.equal(check(null, 'media', url, frame), false)
  assert.equal(ask(['audio', 'video']), false)
  assert.equal(ask(['video']), false)
  assert.equal(ask([]), false)
  assert.equal(ask(['audio'], {}), false)
  assert.equal(ask(['audio'], main, { isMainFrame: false }), false)
  assert.equal(ask(['audio'], main, { requestingUrl: url + 'tools' }), false)
  assert.equal(ask(['audio'], main, {}, 'display-capture'), false)
  visible = false
  assert.equal(ask(), false)
  visible = true
  assert.equal(ask(), true)
  assert.equal(ask(), false)
  guard.arm()
  guard.reset()
  assert.equal(ask(), false)
  console.log('通过前台主窗口、纯音频、一次授权、防重复、子窗口和设备权限边界')
}
