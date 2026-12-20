import { io, type Socket } from 'socket.io-client';

export async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    ...options,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // non-json
  }
  if (!res.ok) {
    const errMsg =
      (data as { error?: string } | null)?.error || `Request failed (${res.status} ${res.statusText})`;
    throw new Error(errMsg);
  }
  return data as T;
}

let socketInstance: Socket | null = null;

export function getSocket(): Socket {
  if (!socketInstance) {
    socketInstance = io('/', { transports: ['websocket', 'polling'] });
  }
  return socketInstance;
}
