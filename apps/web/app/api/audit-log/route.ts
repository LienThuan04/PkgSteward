import { getAuditLog } from "@/lib/api/audit-log/audit-log"
import type { AuditLogQuery } from "@/lib/api/audit-log/audit-log-paths"
import { respondWithEnvelope } from "@/lib/api/route-response"

export const dynamic = "force-dynamic"

export async function GET(request: Request): Promise<Response> {
  return respondWithEnvelope(request, () => {
    const { searchParams } = new URL(request.url)
    const query: AuditLogQuery = {}
    const rawLimit = searchParams.get("limit")
    if (rawLimit !== null && /^\d+$/.test(rawLimit.trim())) {
      const parsed = Number.parseInt(rawLimit.trim(), 10)
      if (Number.isSafeInteger(parsed)) {
        query.limit = parsed
      }
    }
    const rawPhase = searchParams.get("phase")
    if (rawPhase === "intent" || rawPhase === "result") {
      query.phase = rawPhase
    }
    const rawOperation = searchParams.get("operation")
    if (rawOperation !== null && rawOperation.trim() !== "") {
      query.operation = rawOperation.trim().slice(0, 64)
    }
    return getAuditLog(query, request.signal)
  })
}
