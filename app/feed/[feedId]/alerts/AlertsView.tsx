'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { Icon } from '@/app/components/shell/icons'
import type { AlertBlocked, AlertCell, AlertColumn, AlertRow, AlertTabKey, AlertView } from '@/lib/productAlerts'

type Props = {
  tabs: { key: AlertTabKey; label: string }[]
  views: Record<AlertTabKey, AlertView | AlertBlocked>
  initialTab: AlertTabKey
  feedId: string
}

const isBlocked = (v: AlertView | AlertBlocked): v is AlertBlocked => 'blocked' in v

const fmt = (n: number) => n.toLocaleString('en-GB')

export function AlertsView({ tabs, views, initialTab, feedId }: Props) {
  const [tab, setTab] = useState<AlertTabKey>(initialTab)
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')

  const view = views[tab]

  const pick = (key: AlertTabKey) => {
    setTab(key)
    setFilter('all')
    setQuery('')
    // Keep the tab in the address, so a reload or a shared link opens it.
    const url = new URL(window.location.href)
    url.searchParams.set('tab', key)
    window.history.replaceState(null, '', url)
  }

  const rows = useMemo(() => {
    if (isBlocked(view)) return []
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    return view.rows.filter((r) => {
      if (filter !== 'all' && r.group !== filter) return false
      if (!terms.length) return true
      const hay = [r.title, r.variant, r.sub, r.key].filter(Boolean).join(' ').toLowerCase()
      return terms.every((t) => hay.includes(t))
    })
  }, [view, filter, query])

  return (
    <>
      <div className="pa-tabs" role="tablist" aria-label="Alert lists">
        {tabs.map((t) => {
          const v = views[t.key]
          const on = t.key === tab
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={on}
              className="pa-tab"
              onClick={() => pick(t.key)}
            >
              {t.label}
              {!isBlocked(v) && <span className="pa-tab-n">{fmt(v.count)}</span>}
            </button>
          )
        })}
      </div>

      {isBlocked(view) ? (
        <section className="card pa-empty" role="tabpanel">
          <h3>{tabs.find((t) => t.key === tab)?.label}</h3>
          <p>{view.blocked}</p>
          {view.action && (
            <Link href={`/feed/${feedId}/${view.action.path}`} className="wl-btn-primary">
              {view.action.label}
            </Link>
          )}
        </section>
      ) : (
        <div className="pa-panel" role="tabpanel">
          <p className="pa-rule">{view.rule}</p>

          <section className="card pa-stats" aria-label="Summary">
            {view.stats.map((s) => (
              <div key={s.label}>
                <span>{s.label}</span>
                <strong className={s.red ? 'pa-red' : undefined}>{s.value}</strong>
                <small>{s.small}</small>
              </div>
            ))}
          </section>

          {view.rows.length > 0 && (
            <div className="pa-tools">
              <div className="pa-chips" role="group" aria-label="Show">
                {view.chips.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    aria-pressed={c.key === filter}
                    onClick={() => setFilter(c.key)}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              <label className="pa-search">
                <Icon name="search" size={14} />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  aria-label="Search items"
                  placeholder="Search by title, variant or ID"
                />
              </label>
            </div>
          )}

          <section className="card flush pa-card">
            <div className="pa-card-h">
              <h3>{view.title}</h3>
              <small>{view.note}</small>
            </div>

            {view.rows.length === 0 ? (
              <p className="pa-none">{view.none}</p>
            ) : rows.length === 0 ? (
              <p className="pa-none">{query.trim() ? 'No items match the search.' : 'No items in this group.'}</p>
            ) : (
              <>
                <Table columns={view.columns} rows={rows} title={view.title} />
                <List columns={view.columns} rows={rows} />
              </>
            )}

            {(view.foot || view.count > view.rows.length) && (
              <p className="pa-foot">
                {view.count > view.rows.length && `Showing the first ${fmt(view.rows.length)} of ${fmt(view.count)}. `}
                {view.foot}
              </p>
            )}
          </section>
        </div>
      )}
    </>
  )
}

// ── pieces ───────────────────────────────────────────────────────────────────

function Cell({ cell }: { cell: AlertCell }) {
  if (cell.pill) return <span className={`pa-pill ${cell.pill}`}>{cell.text}</span>
  return <span className={cell.tone ? `pa-${cell.tone}` : undefined}>{cell.text}</span>
}

function Thumb({ src }: { src: string | null }) {
  if (!src) {
    return (
      <span className="pa-thumb pa-thumb-none" aria-hidden="true">
        <Icon name="image" size={16} />
      </span>
    )
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" className="pa-thumb" loading="lazy" />
}

function Item({ row }: { row: AlertRow }) {
  return (
    <span className="pa-item">
      <Thumb src={row.image} />
      <span className="pa-item-t">
        <b>{row.title}</b>
        {row.variant && <span>{row.variant}</span>}
        {row.sub && <small>{row.sub}</small>}
      </span>
    </span>
  )
}

/** Desktop: one table, the item first. More than six columns makes it compact. */
function Table({ columns, rows, title }: { columns: AlertColumn[]; rows: AlertRow[]; title: string }) {
  const compact = columns.length > 6
  return (
    <div className="pa-tablewrap">
      <table className={`pa-table${compact ? ' compact' : ''}`} aria-label={title}>
        <thead>
          <tr>
            <th scope="col">Item</th>
            {columns.map((c) => (
              <th key={c.label} scope="col" className={c.align === 'right' ? 'r' : undefined}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td>
                <Item row={r} />
              </td>
              {r.cells.map((cell, i) => {
                const col = columns[i]
                const cls = [col?.align === 'right' ? 'r' : '', col?.kind === 'note' ? 'note' : ''].filter(Boolean).join(' ')
                return (
                  <td key={i} className={cls || undefined}>
                    <Cell cell={cell} />
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Phone: a card per item, the status under the title and the numbers in a grid. */
function List({ columns, rows }: { columns: AlertColumn[]; rows: AlertRow[] }) {
  return (
    <ul className="pa-list">
      {rows.map((r) => {
        const pill = r.cells.find((c, i) => columns[i]?.kind === 'pill')
        const note = r.cells.find((c, i) => columns[i]?.kind === 'note')
        const metrics = r.cells
          .map((cell, i) => ({ cell, col: columns[i] }))
          .filter(({ col }) => col && (col.kind === 'num' || col.kind === 'text'))
        return (
          <li key={r.key}>
            <div className="pa-list-top">
              <Thumb src={r.image} />
              <span className="pa-item-t">
                <b>{r.title}</b>
                {r.variant && <span>{r.variant}</span>}
                {pill && <Cell cell={pill} />}
              </span>
            </div>
            {metrics.length > 0 && (
              <div className="pa-metrics">
                {metrics.map(({ cell, col }) => (
                  <span key={col.label}>
                    <small>{col.short || col.label}</small>
                    <Cell cell={cell} />
                  </span>
                ))}
              </div>
            )}
            {note && (
              <p className={note.tone === 'strong' ? 'pa-strong' : undefined}>{note.text}</p>
            )}
          </li>
        )
      })}
    </ul>
  )
}
