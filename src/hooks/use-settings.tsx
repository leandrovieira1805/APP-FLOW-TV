import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Capacitor } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import { loadSettings, saveSettings, type AppSettings, SETTINGS_EVENT } from "../lib/storage";
import { cleanProviderCode, getConfig, getStoredProviderCode } from "../lib/config.functions";

/**
 * Global or provider-specific app appearance settings (logo, background, banner, DNS list).
 */
export function useSettings(providerCode?: string): { settings: AppSettings; isLoading: boolean } {
  const queryClient = useQueryClient();
  const activeCode = cleanProviderCode(providerCode || getStoredProviderCode() || "global");

  const { data } = useQuery<AppSettings>({
    queryKey: ["app-config", activeCode],
    staleTime: 15 * 1000, // 15 segundos para refletir alterações do admin rapidamente no APK/Web
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: 60 * 1000, // Atualiza automaticamente a cada 60s (TV Box / app aberto)
    queryFn: async () => {
      try {
        const cfg = await getConfig(activeCode);
        const next: AppSettings = {
          logo: cfg.logo ?? undefined,
          background: cfg.background ?? undefined,
          banner: cfg.banner ?? undefined,
          bannerLink: cfg.bannerLink ?? undefined,
          banners: Array.isArray(cfg.banners) ? cfg.banners : undefined,
          dnsList: cfg.dnsList || [],
          paymentInfo: cfg.paymentInfo,
          paymentStatus: cfg.paymentStatus,
        };
        saveSettings(next, activeCode);
        return next;
      } catch {
        return loadSettings(activeCode);
      }
    },
  });

  // Listen for settings updates from admin page, tab visibility, or APK app resume
  useEffect(() => {
    const refresh = () => {
      queryClient.invalidateQueries({ queryKey: ["app-config"] });
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };

    if (typeof window !== "undefined") {
      window.addEventListener(SETTINGS_EVENT, refresh);
      document.addEventListener("visibilitychange", onVisibility);
    }

    let appStateHandle: { remove: () => Promise<void> } | null = null;
    if (Capacitor.isNativePlatform()) {
      CapacitorApp.addListener("appStateChange", ({ isActive }) => {
        if (isActive) refresh();
      }).then((h) => {
        appStateHandle = h;
      }).catch(() => {});
    }

    return () => {
      if (typeof window !== "undefined") {
        window.removeEventListener(SETTINGS_EVENT, refresh);
        document.removeEventListener("visibilitychange", onVisibility);
      }
      appStateHandle?.remove().catch(() => {});
    };
  }, [queryClient, activeCode]);

  const currentSettings = data || loadSettings(activeCode);

  return {
    settings: currentSettings,
    isLoading: false,
  };
}
