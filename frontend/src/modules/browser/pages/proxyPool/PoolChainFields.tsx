import { useMemo, useState } from 'react'
import { ArrowUpDown } from 'lucide-react'
import { Button, FormItem, Input, Select } from '../../../../shared/components'
import type { BrowserProxy } from '../../types'
import { parseProxyInfo } from './helpers.clash'
import { isChainMember, type PoolChainForm } from './poolChain'

interface Props {
  pool: BrowserProxy[]
  form: PoolChainForm
  onChange: (patch: Partial<PoolChainForm>) => void
}

export function PoolChainFields({ pool, form, onChange }: Props) {
  const [filter, setFilter] = useState('')
  const nodes = useMemo(() => pool.filter(isChainMember).map(proxy => {
    const { type, server, port } = parseProxyInfo(proxy.proxyConfig)
    const name = proxy.proxyName || proxy.proxyId
    const address = server && server !== '-' ? server + (port ? ':' + port : '') : ''
    const label = [name, proxy.groupName, type.toUpperCase(), address].filter(Boolean).join(' · ')
    return { value: proxy.proxyId, label }
  }), [pool])
  const query = filter.trim().toLowerCase()
  const { firstId, secondId } = form
  const options = (selected: string, other: string) => {
    const missing = selected && !nodes.some(n => n.value === selected)
    return [
      { value: '', label: '选择已导入节点' },
      ...(missing ? [{ value: selected, label: '节点失效，请重新选择' }] : []),
      ...nodes.filter(n => n.value === selected || (n.value !== other && n.label.toLowerCase().includes(query))),
    ]
  }
  return (
    <div className="space-y-3">
      {nodes.length < 2 ? (
        <p className="text-sm text-[var(--color-text-secondary)]">请先通过订阅或 HTTP / SOCKS5 导入至少两个可用节点。</p>
      ) : (
        <Input type="search" aria-label="筛选链式代理节点" placeholder="搜索节点名称、分组、协议或地址"
          value={filter} onChange={event => setFilter(event.target.value)} />
      )}
      <FormItem label="第一跳 · 入口" required>
        <Select aria-label="第一跳入口" value={firstId} options={options(firstId, secondId)}
          onChange={event => onChange({ firstId: event.target.value })} />
      </FormItem>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-[var(--color-text-secondary)]">浏览器 → 入口 → 出口 → 目标网站</span>
        <Button type="button" size="sm" variant="secondary" disabled={!firstId || !secondId}
          onClick={() => onChange({ firstId: secondId, secondId: firstId })}>
          <ArrowUpDown size={14} />交换顺序
        </Button>
      </div>
      <FormItem label="第二跳 · 出口" required>
        <Select aria-label="第二跳出口" value={secondId} options={options(secondId, firstId)}
          onChange={event => onChange({ secondId: event.target.value })} />
      </FormItem>
    </div>
  )
}
