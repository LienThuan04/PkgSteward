export { ScannerModule } from '@/scanner/scanner.module';
export { ScannerService } from '@/scanner/scanner.service';
export { inspectScanDirectory } from '@/scanner/discovery/project-metadata';
export type {
  IPluginDetectedProject,
  IScanFs,
  IScanResult,
  IScannedProjectEcosystem,
  IStoredScanResult,
} from '@/scanner/interfaces/scanner.types';
