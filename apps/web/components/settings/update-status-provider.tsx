"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { toast } from "sonner"
import { useTranslations } from "next-intl"

import {
  useSettingsActionsOptional,
  useSettingsOptional,
} from "@/components/settings/settings-provider"
import {
  executeBrowserUpdateApply,
  getBrowserUpdateStatus,
  previewBrowserUpdateApply,
  refreshBrowserUpdateStatus,
} from "@/lib/api/settings/settings-browser"
import { resolveSettingsErrorKey } from "@/lib/settings/validation/settings-error"
import type {
  UpdateApplyPreviewResponse,
  UpdateStatusResponse,
} from "@/lib/settings/types"
import { evaluateRestartPollResult, resolveUpdateErrorKey } from "@/lib/settings/runtime/update-status"

export interface RestartingState {
  currentVersion: string
  targetVersion: string
  command: string
  phase: "restarting" | "timeout"
}

export interface UpdateStatusContextValue {
  updateStatus: UpdateStatusResponse | null
  loadingStatus: boolean
  refreshingStatus: boolean
  savingAutoCheck: boolean
  dialogOpen: boolean
  preview: UpdateApplyPreviewResponse | null
  previewLoading: boolean
  previewError: string | null
  executingRestart: boolean
  restartingState: RestartingState | null
  checkNow: () => Promise<UpdateStatusResponse | null>
  toggleAutoCheck: (next: boolean) => Promise<void>
  openUpdateDialog: () => void
  closeUpdateDialog: () => void
  reloadPreview: () => Promise<void>
  startRestartToUpdate: () => Promise<void>
  retryReconnect: () => void
  dismissRestartOverlay: () => void
}

const RESTART_POLL_INITIAL_DELAY_MS = 1500
const RESTART_POLL_INTERVAL_MS = 1500
const RESTART_POLL_MAX_DURATION_MS = 120_000

const UpdateStatusContext = createContext<UpdateStatusContextValue | null>(null)

export function UpdateStatusProvider({ children }: { children: React.ReactNode }) {
  const settings = useSettingsOptional()
  const settingsActions = useSettingsActionsOptional()
  const t = useTranslations("settings.server")
  const tSettings = useTranslations("settings")
  const tUpdateDialog = useTranslations("settings.updateDialog")

  const behavior = settings?.behavior
  const snapshot = settings?.snapshot ?? null
  const settingsLoading = settings?.loading ?? false
  const autoCheckSetting = behavior?.checkForUpdates ?? false
  const historyHash = snapshot?.history?.currentHash ?? ""
  const syncKey = snapshot ? `${autoCheckSetting}:${historyHash}` : null

  const [updateStatus, setUpdateStatus] = useState<UpdateStatusResponse | null>(null)
  const [resolvedAutoCheck, setResolvedAutoCheck] = useState<boolean | null>(null)
  const [refreshingStatus, setRefreshingStatus] = useState(false)
  const [savingAutoCheck, setSavingAutoCheck] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [preview, setPreview] = useState<UpdateApplyPreviewResponse | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [executingRestart, setExecutingRestart] = useState(false)
  const [restartingState, setRestartingState] = useState<RestartingState | null>(null)

  const mountedRef = useRef(true)
  const lastFetchedKeyRef = useRef<string | null>(null)
  const autoCheckTogglingRef = useRef(false)
  const reqIdRef = useRef(0)
  const refreshSeqRef = useRef(0)
  const previewSeqRef = useRef(0)
  const statusAbortRef = useRef<AbortController | null>(null)
  const previewAbortRef = useRef<AbortController | null>(null)

  const loadingStatus =
    snapshot === null ? settingsLoading : resolvedAutoCheck !== autoCheckSetting

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      statusAbortRef.current?.abort()
      previewAbortRef.current?.abort()
      lastFetchedKeyRef.current = null
    }
  }, [])

  const loadUpdateStatus = useCallback(async (forAutoCheck: boolean, fetchKey: string) => {
    statusAbortRef.current?.abort()
    const controller = new AbortController()
    statusAbortRef.current = controller
    const reqId = ++reqIdRef.current
    lastFetchedKeyRef.current = fetchKey

    try {
      const res = await getBrowserUpdateStatus(controller.signal)
      if (!controller.signal.aborted && mountedRef.current && reqId === reqIdRef.current) {
        setUpdateStatus(res)
        setResolvedAutoCheck(forAutoCheck)
      }
    } catch {
      if (!controller.signal.aborted && mountedRef.current && reqId === reqIdRef.current) {
        setResolvedAutoCheck(forAutoCheck)
      }
    }
  }, [])

  useEffect(() => {
    if (!syncKey || autoCheckTogglingRef.current) return
    if (lastFetchedKeyRef.current === syncKey) return
    void loadUpdateStatus(autoCheckSetting, syncKey)
  }, [autoCheckSetting, loadUpdateStatus, syncKey])

  const toggleAutoCheck = useCallback(
    async (next: boolean) => {
      if (!settingsActions) return
      autoCheckTogglingRef.current = true
      setSavingAutoCheck(true)
      try {
        const saved = await settingsActions.updatePreferences({
          behavior: { checkForUpdates: next },
        })
        if (saved && mountedRef.current) {
          const committed = saved.document.behavior.checkForUpdates
          const nextKey = `${committed}:${saved.history?.currentHash ?? ""}`
          await loadUpdateStatus(committed, nextKey)
        }
      } finally {
        autoCheckTogglingRef.current = false
        if (mountedRef.current) {
          setSavingAutoCheck(false)
        }
      }
    },
    [loadUpdateStatus, settingsActions]
  )

  const reloadPreview = useCallback(async () => {
    previewAbortRef.current?.abort()
    const controller = new AbortController()
    previewAbortRef.current = controller
    const seq = ++previewSeqRef.current
    setPreviewLoading(true)
    setPreviewError(null)
    try {
      const res = await previewBrowserUpdateApply(controller.signal)
      if (!controller.signal.aborted && mountedRef.current && seq === previewSeqRef.current) {
        setPreview(res)
      }
    } catch (err) {
      if (!controller.signal.aborted && mountedRef.current && seq === previewSeqRef.current) {
        setPreview(null)
        setPreviewError(tSettings(resolveSettingsErrorKey(err, "refreshFailed")))
      }
    } finally {
      if (mountedRef.current && seq === previewSeqRef.current) {
        setPreviewLoading(false)
      }
    }
  }, [tSettings])

  const checkNow = useCallback(async (): Promise<UpdateStatusResponse | null> => {
    statusAbortRef.current?.abort()
    const controller = new AbortController()
    statusAbortRef.current = controller
    const reqId = ++reqIdRef.current
    const myRefreshId = ++refreshSeqRef.current
    setRefreshingStatus(true)

    try {
      const next = await refreshBrowserUpdateStatus(controller.signal)
      if (!controller.signal.aborted && mountedRef.current && reqId === reqIdRef.current) {
        setUpdateStatus(next)
        setResolvedAutoCheck(autoCheckSetting)
        if (syncKey) {
          lastFetchedKeyRef.current = syncKey
        }
        if (next.status === "error" && next.error) {
          toast.error(
            t("updates.errorPrefix", {
              reason: t(`updates.errors.${resolveUpdateErrorKey(next.error)}`),
            })
          )
        } else if (dialogOpen && next.updateAvailable) {
          void reloadPreview()
        }
        return next
      }
      return null
    } catch (err) {
      if (!controller.signal.aborted && mountedRef.current && reqId === reqIdRef.current) {
        toast.error(tSettings(resolveSettingsErrorKey(err, "refreshFailed")))
      }
      return null
    } finally {
      if (mountedRef.current && myRefreshId === refreshSeqRef.current) {
        setRefreshingStatus(false)
      }
    }
  }, [autoCheckSetting, dialogOpen, reloadPreview, syncKey, t, tSettings])

  const openUpdateDialog = useCallback(() => {
    setDialogOpen(true)
    void reloadPreview()
  }, [reloadPreview])

  const closeUpdateDialog = useCallback(() => {
    previewAbortRef.current?.abort()
    setDialogOpen(false)
  }, [])

  const startRestartToUpdate = useCallback(async () => {
    if (!preview?.canExecute || !preview.previewId || preview.activeOperationsBusy) {
      return
    }
    setExecutingRestart(true)
    try {
      const res = await executeBrowserUpdateApply({
        previewId: preview.previewId,
        confirm: true,
      })
      if (!mountedRef.current) return
      setDialogOpen(false)
      setPreview(null)
      settingsActions?.closeSettings({ force: true })
      setRestartingState({
        currentVersion: res.currentVersion,
        targetVersion: res.targetVersion,
        command: res.command,
        phase: "restarting",
      })
    } catch (err) {
      if (mountedRef.current) {
        toast.error(tSettings(resolveSettingsErrorKey(err, "applyFailed")))
        void reloadPreview()
      }
    } finally {
      if (mountedRef.current) {
        setExecutingRestart(false)
      }
    }
  }, [preview, reloadPreview, settingsActions, tSettings])

  const retryReconnect = useCallback(() => {
    if (typeof window !== "undefined") {
      window.location.reload()
    }
  }, [])

  const dismissRestartOverlay = useCallback(() => {
    setRestartingState(null)
  }, [])

  useEffect(() => {
    if (!restartingState || restartingState.phase !== "restarting") return
    let cancelled = false
    let sawDisconnect = false
    const controller = new AbortController()
    const targetVersion = restartingState.targetVersion
    const startedAt = Date.now()

    const sleep = (ms: number) =>
      new Promise<void>((resolveWait) => {
        const onAbort = () => {
          clearTimeout(timer)
          resolveWait()
        }
        const timer = setTimeout(() => {
          controller.signal.removeEventListener("abort", onAbort)
          resolveWait()
        }, ms)
        if (controller.signal.aborted) {
          clearTimeout(timer)
          resolveWait()
          return
        }
        controller.signal.addEventListener("abort", onAbort, { once: true })
      })

    const runPollLoop = async () => {
      await sleep(RESTART_POLL_INITIAL_DELAY_MS)
      while (!cancelled && Date.now() - startedAt < RESTART_POLL_MAX_DURATION_MS) {
        let outcome: "complete" | "disconnected" | "waiting" = "disconnected"
        let versionMatched = false
        try {
          const status = await getBrowserUpdateStatus(controller.signal, 5_000)
          versionMatched = status.currentVersion === targetVersion
          outcome = evaluateRestartPollResult(
            { ok: true, currentVersion: status.currentVersion ?? null },
            targetVersion,
            sawDisconnect
          )
        } catch {
          if (controller.signal.aborted) return
          outcome = "disconnected"
        }

        if (cancelled) return
        if (outcome === "disconnected") {
          sawDisconnect = true
        } else if (outcome === "complete") {
          if (versionMatched) {
            toast.success(tUpdateDialog("restartCompleteToast", { version: targetVersion }))
          }
          if (typeof window !== "undefined") {
            window.location.reload()
          }
          return
        }
        await sleep(RESTART_POLL_INTERVAL_MS)
      }

      if (!cancelled && mountedRef.current) {
        setRestartingState((prev) => (prev ? { ...prev, phase: "timeout" } : null))
      }
    }

    void runPollLoop()

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [restartingState, tUpdateDialog])

  const value = useMemo<UpdateStatusContextValue>(
    () => ({
      updateStatus,
      loadingStatus,
      refreshingStatus,
      savingAutoCheck,
      dialogOpen,
      preview,
      previewLoading,
      previewError,
      executingRestart,
      restartingState,
      checkNow,
      toggleAutoCheck,
      openUpdateDialog,
      closeUpdateDialog,
      reloadPreview,
      startRestartToUpdate,
      retryReconnect,
      dismissRestartOverlay,
    }),
    [
      checkNow,
      closeUpdateDialog,
      dialogOpen,
      dismissRestartOverlay,
      executingRestart,
      loadingStatus,
      openUpdateDialog,
      preview,
      previewError,
      previewLoading,
      refreshingStatus,
      reloadPreview,
      restartingState,
      retryReconnect,
      savingAutoCheck,
      startRestartToUpdate,
      toggleAutoCheck,
      updateStatus,
    ]
  )

  return <UpdateStatusContext.Provider value={value}>{children}</UpdateStatusContext.Provider>
}

export function useUpdateStatusOptional(): UpdateStatusContextValue | null {
  return useContext(UpdateStatusContext)
}

export function useUpdateStatus(): UpdateStatusContextValue {
  const ctx = useContext(UpdateStatusContext)
  if (!ctx) throw new Error("useUpdateStatus must be used inside UpdateStatusProvider")
  return ctx
}
