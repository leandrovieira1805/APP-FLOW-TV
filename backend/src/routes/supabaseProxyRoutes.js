import express from "express";
import pg from "pg";

const { Pool } = pg;
const router = express.Router();

function resolveSupabaseDbUrl() {
  if (process.env.SUPABASE_DATABASE_URL) return process.env.SUPABASE_DATABASE_URL;
  const base = process.env.DATABASE_URL || "postgresql://flowtv:FlowTV_2026_Secure!@localhost:5432/flowtv?schema=public";
  return base.replace(/\/[^/?]+(\?|$)/, "/flowtv_supabase$1").replace(/[?&]schema=[^&]+/, "");
}

const pool = new Pool({
  connectionString: resolveSupabaseDbUrl(),
  max: 15,
  idleTimeoutMillis: 30000,
});

const ALLOWED_TABLES = new Set([
  "providers",
  "app_config",
  "app_users",
  "favorites",
  "watch_history",
  "dns_connections",
  "settings",
  "profiles",
]);

const JSONB_COLS = new Set(["dns_list", "banners", "payment_info"]);

function validIdent(name) {
  return typeof name === "string" && /^[a-z_][a-z0-9_]*$/i.test(name);
}

function quoteIdent(name) {
  if (!validIdent(name)) {
    throw new Error(`Invalid identifier: ${name}`);
  }
  return `"${name}"`;
}

function serializeVal(col, val) {
  if (val === undefined) return null;
  if (JSONB_COLS.has(col) && val !== null && typeof val !== "string") {
    return JSON.stringify(val);
  }
  return val;
}

function buildFilterExpr(col, op, rawVal, params) {
  const qCol = quoteIdent(col);
  if (op === "is") {
    if (rawVal === null || rawVal === "null") return `${qCol} IS NULL`;
    if (rawVal === true || rawVal === "true") return `${qCol} IS TRUE`;
    if (rawVal === false || rawVal === "false") return `${qCol} IS FALSE`;
  }
  if (op === "eq") {
    params.push(rawVal);
    return `${qCol}::text = $${params.length}::text`;
  }
  if (op === "neq") {
    params.push(rawVal);
    return `${qCol}::text <> $${params.length}::text`;
  }
  if (op === "ilike") {
    params.push(String(rawVal).replace(/\*/g, "%"));
    return `${qCol}::text ILIKE $${params.length}`;
  }
  if (op === "gte") {
    params.push(rawVal);
    return `${qCol} >= $${params.length}`;
  }
  if (op === "lte") {
    params.push(rawVal);
    return `${qCol} <= $${params.length}`;
  }
  if (op === "in") {
    const arr = Array.isArray(rawVal) ? rawVal : [];
    if (arr.length === 0) return "FALSE";
    params.push(arr.map((v) => String(v)));
    return `${qCol}::text = ANY($${params.length}::text[])`;
  }
  throw new Error(`Unsupported filter op: ${op}`);
}

function buildWhere(filters = [], params = []) {
  if (!Array.isArray(filters) || filters.length === 0) return "";
  const clauses = [];
  for (const f of filters) {
    if (!f) continue;
    if (f.type === "or" && typeof f.expr === "string") {
      // Parse PostgREST .or("col.op.val,col2.op.val2")
      const parts = f.expr.split(",").map((s) => s.trim()).filter(Boolean);
      const orClauses = [];
      for (const p of parts) {
        const firstDot = p.indexOf(".");
        const secondDot = firstDot >= 0 ? p.indexOf(".", firstDot + 1) : -1;
        if (firstDot < 0 || secondDot < 0) continue;
        const col = p.slice(0, firstDot);
        const op = p.slice(firstDot + 1, secondDot);
        let val = p.slice(secondDot + 1);
        if (val === "null") val = null;
        orClauses.push(buildFilterExpr(col, op, val, params));
      }
      if (orClauses.length > 0) {
        clauses.push(`(${orClauses.join(" OR ")})`);
      }
    } else if (f.col && f.type) {
      clauses.push(buildFilterExpr(f.col, f.type, f.val, params));
    }
  }
  return clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
}

function buildColumns(columns) {
  if (!columns || columns === "*") return "*";
  return String(columns)
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c) => quoteIdent(c))
    .join(", ");
}

router.post("/query", async (req, res) => {
  try {
    const {
      table,
      action = "select",
      columns = "*",
      filters = [],
      order = [],
      limit,
      single = null,
      countOnly = false,
      countExact = false,
      data,
      onConflict,
      returning = false,
    } = req.body || {};

    if (!ALLOWED_TABLES.has(table)) {
      return res.status(400).json({ data: null, error: { message: `Table not allowed: ${table}` }, count: null });
    }

    const qTable = quoteIdent(table);
    const params = [];

    if (action === "select") {
      const whereSql = buildWhere(filters, params);

      if (countOnly) {
        const countRes = await pool.query(`SELECT COUNT(*)::int AS cnt FROM ${qTable} ${whereSql}`, params);
        return res.json({ data: null, error: null, count: countRes.rows[0]?.cnt ?? 0 });
      }

      const colsSql = buildColumns(columns);
      let orderSql = "";
      if (Array.isArray(order) && order.length > 0) {
        const orderParts = order
          .filter((o) => o && validIdent(o.col))
          .map((o) => `${quoteIdent(o.col)} ${o.ascending === false ? "DESC" : "ASC"}`);
        if (orderParts.length > 0) orderSql = `ORDER BY ${orderParts.join(", ")}`;
      }
      const limitSql = Number.isInteger(limit) && limit > 0 ? `LIMIT ${limit}` : "";

      const sql = `SELECT ${colsSql} FROM ${qTable} ${whereSql} ${orderSql} ${limitSql}`;
      const result = await pool.query(sql, params);
      let totalCount = countExact ? result.rows.length : null;
      if (countExact && limitSql) {
        const countRes = await pool.query(`SELECT COUNT(*)::int AS cnt FROM ${qTable} ${whereSql}`, params);
        totalCount = countRes.rows[0]?.cnt ?? result.rows.length;
      }

      if (single === "single") {
        if (result.rows.length === 0) {
          return res.json({ data: null, error: { code: "PGRST116", message: "Row not found" }, count: totalCount });
        }
        return res.json({ data: result.rows[0], error: null, count: totalCount });
      }
      if (single === "maybeSingle") {
        return res.json({ data: result.rows[0] ?? null, error: null, count: totalCount });
      }
      return res.json({ data: result.rows, error: null, count: totalCount });
    }

    if (action === "insert" || action === "upsert") {
      const rows = Array.isArray(data) ? data : [data];
      if (rows.length === 0 || !rows[0] || typeof rows[0] !== "object") {
        return res.json({ data: returning ? [] : null, error: null });
      }
      const cols = Object.keys(rows[0]).filter((c) => validIdent(c));
      if (cols.length === 0) {
        return res.status(400).json({ data: null, error: { message: "No valid columns to insert" } });
      }

      const valuePlaceholders = rows.map((row) => {
        const ph = cols.map((c) => {
          params.push(serializeVal(c, row[c]));
          return `$${params.length}`;
        });
        return `(${ph.join(", ")})`;
      });

      const qCols = cols.map(quoteIdent).join(", ");
      let conflictSql = "";
      if (action === "upsert" && onConflict) {
        const conflictCols = String(onConflict)
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean);
        const qConflict = conflictCols.map(quoteIdent).join(", ");
        const updateCols = cols.filter((c) => !conflictCols.includes(c));
        if (updateCols.length > 0) {
          const setSql = updateCols.map((c) => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`).join(", ");
          conflictSql = `ON CONFLICT (${qConflict}) DO UPDATE SET ${setSql}`;
        } else {
          conflictSql = `ON CONFLICT (${qConflict}) DO NOTHING`;
        }
      }

      const retSql = returning ? "RETURNING *" : "";
      const sql = `INSERT INTO ${qTable} (${qCols}) VALUES ${valuePlaceholders.join(", ")} ${conflictSql} ${retSql}`;
      const result = await pool.query(sql, params);
      return res.json({
        data: returning ? (single ? result.rows[0] ?? null : result.rows) : null,
        error: null,
      });
    }

    if (action === "update") {
      if (!data || typeof data !== "object") {
        return res.status(400).json({ data: null, error: { message: "Missing update payload" } });
      }
      const cols = Object.keys(data).filter((c) => validIdent(c));
      const sets = cols.map((c) => {
        params.push(serializeVal(c, data[c]));
        return `${quoteIdent(c)} = $${params.length}`;
      });
      if (sets.length === 0) {
        return res.json({ data: returning ? [] : null, error: null });
      }
      const whereSql = buildWhere(filters, params);
      const retSql = returning ? "RETURNING *" : "";
      const sql = `UPDATE ${qTable} SET ${sets.join(", ")} ${whereSql} ${retSql}`;
      const result = await pool.query(sql, params);
      return res.json({
        data: returning ? (single ? result.rows[0] ?? null : result.rows) : null,
        error: null,
      });
    }

    if (action === "delete") {
      const whereSql = buildWhere(filters, params);
      const retSql = returning ? "RETURNING *" : "";
      const sql = `DELETE FROM ${qTable} ${whereSql} ${retSql}`;
      const result = await pool.query(sql, params);
      return res.json({
        data: returning ? result.rows : null,
        error: null,
      });
    }

    return res.status(400).json({ data: null, error: { message: `Unsupported action: ${action}` } });
  } catch (err) {
    console.error("[/api/sb/query] Error:", err);
    return res.status(500).json({
      data: null,
      error: { message: err?.message || "Database error", code: err?.code },
      count: null,
    });
  }
});

export default router;
