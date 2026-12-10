'use client'

import { SetupStepFooter } from '@/app/components/SetupStepFooter'
import { useState, useTransition } from 'react'
import { resetTitlesWithoutBucket } from './actions'
import { formatNumber } from '@/lib/formatDa'
import { BucketListPanel } from './BucketListPanel'
import { SettingsPanel } from './SettingsPanel'
import { TitleSteps } from './TitleSteps'
import type { OptimizationSettings } from '@/lib/titleOptimizationService'
import type { BucketSummary } from '@/lib/optimizationBuckets'
import './optimize.css'

type Tab = 'buckets' | 'settings'

// Feed › AI Titles, step 1: the buckets (groups of products that share one
// title style). Opening a bucket continues with Scope, Teach and Run.
export function OptimizeClient({
  feedId,
  initialSettings,
  initialBuckets,
  titlesWithoutBucket = 0,
}: {
  feedId: string
  initialSettings: OptimizationSettings
  initialBuckets: BucketSummary[]
  /** Saved titles that belong to no bucket (lib/titleOptimizationService). */
  titlesWithoutBucket?: number
}) {
  const [tab, setTab] = useState<Tab>('buckets')

  return (
    <div className="ts">
      <div className="ts-head">
        <div>
          <h1>AI Titles</h1>
          <p className="ts-lede">
            Split your products into buckets, teach the AI the style for each bucket, and approve the
            titles. You always approve before anything goes live.
          </p>
        </div>
        <div className="ts-seg" role="tablist" aria-label="View">
          {(
            [
              ['buckets', 'Buckets'],
              ['settings', 'Settings'],
            ] as const
          ).map(([v, label]) => (
            <button key={v} type="button" role="tab" aria-selected={tab === v} onClick={() => setTab(v)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'buckets' ? (
        <>
          <TitleSteps current="buckets" feedId={feedId} />
          <OrphanTitles feedId={feedId} initialCount={titlesWithoutBucket} />
          <BucketListPanel feedId={feedId} initialBuckets={initialBuckets} />
        </>
      ) : (
        <section className="card">
          <SettingsPanel feedId={feedId} initialSettings={initialSettings} />
        </section>
      )}

      <SetupStepFooter
        step={3}
        back={{ href: `/feed/${feedId}/filters`, label: 'Back to Include / exclude' }}
        next={{ href: `/feed/${feedId}/google-ads/labels`, label: 'Continue to Labels' }}
      />
    </div>
  )
}

// Titles that belong to no bucket (left by a deleted bucket) still replace the
// title mapping in the feed, and no bucket page shows them. Offered for removal.
function OrphanTitles({ feedId, initialCount }: { feedId: string; initialCount: number }) {
  const [count, setCount] = useState(initialCount)
  const [confirming, setConfirming] = useState(false)
  const [done, setDone] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  if (done !== null) {
    return (
      <p className="ts-orphans st" role="status">
        {formatNumber(done)} {done === 1 ? 'title' : 'titles'} removed. Those products use the title mapping again.
      </p>
    )
  }
  if (count === 0) return null

  const remove = () => {
    setError(null)
    start(async () => {
      const r = await resetTitlesWithoutBucket(feedId)
      if (r.error) setError(r.error)
      else {
        setDone(r.removed ?? count)
        setCount(0)
      }
    })
  }

  return (
    <div className="note warn ts-orphans">
      <p>
        {formatNumber(count)} saved {count === 1 ? 'title belongs' : 'titles belong'} to no bucket, for example from a
        bucket that was deleted. The feed uses them instead of the title mapping.
      </p>
      {error && <p>{error}</p>}
      {confirming ? (
        <div className="ts-orphans-actions">
          <span>This can’t be undone.</span>
          <button type="button" className="ff-btn-ghost" onClick={() => setConfirming(false)} disabled={pending}>
            Cancel
          </button>
          <button type="button" className="ff-btn-primary" onClick={remove} disabled={pending}>
            {pending ? 'Removing…' : `Remove ${formatNumber(count)} ${count === 1 ? 'title' : 'titles'}`}
          </button>
        </div>
      ) : (
        <div className="ts-orphans-actions">
          <button type="button" className="ff-btn-secondary" onClick={() => setConfirming(true)}>
            Remove them and use the mapping
          </button>
        </div>
      )}
    </div>
  )
}
