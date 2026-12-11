// Pure config-parsing logic ported from public/vatio-widget.js, split out of
// the DOM-specific bootstrap so it can be unit-exercised and reused by
// dev-main.tsx. `readAttr` is the one DOM dependency, injected by the caller
// (embed.tsx reads `script.getAttribute`; dev-main.tsx can pass a no-op).
// The theme after every source has had its say — what the CSS variables are
// set from, so `radius` and `font` are always a value.
export interface ThemeConfig {
  accent: string | null;
  accentInk: string | null;
  surface: string | null;
  ink: string | null;
  muted: string | null;
  line: string | null;
  radius: string;
  font: string;
}

// What the host page said. Every field may be null here, including the two
// that end up with built-in defaults (themeWith puts them in).
export type PageTheme = Omit<ThemeConfig, "radius" | "font"> & {
  radius: string | null;
  font: string | null;
};


export const SYSTEM_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

export const PALETTE = {
  light: { surface: "#ffffff", ink: "#111827", muted: "#6b7280", line: "#e5e7eb" },
  dark: { surface: "#1c1c1f", ink: "#ececef", muted: "#9a9aa4", line: "#33333a" }
} as const;

export function tokensFor(scheme: "light" | "dark", theme: ThemeConfig) {
  const base = PALETTE[scheme];
  return {
    surface: theme.surface || base.surface,
    ink: theme.ink || base.ink,
    muted: theme.muted || base.muted,
    line: theme.line || base.line
  };
}

// A hyphenated attribute reads as camelCase in the runtime-options object
// (`data-visitor-token` / `visitorToken`), because that is how the property
// would have been named if it had only ever been JavaScript.
export function camelize(name: string): string {
  return String(name).replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
}

// Only the panel's own greys follow the OS; the accent is the page's either
// way. "light" is how the widget behaved before schemes
// existed.
export function schemeFrom(value: unknown): "auto" | "light" | "dark" {
  const name = String(value || "").trim().toLowerCase();
  return name === "light" || name === "dark" ? name : "auto";
}

// "paced" is what the workspace's WhatsApp and Instagram get: short bubbles,
// each after a typing indicator. Anything else is the web's default.
export function replyStyleFrom(value: unknown): "stream" | "paced" {
  return String(value || "").trim().toLowerCase() === "paced" ? "paced" : "stream";
}

// Four is the most that fits above the composer without the empty state
// turning into a menu, and a menu is not what an open-ended chat is for.
export function suggestionsFrom(value: unknown): string[] {
  const list = Array.isArray(value) ? value : String(value == null ? "" : value).split("|");
  return list
    .map((item) => String(item).trim())
    .filter((item) => item.length > 0)
    .slice(0, 4);
}

// null means "the host page didn't say", which is different from a value:
// the greys have one default per scheme, and only an unset token is allowed
// to change when the visitor's OS is dark.
export function themeFrom(
  pick: (name: string, runtimeValue: unknown, fallback: unknown) => unknown,
  runtime: Record<string, unknown>
): PageTheme {
  return {
    accent: pick("accent", runtime.accent, null) as string | null,
    accentInk: pick("accent-ink", runtime.accentInk, null) as string | null,
    surface: pick("surface", runtime.surface, null) as string | null,
    ink: pick("ink", runtime.ink, null) as string | null,
    muted: pick("muted", runtime.muted, null) as string | null,
    line: pick("line", runtime.line, null) as string | null,
    radius: pick("radius", runtime.radius, null) as string | null,
    font: pick("font", runtime.font, null) as string | null
  };
}

// The theme as the CSS finally sees it: what the page said, and the built-in
// default for the two that always need a value.
export function themeWith(page: PageTheme): ThemeConfig {
  return { ...page, radius: page.radius || "16px", font: page.font || SYSTEM_FONT };
}
