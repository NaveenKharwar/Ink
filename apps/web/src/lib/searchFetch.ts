export type SearchState<Row> = {
  query: string;
  rows: Row[];
  selectedId: string | null;
  wordsLoading: boolean;
  meaningLoading: boolean;
  failed: boolean;
};
type Response<Row> = { items: Row[]; close: Row[]; blended?: Row[] };
type Search<Row> = (query: string, signal: AbortSignal, part?: "words") => Promise<Response<Row>>;

export function createSearchController<Row extends { id: string }>(
  search: Search<Row>,
  publish: (state: SearchState<Row>) => void,
  timers = { set: (run: () => void, ms: number) => setTimeout(run, ms), clear: (id: ReturnType<typeof setTimeout>) => clearTimeout(id) },
  recent: Row[] = []
) {
  let recentRows = [...recent];
  let state: SearchState<Row> = { query: "", rows: [], selectedId: null, wordsLoading: false, meaningLoading: false, failed: false };
  let generation = 0, disposed = false, firstResults = true;
  let abort: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const emit = () => { if (!disposed) publish({ ...state, rows: [...state.rows] }); };
  const rows = (next: Row[]) => {
    state.rows = [...new Map(next.map((row) => [row.id, row])).values()];
    if (firstResults && state.rows.length) {
      state.selectedId = state.rows[0]!.id;
      firstResults = false;
    } else if (!state.rows.some((row) => row.id === state.selectedId)) state.selectedId = null;
  };
  const cancel = () => {
    generation++;
    if (timer !== null) timers.clear(timer);
    timer = null;
    abort?.abort();
  };
  return {
    update(query: string, composing = false) {
      if (disposed) return;
      cancel();
      firstResults = true;
      const own = generation;
      const controller = new AbortController();
      abort = controller;
      const current = () => !disposed && generation === own && !controller.signal.aborted;
      const typed = query.trim();
      state = { query: typed, rows: typed ? [] : [...recentRows], selectedId: typed ? null : recentRows[0]?.id ?? null, wordsLoading: !!typed && !composing, meaningLoading: !!typed && !composing, failed: false };
      emit();
      if (!typed || composing) return;
      let combined = false;
      search(typed, controller.signal, "words").then((result) => {
        if (!current() || combined) return;
        rows(result.items);
        state.wordsLoading = false;
        state.failed = false;
        emit();
      }, () => {
        if (!current() || combined) return;
        state.wordsLoading = false;
        state.failed = true;
        emit();
      });
      timer = timers.set(() => {
        timer = null;
        search(typed, controller.signal).then((result) => {
          if (!current()) return;
          combined = true;
          rows(result.blended ?? [...result.items, ...result.close]);
          state.wordsLoading = false;
          state.meaningLoading = false;
          state.failed = false;
          emit();
        }, () => {
          if (!current()) return;
          state.meaningLoading = false;
          emit();
        });
      }, 120);
    },
    select(id: string | null) {
      if (disposed) return;
      firstResults = false;
      state.selectedId = state.rows.some((row) => row.id === id) ? id : null;
      emit();
    },
    move(direction: 1 | -1) {
      if (disposed || !state.rows.length) return;
      firstResults = false;
      const index = state.rows.findIndex((row) => row.id === state.selectedId);
      state.selectedId = state.rows[index < 0 ? (direction === 1 ? 0 : state.rows.length - 1) : (index + direction + state.rows.length) % state.rows.length]!.id;
      emit();
    },
    setRecent(next: Row[]) {
      if (disposed) return;
      recentRows = [...next];
      if (state.query) return;
      state.rows = [...recentRows];
      if (!state.rows.some((row) => row.id === state.selectedId)) {
        state.selectedId = state.rows[0]?.id ?? null;
      }
      emit();
    },
    dispose() { disposed = true; cancel(); }
  };
}
