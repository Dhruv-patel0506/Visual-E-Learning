/** Runs at most n jobs at once, the rest in order as slots free up (each AI does its own job side by side, without
 *  flooding one provider). A failed job frees its slot like a finished one; jobs handle their own errors. */
export function pool(n: number) {
  let busy = 0; const wait: (() => void)[] = [];
  return (job: () => Promise<unknown>, urgent = false) => { // urgent: next in line (the teacher is waiting for it)
    const go = () => { busy++; void job().catch(() => {}).finally(() => { busy--; wait.shift()?.(); }); };
    if (busy < n) go(); else if (urgent) wait.unshift(go); else wait.push(go);
  };
}
