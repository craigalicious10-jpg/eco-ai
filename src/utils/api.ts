// In-memory auth token fallback alongside HttpOnly session cookie
let memoryToken: string | null = null;
const API_BASE = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL || '').replace(
  /\/+$/,
  ''
);

export function resolveApiUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  if (!API_BASE) return url;
  return `${API_BASE}${url.startsWith('/') ? url : `/${url}`}`;
}

export function setMemoryAuthToken(token: string | null): void {
  memoryToken = token;
}

export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'ECO-AI');
  if (memoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const resp = await fetch(resolveApiUrl(url), {
    ...options,
    headers,
    credentials: API_BASE ? 'omit' : 'include',
  });

  const text = await resp.text();
  const isHtmlResponse = /^\s*</.test(text);
  let data: unknown = {};
  if (!isHtmlResponse) {
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text };
    }
  } else {
    data = {
      error:
        'No backend API server detected at this URL. Static hosts like GitHub Pages cannot run the Node/Gemini server unless VITE_API_BASE_URL points to your live backend.',
    };
  }

  if (!resp.ok) {
    const errObj = data as { error?: string; missingEnv?: string };
    const err = new Error(errObj.error || `Request failed (${resp.status})`) as Error & {
      status?: number;
      missingEnv?: string;
    };
    err.status = resp.status;
    err.missingEnv = errObj.missingEnv;
    throw err;
  }

  return data as T;
}

export function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'ECO-AI',
  };
  if (memoryToken) {
    headers.Authorization = `Bearer ${memoryToken}`;
  }
  return headers;
}
