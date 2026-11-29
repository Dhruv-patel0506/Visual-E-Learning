// REST client for the backend. Holds only the user's JWT (never a provider key).
export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export class Api {
  constructor(public baseUrl: string, public token: string | null = null) {}

  get wsUrl(): string {
    return this.baseUrl.replace(/^http/, "ws") + "/ws/tutor";
  }

  private async request<T>(method: string, path: string, body?: unknown, form?: FormData): Promise<T> {
    const headers: Record<string, string> = {};
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(this.baseUrl + path, {
      method, headers, body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const detail = data?.detail;
      throw new ApiError(res.status, typeof detail === "string" ? detail : JSON.stringify(detail ?? data ?? res.statusText));
    }
    return data as T;
  }

  get<T>(path: string): Promise<T> { return this.request<T>("GET", path); }
  post<T>(path: string, body?: unknown): Promise<T> { return this.request<T>("POST", path, body); }
  patch<T>(path: string, body: unknown): Promise<T> { return this.request<T>("PATCH", path, body); }
  put<T>(path: string, body: unknown): Promise<T> { return this.request<T>("PUT", path, body); }
  del<T>(path: string): Promise<T> { return this.request<T>("DELETE", path); }
  upload<T>(path: string, form: FormData): Promise<T> { return this.request<T>("POST", path, undefined, form); }

  login(email: string, password: string) {
    return this.post<{ token: string; role: string; email: string; institute_id: string | null }>(
      "/auth/login", { email, password });
  }
}
