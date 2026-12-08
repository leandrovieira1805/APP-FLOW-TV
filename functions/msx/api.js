// Cloudflare Pages Function: /msx/api
// Backend unificado para o aplicativo Media Station X (Smart TVs Samsung, LG, Android TV, etc.)

const SUPABASE_URL = "https://sifllowuedmwexkqqpgv.supabase.co";
const SUPABASE_KEY = "sb_publishable_eIal7uFrndU1hDsxcQaL7Q_hY0dsR-r";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Range",
  "Cache-Control": "no-cache, no-store, must-revalidate",
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders },
  });
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: corsHeaders });
}

function getTodayDateStr() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function extractDateStr(val) {
  if (!val) return "";
  const m = String(val).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : "";
}

function formatDateBR(val) {
  const d = extractDateStr(val);
  if (!d) return "Sem validade";
  const [y, m, day] = d.split("-");
  return `${day}/${m}/${y}`;
}

function isProviderExpired(prov) {
  const exp = extractDateStr(prov?.expires_at);
  if (!exp) return false;
  return getTodayDateStr() >= exp;
}

function cleanProviderCode(code) {
  const c = (code || "").trim().toUpperCase().replace(/[\s_-]+/g, "");
  return c || "GLOBAL";
}

function normalizeDns(input) {
  let v = String(input || "").trim().replace(/\/+$/, "");
  if (!v) return "";
  if (!/^https?:\/\//i.test(v)) v = "http://" + v;
  return v;
}

async function sbFetch(path, options = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  if (!res.ok) return null;
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function getProviderAndConfig(rawCode, env) {
  const rawUpper = (rawCode || "").trim().toUpperCase();
  const clean = cleanProviderCode(rawCode);

  if (env?.DB) {
    if (clean !== "GLOBAL") {
      const prov = await env.DB.prepare("SELECT * FROM providers WHERE code = ? OR code = ? LIMIT 1")
        .bind(rawUpper, clean)
        .first();
      if (!prov) return { error: `Provedor "${rawUpper || clean}" não encontrado.` };
      if (isProviderExpired(prov)) {
        if (prov.status !== "suspended") {
          await env.DB.prepare("UPDATE providers SET status = 'suspended' WHERE code = ?").bind(prov.code).run();
        }
        return { error: `O provedor "${prov.code}" venceu em ${formatDateBR(prov.expires_at)} e foi bloqueado.` };
      }
      if (prov.status === "suspended") {
        return { error: `O provedor "${prov.code}" está suspenso pelo administrador.` };
      }

      const ids = Array.from(new Set([prov.code, rawUpper, clean, prov.name].filter(Boolean)));
      const marks = ids.map(() => "?").join(", ");
      const cfg = await env.DB.prepare(`SELECT * FROM app_config WHERE id IN (${marks}) ORDER BY updated_at DESC LIMIT 1`)
        .bind(...ids)
        .first();
      let rawDns = cfg?.dns_list || [];
      if (typeof rawDns === "string") {
        try { rawDns = JSON.parse(rawDns); } catch { rawDns = []; }
      }
      return {
        provider: prov,
        dnsList: (Array.isArray(rawDns) ? rawDns : []).map(normalizeDns).filter(Boolean),
        logo: cfg?.logo || null,
        background: cfg?.background || null,
      };
    }

    const cfg = await env.DB.prepare("SELECT * FROM app_config WHERE id IN ('GLOBAL', 'global') ORDER BY updated_at DESC LIMIT 1").first();
    let rawDns = cfg?.dns_list || [];
    if (typeof rawDns === "string") {
      try { rawDns = JSON.parse(rawDns); } catch { rawDns = []; }
    }
    return {
      provider: null,
      dnsList: (Array.isArray(rawDns) ? rawDns : []).map(normalizeDns).filter(Boolean),
      logo: cfg?.logo || null,
      background: cfg?.background || null,
    };
  }

  if (clean !== "GLOBAL") {
    const provs = await sbFetch(`providers?code=in.(${encodeURIComponent(rawUpper)},${encodeURIComponent(clean)})&limit=1`);
    const prov = Array.isArray(provs) ? provs[0] : null;
    if (!prov) {
      return { error: `Provedor "${rawUpper || clean}" não encontrado.` };
    }
    if (isProviderExpired(prov)) {
      if (prov.status !== "suspended") {
        await sbFetch(`providers?code=eq.${encodeURIComponent(prov.code)}`, {
          method: "PATCH",
          body: JSON.stringify({ status: "suspended" }),
        });
      }
      return { error: `O provedor "${prov.code}" venceu em ${formatDateBR(prov.expires_at)} e foi bloqueado.` };
    }
    if (prov.status === "suspended") {
      return { error: `O provedor "${prov.code}" está suspenso pelo administrador.` };
    }

    const ids = Array.from(new Set([prov.code, rawUpper, clean, prov.name].filter(Boolean)));
    const encodedIds = ids.map((v) => encodeURIComponent(v)).join(",");
    const cfgs = await sbFetch(`app_config?id=in.(${encodedIds})&order=updated_at.desc&limit=1`);
    const cfg = Array.isArray(cfgs) ? cfgs[0] : null;
    let rawDns = cfg?.dns_list || [];
    if (typeof rawDns === "string") {
      try { rawDns = JSON.parse(rawDns); } catch { rawDns = []; }
    }
    return {
      provider: prov,
      dnsList: (Array.isArray(rawDns) ? rawDns : []).map(normalizeDns).filter(Boolean),
      logo: cfg?.logo || null,
      background: cfg?.background || null,
    };
  }

  // GLOBAL
  const cfgs = await sbFetch(`app_config?or=(id.eq.GLOBAL,id.eq.global)&order=updated_at.desc&limit=1`);
  const cfg = Array.isArray(cfgs) ? cfgs[0] : null;
  let rawDns = cfg?.dns_list || [];
  if (typeof rawDns === "string") {
    try { rawDns = JSON.parse(rawDns); } catch { rawDns = []; }
  }
  return {
    provider: null,
    dnsList: (Array.isArray(rawDns) ? rawDns : []).map(normalizeDns).filter(Boolean),
    logo: cfg?.logo || null,
    background: cfg?.background || null,
  };
}

async function xtreamFetch(dns, params) {
  const target = new URL("player_api.php", dns.endsWith("/") ? dns : `${dns}/`);
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null) target.searchParams.set(k, String(v));
  }
  const res = await fetch(target.toString(), {
    headers: { "User-Agent": "FLOWTV-MSX/1.0" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

function buildStreamUrl(origin, dns, username, password, kind, streamId, ext) {
  const cleanDns = normalizeDns(dns);
  let rawUrl = "";
  if (kind === "live") {
    rawUrl = `${cleanDns}/live/${encodeURIComponent(username)}/${encodeURIComponent(password)}/${streamId}.m3u8`;
    if (origin.startsWith("https://") && cleanDns.startsWith("http://")) {
      return `${origin}/api/public/stream.m3u8?url=${encodeURIComponent(rawUrl)}`;
    }
    return rawUrl;
  }
  const safeExt = ext || "mp4";
  rawUrl = `${cleanDns}/${kind}/${encodeURIComponent(username)}/${encodeURIComponent(password)}/${streamId}.${safeExt}`;
  if (origin.startsWith("https://") && cleanDns.startsWith("http://")) {
    return `${origin}/api/public/stream?url=${encodeURIComponent(rawUrl)}`;
  }
  return rawUrl;
}

function b64EncodeUnicode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function msxPromptPage(headline, title, text, buttonLabel, buttonAction, icon = "chevron-right", color = "#00E5FF") {
  return {
    headline,
    template: {
      type: "separate",
      layout: "0,0,12,6",
      color: "msx-glass",
      titleFooter: "{txt:msx-white:" + title + "}",
    },
    items: [
      {
        type: "default",
        layout: "0,0,12,3",
        headline: title,
        text,
        color: "msx-glass",
        action: "none",
      },
      {
        type: "button",
        layout: "2,3,8,2",
        label: buttonLabel,
        icon,
        color,
        action: buttonAction,
      },
    ],
  };
}

export async function onRequest(context) {
  const { request } = context;
  if (request.method === "OPTIONS") return onRequestOptions();

  const url = new URL(request.url);
  const origin = url.origin;
  const action = url.searchParams.get("action") || "";

  // 1. MSX Login Wizard Step 1: Received provider code -> ask Username
  if (action === "msx_step_user") {
    const code = cleanProviderCode(url.searchParams.get("code") || "GLOBAL");
    const nextUrl = `${origin}/msx/api?action=msx_step_pass&code=${encodeURIComponent(code)}&user={INPUT}`;
    return jsonResponse(
      msxPromptPage(
        "FLOW TV — Login (Passo 2/3)",
        `Provedor: ${code}`,
        "Agora digite seu USUÁRIO de acesso.",
        "Digitar Usuário",
        `content:request:interaction:${nextUrl}@https://msx.benzac.de/interaction/input.html`,
        "person"
      )
    );
  }

  // 2. MSX Login Wizard Step 2: Received username -> ask Password
  if (action === "msx_step_pass") {
    const code = cleanProviderCode(url.searchParams.get("code") || "GLOBAL");
    const user = (url.searchParams.get("user") || "").trim();
    if (!user) {
      return jsonResponse(
        msxPromptPage(
          "FLOW TV — Atenção",
          "Usuário vazio",
          "Digite um nome de usuário válido para continuar.",
          "Digitar Usuário",
          `content:request:interaction:${origin}/msx/api?action=msx_step_pass&code=${encodeURIComponent(code)}&user={INPUT}@https://msx.benzac.de/interaction/input.html`,
          "refresh",
          "#EF4444"
        )
      );
    }
    const nextUrl = `${origin}/msx/api?action=msx_step_login&code=${encodeURIComponent(code)}&user=${encodeURIComponent(user)}&pass={INPUT}`;
    return jsonResponse(
      msxPromptPage(
        "FLOW TV — Login (Passo 3/3)",
        `Usuário: ${user} (${code})`,
        "Agora digite sua SENHA de acesso.",
        "Digitar Senha e Entrar",
        `content:request:interaction:${nextUrl}@https://msx.benzac.de/interaction/input.html`,
        "lock"
      )
    );
  }

  // 3. MSX Login Wizard Step 3: Validate provider, block status, Xtream auth -> grant session
  if (action === "msx_step_login") {
    const code = cleanProviderCode(url.searchParams.get("code") || "GLOBAL");
    const user = (url.searchParams.get("user") || "").trim();
    const pass = (url.searchParams.get("pass") || "").trim();

    const retryAction = `content:request:interaction:${origin}/msx/api?action=msx_step_pass&code=${encodeURIComponent(code)}&user={INPUT}@https://msx.benzac.de/interaction/input.html`;

    if (!user || !pass) {
      return jsonResponse(
        msxPromptPage("FLOW TV — Erro", "Usuário ou senha vazios", "Preencha usuário e senha para entrar.", "Tentar Novamente", retryAction, "refresh", "#EF4444")
      );
    }

    const provRes = await getProviderAndConfig(code, context.env);
    if (provRes.error) {
      return jsonResponse(
        msxPromptPage("FLOW TV — Bloqueado", "Acesso indisponível", provRes.error, "Voltar", `menu:request:interaction:init@${origin}/msx/plugin`, "arrow-back", "#EF4444")
      );
    }

    const userId = `${user.toLowerCase()}__${code}`;
    if (context.env?.DB) {
      const blk = await context.env.DB.prepare("SELECT id, is_blocked FROM app_users WHERE id = ? OR username = ? LIMIT 1")
        .bind(userId, user)
        .first();
      if (blk?.is_blocked) {
        return jsonResponse(
          msxPromptPage("FLOW TV — Bloqueado", "Usuário bloqueado", "Sua conta foi bloqueada pelo administrador.", "Voltar", `menu:request:interaction:init@${origin}/msx/plugin`, "block", "#EF4444")
        );
      }
    } else {
      const blockedCheck = await sbFetch(`app_users?or=(id.eq.${encodeURIComponent(userId)},username.eq.${encodeURIComponent(user)})&select=id,is_blocked&limit=1`);
      if (Array.isArray(blockedCheck) && blockedCheck[0]?.is_blocked) {
        return jsonResponse(
          msxPromptPage("FLOW TV — Bloqueado", "Usuário bloqueado", "Sua conta foi bloqueada pelo administrador.", "Voltar", `menu:request:interaction:init@${origin}/msx/plugin`, "block", "#EF4444")
        );
      }
    }

    if (!provRes.dnsList.length) {
      return jsonResponse(
        msxPromptPage("FLOW TV — Erro", "Sem servidor DNS", "Nenhum servidor configurado para este provedor no painel Admin.", "Voltar", `menu:request:interaction:init@${origin}/msx/plugin`, "error", "#EF4444")
      );
    }

    let authedDns = "";
    let userInfo = null;
    for (const dns of provRes.dnsList) {
      try {
        const data = await xtreamFetch(dns, { username: user, password: pass });
        if (data?.user_info?.auth === 1) {
          if (data.user_info.status && data.user_info.status !== "Active") {
            return jsonResponse(
              msxPromptPage("FLOW TV — Conta Inativa", `Status: ${data.user_info.status}`, "Sua assinatura não está ativa no servidor.", "Tentar Novamente", retryAction, "warning", "#EF4444")
            );
          }
          authedDns = dns;
          userInfo = data.user_info;
          break;
        }
      } catch {}
    }

    if (!authedDns) {
      return jsonResponse(
        msxPromptPage("FLOW TV — Erro de Login", "Usuário ou senha inválidos", "Verifique seus dados e tente novamente.", "Tentar Novamente", retryAction, "refresh", "#EF4444")
      );
    }

    // Record login in app_users (best-effort)
    try {
      const host = authedDns.replace(/^https?:\/\//, "").replace(/[/:]/g, "_");
      await sbFetch("app_users?on_conflict=id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates" },
        body: JSON.stringify({
          id: userId,
          username: user,
          email: `${user}_${host}@iptv.sync`,
          dns: authedDns,
          provider_code: code,
          last_login: new Date().toISOString(),
          status: "active",
        }),
      });
    } catch {}

    const sessionToken = b64EncodeUnicode(
      JSON.stringify({
        code,
        u: user,
        p: pass,
        dns: authedDns,
        exp: userInfo?.exp_date || null,
        logo: provRes.logo || null,
        bg: provRes.background || null,
      })
    );

    return jsonResponse(
      msxPromptPage(
        "FLOW TV — Conectado!",
        `Bem-vindo, ${user}!`,
        "Login confirmado. Clique no botão abaixo para abrir os Canais, Filmes e Séries.",
        "Abrir FLOW TV",
        `menu:request:interaction:login:${sessionToken}@${origin}/msx/plugin`,
        "play-arrow",
        "#10B981"
      )
    );
  }

  // 4. Status check
  if (action === "check_status") {
    const code = cleanProviderCode(url.searchParams.get("code") || "GLOBAL");
    const user = (url.searchParams.get("u") || "").trim();
    const provRes = await getProviderAndConfig(code, context.env);
    if (provRes.error) return jsonResponse({ ok: false, error: provRes.error });
    if (user) {
      const userId = `${user.toLowerCase()}__${code}`;
      if (context.env?.DB) {
        const blk = await context.env.DB.prepare("SELECT is_blocked FROM app_users WHERE id = ? OR username = ? LIMIT 1")
          .bind(userId, user)
          .first();
        if (blk?.is_blocked) {
          return jsonResponse({ ok: false, error: "Sua conta foi bloqueada pelo administrador." });
        }
      } else {
        const blockedCheck = await sbFetch(`app_users?or=(id.eq.${encodeURIComponent(userId)},username.eq.${encodeURIComponent(user)})&select=is_blocked&limit=1`);
        if (Array.isArray(blockedCheck) && blockedCheck[0]?.is_blocked) {
          return jsonResponse({ ok: false, error: "Sua conta foi bloqueada pelo administrador." });
        }
      }
    }
    return jsonResponse({ ok: true });
  }

  // 5. Categories (live | vod | series)
  if (action === "categories") {
    const type = url.searchParams.get("type") || "live";
    const dns = url.searchParams.get("dns") || "";
    const u = url.searchParams.get("u") || "";
    const p = url.searchParams.get("p") || "";
    if (!dns || !u || !p) return jsonResponse({ ok: false, error: "Sessão inválida" }, 400);

    const xtAction = type === "vod" ? "get_vod_categories" : type === "series" ? "get_series_categories" : "get_live_categories";
    try {
      const data = await xtreamFetch(dns, { username: u, password: p, action: xtAction });
      return jsonResponse({ ok: true, items: Array.isArray(data) ? data : [] });
    } catch (e) {
      return jsonResponse({ ok: false, error: e.message }, 502);
    }
  }

  // 6. Items in category (live | vod | series)
  if (action === "items") {
    const type = url.searchParams.get("type") || "live";
    const catId = url.searchParams.get("catId") || "";
    const dns = url.searchParams.get("dns") || "";
    const u = url.searchParams.get("u") || "";
    const p = url.searchParams.get("p") || "";
    if (!dns || !u || !p) return jsonResponse({ ok: false, error: "Sessão inválida" }, 400);

    const xtAction = type === "vod" ? "get_vod_streams" : type === "series" ? "get_series" : "get_live_streams";
    const params = { username: u, password: p, action: xtAction };
    if (catId && catId !== "all") params.category_id = catId;

    try {
      const data = await xtreamFetch(dns, params);
      const list = (Array.isArray(data) ? data : []).slice(0, 300).map((item) => {
        if (type === "series") {
          return {
            id: item.series_id,
            name: item.name,
            image: item.cover || "",
            rating: item.rating || "",
          };
        }
        const id = item.stream_id;
        const ext = item.container_extension || (type === "live" ? "m3u8" : "mp4");
        return {
          id,
          name: item.name,
          image: item.stream_icon || "",
          url: buildStreamUrl(origin, dns, u, p, type === "live" ? "live" : "movie", id, ext),
        };
      });
      return jsonResponse({ ok: true, items: list });
    } catch (e) {
      return jsonResponse({ ok: false, error: e.message }, 502);
    }
  }

  // 7. Series episodes
  if (action === "series_info") {
    const seriesId = url.searchParams.get("seriesId") || "";
    const dns = url.searchParams.get("dns") || "";
    const u = url.searchParams.get("u") || "";
    const p = url.searchParams.get("p") || "";
    if (!dns || !u || !p || !seriesId) return jsonResponse({ ok: false, error: "Parâmetros ausentes" }, 400);

    try {
      const data = await xtreamFetch(dns, { username: u, password: p, action: "get_series_info", series_id: seriesId });
      const episodesObj = data?.episodes || {};
      const episodes = [];
      for (const seasonKey of Object.keys(episodesObj)) {
        const eps = Array.isArray(episodesObj[seasonKey]) ? episodesObj[seasonKey] : [];
        for (const ep of eps) {
          episodes.push({
            id: ep.id,
            season: seasonKey,
            epNum: ep.episode_num || "",
            title: ep.title || `T${seasonKey} • Ep ${ep.episode_num}`,
            image: ep.info?.movie_image || data?.info?.cover || "",
            url: buildStreamUrl(origin, dns, u, p, "series", ep.id, ep.container_extension || "mp4"),
          });
        }
      }
      return jsonResponse({ ok: true, name: data?.info?.name || "Série", episodes });
    } catch (e) {
      return jsonResponse({ ok: false, error: e.message }, 502);
    }
  }

  // 8. Native MSX Search response
  if (action === "msx_search") {
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const dns = url.searchParams.get("dns") || "";
    const u = url.searchParams.get("u") || "";
    const p = url.searchParams.get("p") || "";
    if (!q || !dns || !u || !p) {
      return jsonResponse({ headline: "Busca", items: [] });
    }

    try {
      const [liveData, vodData, seriesData] = await Promise.all([
        xtreamFetch(dns, { username: u, password: p, action: "get_live_streams" }).catch(() => []),
        xtreamFetch(dns, { username: u, password: p, action: "get_vod_streams" }).catch(() => []),
        xtreamFetch(dns, { username: u, password: p, action: "get_series" }).catch(() => []),
      ]);

      const msxItems = [];
      for (const ch of (Array.isArray(liveData) ? liveData : [])) {
        if ((ch.name || "").toLowerCase().includes(q)) {
          msxItems.push({
            title: ch.name,
            titleFooter: "TV ao Vivo",
            image: ch.stream_icon || undefined,
            action: `video:${buildStreamUrl(origin, dns, u, p, "live", ch.stream_id, "m3u8")}`,
          });
          if (msxItems.length >= 25) break;
        }
      }
      for (const mv of (Array.isArray(vodData) ? vodData : [])) {
        if ((mv.name || "").toLowerCase().includes(q)) {
          msxItems.push({
            title: mv.name,
            titleFooter: "Filme",
            image: mv.stream_icon || undefined,
            action: `video:${buildStreamUrl(origin, dns, u, p, "movie", mv.stream_id, mv.container_extension || "mp4")}`,
          });
          if (msxItems.length >= 60) break;
        }
      }
      for (const sr of (Array.isArray(seriesData) ? seriesData : [])) {
        if ((sr.name || "").toLowerCase().includes(q)) {
          msxItems.push({
            title: sr.name,
            titleFooter: "Série",
            image: sr.cover || undefined,
            action: `content:request:interaction:series:${sr.series_id}@${origin}/msx/plugin`,
          });
          if (msxItems.length >= 90) break;
        }
      }

      return jsonResponse({
        headline: `Busca: "${q}" (${msxItems.length})`,
        template: {
          type: "separate",
          layout: "0,0,2,4",
          imageFiller: "cover",
        },
        items: msxItems,
      });
    } catch (e) {
      return jsonResponse({ headline: "Erro na busca", items: [] });
    }
  }

  return jsonResponse({ ok: false, error: "Ação MSX desconhecida" }, 404);
}
