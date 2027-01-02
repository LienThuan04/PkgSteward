import { getTranslations } from "next-intl/server"

import { Container } from "@/components/layout/container"
import { Skeleton } from "@/components/ui/skeleton"

export default async function RootLoading() {
  const t = await getTranslations("boot")

  return (
    <Container className="flex min-w-0 flex-1 flex-col gap-6 py-8 md:py-12 lg:py-16">
      <p role="status" className="sr-only">
        {t("loadingPage")}
      </p>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-10 w-36 rounded-md" />
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <div
            key={index}
            className="flex flex-col gap-3 rounded-md border border-border bg-card p-5"
          >
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-7 w-20" />
            <Skeleton className="h-3 w-36" />
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-card p-4">
        <Skeleton className="h-10 min-w-52 flex-1 rounded-md" />
        <Skeleton className="h-9 w-28 rounded-full" />
        <Skeleton className="h-9 w-28 rounded-full" />
      </div>

      <div className="grid gap-4">
        {[0, 1, 2, 3].map((index) => (
          <div
            key={index}
            className="flex flex-col gap-3 rounded-md border border-border bg-card p-5"
          >
            <div className="flex items-center justify-between gap-4">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-6 w-20 rounded-full" />
            </div>
            <Skeleton className="h-4 w-3/4" />
            <div className="flex flex-wrap gap-2">
              <Skeleton className="h-6 w-16 rounded-full" />
              <Skeleton className="h-6 w-24 rounded-full" />
            </div>
          </div>
        ))}
      </div>
    </Container>
  )
}
