# Backend Architecture Audit

This report records the behavior-preserving cleanup completed in July 2026.
The current chat architecture was treated as the target architecture; it was
not redesigned.

## Result

- Production TypeScript files: **311 → 236**
- Production TypeScript LOC: **19,821 → 12,512**
- Net production LOC removed: **7,309 (36.9%)**
- Dead production files removed: **76**
- Tests tied only to retired implementations removed: **24**
- Production import cycles: **1 → 0**
- Largest remaining production file: **495 lines**
- Validation: strict typecheck, lint, build, and the complete active test suite

## Current dependency graph

```text
HTTP request
  → ChatController
  → ConversationManagerService
  → TurnOrchestrator
      → QueryPreprocessingService
      → QueryAnalysisEngine
          → ModelManager
          → IntentClassificationNetwork
          → EmotionClassificationNetwork
          → deterministic analyzers
      → TaskPlanner
      → RetrievalEngine
      → ContextAssemblyEngine
      → PromptAssemblyEngine
      → LLMGenerationEngine
          → LLMFactory
          → configured answer gateway
      → ResponsePostProcessingEngine
      → ConversationStateService
```

`QueryAnalysisEngine` is the only production semantic owner. `TaskPlanner`
copies its decisions into executable operations without examining query text.
`RetrievalEngine` routes only from `QueryAnalysisResult.retrievalStrategy`.
Context, prompt, generation, and post-processing consume the same immutable
analysis result without reclassification.

## Dead files and legacy architecture removed

### Query understanding

Removed the superseded semantic stack:

- `SemanticIntentEngine`
- `QueryUnderstandingService`
- `QueryRouter`
- `HeuristicRouterService`
- `QueryPlannerService`
- `PlannerPromptRenderer`
- `PlannerEntitySanitizer`
- `ReasoningPlanner` and `DeterministicReasoningStrategy`
- `MovieQueryIRCompiler`
- `EntityExtractionEngine`
- `EntityLinkingService`
- `EntityAliasDictionary`
- `ContextEntityResolutionEngine`
- `ConversationReferenceResolver`

Their legacy IR, semantic-intent, reasoning-plan, entity-linking,
entity-extraction, context-resolution, and capability schemas were also
removed. The small entity shape still needed by `QueryAnalysisResult` was
retained once in `query-entity.interface.ts`.

### Retrieval and execution

Removed the parallel retrieval/execution architecture:

- `KnowledgeRouter` and `KnowledgeRetrievalService`
- `AdaptiveRetrievalService`
- old local, TMDB, TMDB-assets, and SearXNG RAG providers
- old `ContextMergerService`
- old `ContextBuilder`, `EvidenceAggregator`, and heuristic/embedding rerankers
- old `ExecutionEngine`, comparison and recommendation engines
- old catalog, vector, and hybrid executors
- unused entity-resolution service and repository
- the standalone SearXNG search provider

The retained retrieval entry point is `RetrievalEngine`. The separate
`RetrievalService` remains only for the existing public search route.

### Prompt and chat

Removed:

- `PromptService` and all legacy prompt-building functions
- `AnswerComposer`
- the forwarding-only `ChatService`
- the message-based generation compatibility adapter
- the unused `GroundedAnswerService.sanitize` helper

`ChatController` now calls `ConversationManagerService` directly. Prompt
selection and construction remain exclusively in `PromptAssemblyEngine`.

### Pipeline experiments

Removed unused experimental implementations:

- `QueryNormalizer`
- `SemanticFrameService`
- `ExecutionGraphBuilder`
- `PromptBudgeter`
- `StructuredGenerationService`

The current preprocessing pipeline, tracing, conversation memory, query-plan
validator, and grounding-related structural validators were preserved.

### Barrels and exports

Removed unused broad barrels for the source root, controllers, DTOs, gateways,
repositories, services, workers, smoke helpers, and empty cache/movie interface
directories. Narrow feature-level barrels used by the application remain.

## Dead functions and configuration removed

Removed functions and API surfaces that existed only for the retired planner:

- `LLMFactory.getPlannerGateway`
- deprecated `LLMFactory.getGateway`
- gateway `jsonChat`, `structuredChat`, and unused `generate` methods
- planner-specific provider error conversion
- planner schemas and structured-response flags in provider gateways
- message-to-prompt generation compatibility conversion
- old prompt builders, result mergers, executor factories, alias normalizers,
  provider helpers, and retrieval helpers contained in the deleted modules

Removed unused environment variables:

- `QUERY_ANALYSIS_NEURAL_ENABLED`
- `PLANNER_PROVIDER`
- `PLANNER_MODEL`
- `LLM_PLANNER_TIMEOUT_MS`
- `OLLAMA_PLANNER_TIMEOUT_MS`
- all `SEARXNG_*` variables

Local neural analysis is mandatory and startup-validated, so the neural feature
flag no longer represented a real choice. The LLM factory now initializes only
the configured answer provider.

## Duplicate logic consolidated

| Responsibility                                                                          | Retained owner             | Duplicates removed                                                                         |
| --------------------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------ |
| Intent, task, emotion, sentiment, entities, constraints, retrieval strategy, confidence | `QueryAnalysisEngine`      | semantic engine, heuristic router, query IR, reasoning planner, query-understanding facade |
| Task operations                                                                         | `TaskPlanner`              | LLM query planner and legacy execution planning                                            |
| Retrieval routing, fusion, deduplication, ranking                                       | `RetrievalEngine`          | knowledge, adaptive RAG, old retrieval, and execution stacks                               |
| Context assembly                                                                        | `ContextAssemblyEngine`    | old context builder/merger                                                                 |
| Prompt selection and rendering                                                          | `PromptAssemblyEngine`     | `PromptService`, `AnswerComposer` prompt paths                                             |
| Answer generation                                                                       | `LLMGenerationEngine`      | compatibility generation helpers                                                           |
| Conversation state                                                                      | `ConversationStateService` | legacy context/reference resolvers                                                         |

The evaluation adapter now invokes the same preprocessing, query-analysis, and
task-planning components as production instead of maintaining an independent
semantic classifier.

## Complexity reduction

The cleanup removed more than one third of production TypeScript and eliminated
multiple large conditional decision trees. Architectural fan-out was reduced
at the chat controller, semantic-analysis, retrieval, prompt, and provider
boundaries. A static import graph over all four executable entry points found
**228 reachable files, no production cycles**, and only the intentionally
retained items below outside the executable graph.

No production class is over 800 lines. The largest current service is
`ConversationStateService` at 495 lines; the orchestrator is 295 lines.

## Needs manual review

These items look unused by executable entry points but were not deleted because
they are protected structural validation or development surfaces:

- `LogicalPlanBuilder` and `LogicalPlanValidator`
- `QueryOptimizer` and `PhysicalPlanValidator`
- `EvidenceCoverageValidator`
- `GroundingValidator`
- their pipeline barrel and supporting pipeline DTOs
- the evaluation barrel, used by evaluation tests and developer tooling
- the broad interface barrel, used by evaluation tests
- `types/express.d.ts`, loaded by TypeScript as declaration augmentation

`GroundingValidator` still contains a documented low-confidence compatibility
rule. It is outside the current chat execution path, so changing it during this
cleanup would not have been sufficiently evidence-backed.

## Remaining technical debt

- `ConversationStateService` is the largest service and contains substantial
  deterministic state-transition logic. It is cohesive, but deserves focused
  tests whenever modified.
- The debug controller intentionally composes prerequisite engines to create
  inputs for later-stage debug routes. It is development-only but relatively
  large.
- The evaluation DTO remains broader than the compact production DTOs because
  benchmark reporting requires compatibility fields.
- `RetrievalService` and `RetrievalEngine` coexist for two different public
  paths. Their names are easy to confuse even though their responsibilities do
  not currently overlap.
- The repository-wide Prettier check has an existing baseline of unformatted
  source, generated evaluation output, and local model JSON. Changed audit
  documentation is formatted, while unrelated files were left untouched.

## Future cleanup suggestions

1. Decide whether the retained structural planner/grounding validators will be
   integrated. If not, remove them in a separately approved change.
2. Add the dependency-cycle audit to CI so new barrel cycles fail early.
3. Keep feature-level imports direct in low-level repositories; avoid importing
   service barrels from repository code.
4. Reassess the evaluation compatibility DTO only when benchmark consumers can
   migrate together.
