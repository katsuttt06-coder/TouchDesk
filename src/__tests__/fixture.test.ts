import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { SettingsSchema } from "../lib/schema";

it("tools/test-settings-monitoring.json is a valid settings file", () => {
  const json = JSON.parse(readFileSync(`${process.cwd()}/tools/test-settings-monitoring.json`, "utf8"));
  expect(SettingsSchema.safeParse(json).success).toBe(true);
});
