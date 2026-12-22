-- Piece sync derives this index from the attachment references in the Yjs state.
-- Null marks pieces saved before the index is available.
alter table public.pieces add column document_ids uuid[];
create index pieces_document_ids on public.pieces using gin (document_ids);
