import type { WidgetDefinition } from "./types";
import { clockWidget } from "./clock";
import { audioOutputWidget, audioInputWidget } from "./audioDevices";
import { audioPresetsWidget } from "./audioPresets";
import { cpuWidget, gpuWidget, memoryWidget } from "./monitor";
import { systemWidget } from "./monitor/system";
import { calendarWidget } from "./calendar";
import { discordWidget } from "./discord";
import { deckWidget } from "./deck";
import { videoWidget } from "./video";
import { browserWidget } from "./browser";
import { claudeStatusWidget } from "./claudeStatus";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const all: WidgetDefinition<any>[] = [audioOutputWidget, audioInputWidget, audioPresetsWidget, systemWidget, cpuWidget, gpuWidget, memoryWidget, calendarWidget, discordWidget, claudeStatusWidget, deckWidget, browserWidget, videoWidget, clockWidget];

const byType = new Map(all.map((d) => [d.type, d]));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getWidgetDef(type: string): WidgetDefinition<any> | undefined {
  return byType.get(type);
}

export function listWidgetDefs() {
  return all;
}

/** 保存された設定を検証し、不正・欠落していれば既定値で補う */
export function resolveSettings<S>(def: WidgetDefinition<S>, raw: Record<string, unknown>): S {
  const merged = { ...(def.defaultSettings as object), ...raw };
  const r = def.settingsSchema.safeParse(merged);
  return r.success ? r.data : def.defaultSettings;
}
