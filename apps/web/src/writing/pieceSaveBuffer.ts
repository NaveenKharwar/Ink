// A snapshot is safe only after storage acknowledges the version it contains.
export function createPieceSaveBuffer(write: () => Promise<void>) {
  let requested = 0;
  let acknowledged = 0;
  let pending: Promise<boolean> | undefined;

  const persist = () => {
    if (pending) return pending;
    if (acknowledged === requested) return Promise.resolve(true);
    pending = Promise.resolve().then(async () => {
      try {
        while (acknowledged < requested) {
          const version = requested;
          await write();
          acknowledged = version;
        }
        return true;
      } catch {
        return false;
      } finally {
        pending = undefined;
      }
    });
    return pending;
  };

  return {
    change: () => ++requested,
    version: () => requested,
    persist,
  };
}
