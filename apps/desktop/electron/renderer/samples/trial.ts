import type { Studio } from '../../host/bridge'
import type { Bank } from './bank'

let next = 0
// 单次只传一个分区。完成整批准备后才切换，取消或失败不触碰原有音色。
export async function install(api: Studio, bank: Bank, signal: AbortSignal) {
  const token = ++next
  if (!(await api.updateBank({ type: 'begin', token }))) return false
  let ok = false
  try {
    for (const row of bank.values())
      for (const value of row) {
        signal.throwIfAborted()
        if (!(await api.updateBank({ type: 'sample', token, value }))) return false
      }
    signal.throwIfAborted()
    ok = await api.updateBank({ type: 'apply', token })
    return ok
  } finally {
    if (!ok) await api.updateBank({ type: 'cancel', token }).catch(() => false)
  }
}
