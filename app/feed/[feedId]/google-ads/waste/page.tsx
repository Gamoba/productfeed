import { redirect } from 'next/navigation'

// Wasted spend is a tab on Product alerts now (2 Dec. 2026). The old address
// still works for bookmarks and links.
export default async function WastedSpendRedirect({ params }: { params: Promise<{ feedId: string }> }) {
  const { feedId } = await params
  redirect(`/feed/${feedId}/alerts?tab=waste`)
}
