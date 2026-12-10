type E = {
  readonly title: string;
  readonly type: "a" | "b";
  readonly start_date: string;
  readonly end_date: string | null;
  readonly end_tbd: boolean;
  readonly suppress_classes: boolean;
  readonly scope: "x" | "y";
  readonly scope_target: { readonly d?: string } | null;
};
declare const events: ReadonlyArray<E>;
const next = [...events];
for (let index = 0; index < next.length; index++) {
  next[index] = { ...next[index], title: "x" };
}
