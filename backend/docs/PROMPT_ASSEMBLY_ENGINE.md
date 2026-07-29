# Prompt Assembly Engine

The Prompt Assembly Engine is a deterministic template renderer. It consumes a
canonical query, query analysis, and the structured result of Context Assembly.
It does not retrieve data, plan with an agent, invoke a model, or generate prompt
text dynamically.

## Template routing

Routing uses fixed rules over intent, retrieval strategy, query tokens, and
available block types. The registry contains templates for greetings, grounded
questions, recommendations, comparisons, statistics, metadata, follow-ups,
casual conversation, and unknown queries.

Each template declares the context block types it accepts. The engine therefore
injects only relevant blocks, retains their type and source attribution, removes
empty placeholders, and estimates the combined prompt size.

The public result contains only `template`, `systemPrompt`, `userPrompt`, and
`estimatedTokens`. Internal templates and placeholder maps are never returned.

In development with the debug API enabled, `POST /api/debug/prompt` returns only
the template name, token estimate, retrieval-context count, included section
types, and processing time.
