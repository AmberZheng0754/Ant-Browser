import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, GripVertical, Plus, X } from 'lucide-react'
import { Button } from '../../../../shared/components'
import type { BrowserProxy } from '../../types'
import { parseProxyInfo } from './helpers.clash'
import { isChainMember, type PoolChainForm } from './poolChain'

interface Props {
  pool: BrowserProxy[]
  form: PoolChainForm
  onChange: (patch: Pick<PoolChainForm, 'nodeIds'>) => void
}

interface Choice {
  id: string
  name: string
  detail: string
  search: string
}

function normalize(text: string) {
  return text.normalize('NFKC').toLowerCase()
}

// Prefer contiguous matches. Also allow skipped characters and terms in any order.
function matchRank(text: string, terms: string[]) {
  let rank = 0
  for (const term of terms) {
    if (text.includes(term)) continue
    let pos = 0
    for (const char of term) {
      const index = text.indexOf(char, pos)
      if (index < 0) return -1
      pos = index + char.length
    }
    rank++
  }
  return rank
}

function NodePicker({ label, value, nodes, used, onSelect }: {
  label: string
  value: string
  nodes: Map<string, Choice>
  used: Set<string>
  onSelect: (id: string) => void
}) {
  const listId = useId()
  const input = useRef<HTMLInputElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const selected = nodes.get(value)
  const matches = useMemo(() => {
    if (!open) return []
    const terms = normalize(query).split(/\s+/).filter(Boolean)
    return Array.from(nodes.values())
      .filter(node => node.id === value || !used.has(node.id))
      .map(node => ({ node, rank: matchRank(node.search, terms) }))
      .filter(item => item.rank >= 0)
      .sort((a, b) => a.rank - b.rank)
  }, [nodes, used, value, query, open])

  // Keep the list outside the modal's scrolling container.
  useLayoutEffect(() => {
    if (!open) return
    const position = () => {
      const rect = input.current!.getBoundingClientRect()
      const below = window.innerHeight - rect.bottom
      const above = below < 220 && rect.top > below
      Object.assign(menu.current!.style, {
        left: rect.left + 'px', width: rect.width + 'px',
        maxHeight: Math.min(240, (above ? rect.top : below) - 12) + 'px',
        top: above ? 'auto' : rect.bottom + 4 + 'px',
        bottom: above ? window.innerHeight - rect.top + 4 + 'px' : 'auto',
      })
    }
    position()
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [open])

  useLayoutEffect(() => {
    menu.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active, query, open])

  const choose = (node: Choice) => {
    onSelect(node.id)
    input.current?.blur()
  }

  return (
    <div className="relative min-w-0 flex-1">
      <input type="text" ref={input} role="combobox" aria-label={label} aria-expanded={open}
        aria-controls={open ? listId : undefined} autoComplete="off"
        aria-activedescendant={matches[active] ? listId + '-' + active : undefined}
        value={open ? query : selected ? selected.name + ' · ' + selected.detail : ''}
        title={selected ? selected.name + ' · ' + selected.detail : undefined}
        placeholder={open ? '搜索名称、分组、协议或地址' : value ? '节点失效，请重新选择' : '选择或搜索节点'}
        className="h-9 w-full truncate rounded-md border border-[var(--button-secondary-border)] bg-[var(--color-bg-surface)] pl-3 pr-8 text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-secondary)] focus:outline-none focus:ring-1 focus:ring-[var(--color-accent)]"
        onFocus={() => { setOpen(true); setQuery(''); setActive(0) }}
        onBlur={() => setOpen(false)}
        onChange={event => { setQuery(event.target.value); setActive(0) }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape') {
            event.stopPropagation()
            input.current?.blur()
          } else if (event.key === 'Enter') {
            event.preventDefault()
            if (matches[active]) choose(matches[active].node)
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setActive(Math.max(0, Math.min(matches.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1))))
          }
        }} />
      <ChevronDown size={15} className="pointer-events-none absolute right-2.5 top-2.5 text-[var(--color-text-secondary)]" />
      {open && createPortal(
        <div role="listbox" id={listId} ref={menu} aria-label={label}
          className="fixed z-[10010] overflow-y-auto overscroll-contain rounded-md border border-[var(--button-secondary-border)] bg-[var(--color-bg-surface)] p-1 shadow-xl"
          onMouseDown={event => event.preventDefault()}>
          {matches.map(({ node }, index) => (
            <div role="option" key={node.id} id={listId + '-' + index} aria-selected={node.id === value}
              onMouseMove={() => setActive(index)} onClick={() => choose(node)}
              className={`cursor-pointer rounded px-2 py-1.5 text-sm text-[var(--color-text-primary)] ${index === active ? 'bg-[var(--button-secondary-bg)]' : ''}`}>
              <div className="break-words font-medium">{node.name}</div>
              <div className="break-all text-xs text-[var(--color-text-secondary)]">{node.detail}</div>
            </div>
          ))}
          {!matches.length && <div className="p-2 text-sm text-[var(--color-text-secondary)]">没有匹配的可用节点</div>}
        </div>, document.body)}
    </div>
  )
}

export function PoolChainFields({ pool, form: { nodeIds }, onChange }: Props) {
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null)
  const list = useRef<HTMLOListElement>(null)
  const nodes = useMemo(() => new Map(pool.filter(isChainMember).map(proxy => {
    const { type, server, port } = parseProxyInfo(proxy.proxyConfig)
    const name = proxy.proxyName || proxy.proxyId
    const address = server && server !== '-' ? server + (port ? ':' + port : '') : ''
    const detail = [proxy.groupName, type.toUpperCase(), address].filter(Boolean).join(' · ')
    return [proxy.proxyId, { id: proxy.proxyId, name, detail, search: normalize(name + ' ' + detail) }]
  })), [pool])
  const used = useMemo(() => new Set(nodeIds), [nodeIds])
  const last = nodeIds.length - 1
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to > last) return
    const next = nodeIds.slice()
    next.splice(to, 0, ...next.splice(from, 1))
    onChange({ nodeIds: next })
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-[var(--color-text-secondary)]">共 {nodeIds.length} 层 · 拖动左侧手柄调整顺序</span>
        <Button type="button" size="sm" variant="secondary" disabled={nodeIds.length >= nodes.size}
          title={nodeIds.length >= nodes.size ? '请先导入更多可用节点' : '在出口前插入一层'}
          onClick={() => {
            onChange({ nodeIds: [...nodeIds.slice(0, last), '', nodeIds[last]] })
            requestAnimationFrame(() => list.current?.children[last]?.querySelector('input')?.focus())
          }}>
          <Plus size={14} />添加中转
        </Button>
      </div>
      {nodes.size < 2 && <p className="text-sm text-[var(--color-text-secondary)]">请先通过订阅或 HTTP / SOCKS5 导入至少两个可用节点。</p>}
      <ol ref={list} className="space-y-1">
        {nodeIds.map((id, index) => {
          const role = index === 0 ? '入口' : index === last ? '出口' : '中转'
          const label = `第 ${index + 1} 层 · ${role}`
          const target = drag?.to === index && drag.from !== index
          return (
            <li key={index}
              className={`flex items-center gap-2 rounded-md border-y-2 py-1 ${drag?.from === index ? 'opacity-50' : ''}`}
              style={{
                borderTopColor: target && drag.from > index ? 'var(--color-accent)' : 'transparent',
                borderBottomColor: target && drag.from < index ? 'var(--color-accent)' : 'transparent',
              }}
              onDragOver={event => {
                if (!drag) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                if (drag.to !== index) setDrag({ ...drag, to: index })
              }}
              onDrop={event => {
                if (!drag) return
                event.preventDefault()
                move(drag.from, index)
                setDrag(null)
              }}>
              <button type="button" draggable aria-label={'移动' + label} title="拖动或按上下方向键调整顺序"
                className="cursor-grab rounded py-2 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] active:cursor-grabbing"
                onDragStart={event => {
                  event.dataTransfer.effectAllowed = 'move'
                  event.dataTransfer.setData('application/x-ant-chain-index', String(index))
                  event.dataTransfer.setDragImage(event.currentTarget.parentElement!, 12, 20)
                  setDrag({ from: index, to: index })
                }}
                onDragEnd={() => setDrag(null)}
                onKeyDown={event => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                  event.preventDefault()
                  const to = index + (event.key === 'ArrowUp' ? -1 : 1)
                  move(index, to)
                  list.current?.children[to]?.querySelector('button')?.focus()
                }}>
                <GripVertical size={18} />
              </button>
              <span className="whitespace-nowrap text-sm font-medium text-[var(--color-text-primary)]">
                <span className="mr-1.5 tabular-nums text-[var(--color-text-secondary)]">{index + 1}</span>{role}
              </span>
              <NodePicker label={label} value={id} nodes={nodes} used={used}
                onSelect={next => onChange({ nodeIds: nodeIds.map((item, i) => i === index ? next : item) })} />
              {nodeIds.length > 2 && (
                <button type="button" aria-label={'移除' + label} title="从链路移除"
                  className="rounded p-1 text-[var(--color-text-secondary)] hover:text-[var(--color-error)]"
                  onClick={() => onChange({ nodeIds: nodeIds.filter((_, i) => i !== index) })}>
                  <X size={16} />
                </button>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
