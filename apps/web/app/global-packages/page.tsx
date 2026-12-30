import { getTranslations } from "next-intl/server"

import { GlobalPackagesPanel } from "@/components/features/global-packages/global-packages-panel"
import { Container } from "@/components/layout/container"
import { getGlobalSnapshot, getLatestGlobalJob } from "@/lib/api/global-packages/global-packages"
import { ApiError, unwrapApiData } from "@/lib/api/response"
import type { InitialGlobalPackagesState } from "@/lib/global-packages/session/global-initial-load"

async function loadInitialGlobalPackages(): Promise<InitialGlobalPackagesState> {
  try {
    const [snapshotEnvelope, latestEnvelope] = await Promise.all([
      getGlobalSnapshot(),
      getLatestGlobalJob(),
    ])
    return {
      kind: "ready",
      snapshot: unwrapApiData(snapshotEnvelope),
      latest: unwrapApiData(latestEnvelope),
    }
  } catch (error) {
    return {
      kind: "error",
      code: error instanceof ApiError ? error.code ?? "BACKEND_UNAVAILABLE" : "BACKEND_UNAVAILABLE",
    }
  }
}

export default async function GlobalPackagesPage() {
  const [t, initial] = await Promise.all([
    getTranslations("globalPackages"),
    loadInitialGlobalPackages(),
  ])

  return (
    <Container className="flex min-w-0 flex-1 flex-col gap-8 py-8 md:py-12 lg:py-16">
      <h1 className="text-heading-xl">{t("title")}</h1>
      <GlobalPackagesPanel
        snapshot={initial.kind === "ready" ? initial.snapshot : null}
        latest={initial.kind === "ready" ? initial.latest : null}
        initialErrorCode={initial.kind === "error" ? initial.code : null}
      />
    </Container>
  )
}
