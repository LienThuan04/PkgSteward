import { ApiProperty, ApiPropertyOptional } from '@/common/swagger';
import { Type } from 'class-transformer';
import { NODE_MANAGER_IDS } from '@/node-runtime/interfaces/node-runtime.types';
import type {
  IManagerCommandSuggestion,
  INodeManagerInfo,
  INodeRuntimeOverview,
  INodeRuntimeSummaryCounts,
  IProjectNodeCompatibility,
  IProjectNodeRequirement,
  IProjectNodeRuntimeDetail,
  NodeCompatibilityStatus,
  NodeManagerId,
  NodeRequirementSource,
  ProjectManifestState,
} from '@/node-runtime/interfaces/node-runtime.types';

export class NodeManagerInfoEntity implements INodeManagerInfo {
  @ApiProperty({ enum: [...NODE_MANAGER_IDS] })
  id!: NodeManagerId;

  @ApiProperty()
  label!: string;

  @ApiProperty()
  detected!: boolean;

  @ApiProperty({ type: String, nullable: true })
  activeVersion!: string | null;

  @ApiProperty({ type: [String] })
  installedVersions!: string[];
}

export class ProjectNodeRequirementEntity implements IProjectNodeRequirement {
  @ApiProperty({
    enum: ['.nvmrc', '.node-version', 'package.json#engines.node'],
  })
  source!: NodeRequirementSource;

  @ApiProperty()
  raw!: string;

  @ApiProperty({ type: String, nullable: true })
  normalizedRange!: string | null;

  @ApiProperty({ type: String, nullable: true })
  suggestedVersion!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'lts/*' })
  symbolicHint?: string | null;
}

export class ManagerCommandSuggestionEntity implements IManagerCommandSuggestion {
  @ApiProperty({ enum: [...NODE_MANAGER_IDS] })
  managerId!: NodeManagerId;

  @ApiProperty()
  managerLabel!: string;

  @ApiProperty()
  targetVersion!: string;

  @ApiProperty()
  alreadyInstalled!: boolean;

  @ApiProperty({ type: String, nullable: true })
  installCommand!: string | null;

  @ApiProperty()
  switchCommand!: string;
}

export class ProjectNodeCompatibilityEntity implements IProjectNodeCompatibility {
  @ApiProperty()
  path!: string;

  @ApiProperty({ type: String, nullable: true })
  name!: string | null;

  @ApiProperty({
    enum: ['compatible', 'mismatch', 'unknown', 'undeclared'],
  })
  status!: NodeCompatibilityStatus;

  @ApiProperty({
    enum: ['ok', 'missing_manifest', 'invalid_manifest'],
  })
  manifestState!: ProjectManifestState;

  @ApiProperty()
  activeNodeVersion!: string;

  @ApiProperty({ type: ProjectNodeRequirementEntity, nullable: true })
  @Type(() => ProjectNodeRequirementEntity)
  effectiveRequirement!: IProjectNodeRequirement | null;

  @ApiProperty({ type: [ProjectNodeRequirementEntity] })
  @Type(() => ProjectNodeRequirementEntity)
  requirements!: IProjectNodeRequirement[];

  @ApiProperty({ type: String, nullable: true })
  matchedInstalledVersion!: string | null;

  @ApiProperty({ type: String, nullable: true })
  suggestedVersion!: string | null;

  @ApiProperty({ type: [ManagerCommandSuggestionEntity] })
  @Type(() => ManagerCommandSuggestionEntity)
  commands!: IManagerCommandSuggestion[];
}

export class NodeRuntimeSummaryCountsEntity implements INodeRuntimeSummaryCounts {
  @ApiProperty()
  total!: number;

  @ApiProperty()
  compatible!: number;

  @ApiProperty()
  mismatch!: number;

  @ApiProperty()
  unknown!: number;

  @ApiProperty()
  undeclared!: number;
}

export class NodeRuntimeOverviewEntity implements INodeRuntimeOverview {
  @ApiProperty()
  activeNodeVersion!: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: '24.19.0' })
  shellNodeVersion?: string | null;

  @ApiProperty()
  activeVersionSupported!: boolean;

  @ApiProperty()
  checkedAt!: string;

  @ApiProperty({ type: String, nullable: true })
  scanId!: string | null;

  @ApiProperty()
  skippedDriftedCount!: number;

  @ApiProperty({ type: [NodeManagerInfoEntity] })
  @Type(() => NodeManagerInfoEntity)
  managers!: INodeManagerInfo[];

  @ApiProperty({ type: [String] })
  installedVersions!: string[];

  @ApiProperty({ type: NodeRuntimeSummaryCountsEntity })
  @Type(() => NodeRuntimeSummaryCountsEntity)
  counts!: INodeRuntimeSummaryCounts;

  @ApiProperty({ type: [ProjectNodeCompatibilityEntity] })
  @Type(() => ProjectNodeCompatibilityEntity)
  projects!: IProjectNodeCompatibility[];
}

export class ProjectNodeRuntimeDetailEntity implements IProjectNodeRuntimeDetail {
  @ApiProperty()
  checkedAt!: string;

  @ApiProperty()
  activeNodeVersion!: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: '24.19.0' })
  shellNodeVersion?: string | null;

  @ApiProperty()
  activeVersionSupported!: boolean;

  @ApiProperty({ type: [NodeManagerInfoEntity] })
  @Type(() => NodeManagerInfoEntity)
  managers!: INodeManagerInfo[];

  @ApiProperty({ type: ProjectNodeCompatibilityEntity })
  @Type(() => ProjectNodeCompatibilityEntity)
  project!: IProjectNodeCompatibility;
}
