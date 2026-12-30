import { Controller, Get, Header, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@/common/swagger';
import { ValidationException } from '@/common/exceptions/app.exception';
import type { IApiResponse } from '@/common/interceptors/transform.interceptor';
import { DEFAULT_RECOVERY_CONFIG } from '@/config/settings/recovery-config';
import { AuditLogService } from '@/core/audit-log/audit-log.service';
import { AuditLogQueryDto } from '@/core/audit-log/dto/audit-log-query.dto';
import type { IAuditLogQueryResult } from '@/core/audit-log/interfaces/audit-log.types';

@ApiTags('audit-log')
@Controller('audit-log')
export class AuditLogController {
  constructor(private readonly auditLog: AuditLogService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'Read recent sanitized entries from the dangerous-operations audit log',
  })
  @ApiOkResponse({ description: 'Sanitized recent audit log entries' })
  async getRecent(
    @Query() query: AuditLogQueryDto,
  ): Promise<IApiResponse<IAuditLogQueryResult>> {
    const maxLimit =
      this.auditLog.getLiveRecoveryLimits?.().auditLogMaxLimit ??
      DEFAULT_RECOVERY_CONFIG.auditLogMaxLimit;
    if (query.limit !== undefined && query.limit > maxLimit) {
      throw new ValidationException(
        `limit must not be greater than ${maxLimit}`,
      );
    }
    return {
      statusCode: 200,
      message: 'Audit log retrieved successfully',
      data: await this.auditLog.readRecent(query),
    };
  }
}
