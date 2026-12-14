import { SettingsWorkspace } from "@/components/features/settings/settings-workspace"
import { getSettings } from "@/lib/api/settings/settings"
import { isSettingsCategoryId } from "@/lib/settings/settings-registry"

export const dynamic = "force-dynamic"

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const [resolvedParams, snapshotResult] = await Promise.all([
    searchParams,
    getSettings().catch(() => null),
  ])
  const initialSnapshot = snapshotResult?.data ?? null
  const rawTab = resolvedParams.tab
  const tabParam = Array.isArray(rawTab) ? rawTab[0] : rawTab
  const initialTab = isSettingsCategoryId(tabParam) ? tabParam : "appearance"

  return (
    <SettingsWorkspace
      variant="page"
      initialSnapshot={initialSnapshot}
      initialTab={initialTab}
    />
  )
}
