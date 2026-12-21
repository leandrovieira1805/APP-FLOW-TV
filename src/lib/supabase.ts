import { Capacitor } from "@capacitor/core";

const VPS_FALLBACK_ORIGIN = "http://31.220.84.252";

function resolveSbEndpoint(): string {
  // Server-side (SSR Nitro): hit local Express backend directly
  if (typeof window === "undefined") {
    const ssrApi =
      (typeof process !== "undefined" && (process.env.VPS_API_URL || process.env.BACKEND_URL)) ||
      "http://127.0.0.1:3001";
    return `${ssrApi.replace(/\/+$/, "")}/api/sb/query`;
  }

  // Native Android/iOS APK (Capacitor runs on http(s)://localhost)
  if (Capacitor.isNativePlatform() || window.location.hostname === "localhost") {
    const envOrigin = import.meta.env.VITE_VPS_ORIGIN || VPS_FALLBACK_ORIGIN;
    return `${String(envOrigin).replace(/\/+$/, "")}/api/sb/query`;
  }

  // Browser on VPS (same-origin /api/sb/query proxied by Nginx -> :3001)
  return "/api/sb/query";
}

export const useSupabase = true;

type QueryResult<T = any> = {
  data: T | null;
  error: any;
  count?: number | null;
};

class VpsQueryBuilder implements PromiseLike<QueryResult> {
  private payload: {
    table: string;
    action: "select" | "insert" | "upsert" | "update" | "delete";
    columns: string;
    filters: Array<Record<string, any>>;
    order: Array<{ col: string; ascending: boolean }>;
    limit?: number;
    single?: "single" | "maybeSingle" | null;
    countOnly?: boolean;
    countExact?: boolean;
    data?: any;
    onConflict?: string;
    returning?: boolean;
  };

  constructor(table: string) {
    this.payload = {
      table,
      action: "select",
      columns: "*",
      filters: [],
      order: [],
      returning: false,
    };
  }

  select(columns = "*", opts?: { count?: "exact" | "planned" | "estimated"; head?: boolean }) {
    if (this.payload.action === "select") {
      this.payload.columns = columns;
    } else {
      this.payload.returning = true;
      this.payload.columns = columns;
    }
    if (opts?.count === "exact") {
      this.payload.countExact = true;
    }
    if (opts?.head) {
      this.payload.countOnly = true;
    }
    return this;
  }

  insert(data: any) {
    this.payload.action = "insert";
    this.payload.data = data;
    return this;
  }

  upsert(data: any, opts?: { onConflict?: string }) {
    this.payload.action = "upsert";
    this.payload.data = data;
    if (opts?.onConflict) {
      this.payload.onConflict = opts.onConflict;
    }
    return this;
  }

  update(data: any) {
    this.payload.action = "update";
    this.payload.data = data;
    return this;
  }

  delete() {
    this.payload.action = "delete";
    return this;
  }

  eq(col: string, val: any) {
    this.payload.filters.push({ type: "eq", col, val });
    return this;
  }

  neq(col: string, val: any) {
    this.payload.filters.push({ type: "neq", col, val });
    return this;
  }

  in(col: string, val: any[]) {
    this.payload.filters.push({ type: "in", col, val });
    return this;
  }

  ilike(col: string, val: string) {
    this.payload.filters.push({ type: "ilike", col, val });
    return this;
  }

  is(col: string, val: any) {
    this.payload.filters.push({ type: "is", col, val });
    return this;
  }

  gte(col: string, val: any) {
    this.payload.filters.push({ type: "gte", col, val });
    return this;
  }

  lte(col: string, val: any) {
    this.payload.filters.push({ type: "lte", col, val });
    return this;
  }

  or(expr: string) {
    this.payload.filters.push({ type: "or", expr });
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }) {
    this.payload.order.push({ col, ascending: opts?.ascending !== false });
    return this;
  }

  limit(n: number) {
    this.payload.limit = n;
    return this;
  }

  single() {
    this.payload.single = "single";
    this.payload.limit = 1;
    return this;
  }

  maybeSingle() {
    this.payload.single = "maybeSingle";
    this.payload.limit = 1;
    return this;
  }

  private async execute(): Promise<QueryResult> {
    try {
      const res = await fetch(resolveSbEndpoint(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(this.payload),
      });
      const json = await res.json();
      return {
        data: json?.data ?? null,
        error: json?.error ?? (!res.ok ? { message: `HTTP ${res.status}` } : null),
        count: json?.count ?? null,
      };
    } catch (err: any) {
      return {
        data: null,
        error: { message: err?.message || "Network error" },
        count: null,
      };
    }
  }

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

export const supabase: any = {
  from(table: string) {
    return new VpsQueryBuilder(table);
  },
  auth: {
    async signUp() {
      return { data: null, error: null };
    },
    async signInWithPassword() {
      return { data: null, error: null };
    },
    async signOut() {
      return { error: null };
    },
    async getUser() {
      return { data: { user: null }, error: null };
    },
    async getSession() {
      return { data: { session: null }, error: null };
    },
    onAuthStateChange() {
      return { data: { subscription: { unsubscribe: () => {} } } };
    },
  },
};
