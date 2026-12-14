const STORAGE_KEY = "orfa_device_id";

function generateId(): string {
  return crypto.randomUUID();
}

// Local-only device id for client storage namespaces (for example, farm diary drafts).
// Chat history ownership is now derived server-side from an httpOnly session cookie.
export function getUserId(): string {
  let id = localStorage.getItem(STORAGE_KEY);
  if (!id) {
    id = generateId();
    localStorage.setItem(STORAGE_KEY, id);
  }
  return id;
}

let sessionPromise: Promise<void> | null = null;

export async function ensureChatSession(): Promise<void> {
  if (!sessionPromise) {
    sessionPromise = fetch("/api/session", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    }).then((response) => {
      if (!response.ok) {
        sessionPromise = null;
        throw new Error(`chat session failed: ${response.status}`);
      }
    }).catch((error) => {
      sessionPromise = null;
      throw error;
    });
  }
  return sessionPromise;
}
