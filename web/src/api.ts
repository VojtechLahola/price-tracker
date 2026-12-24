import type { ApiError, PricePoint, Product, Settings, User } from "@price-tracker/shared";

export class RequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

let onUnauthorized = () => {};
export function setUnauthorizedHandler(handler: () => void) {
  onUnauthorized = handler;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      ...(body !== undefined && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new RequestError("Can't reach the server. Check your connection and try again.", 0);
  }
  if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;
  const data = (await res.json().catch(() => null)) as ApiError | null;
  if (res.status === 401 && path !== "/auth/login") onUnauthorized();
  throw new RequestError(data?.error || `The server answered with an error (${res.status}). Try again.`, res.status);
}

export type ProductPatch = Partial<Pick<Product, "name" | "targetPrice" | "active">>;
const product = (id: string) => `/products/${encodeURIComponent(id)}`;

export const api = {
  me: () => request<{ user: User }>("GET", "/auth/me"),
  login: (email: string, password: string) => request<{ user: User }>("POST", "/auth/login", { email, password }),
  register: (email: string, password: string) => request<{ user: User }>("POST", "/auth/register", { email, password }),
  logout: () => request<void>("POST", "/auth/logout"),
  products: () => request<{ products: Product[] }>("GET", "/products"),
  addProduct: (url: string, targetPrice: number | null) =>
    request<{ product: Product }>("POST", "/products", { url, targetPrice }),
  product: (id: string) => request<{ product: Product; history: PricePoint[] }>("GET", product(id)),
  updateProduct: (id: string, patch: ProductPatch) => request<{ product: Product }>("PATCH", product(id), patch),
  deleteProduct: (id: string) => request<void>("DELETE", product(id)),
  checkProduct: (id: string) => request<{ product: Product }>("POST", `${product(id)}/check`),
  settings: () => request<{ settings: Settings }>("GET", "/settings"),
  saveSettings: (settings: Settings) => request<{ settings: Settings }>("PUT", "/settings", settings),
  testAlert: () => request<void>("POST", "/settings/test-alert"),
};

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong. Try again.";
