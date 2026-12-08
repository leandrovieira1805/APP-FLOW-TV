// Cloudflare D1 + R2 Bridge for FLOW TV
// Provides /api/db (Supabase-compatible query endpoint) and /api/migrate-from-supabase

const ALLOWED_TABLES = {
  providers: {
    pk: "id",
    defaultConflict: "code",
    jsonCols: [],
    boolCols: [],
    cols: ["id", "code", "name", "admin_password", "credits_limit", "credits_used", "status", "notes", "created_at", "expires_at"],
  },
  app_config: {
    pk: "id",
    defaultConflict: "id",
    jsonCols: ["dns_list", "banners", "payment_info"],
    boolCols: [],
    cols: ["id", "logo", "background", "banner", "banner_link", "banners", "dns_list", "payment_info", "payment_status", "admin_password", "updated_at"],
  },
  app_users: {
    pk: "id",
    defaultConflict: "id",
    jsonCols: [],
    boolCols: ["is_blocked"],
    cols: ["id", "username", "email", "dns", "provider_code", "is_blocked", "pay_url", "status", "last_login", "created_at"],
  },
  watch_history: {
    pk: "id",
    defaultConflict: "user_id,content_type,content_id",
    jsonCols: [],
    boolCols: [],
    cols: ["id", "user_id", "content_type", "content_id", "episode_id", "title", "poster", "position", "duration", "provider_code", "updated_at"],
  },
  favorites: {
    pk: "id",
    defaultConflict: "user_id,content_type,content_id",
    jsonCols: [],
    boolCols: [],
    cols: ["id", "user_id", "content_type", "content_id", "title", "poster", "provider_code", "created_at"],
  },
  profiles: {
    pk: "id",
    defaultConflict: "id",
    jsonCols: [],
    boolCols: [],
    cols: ["id", "username", "avatar_url", "created_at"],
  },
  dns_connections: {
    pk: "id",
    defaultConflict: "id",
    jsonCols: [],
    boolCols: [],
    cols: ["id", "user_id", "dns_url", "username", "password", "created_at"],
  },
  settings: {
    pk: "id",
    defaultConflict: "user_id",
    jsonCols: ["banners"],
    boolCols: [],
    cols: ["id", "user_id", "logo", "background", "banners", "created_at"],
  },
};

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS providers (id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, admin_password TEXT NOT NULL DEFAULT 'admin123', credits_limit INTEGER NOT NULL DEFAULT 50, credits_used INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', notes TEXT, created_at TEXT DEFAULT (datetime('now')), expires_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS app_config (id TEXT PRIMARY KEY, logo TEXT, background TEXT, banner TEXT, banner_link TEXT, banners TEXT, dns_list TEXT, payment_info TEXT, payment_status TEXT, admin_password TEXT, updated_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS app_users (id TEXT PRIMARY KEY, username TEXT NOT NULL, email TEXT, dns TEXT, provider_code TEXT DEFAULT 'GLOBAL', is_blocked INTEGER DEFAULT 0, pay_url TEXT, status TEXT DEFAULT 'active', last_login TEXT, created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS watch_history (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, content_type TEXT NOT NULL, content_id INTEGER NOT NULL, episode_id TEXT, title TEXT NOT NULL, poster TEXT, position INTEGER NOT NULL DEFAULT 0, duration INTEGER NOT NULL DEFAULT 0, provider_code TEXT DEFAULT 'GLOBAL', updated_at TEXT DEFAULT (datetime('now')), UNIQUE(user_id, content_type, content_id))`,
  `CREATE TABLE IF NOT EXISTS favorites (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, content_type TEXT NOT NULL, content_id INTEGER NOT NULL, title TEXT NOT NULL, poster TEXT, provider_code TEXT DEFAULT 'GLOBAL', created_at TEXT DEFAULT (datetime('now')), UNIQUE(user_id, content_type, content_id))`,
  `CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY, username TEXT, avatar_url TEXT, created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS dns_connections (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, dns_url TEXT NOT NULL, username TEXT NOT NULL, password TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS settings (id TEXT PRIMARY KEY, user_id TEXT UNIQUE NOT NULL, logo TEXT, background TEXT, banners TEXT, created_at TEXT DEFAULT (datetime('now')))`,
  `CREATE INDEX IF NOT EXISTS idx_app_users_provider ON app_users(provider_code)`,
  `CREATE INDEX IF NOT EXISTS idx_app_users_username ON app_users(username)`,
  `CREATE INDEX IF NOT EXISTS idx_watch_history_user ON watch_history(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_favorites_user ON favorites(user_id)`,
];

let schemaReadyPromise = null;

export async function ensureD1Schema(db) {
  if (!db) return;
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      for (const sql of SCHEMA_STATEMENTS) {
        await db.prepare(sql).run();
      }
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  return schemaReadyPromise;
}

function safeIdent(table, col) {
  const meta = ALLOWED_TABLES[table];
  if (!meta) throw new Error(`Tabela inválida: ${table}`);
  if (!meta.cols.includes(col)) throw new Error(`Coluna inválida: ${table}.${col}`);
  return `"${col}"`;
}

function serializeValue(table, col, val) {
  const meta = ALLOWED_TABLES[table];
  if (val === undefined) return null;
  if (meta.boolCols.includes(col)) {
    return val ? 1 : 0;
  }
  if (meta.jsonCols.includes(col)) {
    if (val === null) return null;
    if (typeof val === "string") return val;
    return JSON.stringify(val);
  }
  return val;
}

function deserializeRow(table, row) {
  if (!row) return row;
  const meta = ALLOWED_TABLES[table];
  const out = { ...row };
  for (const col of meta.boolCols) {
    if (col in out) out[col] = Boolean(out[col]);
  }
  for (const col of meta.jsonCols) {
    if (col in out && typeof out[col] === "string") {
      try {
        out[col] = JSON.parse(out[col]);
      } catch {}
    }
  }
  return out;
}

function buildWhere(table, filters, params) {
  if (!Array.isArray(filters) || filters.length === 0) return "";
  const clauses = [];

  for (const f of filters) {
    if (!f || !f.type) continue;
    if (f.type === "eq") {
      const c = safeIdent(table, f.col);
      if (f.val === null) {
        clauses.push(`${c} IS NULL`);
      } else {
        clauses.push(`${c} = ?`);
        params.push(serializeValue(table, f.col, f.val));
      }
    } else if (f.type === "ilike") {
      const c = safeIdent(table, f.col);
      const pattern = String(f.val ?? "").replace(/\*/g, "%");
      clauses.push(`LOWER(${c}) LIKE LOWER(?)`);
      params.push(pattern);
    } else if (f.type === "in") {
      const c = safeIdent(table, f.col);
      const arr = Array.isArray(f.val) ? f.val : [];
      if (arr.length === 0) {
        clauses.push("1 = 0");
      } else {
        const marks = arr.map(() => "?").join(", ");
        clauses.push(`${c} IN (${marks})`);
        for (const v of arr) params.push(serializeValue(table, f.col, v));
      }
    } else if (f.type === "or") {
      const expr = String(f.val || "").trim();
      const parts = expr.split(",").map((p) => p.trim()).filter(Boolean);
      const orClauses = [];
      for (const part of parts) {
        const m = part.match(/^([a-zA-Z0-9_]+)\.(eq|ilike)\.(.*)$/);
        if (!m) continue;
        const [, col, op, rawVal] = m;
        const c = safeIdent(table, col);
        if (op === "eq") {
          orClauses.push(`${c} = ?`);
          params.push(serializeValue(table, col, rawVal));
        } else if (op === "ilike") {
          orClauses.push(`LOWER(${c}) LIKE LOWER(?)`);
          params.push(rawVal.replace(/\*/g, "%"));
        }
      }
      if (orClauses.length > 0) {
        clauses.push(`(${orClauses.join(" OR ")})`);
      }
    }
  }

  return clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
}

async function uploadDataUrlToR2(env, keyPrefix, dataUrl) {
  if (!env?.MEDIA || typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) {
    return { url: dataUrl, uploaded: false };
  }
  const m = dataUrl.match(/^data:(image\/([a-zA-Z0-9+.-]+));base64,(.+)$/);
  if (!m) return { url: dataUrl, uploaded: false };
  const contentType = m[1];
  let ext = m[2].toLowerCase().replace("jpeg", "jpg").replace("svg+xml", "svg");
  const b64 = m[3];

  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

  const hashBuffer = await crypto.subtle.digest("SHA-256", bytes);
  const hashHex = Array.from(new Uint8Array(hashBuffer)).slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
  const key = `${keyPrefix}-${hashHex}.${ext}`;

  await env.MEDIA.put(key, bytes, {
    httpMetadata: { contentType, cacheControl: "public, max-age=31536000" },
  });

  const baseUrl = (env.R2_PUBLIC_URL || "https://pub-e97c346147f7441f8fd9802bc76931d8.r2.dev").replace(/\/+$/, "");
  return { url: `${baseUrl}/${key}`, uploaded: true };
}

async function offloadConfigImages(env, table, row) {
  if (!env?.MEDIA || (table !== "app_config" && table !== "settings")) return 0;
  let uploadedCount = 0;
  const prefixBase = (row.id || row.user_id || "global").toString().replace(/[^a-zA-Z0-9_-]/g, "_");

  for (const field of ["logo", "background", "banner"]) {
    if (typeof row[field] === "string" && row[field].startsWith("data:image/")) {
      const res = await uploadDataUrlToR2(env, `${table}/${prefixBase}-${field}`, row[field]);
      row[field] = res.url;
      if (res.uploaded) uploadedCount++;
    }
  }

  if (Array.isArray(row.banners)) {
    for (let i = 0; i < row.banners.length; i++) {
      const b = row.banners[i];
      if (b && typeof b.image === "string" && b.image.startsWith("data:image/")) {
        const res = await uploadDataUrlToR2(env, `${table}/${prefixBase}-banner-${i}`, b.image);
        b.image = res.url;
        if (res.uploaded) uploadedCount++;
      }
    }
  }
  return uploadedCount;
}

export async function handleD1Request(request, env, corsHeaders) {
  if (!env?.DB) {
    return new Response(JSON.stringify({ data: null, error: { message: "D1 database (DB) não vinculada." } }), {
      status: 500,
      headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  }

  try {
    await ensureD1Schema(env.DB);
    const body = await request.json();
    const { table, op, columns = "*", filters = [], orderBy, limitVal, payload, onConflict, countOnly, singleMode } = body || {};

    if (!ALLOWED_TABLES[table]) {
      return new Response(JSON.stringify({ data: null, error: { message: `Tabela não permitida: ${table}` } }), {
        status: 400,
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    const meta = ALLOWED_TABLES[table];

    if (op === "select") {
      const params = [];
      const whereSql = buildWhere(table, filters, params);

      if (countOnly) {
        const sql = `SELECT COUNT(*) as total FROM "${table}" ${whereSql}`;
        const row = await env.DB.prepare(sql).bind(...params).first();
        return new Response(JSON.stringify({ data: null, count: Number(row?.total || 0), error: null }), {
          headers: { "Content-Type": "application/json", ...corsHeaders },
        });
      }

      let selectCols = "*";
      if (columns && columns !== "*") {
        const parsedCols = String(columns)
          .split(",")
          .map((c) => c.trim())
          .filter((c) => c && meta.cols.includes(c));
        if (parsedCols.length > 0) {
          selectCols = parsedCols.map((c) => `"${c}"`).join(", ");
        }
      }

      let orderSql = "";
      if (orderBy && orderBy.col && meta.cols.includes(orderBy.col)) {
        orderSql = `ORDER BY "${orderBy.col}" ${orderBy.ascending ? "ASC" : "DESC"}`;
      }

      let limitSql = "";
      if (typeof limitVal === "number" && limitVal > 0) {
        limitSql = `LIMIT ${Math.min(limitVal, 2000)}`;
      } else if (singleMode) {
        limitSql = "LIMIT 1";
      }

      const sql = `SELECT ${selectCols} FROM "${table}" ${whereSql} ${orderSql} ${limitSql}`;
      const res = await env.DB.prepare(sql).bind(...params).all();
      const rows = (res?.results || []).map((r) => deserializeRow(table, r));

      if (singleMode === "single") {
        if (rows.length === 0) {
          return new Response(JSON.stringify({ data: null, error: { message: "Nenhum registro encontrado." } }), {
            headers: { "Content-Type": "application/json", ...corsHeaders },
          });
        }
        return new Response(JSON.stringify({ data: rows[0], error: null }), {
          headers: { "Content-Type": "application/json", ...corsHeaders },
        });
      }
      if (singleMode === "maybeSingle") {
        return new Response(JSON.stringify({ data: rows[0] || null, error: null }), {
          headers: { "Content-Type": "application/json", ...corsHeaders },
        });
      }

      return new Response(JSON.stringify({ data: rows, count: rows.length, error: null }), {
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    if (op === "insert" || op === "upsert") {
      const items = Array.isArray(payload) ? payload : [payload];
      for (const rawItem of items) {
        const item = { ...rawItem };
        if (!item.id && meta.cols.includes("id")) {
          item.id = crypto.randomUUID();
        }
        await offloadConfigImages(env, table, item);

        const validCols = Object.keys(item).filter((c) => meta.cols.includes(c));
        const colSql = validCols.map((c) => `"${c}"`).join(", ");
        const marks = validCols.map(() => "?").join(", ");
        const values = validCols.map((c) => serializeValue(table, c, item[c]));

        if (op === "insert") {
          const sql = `INSERT INTO "${table}" (${colSql}) VALUES (${marks})`;
          await env.DB.prepare(sql).bind(...values).run();
        } else {
          const conflictTarget = (onConflict || meta.defaultConflict)
            .split(",")
            .map((c) => c.trim())
            .filter((c) => meta.cols.includes(c));
          const conflictColsSql = conflictTarget.map((c) => `"${c}"`).join(", ");
          const updateCols = validCols.filter((c) => !conflictTarget.includes(c) && c !== "created_at");
          const updateSql =
            updateCols.length > 0
              ? `DO UPDATE SET ${updateCols.map((c) => `"${c}" = excluded."${c}"`).join(", ")}`
              : "DO NOTHING";
          const sql = `INSERT INTO "${table}" (${colSql}) VALUES (${marks}) ON CONFLICT(${conflictColsSql}) ${updateSql}`;
          await env.DB.prepare(sql).bind(...values).run();
        }
      }
      return new Response(JSON.stringify({ data: items, error: null }), {
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    if (op === "update") {
      const item = { ...payload };
      await offloadConfigImages(env, table, item);
      const validCols = Object.keys(item).filter((c) => meta.cols.includes(c));
      if (validCols.length === 0) {
        return new Response(JSON.stringify({ data: null, error: null }), {
          headers: { "Content-Type": "application/json", ...corsHeaders },
        });
      }
      const setSql = validCols.map((c) => `"${c}" = ?`).join(", ");
      const params = validCols.map((c) => serializeValue(table, c, item[c]));
      const whereSql = buildWhere(table, filters, params);
      const sql = `UPDATE "${table}" SET ${setSql} ${whereSql}`;
      await env.DB.prepare(sql).bind(...params).run();
      return new Response(JSON.stringify({ data: item, error: null }), {
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    if (op === "delete") {
      const params = [];
      const whereSql = buildWhere(table, filters, params);
      const sql = `DELETE FROM "${table}" ${whereSql}`;
      await env.DB.prepare(sql).bind(...params).run();
      return new Response(JSON.stringify({ data: null, error: null }), {
        headers: { "Content-Type": "application/json", ...corsHeaders },
      });
    }

    return new Response(JSON.stringify({ data: null, error: { message: `Operação inválida: ${op}` } }), {
      status: 400,
      headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  } catch (e) {
    return new Response(JSON.stringify({ data: null, error: { message: e?.message || "Erro no D1" } }), {
      status: 500,
      headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  }
}

export async function handleSupabaseMigration(request, env, corsHeaders) {
  if (!env?.DB) {
    return new Response(JSON.stringify({ ok: false, error: "D1 database (DB) não vinculada." }), {
      status: 500,
      headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  }

  const SUPABASE_URL = "https://sifllowuedmwexkqqpgv.supabase.co";
  const SUPABASE_KEY = "sb_publishable_eIal7uFrndU1hDsxcQaL7Q_hY0dsR-r";

  await ensureD1Schema(env.DB);
  const report = {};
  const errors = {};
  let r2Uploaded = 0;

  const tablesToMigrate = [
    "providers",
    "app_config",
    "app_users",
    "watch_history",
    "favorites",
    "profiles",
    "dns_connections",
    "settings",
  ];

  for (const table of tablesToMigrate) {
    const meta = ALLOWED_TABLES[table];
    let offset = 0;
    const pageSize = 200;
    let totalCount = 0;

    while (true) {
      try {
        const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?select=*`, {
          headers: {
            apikey: SUPABASE_KEY,
            Authorization: `Bearer ${SUPABASE_KEY}`,
            Range: `${offset}-${offset + pageSize - 1}`,
          },
        });

        if (!res.ok) {
          errors[table] = `HTTP ${res.status}`;
          break;
        }

        const rows = await res.json();
        if (!Array.isArray(rows) || rows.length === 0) break;

        for (const raw of rows) {
          const item = { ...raw };
          if (!item.id && meta.cols.includes("id")) {
            item.id = crypto.randomUUID();
          }
          r2Uploaded += await offloadConfigImages(env, table, item);

          const validCols = Object.keys(item).filter((c) => meta.cols.includes(c));
          const colSql = validCols.map((c) => `"${c}"`).join(", ");
          const marks = validCols.map(() => "?").join(", ");
          const values = validCols.map((c) => serializeValue(table, c, item[c]));
          const conflictTarget = meta.defaultConflict.split(",").map((c) => c.trim());
          const conflictColsSql = conflictTarget.map((c) => `"${c}"`).join(", ");
          const updateCols = validCols.filter((c) => !conflictTarget.includes(c));
          const updateSql =
            updateCols.length > 0
              ? `DO UPDATE SET ${updateCols.map((c) => `"${c}" = excluded."${c}"`).join(", ")}`
              : "DO NOTHING";

          const sql = `INSERT INTO "${table}" (${colSql}) VALUES (${marks}) ON CONFLICT(${conflictColsSql}) ${updateSql}`;
          await env.DB.prepare(sql).bind(...values).run();
          totalCount++;
        }

        if (rows.length < pageSize) break;
        offset += pageSize;
      } catch (err) {
        errors[table] = err?.message || "Erro ao migrar";
        break;
      }
    }

    report[table] = totalCount;
  }

  return new Response(JSON.stringify({ ok: true, migrated: report, r2Uploaded, errors }), {
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}
