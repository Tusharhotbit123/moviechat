# Response Post Processing Engine

The Response Post Processing Engine is the final deterministic pipeline stage.
It accepts a generation result plus optional source references, requested
citations, and application metadata.

Processing order:

1. Normalize Unicode, line endings, trailing whitespace, and control characters.
2. Remove consecutive duplicate paragraphs.
3. Apply injectable safety filters. The default filter removes executable HTML
   blocks and unsafe JavaScript links.
4. Close an unmatched fenced Markdown block.
5. Convert valid `source` markers to stable footnote markers.
6. Retain only citations backed by supplied sources.
7. Attach trusted generation metadata.

The result contains only the final message, citations, sources, and metadata.
No retrieval, prompt generation, or LLM call occurs.

In development with debug APIs enabled, `POST /api/debug/postprocess` returns
only response length, citation count, and processing time.
