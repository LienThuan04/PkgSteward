import { ApiPropertyOptional } from '@/common/swagger';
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
import {
  DEFAULT_RECOVERY_CONFIG,
  RECOVERY_CONFIG_BOUNDS,
} from '@/config/settings/recovery-config';

export class AuditLogQueryDto {
  @ApiPropertyOptional({
    minimum: 1,
    maximum: RECOVERY_CONFIG_BOUNDS.auditLogMaxLimit.max,
    default: DEFAULT_RECOVERY_CONFIG.auditLogDefaultLimit,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(RECOVERY_CONFIG_BOUNDS.auditLogMaxLimit.max)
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
