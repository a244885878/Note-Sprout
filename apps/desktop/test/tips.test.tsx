import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { DynamicsTip, PlayingTip } from '../src/help/PlayingTips'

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
