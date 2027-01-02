// Cloudflare 版 RPC client：POST ./actions {action,args} -> {ok,result}
// 型別仍來自 server/src/actions（type-only，不拉 server runtime）。
import type { Actions } from "../../server/src/actions";

type Handler<A> = A extends { handler: (ctx: never, args: infer R) => Promise<infer S> } ? (args: R) => Promise<S> : never;
export type ApiClient = { [K in keyof Actions]: Handler<Actions[K]> };
export type ApiResponse<T, K extends keyof T> = Awaited<ReturnType<T[K]>>;
export type ApiRequest<T, K extends keyof T> = Parameters<T[K]>[0];

export const api = new Proxy({} as ApiClient, {
  get: (_t, action: string) => async (args: unknown) => {
    const r = await fetch("./actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, args }),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || j.ok !== true) throw new Error((j && j.error) || ("HTTP " + r.status));
    return j.result;
  },
});
