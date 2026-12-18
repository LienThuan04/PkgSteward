import { Global, Module } from '@nestjs/common';
import { AuditLogController } from '@/core/audit-log/audit-log.controller';
import { AuditLogService } from '@/core/audit-log/audit-log.service';

@Global()
@Module({
  controllers: [AuditLogController],
  providers: [AuditLogService],
  exports: [AuditLogService],
})
export class AuditLogModule {}
