import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { DEFAULT_RECOVERY_CONFIG } from '@/config/recovery-config';

export class AuditLogQueryDto {
  @ApiPropertyOptional({
    minimum: 1,
    maximum: DEFAULT_RECOVERY_CONFIG.auditLogMaxLimit,
    default: DEFAULT_RECOVERY_CONFIG.auditLogDefaultLimit,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(DEFAULT_RECOVERY_CONFIG.auditLogMaxLimit)
  limit?: number;

  @ApiPropertyOptional({ enum: ['intent', 'result'] })
  @IsOptional()
  @IsIn(['intent', 'result'])
  phase?: 'intent' | 'result';

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  operation?: string;
}
