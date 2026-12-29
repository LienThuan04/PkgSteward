import { Module } from '@nestjs/common';
import { NodeRuntimeController } from '@/node-runtime/node-runtime.controller';
import {
  NODE_RUNTIME_DIR_CHECKER,
  NODE_RUNTIME_PROJECT_READER,
  NodeRuntimeService,
} from '@/node-runtime/node-runtime.service';
import {
  defaultProbeExecRunner,
  NODE_MANAGER_PROBE_RUNNER,
  NODE_RUNTIME_PROBE_OPTIONS,
} from '@/node-runtime/probes/node-manager.probe';
import {
  defaultDirectoryChecker,
  readProjectNodeConfig,
} from '@/node-runtime/probes/project-node-reader';
import { ScannerModule } from '@/scanner';

@Module({
  imports: [ScannerModule],
  controllers: [NodeRuntimeController],
  providers: [
    NodeRuntimeService,
    { provide: NODE_MANAGER_PROBE_RUNNER, useValue: defaultProbeExecRunner },
    { provide: NODE_RUNTIME_PROBE_OPTIONS, useValue: {} },
    { provide: NODE_RUNTIME_PROJECT_READER, useValue: readProjectNodeConfig },
    { provide: NODE_RUNTIME_DIR_CHECKER, useValue: defaultDirectoryChecker },
  ],
  exports: [NodeRuntimeService],
})
export class NodeRuntimeModule {}
