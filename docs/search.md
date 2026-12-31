# How search works

The limits below describe the current search settings.

Search (Cmd+K) looks through the signed-in writer's own pieces and nothing else. Every query is scoped to the writer in the database, and pieces the writer keeps out of memory are never searched by meaning.

Results come in two groups, in this order, each under its own bar ("Your words", "Close in meaning"):

1. **Words**: pieces that contain what was typed.
2. **Close in meaning**: pieces that do not contain those words but are about the same thing.

A piece is never in both groups. Ink never explains why a piece is close, so there are no reason lines, scores or percentages in the interface.

## 1. Words

Code: `apps/api/src/pieces/fold.ts`, `apps/api/src/pieces/repo.ts`, `apps/api/src/pieces/routes.ts`.

- Every piece has a search copy (its title and text) that is rewritten on every save, so search never reads the editor document.
- A piece matches when it contains **every** typed word. Part of a word counts, so "new" matches "renew" and "knew". At most 12 words and 200 characters are read from the query.
- Matching runs in PostgreSQL with PGroonga. Typed text is escaped, so nothing the writer types is read as query syntax.
- At most 20 results (`SEARCH_LIMIT`), best match first. The dialog shows the first 4 (`WORDS_SHOWN`) and a "Show N more" link for the rest, so the meaning group below always stays on screen. Each result's meta line gives its season, and its style only when it is not a Poem, for example "Winter 2025" for a poem and "Winter 2025 · Story" for a story (a piece without a style is a Poem). The result shows the piece's first line and, when the words are on a later line, that line too, with the found words marked.

### Spelling: exact or loose

How a piece is matched depends on the language label kept on the piece. The label is internal; the interface does not present it as a feature.

| Piece label | Matching |
| --- | --- |
| Exact spelling | **Exact words** only. |
| Loose spelling, mixed, or not labelled yet | Exact words **and** a loose copy (below). |

The loose copy exists because words written in Latin letters for languages with other scripts have no standard spelling. It folds common variants together: `aa`/`a`, `ee`/`i`, `oo`/`u`, `ph`/`f`, `w`/`v`, `z`/`j`, `sh`/`s`, and doubled letters. Text in other scripts is also stored in Latin letters, so a typed spelling finds both the original script and the Latin spelling, and marks that vary in the original script are evened out.

Pieces with exact spelling skip the loose copy on purpose. Folding `w` into `v` would make "new" match "never".

### Typos

Code: `apps/api/src/pieces/typo.ts`, `apps/api/src/pieces/routes.ts`.

When the exact words find nothing, search looks once more and forgives a typo, so "moonlihgt" finds "moonlight". It only runs when the first look comes back empty, so a normal search never changes.

- It goes through the writer's own pieces in memory (the 1,000 most recently edited, `NEAR_POOL`), so it needs no index or database change.
- Every typed word must still be there. A word of 4 to 7 letters may be one mistake away from a word in the piece, a word of 8 or more may be two. A mistake is a wrong, missing or extra letter, or two neighbouring letters swapped. Words under 4 letters are never guessed at.
- Fewest mistakes first, then the most recently edited. At most 20 results, shown and marked like any other words result.
- The meaning group excludes pieces that appear in the words group.

## 2. Close in meaning

Code: `apps/api/src/search/blend.ts`, `apps/api/src/pieces/routes.ts`, `apps/api/src/embeddings/`, `apps/api/src/memory/`, `apps/embedder/`.

### How it works

- Each piece is split into passages and turned into 768-number vectors by EmbeddingGemma 2 (text-only), an open model that runs on Ink's own private server. The writing never leaves Ink. Vectors are made in the background after a quiet 30-second pause, never while the writer types.
- When a search runs, the typed words are turned into a vector the same way and compared against each piece's strongest passage using cosine similarity. Immediate word results appear first, and meaning results blend in after a 120 ms pause.
- If the embedder does not answer within its timeout or is not set up, search keeps the word results. Nothing breaks.
- The dialog blends word matches and meaning matches into a single list (deduplicated, strongest first). Waitress serves up to 4 concurrent HTTP requests while `PriorityGate` serializes inference with search ahead of background indexing.

### Background capacity

The background queue admits at most 500 outstanding jobs, counting delayed, retrying and active jobs. Admission runs under a shared Postgres lock, so concurrent API processes use the same allowance. A piece has at most one waiting job admitted through this path; a running job can have a waiting successor for later edits. Each API process also bounds pending admission requests to 500 distinct pieces.

One background embedding executes at a time under a Postgres session lock, with one worker per API process. Another process can hold a claimed job while waiting for the lock. `DATABASE_URL` uses a direct connection or session pooler; transaction pooling does not preserve this lock. Search requests use the embedder's separate foreground path.

Saving does not wait for admission or embedding. When the queue is full, the piece remains saved and the recovery sweep picks up missing or stale vectors, oldest edits first. The sweep checks at startup and every 15 minutes, considers up to 50 pieces and runs once at a time per process. A vector records the source edit timestamp it represents, so an edit made during embedding remains eligible for recovery. Recovery time depends on capacity and provider availability.

An existing queue above 500 drains without job deletion; admission waits for capacity. All API processes that admit or execute embedding work use these safeguards for the limits to hold. Completed and failed job retention remains managed by pg-boss.

### What the score means

Similarity is a number from 0 to 1: how close two texts are in meaning, as the model sees it. Higher is closer. It is **not** a percentage and not a probability.

Search uses a base cutoff of **0.72** (`semanticMinimum`), with a writer-scoped spike fallback down to **0.64** (`zScore: 3.5`, `minPieces: 15`) when a piece stands out sharply inside a writer's own archive. Related in Echoes uses **0.74** (`relatedMinimum`), Forgotten and Loose lines use **0.76** (`sideMinimum`), and Noticed uses **0.78** (`noticedMinimum`).

### Which pieces are left out

- Pieces written in Latin letters for a language that has its own script. Those are found by their words only in Echoes.
- Pieces under 4 words (or drafts under 24 words).
- Pieces kept out of memory.
- Pieces whose vector has not been made yet.

## Limits on requests

Each writer may search 120 times a minute and ask for Echoes or Noticed 60 times a minute; past that the API answers 429 for the rest of the minute. A search the writer has moved on from stops waiting for the model.

## Known limits

- Typos are forgiven only when the exact words find nothing, and only for pieces among the 1,000 most recently edited.
- Broad one-word or category queries can be weaker than descriptive phrases.
- Cross-language recall varies by script (strongest for English, Hindi, and major scripts; lower for low-resource scripts at strict cutoffs).
- Long pieces are split into overlapping 512-token passages (64-token overlap, up to 32 passages per piece), scored by strongest passage (`passage-max`).
