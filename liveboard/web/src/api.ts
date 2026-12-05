export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(path, init);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error ?? `HTTP ${r.status}`);
  return d as T;
}
export const keyFor = (id: string) => { try { return sessionStorage.getItem(`lb-key-${id}`) ?? ""; } catch { return ""; } };
export const saveKey = (id: string, key: string) => { try { sessionStorage.setItem(`lb-key-${id}`, key); } catch { /* private mode */ } };
