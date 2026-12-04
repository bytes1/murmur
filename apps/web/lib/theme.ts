export const themeStorageKey = "murmur.theme.v1";
export const systemThemeQuery = "(prefers-color-scheme: dark)";
const themeChangeEvent = "murmur:theme-change";
const themeChoices = ["light", "dark", "system"] as const;
export type ThemePreference = typeof themeChoices[number];

export const themeBootstrap = `(() => {
  let preference = "dark";
  try {
    const stored = localStorage.getItem(${JSON.stringify(themeStorageKey)});
    if (${JSON.stringify(themeChoices)}.includes(stored)) preference = stored;
  } catch {}
  const dark = preference === "dark" || (preference === "system" && matchMedia(${JSON.stringify(systemThemeQuery)}).matches);
  document.documentElement.dataset.theme = preference;
  document.documentElement.classList.toggle("dark", dark);
})();`;

function isTheme(value: string | null | undefined): value is ThemePreference {
  return themeChoices.some((choice) => choice === value);
}

export function getThemePreference(): ThemePreference {
  const preference = document.documentElement.dataset.theme;
  return isTheme(preference) ? preference : "dark";
}

export function getColorScheme(): "light" | "dark" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

export function applyTheme(preference: ThemePreference) {
  document.documentElement.dataset.theme = preference;
  document.documentElement.classList.toggle("dark", preference === "dark" ||
    (preference === "system" && window.matchMedia(systemThemeQuery).matches));
  window.dispatchEvent(new Event(themeChangeEvent));
}

export function saveTheme(preference: ThemePreference) {
  applyTheme(preference);
  try { window.localStorage.setItem(themeStorageKey, preference); } catch { /* The current tab still uses the selection. */ }
}

export function syncStoredTheme(event: StorageEvent) {
  if (event.key === themeStorageKey || event.key === null) {
    applyTheme(isTheme(event.newValue) ? event.newValue : "dark");
  }
}

export function subscribeToTheme(callback: () => void) {
  window.addEventListener(themeChangeEvent, callback);
  return () => window.removeEventListener(themeChangeEvent, callback);
}
