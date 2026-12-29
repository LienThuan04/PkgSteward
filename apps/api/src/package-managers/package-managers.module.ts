import { Logger, Module, RequestMethod } from '@nestjs/common';
import type { MiddlewareConsumer, NestModule } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { join } from 'node:path';
import { noStoreMiddleware } from '@/common/middleware/no-store.middleware';
import { toPathPlatform } from '@/common/utils/path.util';
import { EXTERNAL_ENDPOINTS } from '@/config/settings/external-endpoints';
import { DEFAULT_RECOVERY_CONFIG } from '@/config/settings/recovery-config';
import { AppPathsModule } from '@/core/app-paths/app-paths.module';
import { AppPathsService } from '@/core/app-paths/app-paths.service';
import { AuditLogModule } from '@/core/audit-log/audit-log.module';
import { AuditLogService } from '@/core/audit-log/audit-log.service';
import { MutationGateModule } from '@/core/mutation-gate/mutation-gate.module';
import { MutationGateService } from '@/core/mutation-gate/mutation-gate.service';
import { DomainEventsModule } from '@/core/events/domain-events.module';
import { DomainEventsService } from '@/core/events/domain-events.service';
import { PathGuardModule } from '@/core/path-guard/path-guard.module';
import { PathGuardService } from '@/core/path-guard/path-guard.service';
import { RuntimeConfigService } from '@/core/runtime-config/runtime-config.service';
import { ScannerModule, ScannerService } from '@/scanner';
import { ProjectRegistry } from '@/core/npm-registry/project-registry';
import { PM_FS, PM_RUNTIME } from '@/package-managers/interfaces/pm.runtime';
import type {
  IPmFs,
  IPmRuntime,
} from '@/package-managers/interfaces/pm.runtime';
import {
  createPmFs,
  createPmRuntime,
} from '@/package-managers/execution/pm-runtime';
import { PmRollbackStore } from '@/package-managers/pinning/pm-rollback.store';
import { PackageManagersService } from '@/package-managers/package-managers.service';
import { PackageManagersController } from '@/package-managers/package-managers.controller';

@Module({
  imports: [
    ScannerModule,
    MutationGateModule,
    DomainEventsModule,
    AppPathsModule,
    AuditLogModule,
    PathGuardModule,
  ],
  controllers: [PackageManagersController],
  providers: [
    PackageManagersService,
    { provide: PM_FS, useFactory: createPmFs },
    // ProjectsModule exports its service only. Reuse the static registry class
    // locally, without changing that module's public provider boundary.
    {
      provide: ProjectRegistry,
      inject: [{ token: RuntimeConfigService, optional: true }],
      useFactory: (runtimeConfig?: RuntimeConfigService) =>
        new ProjectRegistry(
          fetch,
          undefined,
          () => runtimeConfig?.getExternalEndpoints() ?? EXTERNAL_ENDPOINTS,
        ),
    },
    {
      provide: PM_RUNTIME,
      inject: [
        PM_FS,
        ScannerService,
        MutationGateService,
        DomainEventsService,
        PathGuardService,
        AuditLogService,
        ConfigService,
        ProjectRegistry,
        AppPathsService,
        { token: RuntimeConfigService, optional: true },
      ],
      useFactory: (
        fs: IPmFs,
        scanner: ScannerService,
        gate: MutationGateService,
        events: DomainEventsService,
        guard: PathGuardService,
        audit: AuditLogService,
        config: ConfigService,
        registry: ProjectRegistry,
        appPaths: AppPathsService,
        runtimeConfig?: RuntimeConfigService,
      ): IPmRuntime => {
        const rollback = new PmRollbackStore({
          filePath: join(appPaths.cacheDir, 'pm-pin-rollback.json'),
          platform: toPathPlatform(),
          logger: new Logger(PmRollbackStore.name),
          maxEntries: () =>
            runtimeConfig?.getRecoveryConfig().pmRollbackMaxEntries ??
            DEFAULT_RECOVERY_CONFIG.pmRollbackMaxEntries,
          maxTotalBytes: () =>
            runtimeConfig?.getRecoveryConfig().pmRollbackMaxTotalBytes ??
            DEFAULT_RECOVERY_CONFIG.pmRollbackMaxTotalBytes,
        });
        return createPmRuntime({
          fs,
          scanner,
          gate,
          events,
          guard,
          audit,
          config,
          registry,
          runtimeConfig,
          rollback,
        });
      },
    },
  ],
})
export class PackageManagersModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Before Nest guards/pipes: failed admissions are also uncacheable.
    consumer.apply(noStoreMiddleware).forRoutes({
      path: 'package-managers{/*path}',
      method: RequestMethod.ALL,
    });
  }
}
