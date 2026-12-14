/**
 * Every feature that keeps settings or secrets, in the order the form shows them (M3.9). Listed here rather than
 * collected as each module loads, so the form does not depend on what happened to be imported first, and a
 * feature that is left out is a one-line diff (test/settings.test.mjs checks every example file is here).
 */
import { checkinSettings } from "./checkin/settings.ts";
import { headsupSecrets, headsupSettings } from "./headsup/settings.ts";
import { meetingsSettings } from "./meetings/settings.ts";
import { describeSecrets, saveSecrets } from "./secrets.ts";
import type { SaveSecretsResult, SecretsDef, SecretsView } from "./secrets.ts";
import { voiceSettings } from "./senses/voice-settings.ts";
import { describeSettings, saveSettings } from "./settings.ts";
import type { FeatureView, SaveResult, SettingsDef } from "./settings.ts";
import { socialSettings } from "./social/settings.ts";
import { weatherSettings } from "./tools/weather-settings.ts";

interface Feature {
  secrets?: SecretsDef;
  settings: SettingsDef;
}

export const FEATURES: readonly Feature[] = [
  { settings: weatherSettings },
  { secrets: headsupSecrets, settings: headsupSettings },
  { settings: checkinSettings },
  { settings: meetingsSettings },
  { settings: voiceSettings },
  { settings: socialSettings },
];

export type FeatureForm = FeatureView & { secrets?: SecretsView };

const byId = (id: string): Feature | undefined => FEATURES.find((f) => f.settings.id === id);

const formOf = (f: Feature): FeatureForm => ({ ...describeSettings(f.settings), ...(f.secrets ? { secrets: describeSecrets(f.secrets) } : {}) });

/** Every feature's form, for GET /api/settings. Holds no secret value: secrets are reported as set or not. */
export const listFeatureForms = (): FeatureForm[] => FEATURES.map(formOf);

/** For the route only (a person's click). */
export const saveFeatureSettings = (id: string, values: unknown): SaveResult => {
  const f = byId(id);
  if (!f) return { error: `no feature "${id}" has settings`, ok: false };
  const out = saveSettings(f.settings, values);
  return out.ok ? { feature: formOf(f), ok: true } : out;
};

/** For the route only (a person's click). */
export const saveFeatureSecrets = (id: string, values: unknown): SaveSecretsResult => {
  const f = byId(id);
  if (!f?.secrets) return { error: `no feature "${id}" has secrets`, ok: false };
  return saveSecrets(f.secrets, values);
};
