import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { BandTip, DynamicsTip, PlayingTip } from '../../src/help/PlayingTips'

test('弹奏说明按顺序展示旋律、和弦和音区按键，只高亮仍按住的音', () => {
  const view = renderToStaticMarkup(<PlayingTip pressedKeys={['Q', '3']} />)
  const caps = Array.from(view.matchAll(/<kbd([^>]*)>(.)<\/kbd>/g))
  expect(caps.map(([, , key]) => key)).toEqual(['Q', 'W', 'E', 'Q', '3', 'T', '1', '4', '8'])
  expect(
    caps.filter(([, attrs]) => attrs?.includes('data-held="true"')).map(([, , key]) => key),
  ).toEqual(['Q', 'Q', '3'])
  expect(renderToStaticMarkup(<PlayingTip pressedKeys={[]} />)).not.toContain('data-held="true"')
})

test.each([true, false])('自动力度说明标出当前选项，开启状态为 %s', (enabled) => {
  const view = renderToStaticMarkup(<DynamicsTip enabled={enabled} />)
  expect(view.match(/aria-current="true"/g)).toHaveLength(1)
  expect(view.split('aria-current="true"')[1]?.match(/<strong>(.*?)<\/strong>/)?.[1]).toBe(
    enabled ? '开启' : '关闭',
  )
})

test.each([true, false])('乐队说明标出当前谱版，伴奏开关为 %s', (enabled) => {
  const view = renderToStaticMarkup(<BandTip enabled={enabled} recorded={false} />)
  expect(view.match(/aria-current="true"/g)).toHaveLength(1)
  const current = view.split('aria-current="true"')[1]?.split('</div>')[0]
  expect(current).toContain(enabled ? '开启' : '关闭')
  expect(current).toContain(enabled ? '主旋律' : '弹唱伴奏')
  expect(current).toContain('当前设置')
  expect(view).toContain('第一小节')
  expect(view).toContain('倒数四拍')
  expect(view).not.toContain('原曲分轨')
  expect(renderToStaticMarkup(<BandTip enabled={enabled} recorded />)).toContain('原曲分轨')
})
