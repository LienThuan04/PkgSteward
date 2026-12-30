import { ApiProperty } from '@/common/swagger';
import { Equals, IsNotEmpty, IsString, IsUUID, Length } from 'class-validator';

export class PmRollbackPreviewDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  path!: string;
}

export class PmRollbackExecuteDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  @Length(36, 36)
  previewId!: string;

  @ApiProperty({ enum: [true] })
  @Equals(true)
  confirm!: true;
}
