import type { RiskLevel } from '@/core/risk/interfaces/risk.types';

export interface IAuditRecord {
  operation: string;
  operationId: string;
  phase: 'intent' | 'result';
  targets: string[];
  method?: string;
  risk: { level: RiskLevel; codes: string[] };
  result: string;
  errorCode?: string | null;
}

export interface IAuditLogEntry extends IAuditRecord {
  time: string;
  targetCount: number;
}

export interface IAuditLogQuery {
  limit?: number;
  phase?: 'intent' | 'result';
  operation?: string;
}

export interface IAuditLogQueryResult {
  entries: IAuditLogEntry[];
  hasMore: boolean;
  truncated: boolean;
}

export interface IAuditLogService {
  append(record: IAuditRecord): Promise<void>;
  readRecent?(query?: IAuditLogQuery): Promise<IAuditLogQueryResult>;
}
