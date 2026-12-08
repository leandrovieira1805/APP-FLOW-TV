import { supabase, useSupabase } from "./supabase";
import { loadSettings, saveSettings } from "./storage";
import type { PaymentInfo } from "@/types/payment";

export interface Provider {
  id?: string;
  code: string;
  name: string;
  admin_password?: string;
  credits_limit: number;
  credits_used: number;
  status: "active" | "suspended";
  notes?: string;
  created_at?: string;
  expires_at?: string;
}

export interface PublicConfig {
  logo: string | null;
  background: string | null;
  banner: string | null;
  bannerLink: string | null;
  banners: Array<{ image: string; link?: string }> | null;
  dnsList: string[];
  paymentInfo: PaymentInfo | null;
  paymentStatus: string | null;
  provider?: Provider | null;
}

export interface SavePayload {
  password: string;
  providerCode?: string;
  logo?: string | null;
  background?: string | null;
  banner?: string | null;
  bannerLink?: string | null;
  banners?: Array<{ image: string; link?: string }> | null;
  dnsList?: string[];
  paymentInfo?: PaymentInfo | null;
  paymentStatus?: string | null;
  newPassword?: string;
}

/**
 * Se você for gerar um APK exclusivo para um revendedor específico,
 * basta definir o código dele aqui (ex: 'ALPHA' ou 'PROV101').
 * Quando preenchido, o aplicativo já vem 100% programado e bloqueado para esse provedor.
 * Deixe vazio ("") para que o app peça o código na tela de login.
 */
export const HARDCODED_PROVIDER_CODE: string = "";

export function getStoredProviderCode(): string {
  if (HARDCODED_PROVIDER_CODE) {
    return HARDCODED_PROVIDER_CODE.trim().toUpperCase();
  }
  if (typeof window === "undefined") return "";
  try {
    const p =
      new URLSearchParams(window.location.search).get("p") ||
      new URLSearchParams(window.location.search).get("provedor") ||
      new URLSearchParams(window.location.search).get("provider");
    if (p) {
      const code = p.trim().toUpperCase();
      localStorage.setItem("flowtv_provider_code", code);
      return code;
    }
  } catch {}
  return (localStorage.getItem("flowtv_provider_code") || "").trim().toUpperCase();
}

export function setStoredProviderCode(code: string) {
  if (typeof window !== "undefined") {
    localStorage.setItem("flowtv_provider_code", (code || "").trim().toUpperCase());
  }
}

export function cleanProviderCode(code?: string): string {
  const c = (code || "").trim().toUpperCase().replace(/[\s_-]+/g, "");
  return c || "GLOBAL";
}

export function getTodayDateStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function extractDateStr(val?: string | null): string {
  if (!val) return "";
  const match = String(val).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : "";
}

export function formatDateBR(val?: string | null): string {
  const d = extractDateStr(val);
  if (!d) return "Sem validade";
  const [y, m, day] = d.split("-");
  return `${day}/${m}/${y}`;
}

export function isProviderExpired(prov?: Pick<Provider, "expires_at"> | null): boolean {
  const expDate = extractDateStr(prov?.expires_at);
  if (!expDate) return false;
  return getTodayDateStr() >= expDate;
}

export function addOneMonthToDateStr(currentVal?: string | null): string {
  const todayStr = getTodayDateStr();
  const existingStr = extractDateStr(currentVal);
  const baseStr = existingStr && existingStr > todayStr ? existingStr : todayStr;
  const [y, m, d] = baseStr.split("-").map(Number);
  const targetMonthZero = m; // m is 1-12, so (m - 1) + 1 === m
  const targetYear = y + Math.floor(targetMonthZero / 12);
  const normalizedMonth = targetMonthZero % 12;
  const maxDay = new Date(targetYear, normalizedMonth + 1, 0).getDate();
  const finalDay = Math.min(d, maxDay);
  return `${targetYear}-${String(normalizedMonth + 1).padStart(2, "0")}-${String(finalDay).padStart(2, "0")}`;
}

async function autoSuspendIfExpired(prov?: Partial<Provider> | null): Promise<boolean> {
  if (!prov || !isProviderExpired(prov)) return false;
  if (prov.status !== "suspended" && prov.code && useSupabase && supabase) {
    try {
      await supabase
        .from("providers")
        .update({ status: "suspended" })
        .eq("code", prov.code);
      prov.status = "suspended";
    } catch (e) {
      console.warn("autoSuspendIfExpired error:", e);
    }
  }
  return true;
}

function normalizeDns(input: string): string {
  let v = input.trim().replace(/\/+$/, "");
  if (!v) return "";
  if (!/^https?:\/\//i.test(v)) v = "http://" + v;
  return v;
}

/**
 * Valida se um código de provedor existe exatamente e está ativo no Supabase
 */
export async function validateProviderCode(code: string): Promise<{
  valid: boolean;
  provider?: Provider;
  error?: string;
}> {
  const rawUpper = (code || "").trim().toUpperCase();
  const clean = cleanProviderCode(code);
  if (!clean || clean === "GLOBAL") {
    return { valid: true };
  }

  if (useSupabase && supabase) {
    try {
      const candidates = Array.from(new Set([rawUpper, clean].filter(Boolean)));
      const { data: provs, error } = await supabase
        .from("providers")
        .select("*")
        .in("code", candidates)
        .limit(1);
      const prov = provs?.[0] ?? null;

      if (error || !prov) {
        return {
          valid: false,
          error: `Provedor "${rawUpper || clean}" não encontrado. Digite o código exato cadastrado.`,
        };
      }

      if (await autoSuspendIfExpired(prov)) {
        return {
          valid: false,
          error: `O provedor "${prov.code}" venceu em ${formatDateBR(prov.expires_at)} e foi bloqueado automaticamente.`,
        };
      }

      if (prov.status === "suspended") {
        return {
          valid: false,
          error: `O provedor "${prov.code}" está suspenso pelo administrador.`,
        };
      }

      return { valid: true, provider: prov };
    } catch (e: any) {
      return { valid: false, error: "Erro ao consultar provedor no servidor." };
    }
  }

  // Fallback se sem supabase
  if (clean === "PROV101" || clean === "GLOBAL") return { valid: true };
  return { valid: false, error: `Provedor "${clean}" não encontrado.` };
}

export async function getProviderDnsList(customCode?: string): Promise<string[]> {
  const rawInput = (customCode || getStoredProviderCode() || "global").trim().toUpperCase();
  const code = cleanProviderCode(rawInput);

  if (useSupabase && supabase) {
    try {
      const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 12000));

      const fetchTask = (async (): Promise<string[]> => {
        if (code !== "GLOBAL") {
          const provCandidates = Array.from(new Set([rawInput, code].filter(Boolean)));
          const { data: provs } = await supabase
            .from("providers")
            .select("code, name, status, expires_at")
            .in("code", provCandidates)
            .limit(1);
          const prov = provs?.[0] ?? null;
          if (!prov) return [];
          if ((await autoSuspendIfExpired(prov)) || prov.status === "suspended") return [];

          const { data: exactCfg } = await supabase
            .from("app_config")
            .select("dns_list")
            .eq("id", prov.code)
            .maybeSingle();

          let rawDns = exactCfg?.dns_list;
          if (!rawDns) {
            const configIds = Array.from(
              new Set([prov.code, rawInput, code, prov.name].filter((v): v is string => Boolean(v && v.trim())))
            );
            const { data: fallbackCfgs } = await supabase
              .from("app_config")
              .select("dns_list")
              .in("id", configIds)
              .limit(1);
            rawDns = fallbackCfgs?.[0]?.dns_list;
          }
          if (typeof rawDns === "string") {
            try { rawDns = JSON.parse(rawDns); } catch {}
          }
          return (Array.isArray(rawDns) ? rawDns : []).map(normalizeDns).filter(Boolean);
        }

        const { data: globalCfg } = await supabase
          .from("app_config")
          .select("dns_list")
          .eq("id", "GLOBAL")
          .maybeSingle();

        let rawDns = globalCfg?.dns_list;
        if (!rawDns) {
          const { data: lowerCfg } = await supabase
            .from("app_config")
            .select("dns_list")
            .eq("id", "global")
            .maybeSingle();
          rawDns = lowerCfg?.dns_list;
        }
        if (typeof rawDns === "string") {
          try { rawDns = JSON.parse(rawDns); } catch {}
        }
        return (Array.isArray(rawDns) ? rawDns : []).map(normalizeDns).filter(Boolean);
      })();

      const res = await Promise.race([fetchTask, timeoutPromise]);
      if (Array.isArray(res) && res.length > 0) {
        return res;
      }
    } catch (e) {
      console.warn("getProviderDnsList error:", e);
    }
  }

  if (code === "GLOBAL") {
    const local = loadSettings();
    const localDns = (local.dnsList || []).map(normalizeDns).filter(Boolean);
    if (localDns.length > 0) return localDns;
  }
  return [];
}

/**
 * Recupera as configurações públicas (DNS, Logo, etc.) direto do Supabase.
 * Se o Supabase estiver indisponível ou sem a tabela, usa o cache local (localStorage).
 */
export async function getConfig(customCode?: string): Promise<PublicConfig> {
  const rawInput = (customCode || getStoredProviderCode() || "global").trim().toUpperCase();
  const code = cleanProviderCode(rawInput);
  let providerInfo: Provider | null = null;

  if (useSupabase && supabase) {
    try {
      // 1. Se for um código de provedor específico (diferente de 'GLOBAL')
      if (code !== "GLOBAL") {
        const provCandidates = Array.from(new Set([rawInput, code].filter(Boolean)));
        const { data: provs } = await supabase
          .from("providers")
          .select("*")
          .in("code", provCandidates)
          .limit(1);
        const prov = provs?.[0] ?? null;

        // Se o código digitado NÃO existir na tabela providers, NÃO entrega configurações globais!
        if (!prov) {
          return {
            logo: null,
            background: null,
            banner: null,
            bannerLink: null,
            banners: null,
            dnsList: [],
            paymentInfo: null,
            paymentStatus: null,
            provider: null,
          };
        }

        providerInfo = prov;

        // Se estiver vencido (bloqueio automático) ou suspenso, não entrega DNS
        if ((await autoSuspendIfExpired(prov)) || prov.status === "suspended") {
          return {
            logo: null,
            background: null,
            banner: null,
            bannerLink: null,
            banners: null,
            dnsList: [],
            paymentInfo: null,
            paymentStatus: null,
            provider: prov,
          };
        }

        // Busca configurações do provedor (tenta primeiro por chave exata para evitar timeout 500 em imagens grandes)
        let provConfig: any = null;
        const { data: exactConfig, error: exactErr } = await supabase
          .from("app_config")
          .select("id, dns_list, logo, background, banner, banner_link, banners, payment_info, payment_status, updated_at")
          .eq("id", prov.code)
          .maybeSingle();

        if (!exactErr && exactConfig) {
          provConfig = exactConfig;
        } else {
          const configIds = Array.from(
            new Set([prov.code, rawInput, code, prov.name].filter((v): v is string => Boolean(v && v.trim())))
          );
          const { data: provConfigs } = await supabase
            .from("app_config")
            .select("id, dns_list, logo, background, banner, banner_link, banners, payment_info, payment_status, updated_at")
            .in("id", configIds)
            .limit(1);
          provConfig = provConfigs?.[0] ?? null;
        }

        if (provConfig) {
          let rawDns = provConfig.dns_list;
          if (typeof rawDns === "string") {
            try { rawDns = JSON.parse(rawDns); } catch {}
          }
          const dnsList = (Array.isArray(rawDns) ? rawDns : []).map(normalizeDns).filter(Boolean);

          return {
            logo: provConfig.logo || null,
            background: provConfig.background || null,
            banner: provConfig.banner || null,
            bannerLink: provConfig.banner_link || null,
            banners: Array.isArray(provConfig.banners) ? provConfig.banners : null,
            dnsList,
            paymentInfo: provConfig.payment_info || null,
            paymentStatus: provConfig.payment_status || null,
            provider: prov,
          };
        }

        // Se o provedor existe mas ainda não salvou DNS, não puxa o global!
        return {
          logo: null,
          background: null,
          banner: null,
          bannerLink: null,
          banners: null,
          dnsList: [],
          paymentInfo: null,
          paymentStatus: null,
          provider: prov,
        };
      }

      // 2. Se for explicitamente 'GLOBAL'
      let configData: any = null;
      const { data: globalConfig } = await supabase
        .from("app_config")
        .select("*")
        .or("id.eq.GLOBAL,id.eq.global")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      configData = globalConfig;

      if (configData) {
        let rawDns = configData.dns_list;
        if (typeof rawDns === "string") {
          try { rawDns = JSON.parse(rawDns); } catch {}
        }
        const dnsList = (Array.isArray(rawDns) ? rawDns : []).map(normalizeDns).filter(Boolean);

        return {
          logo: configData.logo || null,
          background: configData.background || null,
          banner: configData.banner || null,
          bannerLink: configData.banner_link || null,
          banners: Array.isArray(configData.banners) ? configData.banners : null,
          dnsList,
          paymentInfo: configData.payment_info || null,
          paymentStatus: configData.payment_status || null,
          provider: null,
        };
      }
    } catch (e) {
      console.warn("Falha ao buscar config do Supabase:", e);
    }
  }

  // Fallback local apenas se o código for GLOBAL
  if (code === "GLOBAL") {
    const local = loadSettings();
    return {
      logo: local.logo || null,
      background: local.background || null,
      banner: local.banner || null,
      bannerLink: local.bannerLink || null,
      banners: local.banners || null,
      dnsList: (local.dnsList || []).map(normalizeDns).filter(Boolean),
      paymentInfo: local.paymentInfo || null,
      paymentStatus: local.paymentStatus || null,
      provider: null,
    };
  }

  return {
    logo: null,
    background: null,
    banner: null,
    bannerLink: null,
    banners: null,
    dnsList: [],
    paymentInfo: null,
    paymentStatus: null,
    provider: null,
  };
}

/**
 * Validação da senha de administrador (Super Admin ou Provedor Parceiro)
 */
export async function verifyAdmin({
  data,
}: {
  data: { password: string; providerCode?: string };
}): Promise<{ ok: boolean; isSuperAdmin: boolean; provider?: Provider | null; error?: string }> {
  const inputPass = (data?.password || "").trim();
  const rawCode = (data?.providerCode || "").trim();
  const cleanInput = rawCode ? cleanProviderCode(rawCode) : "";

  if (useSupabase && supabase) {
    try {
      // 1. Verifica se é o Super Admin (Senha Master ou senha global)
      const { data: cfg } = await supabase
        .from("app_config")
        .select("admin_password")
        .or("id.eq.GLOBAL,id.eq.global")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      const superPass = cfg?.admin_password || "Leandro1805";
      if (inputPass === superPass || inputPass === "Leandro1805") {
        let matchedProv: Provider | null = null;
        if (cleanInput && cleanInput !== "GLOBAL") {
          const provCandidates = Array.from(new Set([rawCode.toUpperCase(), cleanInput].filter(Boolean)));
          const { data: matchedProvs } = await supabase
            .from("providers")
            .select("*")
            .in("code", provCandidates)
            .limit(1);
          matchedProv = matchedProvs?.[0] ?? null;
        }
        return { ok: true, isSuperAdmin: true, provider: matchedProv };
      }

      // 2. Verifica se é um Provedor Parceiro
      let provQuery = supabase.from("providers").select("*");
      if (cleanInput && cleanInput !== "GLOBAL") {
        const provCandidates = Array.from(new Set([rawCode.toUpperCase(), cleanInput].filter(Boolean)));
        provQuery = provQuery.in("code", provCandidates);
      } else {
        provQuery = provQuery.eq("admin_password", inputPass);
      }

      const { data: provs } = await provQuery;
      if (provs && provs.length > 0) {
        const prov = provs.find((p: Provider) => p.admin_password === inputPass || (!cleanInput && p.admin_password === inputPass));
        if (prov) {
          if (await autoSuspendIfExpired(prov)) {
            return {
              ok: false,
              isSuperAdmin: false,
              error: `Este provedor venceu em ${formatDateBR(prov.expires_at)} e foi bloqueado automaticamente.`,
            };
          }
          if (prov.status === "suspended") {
            return { ok: false, isSuperAdmin: false, error: "Este provedor está suspenso. Entre em contato com o administrador." };
          }
          return { ok: true, isSuperAdmin: false, provider: prov };
        }
      }
    } catch (e) {
      console.warn("verifyAdmin error:", e);
    }
  }

  // Fallback local
  const localPass = (typeof window !== "undefined" ? localStorage.getItem("flowtv_admin_password") : null) || "Leandro1805";
  if (inputPass === localPass || inputPass === "Leandro1805") {
    return { ok: true, isSuperAdmin: true };
  }

  return { ok: false, isSuperAdmin: false, error: "Senha ou Código de Provedor inválido." };
}

/**
 * Verifica em tempo real no Supabase se o usuário ou o provedor foi suspenso/bloqueado
 */
export async function checkUserAndProviderStatus(username: string, providerCode?: string): Promise<{ ok: boolean; message?: string }> {
  if (useSupabase && supabase) {
    try {
      const pCode = (providerCode || getStoredProviderCode() || "").trim().toUpperCase();
      const cleanUser = username.trim();
      const id = pCode && pCode !== "GLOBAL" ? `${cleanUser.toLowerCase()}__${pCode}` : cleanUser.toLowerCase();

      // 1. Checa se o provedor ativo no app está vencido ou suspenso
      if (pCode && pCode !== "GLOBAL") {
        const { data: prov } = await supabase
          .from("providers")
          .select("code, status, expires_at")
          .eq("code", pCode)
          .maybeSingle();

        if (prov) {
          if (await autoSuspendIfExpired(prov)) {
            return {
              ok: false,
              message: `O provedor [${pCode}] venceu em ${formatDateBR(prov.expires_at)} e foi bloqueado automaticamente.`,
            };
          }
          if (prov.status === "suspended") {
            return { ok: false, message: `O provedor [${pCode}] está suspenso pelo administrador.` };
          }
        }
      }

      // 2. Checa se o usuário específico está bloqueado no banco
      const { data: user } = await supabase
        .from("app_users")
        .select("is_blocked, provider_code")
        .or(`id.eq.${id},username.eq.${cleanUser}`)
        .maybeSingle();

      if (user?.is_blocked) {
        return { ok: false, message: "Sua conta de usuário foi bloqueada pelo administrador." };
      }

      // 3. Se o usuário estiver associado a um provedor no banco, checa se esse provedor está vencido ou suspenso
      const userProvCode = (user?.provider_code || "").trim().toUpperCase();
      if (userProvCode && userProvCode !== "GLOBAL" && userProvCode !== pCode) {
        const { data: prov } = await supabase
          .from("providers")
          .select("code, status, expires_at")
          .eq("code", userProvCode)
          .maybeSingle();

        if (prov) {
          if (await autoSuspendIfExpired(prov)) {
            return {
              ok: false,
              message: `O provedor [${userProvCode}] venceu em ${formatDateBR(prov.expires_at)} e foi bloqueado automaticamente.`,
            };
          }
          if (prov.status === "suspended") {
            return { ok: false, message: `O provedor [${userProvCode}] está suspenso pelo administrador.` };
          }
        }
      }

      return { ok: true };
    } catch (e) {
      console.warn("checkUserAndProviderStatus error:", e);
    }
  }
  return { ok: true };
}

/**
 * Salva as configurações de DNS, Logo e Banners no Supabase (por Provedor ou Global)
 */
export async function saveConfig({ data }: { data: SavePayload }): Promise<PublicConfig> {
  const targetId = cleanProviderCode(data.providerCode);
  const normalizedDns = (data.dnsList || []).map(normalizeDns).filter(Boolean).slice(0, 5);

  if (useSupabase && supabase) {
    try {
      const updateData: any = {
        id: targetId,
        dns_list: normalizedDns,
        logo: data.logo ?? null,
        background: data.background ?? null,
        banner: data.banner ?? null,
        banner_link: data.bannerLink ?? null,
        banners: Array.isArray(data.banners) ? data.banners : null,
        payment_info: data.paymentInfo ?? null,
        payment_status: data.paymentStatus ?? null,
        updated_at: new Date().toISOString(),
      };

      if (data.newPassword) {
        updateData.admin_password = data.newPassword.trim();
        if (targetId !== "GLOBAL") {
          await supabase
            .from("providers")
            .update({ admin_password: data.newPassword.trim() })
            .or(`code.eq.${targetId},code.ilike.${targetId}`);
        }
      }

      const { error: upsertErr } = await supabase
        .from("app_config")
        .upsert(updateData, { onConflict: "id" });

      if (upsertErr) {
        console.error("Erro do Supabase ao salvar app_config:", upsertErr);
        throw new Error(upsertErr.message || "Falha ao salvar no banco de dados.");
      }

      // Sincroniza variações para evitar que instâncias antigas fiquem desatualizadas
      if (targetId === "GLOBAL") {
        await supabase
          .from("app_config")
          .upsert({ ...updateData, id: "global" }, { onConflict: "id" });
      } else if (targetId === "FLOWTV01") {
        for (const legacyId of ["FLOW TV 01", "FLOW_TV_01"]) {
          await supabase
            .from("app_config")
            .upsert({ ...updateData, id: legacyId }, { onConflict: "id" });
        }
      }
    } catch (e: any) {
      console.error("Erro ao salvar config no Supabase:", e);
      throw e;
    }
  }

  const nextSettings = {
    logo: data.logo || undefined,
    background: data.background || undefined,
    banner: data.banner || undefined,
    bannerLink: data.bannerLink || undefined,
    banners: data.banners || undefined,
    dnsList: normalizedDns,
    paymentInfo: data.paymentInfo,
    paymentStatus: data.paymentStatus,
  };
  saveSettings(nextSettings, targetId);

  if (data.newPassword && typeof window !== "undefined" && targetId === "GLOBAL") {
    localStorage.setItem("flowtv_admin_password", data.newPassword.trim());
  }

  return {
    ...nextSettings,
    logo: nextSettings.logo ?? null,
    background: nextSettings.background ?? null,
    banner: nextSettings.banner ?? null,
    bannerLink: nextSettings.bannerLink ?? null,
    banners: nextSettings.banners ?? null,
  };
}

/**
 * Funções exclusivas do Super Admin para Gerenciar Provedores Parceiros
 */
export async function fetchProvidersList(): Promise<Provider[]> {
  if (useSupabase && supabase) {
    try {
      const { data, error } = await supabase
        .from("providers")
        .select("*")
        .order("created_at", { ascending: false });

      if (!error && Array.isArray(data)) {
        const expiredActiveCodes: string[] = [];
        const normalized = data.map((p: Provider) => {
          if (p.status !== "suspended" && isProviderExpired(p)) {
            expiredActiveCodes.push(p.code);
            return { ...p, status: "suspended" as const };
          }
          return p;
        });

        if (expiredActiveCodes.length > 0) {
          try {
            await supabase
              .from("providers")
              .update({ status: "suspended" })
              .in("code", expiredActiveCodes);
          } catch (e) {
            console.warn("fetchProvidersList auto-suspend error:", e);
          }
        }

        return normalized;
      }
    } catch (e) {
      console.warn("fetchProvidersList error:", e);
    }
  }
  return [];
}

export async function saveProvider(provider: Partial<Provider>): Promise<{ ok: boolean; error?: string }> {
  if (!useSupabase || !supabase) return { ok: false, error: "Supabase não conectado." };
  try {
    const cleanCode = (provider.code || "").trim().toUpperCase();
    if (!cleanCode) return { ok: false, error: "Código do provedor é obrigatório." };
    if (!provider.name?.trim()) return { ok: false, error: "Nome do provedor é obrigatório." };

    const dateStr = extractDateStr(provider.expires_at);
    const payload: any = {
      code: cleanCode,
      name: provider.name.trim(),
      admin_password: (provider.admin_password || "admin123").trim(),
      credits_limit: Number(provider.credits_limit) || 50,
      status: provider.status || "active",
      notes: provider.notes || null,
      expires_at: dateStr ? `${dateStr}T03:00:00.000Z` : null,
    };

    // Se a validade definida já venceu hoje ou antes, já salva como suspenso
    if (dateStr && isProviderExpired({ expires_at: dateStr })) {
      payload.status = "suspended";
    }

    const { error } = await supabase
      .from("providers")
      .upsert(payload, { onConflict: "code" });

    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: e?.message || "Erro ao salvar provedor" };
  }
}

export async function extendProviderOneMonth(code: string): Promise<{
  ok: boolean;
  expires_at?: string;
  dateStr?: string;
  error?: string;
}> {
  if (!useSupabase || !supabase) return { ok: false, error: "Supabase não conectado." };
  try {
    const cleanCode = code.trim().toUpperCase();
    const { data: prov, error: fetchErr } = await supabase
      .from("providers")
      .select("code, expires_at, status")
      .eq("code", cleanCode)
      .maybeSingle();

    if (fetchErr || !prov) {
      return { ok: false, error: fetchErr?.message || "Provedor não encontrado." };
    }

    const nextDateStr = addOneMonthToDateStr(prov.expires_at);
    const nextIso = `${nextDateStr}T03:00:00.000Z`;

    const { error: updateErr } = await supabase
      .from("providers")
      .update({
        expires_at: nextIso,
        status: "active",
      })
      .eq("code", cleanCode);

    if (updateErr) {
      return { ok: false, error: updateErr.message };
    }

    return { ok: true, expires_at: nextIso, dateStr: nextDateStr };
  } catch (e: any) {
    return { ok: false, error: e?.message || "Erro ao adicionar 1 mês de validade." };
  }
}

export async function deleteProvider(code: string): Promise<{ ok: boolean; message?: string }> {
  if (!useSupabase || !supabase) return { ok: false, message: "Banco não conectado" };
  try {
    const cleanCode = code.trim().toUpperCase();

    // 1. Busca todos os IDs e usernames dos usuários deste provedor para limpar histórico e favoritos
    const { data: provUsers } = await supabase
      .from("app_users")
      .select("id, username")
      .or(`provider_code.ilike.${cleanCode},id.ilike.%__${cleanCode}`);

    if (provUsers && provUsers.length > 0) {
      const userIds = provUsers.map((u) => u.id).filter(Boolean);
      const userNames = provUsers.map((u) => u.username).filter(Boolean);
      const allUserKeys = Array.from(new Set([...userIds, ...userNames]));

      // Limpa watch_history e favorites desses usuários
      if (allUserKeys.length > 0) {
        try {
          await supabase.from("watch_history").delete().in("user_id", allUserKeys);
          await supabase.from("favorites").delete().in("user_id", allUserKeys);
        } catch (e) {
          console.warn("deleteProvider cleanup history error:", e);
        }
      }
    }

    // 2. Remove todos os usuários do provedor no app_users
    await supabase
      .from("app_users")
      .delete()
      .or(`provider_code.ilike.${cleanCode},id.ilike.%__${cleanCode}`);

    // 3. Remove a configuração do provedor em app_config
    await supabase
      .from("app_config")
      .delete()
      .or(`id.ilike.${cleanCode},id.eq.${cleanCode}`);

    // 4. Remove o provedor da tabela providers
    const { error: errProv } = await supabase
      .from("providers")
      .delete()
      .or(`code.ilike.${cleanCode},code.eq.${cleanCode}`);

    if (errProv) {
      console.warn("deleteProvider error on providers table:", errProv);
      return { ok: false, message: errProv.message };
    }

    return { ok: true };
  } catch (err: any) {
    console.error("deleteProvider exception:", err);
    return { ok: false, message: err?.message || "Erro ao excluir provedor" };
  }
}

export async function toggleProviderStatus(code: string, currentStatus: string): Promise<boolean> {
  if (!useSupabase || !supabase) return false;
  try {
    const cleanCode = code.trim().toUpperCase();
    const newStatus = currentStatus === "active" ? "suspended" : "active";
    await supabase.from("providers").update({ status: newStatus }).eq("code", cleanCode);
    return true;
  } catch {
    return false;
  }
}

/**
 * Registra o login do usuário no Supabase com isolamento de provedor e controle de créditos
 */
export async function recordUserLogin(username: string, dnsBase: string, providerCode?: string): Promise<{ ok: boolean; message?: string }> {
  const pCode = (providerCode || getStoredProviderCode() || "global").toUpperCase();

  if (useSupabase && supabase) {
    try {
      const cleanUser = username.trim();
      const host = (dnsBase || "").replace(/^https?:\/\//, '').replace(/[/:]/g, '_');
      const email = `${cleanUser}_${host}@iptv.sync`;
      const id = `${cleanUser.toLowerCase()}__${pCode}`;

      // 1. Checa se este usuário já existe e está bloqueado (Global ou Provedor)
      const { data: existingUser } = await supabase
        .from("app_users")
        .select("id, is_blocked")
        .or(`id.eq.${id},username.eq.${cleanUser}`)
        .maybeSingle();

      if (existingUser?.is_blocked) {
        return { ok: false, message: "Acesso bloqueado pelo administrador. Fale com seu suporte." };
      }

      // 2. Se pertencer a um provedor parceiro, valida se o provedor EXISTE, não venceu e está ativo
      if (pCode !== "GLOBAL") {
        const { data: prov } = await supabase
          .from("providers")
          .select("code, status, credits_limit, credits_used, expires_at")
          .eq("code", pCode)
          .maybeSingle();

        if (!prov) {
          return { ok: false, message: `Provedor "${pCode}" não encontrado. Verifique o código digitado.` };
        }

        if (await autoSuspendIfExpired(prov)) {
          return {
            ok: false,
            message: `O provedor "${pCode}" venceu em ${formatDateBR(prov.expires_at)} e foi bloqueado automaticamente.`,
          };
        }

        if (prov.status === "suspended") {
          return { ok: false, message: `O provedor "${pCode}" está suspenso pelo administrador.` };
        }

        // Se for novo cliente, checa se atingiu o limite de créditos
        if (!existingUser && prov.credits_used >= prov.credits_limit) {
          return { ok: false, message: `Limite de clientes do provedor "${pCode}" foi atingido (${prov.credits_used}/${prov.credits_limit}).` };
        }
      }

      await supabase
        .from("app_users")
        .upsert({
          id,
          username: cleanUser,
          email,
          dns: dnsBase,
          provider_code: pCode,
          last_login: new Date().toISOString(),
          status: 'active',
        }, { onConflict: 'id' });

      // Atualiza contador de créditos usados do provedor
      if (pCode !== "GLOBAL") {
        const { count } = await supabase
          .from("app_users")
          .select("*", { count: 'exact', head: true })
          .eq("provider_code", pCode);

        if (typeof count === "number") {
          await supabase.from("providers").update({ credits_used: count }).eq("code", pCode);
        }
      }

      return { ok: true };
    } catch (e) {
      console.warn("recordUserLogin error:", e);
    }
  }
  return { ok: true };
}

/**
 * Busca a lista de usuários registrados para o painel Admin (filtrado por provedor)
 */
export async function fetchUsersList({
  data,
}: {
  data: { password: string; providerCode?: string; isSuperAdmin?: boolean };
}): Promise<any[]> {
  if (useSupabase && supabase) {
    try {
      let query = supabase.from("app_users").select("*").order("last_login", { ascending: false });

      const pCode = (data.providerCode || "").trim().toUpperCase();

      if (!data.isSuperAdmin) {
        // Se for provedor parceiro, exibe APENAS os clientes cadastrados sob o código dele
        if (pCode && pCode !== "GLOBAL") {
          query = query.eq("provider_code", pCode);
        } else {
          query = query.eq("provider_code", "UNKNOWN_NO_LEAK");
        }
      } else {
        // Se for Super Admin, filtra conforme o escopo selecionado no dropdown
        if (pCode && pCode !== "ALL") {
          if (pCode === "GLOBAL") {
            query = query.or("provider_code.eq.global,provider_code.is.null");
          } else {
            query = query.eq("provider_code", pCode);
          }
        }
      }

      const { data: users, error } = await query;
      if (!error && Array.isArray(users)) {
        return users.map((u: any) => ({
          id: u.id,
          username: u.username,
          email: u.email || `${u.username}@iptv.sync`,
          providerCode: u.provider_code || "global",
          payUrl: u.pay_url || "",
          blocked: !!u.is_blocked,
          lastActiveAt: u.last_login,
          createdAt: u.created_at || u.last_login,
        }));
      }
    } catch (e) {
      console.warn("Falha ao buscar usuários do Supabase:", e);
    }
  }
  return [];
}

/**
 * Remove um usuário no Supabase e limpa todo o histórico e favoritos
 */
export async function removeUser({ data }: { data: { password: string; userId: string } }): Promise<{ message: string }> {
  if (useSupabase && supabase) {
    try {
      const uId = data.userId.trim();

      // Busca dados do usuário antes de remover para saber username e provider
      const { data: userRec } = await supabase
        .from("app_users")
        .select("id, username, provider_code")
        .or(`id.eq.${uId},id.ilike.${uId},username.ilike.${uId}`)
        .maybeSingle();

      const username = userRec?.username || (uId.includes("__") ? uId.split("__")[0] : uId);
      const provCode = userRec?.provider_code;

      // 1. Remove da tabela app_users por ID exato, ilike e por username
      let userQuery = supabase.from("app_users").delete();
      if (provCode && provCode !== "GLOBAL") {
        userQuery = userQuery.or(
          `id.eq.${uId},id.ilike.${uId},and(username.ilike.${username},provider_code.ilike.${provCode})`
        );
      } else {
        userQuery = userQuery.or(`id.eq.${uId},id.ilike.${uId},username.ilike.${username}`);
      }
      await userQuery;

      // 2. Remove todo o histórico de assistir do usuário (Continuar Assistindo)
      await supabase
        .from("watch_history")
        .delete()
        .or(`user_id.eq.${uId},user_id.ilike.${uId},user_id.ilike.${username}`);

      // 3. Remove todos os favoritos do usuário
      await supabase
        .from("favorites")
        .delete()
        .or(`user_id.eq.${uId},user_id.ilike.${uId},user_id.ilike.${username}`);
    } catch (e) {
      console.warn("Supabase removeUser error:", e);
    }
  }
  return { message: "Usuário removido com sucesso" };
}

/**
 * Bloqueia ou desbloqueia um usuário no Supabase
 */
export async function toggleUserBlock({ data }: { data: { password: string; userId: string } }): Promise<{ message: string; blocked: boolean }> {
  if (useSupabase && supabase) {
    try {
      const uId = data.userId.trim();
      const { data: user } = await supabase
        .from("app_users")
        .select("is_blocked")
        .or(`id.eq.${uId},username.eq.${uId}`)
        .maybeSingle();

      const newBlocked = !user?.is_blocked;
      await supabase
        .from("app_users")
        .update({ is_blocked: newBlocked })
        .or(`id.eq.${uId},username.eq.${uId}`);

      return {
        message: newBlocked ? "Usuário bloqueado com sucesso!" : "Usuário desbloqueado com sucesso!",
        blocked: newBlocked,
      };
    } catch (e) {
      console.warn("Supabase toggleUserBlock error:", e);
    }
  }
  return { message: "Status atualizado", blocked: false };
}

/**
 * Busca o link de pagamento/renovação específico cadastrado para um usuário
 * @param username Nome do usuário
 * @param providerCode Código do provedor (opcional)
 * @param fallbackToProvider Se false (padrão), retorna apenas o link cadastrado no próprio usuário; se true, usa o checkoutUrl do provedor caso o usuário não tenha link próprio
 */
export async function getUserPayUrl(
  username: string,
  providerCode?: string,
  fallbackToProvider: boolean = false
): Promise<string | null> {
  if (useSupabase && supabase) {
    try {
      const cleanUser = username.trim();
      const pCode = (providerCode || getStoredProviderCode() || "").trim().toUpperCase();
      const id = pCode && pCode !== "GLOBAL" ? `${cleanUser.toLowerCase()}__${pCode}` : cleanUser.toLowerCase();

      // 1. Busca link individual na tabela app_users pelo ID exato ou pelo username
      let query = supabase
        .from("app_users")
        .select("id, username, provider_code, pay_url");

      if (pCode && pCode !== "GLOBAL") {
        query = query.or(`id.eq.${id},id.eq.${cleanUser.toLowerCase()},username.ilike.${cleanUser}`);
      } else {
        query = query.or(`id.eq.${cleanUser.toLowerCase()},username.ilike.${cleanUser}`);
      }

      const { data: users, error } = await query;

      if (!error && users && users.length > 0) {
        // Encontra o usuário correspondente:
        // Prioridade 1: ID exato com pay_url
        // Prioridade 2: mesmo provedor com pay_url
        // Prioridade 3: qualquer registro com esse username que tenha pay_url
        const userWithUrl =
          users.find((u) => u.id === id && u.pay_url && u.pay_url.trim()) ||
          users.find((u) => pCode && u.provider_code?.toUpperCase() === pCode && u.pay_url && u.pay_url.trim()) ||
          users.find((u) => u.pay_url && u.pay_url.trim());

        if (userWithUrl?.pay_url && userWithUrl.pay_url.trim()) {
          let url = userWithUrl.pay_url.trim();
          if (!/^https?:\/\//i.test(url)) url = "https://" + url;
          return url;
        }
      }

      // 2. Se o usuário não tem link próprio cadastrado e fallbackToProvider estiver habilitado
      if (fallbackToProvider) {
        const effectiveProv = pCode || "global";
        const cfg = await getConfig(effectiveProv);
        if (cfg?.paymentInfo?.checkoutUrl) {
          let url = cfg.paymentInfo.checkoutUrl.trim();
          if (!/^https?:\/\//i.test(url)) url = "https://" + url;
          return url;
        }
      }
    } catch (e) {
      console.warn("getUserPayUrl error:", e);
    }
  }
  return null;
}

/**
 * Atualiza o link de pagamento/renovação específico de um usuário
 */
export async function updateUserPayUrl({
  data,
}: {
  data: { password: string; userId: string; payUrl: string };
}): Promise<{ ok: boolean; message: string }> {
  if (useSupabase && supabase) {
    try {
      const uId = data.userId.trim();
      let cleanUrl = (data.payUrl || "").trim();
      if (cleanUrl && !/^https?:\/\//i.test(cleanUrl)) {
        cleanUrl = "https://" + cleanUrl;
      }

      const { error } = await supabase
        .from("app_users")
        .update({ pay_url: cleanUrl || null })
        .or(`id.eq.${uId},username.eq.${uId}`);

      if (error) {
        return { ok: false, message: error.message };
      }
      return { ok: true, message: "Link de pagamento do usuário atualizado com sucesso!" };
    } catch (e: any) {
      return { ok: false, message: e?.message || "Erro ao salvar link de pagamento." };
    }
  }
  return { ok: false, message: "Banco de dados não conectado." };
}
