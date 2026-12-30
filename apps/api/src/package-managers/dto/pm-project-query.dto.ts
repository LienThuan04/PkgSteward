import { ApiProperty } from '@/common/swagger';
import { ValidateBy } from 'class-validator';
import { isRunnerPath } from '@/core/toolchain/input/runner-spec.util';
import type { IPmProjectRequest } from '@/package-managers/interfaces/pm.types';

export class PmProjectQueryDto implements IPmProjectRequest {
  @ApiProperty({
    description: 'Fully qualified scanned project root',
    maxLength: 32767,
  })
  @ValidateBy({
    name: 'pmProjectPath',
    validator: { validate: (value: unknown) => isRunnerPath(value) },
  })
  path!: string;
}
