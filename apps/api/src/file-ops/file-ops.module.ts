import { Module } from '@nestjs/common';
import { DEFAULT_RECOVERY_CONFIG } from '@/config/settings/recovery-config';
import { DomainEventsModule } from '@/core/events/domain-events.module';
import { DiskFsModule } from '@/core/fs/disk-fs.module';
import { RuntimeConfigService } from '@/core/runtime-config/runtime-config.service';
import { createFileOpsFs } from '@/file-ops/deletion/file-ops-fs';
import { createExplorerLauncher } from '@/file-ops/explorer/explorer-launcher';
import { FileOpsController } from '@/file-ops/file-ops.controller';
import { FileOpsService } from '@/file-ops/file-ops.service';
import { GitProbe } from '@/file-ops/git/git-probe';
import {
  EXPLORER_LAUNCHER,
  FILE_OPS_FS,
  GIT_PROBE,
} from '@/file-ops/interfaces/file-ops.types';
import { ScannerModule } from '@/scanner';

@Module({
  imports: [DiskFsModule, DomainEventsModule, ScannerModule],
  controllers: [FileOpsController],
  providers: [
    FileOpsService,
    { provide: GIT_PROBE, useClass: GitProbe },
    { provide: FILE_OPS_FS, useFactory: createFileOpsFs },
    {
      provide: EXPLORER_LAUNCHER,
      inject: [{ token: RuntimeConfigService, optional: true }],
      useFactory: (runtimeConfig?: RuntimeConfigService) =>
        createExplorerLauncher(
          process.platform,
          () =>
            runtimeConfig?.getRecoveryConfig().explorerLaunchTimeoutMs ??
            DEFAULT_RECOVERY_CONFIG.explorerLaunchTimeoutMs,
        ),
    },
  ],
  exports: [FileOpsService],
})
export class FileOpsModule {}
