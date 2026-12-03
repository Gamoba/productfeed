'use client'

import { useState } from 'react'
import { acceptInviteAction } from './actions'

export function AcceptForm({ token }: { token: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="iv-form">
      {error && <p className="note warn">{error}</p>}
      <button
        type="button"
        className="wl-btn-primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          setError(null)
          const r = await acceptInviteAction(token)
          if (r.error) {
            setError(r.error)
            setBusy(false)
            return
          }
          window.location.assign('/')
        }}
      >
        {busy ? 'Joining…' : 'Accept the invitation'}
      </button>
    </div>
  )
}
