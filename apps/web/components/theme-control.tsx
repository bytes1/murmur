"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Menu } from "@base-ui/react/menu";
import { Check, Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  applyTheme, getThemePreference, saveTheme, subscribeToTheme, syncStoredTheme,
  systemThemeQuery, type ThemePreference,
} from "@/lib/theme";

const choices = [
  { value: "light", title: "Light", icon: Sun },
  { value: "dark", title: "Dark", icon: Moon },
  { value: "system", title: "System", icon: Monitor },
] as const;

export function ThemeControl() {
  const selected = useSyncExternalStore<ThemePreference>(subscribeToTheme, getThemePreference, () => "dark");

  useEffect(() => {
    const query = window.matchMedia(systemThemeQuery);
    const updateSystem = () => {
      if (getThemePreference() === "system") applyTheme("system");
    };
    updateSystem();
    query.addEventListener("change", updateSystem);
    window.addEventListener("storage", syncStoredTheme);
    return () => {
      query.removeEventListener("change", updateSystem);
      window.removeEventListener("storage", syncStoredTheme);
    };
  }, []);

  return <Menu.Root>
    <Menu.Trigger render={<Button type="button" variant="ghost" size="icon" aria-label="Change theme" title="Change theme" />}
      className="size-9 sm:size-8">
      <Sun className="size-4 dark:hidden" aria-hidden="true" />
      <Moon className="hidden size-4 dark:block" aria-hidden="true" />
    </Menu.Trigger>
    <Menu.Portal>
      <Menu.Positioner sideOffset={8} align="end" className="z-50">
        <Menu.Popup className="w-36 rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg outline-none">
          <Menu.RadioGroup value={selected} onValueChange={(value) => {
            const theme = choices.find((choice) => choice.value === value);
            if (theme) saveTheme(theme.value);
          }}>
            {choices.map(({ value, title, icon: Icon }) => <Menu.RadioItem key={value} value={value} closeOnClick
              className="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm outline-none data-highlighted:bg-muted">
              <Icon className="size-4 text-muted-foreground" aria-hidden="true" />{title}
              <Menu.RadioItemIndicator className="ml-auto text-primary"><Check className="size-3.5" /></Menu.RadioItemIndicator>
            </Menu.RadioItem>)}
          </Menu.RadioGroup>
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  </Menu.Root>;
}
