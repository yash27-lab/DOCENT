export function createResourceCache<T>(create: (key: string) => Promise<T>, dispose: (value: T) => Promise<unknown>) {
  let entry: { key: string; promise: Promise<T> } | null = null;
  let cleanup: Promise<unknown> = Promise.resolve();

  function clear() {
    const old = entry;
    entry = null;
    if (old) cleanup = cleanup.then(async () => {
      const resource = await old.promise.catch(() => null);
      if (resource !== null) await dispose(resource);
    }).catch(() => undefined);
    return cleanup;
  }

  return {
    get(key: string): Promise<T> {
      if (entry?.key === key) return entry.promise;
      const promise = clear().then(() => create(key));
      const next = { key, promise };
      entry = next;
      void promise.catch(() => { if (entry === next) entry = null; });
      return promise;
    },
    clear
  };
}
