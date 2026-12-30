import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@/common/swagger';
import { DangerousOperation } from '@/common/decorators/metadata';
import { RejectPrototypePollutionGuard } from '@/common/guards/reject-prototype-pollution.guard';
import type { IApiResponse } from '@/common/interceptors/transform.interceptor';
import {
  ExecuteSelfUpdateDto,
  ExecuteSettingsDto,
  ImportSettingsPreviewDto,
  PreviewSettingsDto,
  ResetSettingsPreviewDto,
  SettingsHistoryStepDto,
  UpdatePreferencesDto,
} from '@/settings/dto/settings.dto';
import type {
  ISettingsExportResponse,
  ISettingsPreviewResponse,
  ISettingsSnapshot,
  IUpdateApplyExecuteResponse,
  IUpdateApplyPreviewResponse,
  IUpdateStatusResponse,
} from '@/settings/interfaces/settings.types';
import { SettingsService } from '@/settings/settings.service';

@ApiTags('settings')
@UseGuards(RejectPrototypePollutionGuard)
@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get()
  @ApiOperation({
    summary:
      'Get effective settings, value sources, restart flags, and plugin catalog',
  })
  async getSettings(): Promise<IApiResponse<ISettingsSnapshot>> {
    return {
      statusCode: 200,
      message: 'Settings retrieved successfully',
      data: await this.settingsService.getSnapshot(),
    };
  }

  @Get('update-status')
  @ApiOperation({
    summary:
      'Get cached or default-on release update status for this PkgSteward installation',
  })
  async getUpdateStatus(): Promise<IApiResponse<IUpdateStatusResponse>> {
    return {
      statusCode: 200,
      message: 'Update status retrieved successfully',
      data: await this.settingsService.getUpdateStatus(),
    };
  }

  @Post('update-status/refresh')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Perform a manual release update check against configured endpoints',
  })
  async refreshUpdateStatus(): Promise<IApiResponse<IUpdateStatusResponse>> {
    return {
      statusCode: 200,
      message: 'Update status refreshed successfully',
      data: await this.settingsService.refreshUpdateStatus(),
    };
  }

  @Post('update-status/apply/preview')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Preview applying an available PkgSteward self-update and restarting services',
  })
  async previewSelfUpdate(): Promise<
    IApiResponse<IUpdateApplyPreviewResponse>
  > {
    return {
      statusCode: 200,
      message: 'Self-update preview generated successfully',
      data: await this.settingsService.previewSelfUpdate(),
    };
  }

  @Post('update-status/apply')
  @HttpCode(202)
  @DangerousOperation('Apply verified PkgSteward self-update and restart')
  @ApiOperation({
    summary:
      'Apply a previewed PkgSteward self-update and schedule a controlled restart',
  })
  async executeSelfUpdate(
    @Body() dto: ExecuteSelfUpdateDto,
  ): Promise<IApiResponse<IUpdateApplyExecuteResponse>> {
    return {
      statusCode: 202,
      message: 'Self-update scheduled; restarting PkgSteward services',
      data: await this.settingsService.executeSelfUpdate(dto),
    };
  }

  @Patch('preferences')
  @ApiOperation({
    summary:
      'Update non-privileged appearance, behavior, desktop, or plugin entry preferences',
  })
  async updatePreferences(
    @Body() dto: UpdatePreferencesDto,
  ): Promise<IApiResponse<ISettingsSnapshot>> {
    return {
      statusCode: 200,
      message: 'Preferences updated successfully',
      data: await this.settingsService.updatePreferences(
        dto as unknown as Record<string, unknown>,
      ),
    };
  }

  @Post('preview')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Preview runtime, server, or privileged plugin configuration changes',
  })
  async previewUpdate(
    @Body() dto: PreviewSettingsDto,
  ): Promise<IApiResponse<ISettingsPreviewResponse>> {
    return {
      statusCode: 200,
      message: 'Settings preview generated successfully',
      data: await this.settingsService.previewUpdate(
        dto as unknown as Record<string, unknown>,
      ),
    };
  }

  @Patch()
  @DangerousOperation(
    'Apply confirmed settings changes with hot-reload & audit log',
  )
  @ApiOperation({
    summary: 'Apply previewed settings changes after explicit confirmation',
  })
  async executeUpdate(
    @Body() dto: ExecuteSettingsDto,
  ): Promise<IApiResponse<ISettingsSnapshot>> {
    return {
      statusCode: 200,
      message: 'Settings updated successfully',
      data: await this.settingsService.executePreviewedAction('update', dto),
    };
  }

  @Get('export')
  @ApiOperation({
    summary: 'Export complete effective settings document (schemaVersion 1)',
  })
  async exportSettings(): Promise<IApiResponse<ISettingsExportResponse>> {
    return {
      statusCode: 200,
      message: 'Settings exported successfully',
      data: await this.settingsService.exportSettings(),
    };
  }

  @Post('import/preview')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Validate and preview imported settings.json document',
  })
  async previewImport(
    @Body() dto: ImportSettingsPreviewDto,
  ): Promise<IApiResponse<ISettingsPreviewResponse>> {
    return {
      statusCode: 200,
      message: 'Settings import preview generated successfully',
      data: await this.settingsService.previewImport(dto.document),
    };
  }

  @Post('import')
  @HttpCode(200)
  @DangerousOperation('Import settings document with hot-reload & audit log')
  @ApiOperation({
    summary: 'Apply previewed settings import after explicit confirmation',
  })
  async executeImport(
    @Body() dto: ExecuteSettingsDto,
  ): Promise<IApiResponse<ISettingsSnapshot>> {
    return {
      statusCode: 200,
      message: 'Settings imported successfully',
      data: await this.settingsService.executePreviewedAction('import', dto),
    };
  }

  @Post('reset/preview')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Preview resetting one settings section or all settings',
  })
  async previewReset(
    @Body() dto: ResetSettingsPreviewDto,
  ): Promise<IApiResponse<ISettingsPreviewResponse>> {
    return {
      statusCode: 200,
      message: 'Settings reset preview generated successfully',
      data: await this.settingsService.previewReset(dto.scope),
    };
  }

  @Post('reset')
  @HttpCode(200)
  @DangerousOperation('Reset settings section(s) with hot-reload & audit log')
  @ApiOperation({
    summary: 'Apply previewed settings reset after explicit confirmation',
  })
  async executeReset(
    @Body() dto: ExecuteSettingsDto,
  ): Promise<IApiResponse<ISettingsSnapshot>> {
    return {
      statusCode: 200,
      message: 'Settings reset successfully',
      data: await this.settingsService.executePreviewedAction('reset', dto),
    };
  }

  @Post('undo')
  @HttpCode(200)
  @DangerousOperation(
    'Undo the last settings change with hash verification & audit log',
  )
  @ApiOperation({
    summary: 'Undo the last settings change after verifying the current hash',
  })
  async undo(
    @Body() dto: SettingsHistoryStepDto,
  ): Promise<IApiResponse<ISettingsSnapshot>> {
    return {
      statusCode: 200,
      message: 'Settings undone successfully',
      data: await this.settingsService.undo(dto.expectedCurrentHash),
    };
  }

  @Post('redo')
  @HttpCode(200)
  @DangerousOperation(
    'Redo the previously undone settings change with hash verification & audit log',
  )
  @ApiOperation({
    summary:
      'Redo the previously undone settings change after verifying the current hash',
  })
  async redo(
    @Body() dto: SettingsHistoryStepDto,
  ): Promise<IApiResponse<ISettingsSnapshot>> {
    return {
      statusCode: 200,
      message: 'Settings redone successfully',
      data: await this.settingsService.redo(dto.expectedCurrentHash),
    };
  }
}
