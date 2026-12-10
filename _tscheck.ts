type E = { readonly a: string; readonly b?: string | null };
declare const events: ReadonlyArray<E>;
const next = [...events];
for (let index = 0; index < next.length; index++) {
  next[index] = { ...next[index], a: "x" };
}
