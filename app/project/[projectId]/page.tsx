import { redirect, notFound } from 'next/navigation'
import { timed } from '@/lib/timing'
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase-server'
import { adminDb, canManageShop, getOwnedProject } from '@/lib/feeds'
import { loadFeedList } from '@/lib/feedList'
import { ShopFeedsClient } from './ShopFeedsClient'

async function ProjectPage({
  params,
}: {
  params: Promise<{ projectId: string }>
}) {
  const { projectId } = await params

  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await getSessionUser(supabase)
  if (!user) redirect('/login')

  const project = await getOwnedProject(user.id, projectId)
  if (!project) notFound()

  // The list comes with the page (no second request from the browser). On a
  // failure the client fetches it itself, as before.
  const initialFeeds = await loadFeedList(adminDb(), [project.id]).catch(() => null)

  // Changing the source and deleting feeds are for owners and admins (the API
  // refuses everyone else); plain members don't see those buttons. An agency
  // admin with a feed-only grant may delete that one feed.
  const canManage = await canManageShop(user.id, project.account_id)
  const manageableFeedIds = canManage
    ? null
    : (
        await Promise.all(
          (initialFeeds ?? []).map(async (f) => ((await canManageShop(user.id, project.account_id, f.id)) ? f.id : null))
        )
      ).filter((id): id is string => id !== null)

  return (
    <ShopFeedsClient
      projectId={project.id}
      projectName={project.name}
      shopUrl={project.shop_url}
      sourceType={project.source_type ?? 'shopify'}
      feedUrl={project.feed_url}
      connectionStatus={project.connection_status}
      lastVerifiedAt={project.last_verified_at}
      initialFeeds={initialFeeds}
      canManage={canManage}
      manageableFeedIds={manageableFeedIds}
    />
  )
}

export default timed('page shop', ProjectPage)
