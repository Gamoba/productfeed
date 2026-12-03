'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { polyfillCountryFlagEmojis } from 'country-flag-emoji-polyfill'
import { Sidebar } from './shell/Sidebar'
import { TopBar } from './shell/TopBar'
import { useShell } from './shell/useShell'
import './shell/shell.css'

// Pages that render without the shell.
const NO_SHELL = ['/login', '/signup', '/auth/invite', '/oauth/consent', '/mcc/accept', '/invite/accept']

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  // Windows has no flag emoji (🇩🇰 shows as "DK"). Where flags are missing, this
  // loads a small font with just the flags (self-hosted, see public/fonts);
  // --font lists it first, and its unicode-range limits it to flag characters.
  useEffect(() => {
    polyfillCountryFlagEmojis('Twemoji Country Flags', '/fonts/TwemojiCountryFlags.woff2')
  }, [])
  if (NO_SHELL.includes(pathname)) return <>{children}</>
  return <Shell pathname={pathname}>{children}</Shell>
}

function Shell({ pathname, children }: { pathname: string; children: React.ReactNode }) {
  const shell = useShell(pathname)
  // No usable account (no plan, or it ended): Billing is the only page.
  const blocked = shell.data?.blocked === true && pathname !== '/billing'
  useEffect(() => {
    if (blocked) window.location.replace('/billing')
  }, [blocked])
  if (blocked) return null
  return (
    <div className="shell">
      <Sidebar shell={shell} pathname={pathname} />
      <TopBar shell={shell} pathname={pathname} />
      <main className="shell-main">{children}</main>
    </div>
  )
}
