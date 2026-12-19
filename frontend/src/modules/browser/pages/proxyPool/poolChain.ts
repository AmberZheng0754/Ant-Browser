import type { BrowserProxy } from '../../types'
import type { ImportCandidate } from './helpers.types'

const prefix = 'chain+pool://'

export type PoolChainForm = {
  proxyName: string
  localPort: string
  nodeIds: string[]
}

export const emptyPoolChain: PoolChainForm = { proxyName: '', localPort: '', nodeIds: ['', ''] }

export function isChainMember(proxy: BrowserProxy) {
  const config = proxy.proxyConfig.trim()
  return !!proxy.proxyId && !!config && !proxy.sourceMissing && proxy.proxyId !== '__direct__'
    && !/^(direct:|virtual:|chain\+)/i.test(config)
}

export function parsePoolChain(proxyConfig: string, proxyName = ''): PoolChainForm | null {
  const raw = proxyConfig.trim()
  if (!raw.toLowerCase().startsWith(prefix)) return null
  try {
    const { firstId, secondId, nodeIds = [firstId, secondId], localPort } = JSON.parse(decodeURIComponent(raw.slice(prefix.length)))
    if (!Array.isArray(nodeIds) || nodeIds.length < 2 || !nodeIds.every(id => typeof id === 'string')) return null
    return { proxyName, nodeIds, localPort: localPort ? String(localPort) : '' }
  } catch {
    return null
  }
}

export function chainRoute(form: PoolChainForm, pool: BrowserProxy[]) {
  const name = (id: string) => {
    if (!id) return '待选择'
    const proxy = pool.find(item => item.proxyId === id)
    if (!proxy || !isChainMember(proxy)) return '节点失效'
    return proxy.proxyName || id
  }
  return form.nodeIds.map(name).join(' → ')
}

// Reorder generated route names along with the nodes, but keep custom names.
export function editChainNodes(form: PoolChainForm, nodeIds: string[], pool: BrowserProxy[]) {
  const proxyName = form.proxyName === chainRoute(form, pool)
    ? chainRoute({ ...form, nodeIds }, pool)
    : form.proxyName
  return { proxyName, refs: { nodeIds } }
}

export function buildPoolChain(form: PoolChainForm, pool: BrowserProxy[]): ImportCandidate {
  const { nodeIds } = form
  if (nodeIds.length < 2) throw new Error('链式代理至少需要两个节点')
  const available = new Set(pool.filter(isChainMember).map(proxy => proxy.proxyId))
  for (const [index, id] of nodeIds.entries()) {
    if (!available.delete(id)) {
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
    proxyConfig: prefix + encodeURIComponent(JSON.stringify({ nodeIds, localPort })),
  }
}
