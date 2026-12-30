import { ApiProperty } from '@/common/swagger';
import { ValidateBy } from 'class-validator';
import { isRunnerPath } from '@/core/toolchain/input/runner-spec.util';

export { isRunnerPath };

export class RunnerPathQueryDto {
  @ApiProperty({
    description: 'Fully qualified local scanned-project path',
    maxLength: 32767,
  })
  @ValidateBy({
    name: 'runnerPath',
    validator: { validate: (value: unknown) => isRunnerPath(value) },
  })
  path!: string;
}
