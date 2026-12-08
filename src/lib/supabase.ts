// Cliente de banco compatível com Supabase, roteado para Cloudflare D1 + R2 via Worker (/api/db)
// Funciona tanto no site (origin atual) quanto no APK Android (Capacitor).

const DEFAULT_WORKER_ORIGIN = "https://app-flow-tv.leandro91828945.workers.dev";

function getDbEndpoint(): string {
  if (typeof window !== "undefined") {
    const loc = window.location;
    if (loc && (loc.protocol === "http:" || loc.protocol === "https:") && loc.hostname !== "localhost") {
      return `${loc.origin}/api/db`;
    }
  }
  return `${DEFAULT_WORKER_ORIGIN}/api/db`;
}

export const useSupabase = true;

interface FilterItem {
  type: "eq" | "in" | "ilike" | "or";
  col: string;
  val: any;
}

class D1QueryBuilder implements PromiseLike<any> {
  private table: string;
  private op: "select" | "insert" | "upsert" | "update" | "delete" = "select";
  private columns = "*";
  private filters: FilterItem[] = [];
  private orderBy: { col: string; ascending: boolean } | null = null;
  private limitVal: number | null = null;
  private payload: any = null;
  private onConflict: string | null = null;
  private countOnly = false;
  private singleMode: "single" | "maybeSingle" | null = null;

  constructor(table: string) {
    this.table = table;
  }

  select(columns = "*", opts?: { count?: string; head?: boolean }) {
    this.op = "select";
    this.columns = columns;
    if (opts?.head && opts?.count === "exact") {
      this.countOnly = true;
    }
    return this;
  }

  insert(data: any) {
    this.op = "insert";
    this.payload = data;
    return this;
  }

  upsert(data: any, opts?: { onConflict?: string }) {
    this.op = "upsert";
    this.payload = data;
    if (opts?.onConflict) this.onConflict = opts.onConflict;
    return this;
  }

  update(data: any) {
    this.op = "update";
    this.payload = data;
    return this;
  }

  delete() {
    this.op = "delete";
    return this;
  }

  eq(col: string, val: any) {
    this.filters.push({ type: "eq", col, val });
    return this;
  }

  ilike(col: string, val: any) {
    this.filters.push({ type: "ilike", col, val });
    return this;
  }

  in(col: string, val: any[]) {
    this.filters.push({ type: "in", col, val });
    return this;
  }

  or(expr: string) {
    this.filters.push({ type: "or", col: "", val: expr });
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }) {
    this.orderBy = { col, ascending: opts?.ascending !== false };
    return this;
  }

  limit(n: number) {
    this.limitVal = n;
    return this;
  }

  single() {
    this.singleMode = "single";
    return this;
  }

  maybeSingle() {
    this.singleMode = "maybeSingle";
    return this;
  }

  private async execute(): Promise<any> {
    try {
      const fetchPromise = fetch(getDbEndpoint(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          table: this.table,
          op: this.op,
          columns: this.columns,
          filters: this.filters,
          orderBy: this.orderBy,
          limitVal: this.limitVal,
          payload: this.payload,
          onConflict: this.onConflict,
          countOnly: this.countOnly,
          singleMode: this.singleMode,
        }),
      });
      const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 10000));
      const res = await Promise.race([fetchPromise, timeoutPromise]);
      if (!res) {
        return { data: null, count: 0, error: { message: "Timeout ao conectar no banco D1" } };
      }
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        return { data: null, count: 0, error: errBody?.error || { message: `HTTP ${res.status}` } };
      }
      return await res.json();
    } catch (e: any) {
      return { data: null, count: 0, error: { message: e?.message || "Erro de rede D1" } };
    }
  }

  then<TResult1 = any, TResult2 = never>(
    onfulfilled?: ((value: any) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

export const supabase: any = {
  from(table: string) {
    return new D1QueryBuilder(table);
  },
};
