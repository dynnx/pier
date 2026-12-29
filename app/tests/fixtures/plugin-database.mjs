/** A small database: one transaction after the other, each a moment later. */
export function database() {
  const rows = new Map();
  let last = Promise.resolve();
  const db = {
    transaction() {
      const work = [];
      const ask = (answer) => {
        const request = {};
        work.push(() => {
          request.result = answer();
          request.onsuccess?.();
        });
        return request;
      };
      const tx = {
        objectStore: () => ({
          get: (id) => ask(() => rows.get(id)),
          put: (row) => ask(() => void rows.set(row.id, row)),
          delete: (id) => ask(() => void rows.delete(id)),
        }),
      };
      last = last.then(async () => {
        await new Promise((resolve) => setImmediate(resolve));
        while (work.length) work.shift()();
        tx.oncomplete?.();
      });
      return tx;
    },
  };
  const open = () => {
    const request = { result: db };
    queueMicrotask(() => request.onsuccess());
    return request;
  };
  return { rows, indexedDB: { open } };
}

/** Lets everything that was begun come to its end. */
export const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve));
};
