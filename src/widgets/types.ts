// ウィジェット共通インターフェース。新しいウィジェットはこれを実装して registry.ts に登録する。
import type { LucideIcon } from "lucide-react";
import type { ComponentType } from "react";
import type { z } from "zod";
import type { WidgetInstance } from "../lib/schema";

export type DataSource = "audio" | "clock" | "sensors" | "calendar" | "discord";

export interface WidgetProps<S> {
  instance: WidgetInstance;
  settings: S;
  editMode: boolean;
}

export interface WidgetSettingsProps<S> {
  settings: S;
  onChange(next: S): void;
}

export interface WidgetAction {
  id: string;
  label: string;
}

export interface WidgetDefinition<S = Record<string, unknown>> {
  type: string;
  displayName: string;
  description: string;
  icon: LucideIcon;
  /** グリッドのセル数 */
  defaultSize: { w: number; h: number };
  minSize: { w: number; h: number };
  settingsSchema: z.ZodType<S>;
  defaultSettings: S;
  dataSources: DataSource[];
  /** 定期更新が必要な場合の間隔（ms）。イベント駆動なら undefined */
  refreshMs?: number;
  actions?: WidgetAction[];
  Component: ComponentType<WidgetProps<S>>;
  SettingsComponent?: ComponentType<WidgetSettingsProps<S>>;
}

/** 型安全に定義するためのヘルパー */
export function defineWidget<S>(def: WidgetDefinition<S>): WidgetDefinition<S> {
  return def;
}
