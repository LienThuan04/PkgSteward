import "server-only"

import { apiFetchEnvelope } from "../client.ts"
import { auditLogPaths, type AuditLogQuery } from "./audit-log-paths.ts"
import type { ApiResponse, AuditLogResponse } from "@/lib/api/types"

export function getAuditLog(
  query?: AuditLogQuery,
  signal?: AbortSignal
): Promise<ApiResponse<AuditLogResponse>> {
  return apiFetchEnvelope<AuditLogResponse>(auditLogPaths.list(query), {
    method: "GET",
    signal,
  })
}
