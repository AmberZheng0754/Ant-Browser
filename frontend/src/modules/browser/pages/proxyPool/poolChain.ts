import type { BrowserProxy } from '../../types'
import type { ImportCandidate } from './helpers.types'

const prefix = 'chain+pool://'

export type PoolChainForm = {
  proxyName: string
  localPort: string
  firstId: string
  secondId: string
}

export const emptyPoolChain: PoolChainForm = { proxyName: '', localPort: '', firstId: '', secondId: '' }

export function isChainMember(proxy: BrowserProxy) {
  const config = proxy.proxyConfig.trim()
  return !!proxy.proxyId && !!config && !proxy.sourceMissing && proxy.proxyId !== '__direct__'
    && !/^(direct:|virtual:|chain\+)/i.test(config)
}

export function parsePoolChain(proxyConfig: string, proxyName = ''): PoolChainForm | null {
  const raw = proxyConfig.trim()
  if (!raw.toLowerCase().startsWith(prefix)) return null
  try {
    const { firstId, secondId, localPort } = JSON.parse(decodeURIComponent(raw.slice(prefix.length)))
    if (typeof firstId !== 'string' || typeof secondId !== 'string') return null
    return { proxyName, firstId, secondId, localPort: localPort ? String(localPort) : '' }
  } catch {
    return null
  }
}

export function chainRoute(form: PoolChainForm, pool: BrowserProxy[]) {
  const name = (id: string) => {
    const proxy = pool.find(item => item.proxyId === id)
    if (!proxy || !isChainMember(proxy)) return '节点失效'
    return proxy.proxyName || id
  }
  return [name(form.firstId), name(form.secondId)].join(' → ')
}

export function buildPoolChain(form: PoolChainForm, pool: BrowserProxy[]): ImportCandidate {
  const { firstId, secondId } = form
  if (firstId === secondId) throw new Error('入口和出口必须选择不同节点')
  for (const [index, id] of [firstId, secondId].entries()) {
    if (!pool.some(proxy => proxy.proxyId === id && isChainMember(proxy))) {
      throw new Error(`请重新选择第 ${index + 1} 跳节点`)
    }
  }
  const input = form.localPort.trim()
  const localPort = input ? Number(input) : undefined
  if (input && (!/^\d+$/.test(input) || !localPort || localPort > 65535)) {
    throw new Error('本地监听端口必须在 1-65535 之间')
  }
  return {
    proxyName: form.proxyName.trim() || chainRoute(form, pool),
    proxyConfig: prefix + encodeURIComponent(JSON.stringify({ firstId, secondId, localPort })),
  }
}
