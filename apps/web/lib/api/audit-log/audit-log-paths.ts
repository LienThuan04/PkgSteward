export interface AuditLogQuery {
  limit?: number
  phase?: "intent" | "result"
  operation?: string
}

export const auditLogPaths = {
  list(query?: AuditLogQuery): string {
    const params = new URLSearchParams()
    if (query?.limit !== undefined && Number.isFinite(query.limit)) {
      params.set("limit", String(Math.trunc(query.limit)))
    }
    if (query?.phase === "intent" || query?.phase === "result") {
      params.set("phase", query.phase)
    }
    if (typeof query?.operation === "string" && query.operation.trim() !== "") {
      params.set("operation", query.operation.trim().slice(0, 64))
    }
    const qs = params.toString()
    return qs ? `/audit-log?${qs}` : "/audit-log"
  },
}
