import type { PluginTranslate } from "@agileplanner/plugin-sdk";

/**
 * Compact and human: "8s", "2m 14s", "1h 3m", with the units from the catalog. Shared by the run
 * graph and the run header.
 */
export function formatDuration(ms: number, t: PluginTranslate): string {
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return t("duration.hours", { h, m });
  if (m > 0) return t("duration.minutes", { m, s });
  return t("duration.seconds", { s });
}
