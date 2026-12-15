"use client";

import { WORLDCUP_ENABLED } from "@/lib/features";
import { Monitor, Moon, Sun, Check } from "lucide-react";
import { useTheme } from "@/context/ThemeContext";
import {
  ACCENT_COLORS,
  FONT_OPTIONS,
  RADIUS_VALUES,
  TIMEZONE_OPTIONS,
  DEFAULT_TIME_ZONE,
  type ThemeAccent,
  type ThemeDensity,
  type ThemeFont,
  type ThemeMode,
  type ThemeRadius,
} from "@/lib/theme";
import { EVENT_THEME_ORDER, EVENT_THEMES } from "@/lib/event-themes";
import { TeamSelect, useWorldCupTeams } from "@/components/theme/TeamPicker";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const MODES: { value: ThemeMode; label: string; icon: React.ReactNode }[] = [
  { value: "light", label: "Light", icon: <Sun className="size-4" /> },
  { value: "dark", label: "Dark", icon: <Moon className="size-4" /> },
  { value: "system", label: "System", icon: <Monitor className="size-4" /> },
];

const DENSITIES: { value: ThemeDensity; label: string; desc: string }[] = [
  { value: "comfortable", label: "Comfortable", desc: "Default spacing" },
  { value: "compact", label: "Compact", desc: "Tighter spacing" },
];

export function AppearanceSettings() {
  const { theme, setTheme } = useTheme();
  const { teams } = useWorldCupTeams(WORLDCUP_ENABLED && theme.eventTheme === "worldcup");

  return (
    <div className="space-y-6">
      {/* Mode */}
      <div>
        <p className="text-sm font-medium mb-3">Mode</p>
        <div className="flex gap-2">
          {MODES.map((m) => (
            <button
              key={m.value}
              onClick={() => setTheme({ mode: m.value })}
              className={cn(
                "flex items-center gap-2 px-3 py-2 rounded-md border text-sm transition-colors",
                theme.mode === m.value
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-background hover:bg-muted",
              )}
            >
              {m.icon}
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* Event theme — seasonal accent skins (e.g. World Cup) */}
      <div>
        <p className="text-sm font-medium mb-1">Event theme</p>
        <p className="text-xs text-muted-foreground mb-3">
          A seasonal skin that recolors the accent. Overrides the accent color below while active.
        </p>
        <div className="flex flex-wrap gap-2">
          {/* None — use the accent color instead */}
          <button
            onClick={() => setTheme({ eventTheme: null })}
            className={cn(
              "flex items-center gap-2 px-3 py-2 rounded-md border text-sm transition-colors",
              !theme.eventTheme
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background hover:bg-muted",
            )}
          >
            None
            {!theme.eventTheme && <Check className="size-3.5" />}
          </button>
          {EVENT_THEME_ORDER.map((id) => {
            const ev = EVENT_THEMES[id];
            if (!ev) return null;
            const isSelected = theme.eventTheme === id;
            return (
              <button
                key={id}
                onClick={() => setTheme({ eventTheme: id })}
                title={ev.description}
                className={cn(
                  "flex items-center gap-2 px-3 py-2 rounded-md border text-sm transition-colors",
                  isSelected
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background hover:bg-muted",
                )}
              >
                <span className="text-base leading-none">{ev.emoji}</span>
                {ev.label}
                {isSelected && <Check className="size-3.5" />}
              </button>
            );
          })}
        </div>

        {/* Favourite team — the mascot wears this team's kit (World Cup only) */}
        {WORLDCUP_ENABLED && theme.eventTheme === "worldcup" && (
          <div className="mt-3 max-w-xs">
            <p className="text-xs text-muted-foreground mb-1.5">
              Team you support — the pitch mascot wears their kit.
            </p>
            <TeamSelect
              value={theme.favouriteTeam}
              onChange={(t) => setTheme({ favouriteTeam: t })}
              teams={teams}
              placeholder={teams.length ? "Choose a team…" : "No World Cup events found"}
            />
          </div>
        )}
      </div>

      {/* Timezone — how event times are displayed across the app */}
      <div>
        <p className="text-sm font-medium mb-1">Timezone</p>
        <p className="text-xs text-muted-foreground mb-3">
          Match and event times are shown in this timezone. Defaults to GMT+8.
        </p>
        <Select
          value={theme.timeZone ?? DEFAULT_TIME_ZONE}
          onValueChange={(v) => setTheme({ timeZone: String(v) })}
        >
          <SelectTrigger className="w-full max-w-xs" size="default">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TIMEZONE_OPTIONS.map((tz) => (
              <SelectItem key={tz.value} value={tz.value}>{tz.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Accent color */}
      <div>
        <p className="text-sm font-medium mb-3">Accent color</p>
        <div className="flex flex-wrap gap-3">
          {(Object.keys(ACCENT_COLORS) as ThemeAccent[]).map((key) => {
            const accent = ACCENT_COLORS[key];
            const isSelected = theme.accent === key && !theme.eventTheme;
            return (
              <button
                key={key}
                // Picking an accent also turns off any active event skin so the
                // choice is actually visible.
                onClick={() => setTheme({ accent: key, eventTheme: null })}
                title={accent.label}
                className={cn(
                  "size-8 rounded-full border-2 transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isSelected ? "border-foreground scale-110" : "border-transparent",
                )}
                style={{ backgroundColor: accent.color }}
              />
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground mt-2">
          {theme.eventTheme
            ? `Overridden by event theme · ${ACCENT_COLORS[theme.accent].label} saved`
            : ACCENT_COLORS[theme.accent].label}
        </p>
      </div>

      {/* Border radius */}
      <div>
        <p className="text-sm font-medium mb-3">Border radius</p>
        <div className="flex gap-2 flex-wrap">
          {(Object.keys(RADIUS_VALUES) as ThemeRadius[]).map((key) => {
            const r = RADIUS_VALUES[key];
            const isSelected = theme.radius === key;
            return (
              <button
                key={key}
                onClick={() => setTheme({ radius: key })}
                style={{ borderRadius: r.value }}
                className={cn(
                  "px-3 py-2 border text-sm transition-colors",
                  isSelected
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background hover:bg-muted",
                )}
              >
                {r.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Calendar density */}
      <div>
        <p className="text-sm font-medium mb-3">Calendar density</p>
        <div className="flex gap-2">
          {DENSITIES.map((d) => {
            const isSelected = theme.density === d.value;
            return (
              <button
                key={d.value}
                onClick={() => setTheme({ density: d.value })}
                className={cn(
                  "flex flex-col items-start px-3 py-2 rounded-md border text-sm transition-colors",
                  isSelected
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background hover:bg-muted",
                )}
              >
                <span className="font-medium">{d.label}</span>
                <span
                  className={cn(
                    "text-xs",
                    isSelected ? "text-primary-foreground/70" : "text-muted-foreground",
                  )}
                >
                  {d.desc}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Font */}
      <div>
        <p className="text-sm font-medium mb-3">Font</p>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(FONT_OPTIONS) as ThemeFont[]).map((key) => {
            const f = FONT_OPTIONS[key];
            const isSelected = (theme.font ?? "geist") === key;
            return (
              <button
                key={key}
                onClick={() => setTheme({ font: key })}
                style={{ fontFamily: `var(${f.variable})` }}
                className={cn(
                  "px-3 py-2 rounded-md border text-sm transition-colors",
                  isSelected
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background hover:bg-muted",
                )}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
