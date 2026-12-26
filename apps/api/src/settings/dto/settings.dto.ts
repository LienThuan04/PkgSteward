import {
  IsArray,
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
} from 'class-validator';
import type { SettingsResetScope } from '@/settings/interfaces/settings.types';

export const RESET_SCOPES: readonly SettingsResetScope[] = [
  'appearance',
  'behavior',
  'shortcuts',
  'runtime',
  'plugins',
  'endpoints',
  'recovery',
  'all',
];

export class UpdatePreferencesDto {
  @IsObject()
  @IsOptional()
  appearance?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  behavior?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  shortcuts?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  plugins?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  desktop?: Record<string, unknown>;
}

export class PreviewSettingsDto {
  @IsObject()
  @IsOptional()
  runtime?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  appearance?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  behavior?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  shortcuts?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  plugins?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  desktop?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  endpoints?: Record<string, unknown>;

  @IsObject()
  @IsOptional()
  recovery?: Record<string, unknown>;
}

export class ExecuteSettingsDto {
  @IsUUID()
  previewId!: string;

  @IsBoolean()
  confirm!: boolean;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  acknowledgedRisks?: string[];
}

export class ImportSettingsPreviewDto {
  @IsObject()
  document!: Record<string, unknown>;
}

export class ResetSettingsPreviewDto {
  @IsIn(RESET_SCOPES)
  scope!: SettingsResetScope;
}

export class SettingsHistoryStepDto {
  @IsString()
  @Matches(/^[a-f0-9]{64}$/i)
  expectedCurrentHash!: string;
}

export class ExecuteSelfUpdateDto {
  @IsUUID()
  previewId!: string;

  @IsBoolean()
  confirm!: boolean;
}
