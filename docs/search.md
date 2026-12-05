# How search works

_The numbers below are settings, not promises: each one names the constant in the code that holds it._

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
- Pieces already shown are kept out of "Close in meaning" as before.

## 2. Close in meaning

Code: `apps/api/src/search/meaning.ts`, `apps/api/src/pieces/routes.ts`, `apps/api/src/embeddings/`, `apps/embedder/`.

### How it works

- Each piece is turned into a vector (1,024 numbers) by BGE-M3, an open model that runs on Ink's own private server. The writing never leaves Ink. Vectors are made in the background after a save, never while the writer types.
- When a search runs, the typed words are turned into a vector the same way and compared with the writer's pieces using cosine similarity. A pause of 200 ms in the search box looks for the words; meaning waits for a pause of 500 ms, since every request wakes the model.
- The model's server handles one request at a time, so a search can wait behind background work. If it does not answer within 5 seconds, or is not set up, search shows the words group only. Nothing breaks.
- The dialog asks for the two groups as two requests (`/api/search?part=words` and `?part=close`, which the API also answers together when `part` is left out). The words come back in a fraction of a second and are shown at once; a small loader waits under them while meaning is worked out, and "Close in meaning" appears when it is ready (about 3 seconds on a busy local model). If meaning fails, the writer keeps the words.

### Background capacity

The background queue admits at most 500 outstanding jobs, counting delayed, retrying and active jobs. Admission runs under a shared Postgres lock, so concurrent API processes use the same allowance. A piece has at most one waiting job admitted through this path; a running job can have a waiting successor for later edits. Each API process also bounds pending admission requests to 500 distinct pieces.

One background embedding executes at a time under a Postgres session lock, with one worker per API process. Another process can hold a claimed job while waiting for the lock. `DATABASE_URL` uses a direct connection or session pooler; transaction pooling does not preserve this lock. Search requests use the embedder's separate foreground path.

Saving does not wait for admission or embedding. When the queue is full, the piece remains saved and the recovery sweep picks up missing or stale vectors, oldest edits first. The sweep checks at startup and every 15 minutes, considers up to 50 pieces and runs once at a time per process. A vector records the source edit timestamp it represents, so an edit made during embedding remains eligible for recovery. Recovery time depends on capacity and provider availability.

An existing queue above 500 drains without job deletion; admission waits for capacity. All API processes that admit or execute embedding work use these safeguards for the limits to hold. Completed and failed job retention remains managed by pg-boss.

### What the score means

Similarity is a number from 0 to 1: how close two texts are in meaning, as the model sees it. Higher is closer. It is **not** a percentage and not a probability.

A piece is shown only when its similarity is at least **0.53** (`MIN_CLOSE_SIMILARITY`), at most **5** pieces (`CLOSE_LIMIT`), closest first.

The cutoff is a guess from one archive of about 60 pieces, so it will be retuned. What it is based on:

- A word or two gives the model little to work on. For queries like "table" or "sleep" everything scores about 0.45 to 0.5, real matches and noise alike, so no piece clears 0.53 and the group stays empty. Showing nothing is better than showing wrong pieces.
- A concrete word with real matches ("rain") scores 0.53 to 0.61 for those pieces.
- Related, in Echoes beside the page, compares whole pieces with each other, which scores differently, so it has its own, lower cutoff (0.45). Forgotten and Loose lines beside it use the same 0.53 as here, so they show only clearly close pieces and are often empty.

### Which pieces are left out

- Pieces written in Latin letters for a language that has its own script. The model cannot read them, so those are found by their words only.
- Pieces under 4 words (`MIN_WORDS`). A few random letters can score closer to a short query than real writing does.
- Pieces kept out of memory.
- Pieces whose vector has not been made yet.
- Pieces already shown in the words group.

## Limits on requests

Each writer may search 120 times a minute and ask for Echoes or Noticed 60 times a minute; past that the API answers 429 for the rest of the minute. A search the writer has moved on from stops waiting for the model.

## Known limits

- Typos are forgiven only when the exact words find nothing, and only for pieces among the 1,000 most recently edited.
- One-word and category queries are weak ("vehicle" does not reliably find a scooter piece).
- A translation is not found by words, and by meaning only when the model is confident.
- Text in Latin letters for a language with its own script is found by words only.
- Meaning is judged on a whole piece at once, so one relevant line in a long piece gets diluted.

## Planned

Vectors for each line or stanza, an open reranker that reads the query and each candidate together, and a private test set of real searches to tune against.
