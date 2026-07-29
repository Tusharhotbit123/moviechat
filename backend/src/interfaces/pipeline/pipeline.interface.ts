import type { ChatMessage } from '@/interfaces/chat';
import type { ConversationState } from '@/interfaces/conversations';
import type { EvidenceItem } from '@/interfaces/evidence';
import type { ExecutionResult } from '@/interfaces/execution';
import type {
  Intent,
  LinkedEntity,
  Operation,
  QueryPlan,
  RetrievalStrategy,
} from '@/interfaces/query-understanding';

export interface QueryConstraints {
  filters: QueryPlan['filters'];
  limit?: number | undefined;
}

export interface SemanticFrame {
  intent: Intent;
  requestedEntities: string[];
  requestedEvidence: string[];
  constraints: QueryConstraints;
  comparisonTargets: string[];
  followUpReferences: string[];
  aggregation: { type: 'COUNT' | 'GROUP_BY'; field?: string } | null;
  sorting: { field: string; direction: 'asc' | 'desc' } | null;
  needsClarification: boolean;
  rewrittenQuery: string;
  linkedEntities?: LinkedEntity[] | undefined;
  anchorMovie?: { id: string; title: string } | null | undefined;
}

export interface LogicalRequirement {
  id: string;
  kind: 'ENTITY' | 'EVIDENCE' | 'CATALOG' | 'AGGREGATION';
  entity?: string;
  section?: string;
  required: boolean;
}

export interface LogicalPlan {
  frame: SemanticFrame;
  requirements: LogicalRequirement[];
}

export interface PhysicalPlan {
  logicalPlan: LogicalPlan;
  strategy: RetrievalStrategy;
  operations: Operation[];
  estimates: {
    cardinality: number;
    resultSize: number;
    tokenCost: number;
    expensive: boolean;
  };
}

export interface ExecutionGraphNode {
  id: string;
  operation: Operation;
  inputs: string[];
  outputs: string[];
  dependencies: string[];
}

export interface ExecutionGraph {
  nodes: ExecutionGraphNode[];
}

export interface EvidenceCoverageResult {
  valid: boolean;
  missingEntities: string[];
  missingSections: string[];
  reason?: string;
}

export interface PromptBudget {
  model: string;
  maxInputTokens: number;
  reservedCompletionTokens: number;
  estimatedTokens: number;
  evidence: EvidenceItem[];
  excludedEvidence: Array<{
    chunkId: string;
    reason: 'TOKEN_BUDGET' | 'ITEM_BUDGET' | 'SECTION_BUDGET' | 'DUPLICATE';
  }>;
  messages: ChatMessage[];
  truncated: boolean;
  originalEstimatedTokens?: number;
  promptReductionPercent?: number;
  evidenceCountBefore?: number;
  evidenceCountAfter?: number;
}

export interface StructuredGeneration {
  answer: string;
  mentionedMovieIds: string[];
  recommendedMovieIds: string[];
  citations: string[];
  confidence: number;
}

export interface PipelineExecution {
  frame: SemanticFrame;
  logicalPlan: LogicalPlan;
  physicalPlan: PhysicalPlan;
  graph: ExecutionGraph;
  legacyPlan: QueryPlan;
  result: ExecutionResult;
}

export interface PipelineRequest {
  query: string;
  history: Array<{ role: string; content: string }>;
  state: ConversationState;
  summary?: string | null;
}
