import type { Studio } from '../../host/bridge'
import type { BankMode } from '../../host/samples'
import type { Bank } from './bank'

let next = 0
// 单次只传一个分区。完成整批准备后才切换，取消或失败不触碰原有音色。
export async function install(api: Studio, bank: Bank, signal: AbortSignal, mode: BankMode) {
  const token = ++next
  if (!(await api.updateBank({ type: 'begin', token }))) return false
  let ok = false
  try {
    for (const row of bank.values())
      for (const takes of row)
        for (const value of mode === 'rotate' ? takes : takes.slice(0, 1)) {
          signal.throwIfAborted()
          if (!(await api.updateBank({ type: 'sample', token, value }))) return false
        }
    signal.throwIfAborted()
    ok = await api.updateBank({ type: 'apply', token, mode })
    return ok
  } finally {
    if (!ok) await api.updateBank({ type: 'cancel', token }).catch(() => false)
  }
}
