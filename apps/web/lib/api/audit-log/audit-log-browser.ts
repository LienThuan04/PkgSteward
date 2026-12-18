import { requestApi } from "../request.ts"
import { unwrapApiData } from "../response.ts"
import { auditLogPaths, type AuditLogQuery } from "./audit-log-paths.ts"
import type { AuditLogResponse } from "@/lib/api/types"

export async function getBrowserAuditLog(
  query?: AuditLogQuery,
  signal?: AbortSignal
): Promise<AuditLogResponse> {
  return unwrapApiData(
    await requestApi<AuditLogResponse>(`/api${auditLogPaths.list(query)}`, {
      method: "GET",
      signal,
    })
  )
}
