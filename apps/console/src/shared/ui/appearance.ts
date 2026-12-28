/// <reference types="vite/client" />

// Allowlisted palettes are authored, contrast-tested CSS; never interpolate arbitrary CSS.
export const palettes = ["teal", "indigo", "slate"] as const;
export type Palette = typeof palettes[number];
export type Density = "comfortable" | "compact";
export type Theme = "light" | "dark";
export type Appearance = { palette: Palette; density: Density };
export function parseAppearance(palette: unknown, density: unknown): Appearance {
  return {
    palette: palettes.includes(palette as Palette) ? palette as Palette : "teal",
    density: density === "compact" ? "compact" : "comfortable",
  };
}
export function safeTenantAccent(value: unknown): string | undefined {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : undefined;
}
export function applyAppearance(appearance: Appearance) {
  document.documentElement.dataset.imbriaPalette = appearance.palette;
  document.documentElement.dataset.imbriaDensity = appearance.density;
}
export const deploymentAppearance = parseAppearance(
  import.meta.env?.VITE_BRAND_PALETTE,
  import.meta.env?.VITE_UI_DENSITY,
);
