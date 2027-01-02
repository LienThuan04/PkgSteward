"use client"

import { CheckIcon, InfoIcon, LockIcon, LockOpenIcon, MinusIcon, RefreshCwIcon } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"

import { DiskSize } from "@/components/features/disk-usage/disk-usage-items"
import { CopyPathButton } from "@/components/shared/copy-path-button"
import { OpenInExplorerButton } from "@/components/shared/open-in-explorer-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { ScannedProject } from "@/lib/api/types"
import { refreshBrowserProject } from "@/lib/api/scans/scan-browser"
import { useDateFormat } from "@/hooks/use-date-format"
import { useNavigationContinuity } from "@/hooks/use-navigation-continuity"
import { diskRowBarWidthPercent } from "@/lib/disk-usage/disk-usage-metrics"
import { projectDisplayName } from "@/lib/projects/list/project-list"
import { projectDetailHref } from "@/lib/projects/detail/project-detail-list"
import { appendReturnContext } from "@/lib/ui/navigation/navigation-targets"

interface ProjectItemsProps {
  projects: readonly ScannedProject[]
  referenceTime: string
  maxNodeModulesBytes?: number
}

function ProjectLockfile({ project }: { project: ScannedProject }) {
  const t = useTranslations("projects")
  return project.hasLockfile ? (
    <Badge variant="success" className="h-auto min-h-6 max-w-full whitespace-normal">
      <LockIcon aria-hidden="true" />
      {t("lockfile.present")}
    </Badge>
  ) : (
    <Badge variant="outline" className="h-auto min-h-6 max-w-full whitespace-normal">
      <LockOpenIcon aria-hidden="true" />
      {t("lockfile.missing")}
    </Badge>
  )
}

function ProjectManager({ project }: { project: ScannedProject }) {
  const t = useTranslations("projects")
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge variant="secondary">{project.packageManager ?? t("manager.unknown")}</Badge>
      {project.detectedEcosystems?.map((eco) => (
        <Badge
          key={`${eco.pluginId}:${eco.ecosystem}`}
          variant="outline"
          title={`${eco.label}: ${eco.matchedManifests.join(", ")}`}
        >
          {eco.ecosystem}
        </Badge>
      ))}
    </div>
  )
}

function ProjectNodeModules({ project, maxBytes }: { project: ScannedProject; maxBytes: number }) {
  const t = useTranslations("projects")
  const { formatTimestamp } = useDateFormat()
  const { exists, sizeBytes, sizeMeasuredAt } = project.nodeModules
  const barWidth = exists ? diskRowBarWidthPercent(sizeBytes, maxBytes) : 0

  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5 text-body-sm">
      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
        {exists ? <CheckIcon aria-hidden="true" className="size-4 shrink-0" /> : <MinusIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
        {exists ? (
          sizeBytes != null ? (
            <span className="tabular-nums"><DiskSize bytes={sizeBytes} /></span>
          ) : (
            t("nodeModules.present")
          )
        ) : (
          <span className="font-normal text-muted-foreground">{t("nodeModules.missing")}</span>
        )}
      </span>
      {barWidth > 0 ? (
        <div className="h-1.5 w-full max-w-28 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
          <div className="h-full rounded-full bg-foreground" style={{ width: `${barWidth}%` }} />
        </div>
      ) : null}
      {exists && sizeBytes != null && sizeMeasuredAt ? (
        <p className="text-caption text-muted-foreground [overflow-wrap:anywhere]">
          {t("nodeModules.measuredAt")}{" "}
          <time dateTime={sizeMeasuredAt}>
            {formatTimestamp(sizeMeasuredAt)}
          </time>
        </p>
      ) : null}
    </div>
  )
}

// Hành động của 1 dự án: hiện dạng nút (có icon) để người dùng nhận ra là bấm được.
function ProjectActions({
  project,
  returnTo,
  originId,
  refreshing,
  refreshBusy,
  onRefresh,
}: {
  project: ScannedProject
  returnTo: string
  originId: string | null
  refreshing: boolean
  refreshBusy: boolean
  onRefresh: (project: ScannedProject) => void
}) {
  const t = useTranslations("projects")
  const name = projectDisplayName(project)
  const refreshLabel = t(refreshing ? "actions.refreshingProject" : "actions.refreshProject")
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Button asChild variant="secondary" size="sm" className="h-auto min-h-9 max-w-full whitespace-normal">
        <Link
          href={appendReturnContext(projectDetailHref(project.path), { returnTo, originId })}
          prefetch={false}
          aria-label={t("viewDetailsOf", { name })}
        >
          <InfoIcon data-icon="inline-start" aria-hidden="true" />
          {t("viewDetails")}
        </Link>
      </Button>
      <CopyPathButton path={project.path} />
      <OpenInExplorerButton path={project.path} />
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={refreshBusy}
            aria-busy={refreshing || undefined}
            aria-label={t("actions.refreshProjectAria", { name })}
            onClick={() => onRefresh(project)}
          >
            <RefreshCwIcon
              aria-hidden="true"
              className={refreshing ? "animate-spin" : undefined}
            />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{refreshLabel}</TooltipContent>
      </Tooltip>
    </div>
  )
}

function ProjectActivity({ date, referenceTime }: { date: string; referenceTime: string }) {
  const { formatTimestamp } = useDateFormat()
  return <time dateTime={date}>{formatTimestamp(date, { now: referenceTime })}</time>
}

export function ProjectItems({ projects, referenceTime, maxNodeModulesBytes = 0 }: ProjectItemsProps) {
  const t = useTranslations("projects")
  const router = useRouter()
  const [refreshingPath, setRefreshingPath] = useState<string | null>(null)
  const { hydrated, currentUrl, entryId } = useNavigationContinuity()
  const returnTo = hydrated ? currentUrl : "/"
  const originId = hydrated ? entryId : null

  async function handleRefreshProject(project: ScannedProject) {
    if (refreshingPath !== null) return
    const name = projectDisplayName(project)
    setRefreshingPath(project.path)
    try {
      const result = await refreshBrowserProject(project.path)
      if (result.status === "removed" || result.status === "inaccessible") {
        toast.info(t("actions.projectRefreshRemoved", { name }))
      } else {
        toast.success(t("actions.projectRefreshed", { name }))
      }
      router.refresh()
    } catch {
      toast.error(t("actions.projectRefreshFailed", { name }))
    } finally {
      setRefreshingPath(null)
    }
  }

  return (
    <>
      <div className="hidden min-w-0 rounded-md border border-border bg-card text-card-foreground lg:block">
        <Table className="table-fixed">
          <TableCaption className="sr-only">{t("listLabel")}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead className="w-1/3" scope="col">{t("columns.project")}</TableHead>
              <TableHead className="whitespace-normal" scope="col">{t("columns.manager")}</TableHead>
              <TableHead className="whitespace-normal" scope="col">{t("columns.lockfile")}</TableHead>
              <TableHead className="whitespace-normal" scope="col">{t("columns.nodeModules")}</TableHead>
              <TableHead className="whitespace-normal" scope="col">{t("columns.activity")}</TableHead>
              <TableHead className="w-56 whitespace-normal" scope="col">{t("columns.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {projects.map((project) => {
              const detailHref = appendReturnContext(projectDetailHref(project.path), { returnTo, originId })
              return (
                <TableRow key={project.path}>
                  <TableCell className="min-w-0 align-top whitespace-normal">
                    <Link
                      href={detailHref}
                      prefetch={false}
                      className="inline-block rounded-sm font-semibold text-foreground underline-offset-4 hover:underline focus-ring [overflow-wrap:anywhere]"
                    >
                      {projectDisplayName(project)}
                    </Link>
                    <p className="mt-1 font-mono text-caption text-muted-foreground [overflow-wrap:anywhere]">{project.path}</p>
                  </TableCell>
                  <TableCell className="align-top whitespace-normal"><ProjectManager project={project} /></TableCell>
                  <TableCell className="align-top whitespace-normal"><ProjectLockfile project={project} /></TableCell>
                  <TableCell className="align-top whitespace-normal">
                    <ProjectNodeModules project={project} maxBytes={maxNodeModulesBytes} />
                  </TableCell>
                  <TableCell className="align-top text-muted-foreground whitespace-normal">
                    <ProjectActivity date={project.lastActivityAt} referenceTime={referenceTime} />
                  </TableCell>
                  <TableCell className="align-top whitespace-normal">
                    <ProjectActions
                      project={project}
                      returnTo={returnTo}
                      originId={originId}
                      refreshing={refreshingPath === project.path}
                      refreshBusy={refreshingPath !== null}
                      onRefresh={(target) => {
                        void handleRefreshProject(target)
                      }}
                    />
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>

      <ul className="grid min-w-0 gap-3 lg:hidden" aria-label={t("listLabel")}>
        {projects.map((project) => (
          <li key={project.path} className="min-w-0">
            <Card className="border border-border">
              <CardHeader className="min-w-0">
                <CardTitle className="min-w-0 [overflow-wrap:anywhere]">
                  <Link
                    href={appendReturnContext(projectDetailHref(project.path), { returnTo, originId })}
                    prefetch={false}
                    className="inline-block rounded-sm underline-offset-4 hover:underline focus-ring"
                  >
                    {projectDisplayName(project)}
                  </Link>
                </CardTitle>
                <p className="min-w-0 font-mono text-caption text-muted-foreground [overflow-wrap:anywhere]">{project.path}</p>
                <div className="pt-1">
                  <ProjectActions
                    project={project}
                    returnTo={returnTo}
                    originId={originId}
                    refreshing={refreshingPath === project.path}
                    refreshBusy={refreshingPath !== null}
                    onRefresh={(target) => {
                      void handleRefreshProject(target)
                    }}
                  />
                </div>
              </CardHeader>
              <CardContent>
                <dl className="flex flex-col gap-3 text-body-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <dt className="text-caption text-muted-foreground">{t("columns.manager")}</dt>
                    <dd><ProjectManager project={project} /></dd>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <dt className="text-caption text-muted-foreground">{t("columns.lockfile")}</dt>
                    <dd><ProjectLockfile project={project} /></dd>
                  </div>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <dt className="text-caption text-muted-foreground">{t("columns.nodeModules")}</dt>
                    <dd><ProjectNodeModules project={project} maxBytes={maxNodeModulesBytes} /></dd>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <dt className="text-caption text-muted-foreground">{t("columns.activity")}</dt>
                    <dd><ProjectActivity date={project.lastActivityAt} referenceTime={referenceTime} /></dd>
                  </div>
                </dl>
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>
    </>
  )
}
