import type { ProvidersView } from "../../lib/types.ts";

import { useResource } from "../../hooks/useResource.ts";
import { api } from "../../lib/api.ts";
import { ProviderTest } from "../ProviderTest/ProviderTest.tsx";
import own from "./TodayView.module.css";

const NONE: ProvidersView = { order: {}, providers: [] };

/**
 * The first thing on Today until a model has answered once (`neverAnswered` in src/provider-test.ts). Everything else
 * here needs one, so an install whose model does not work says so before a chat fails.
 */
export const FirstRun = () => {
  const [view] = useResource(() => api.providers().catch(() => NONE), NONE);
  // The provider most work goes to; the others are in Settings.
  const main = view.providers.find((p) => p.id === "local");
  if (!main) return null;
  return (
    <section aria-labelledby="first-run" className={own.firstRun}>
      <h2 className={own.firstRunTitle} id="first-run">
        First, check that your model answers
      </h2>
      <p className={own.firstRunText}>
        AgentSpine is set to use {main.model} at {main.host}. This goes away once a model has answered. All of your models are under
        Settings, Models.
      </p>
      <ProviderTest provider={main} />
    </section>
  );
};
