import type { ReactNode } from "react";

import { useCallback, useEffect, useState } from "react";

import type { ThemeChoice } from "../../lib/preferences.ts";
import type { Memory, VoiceStatus } from "../../lib/types.ts";
import type { EchoTest, VoiceSettings } from "../../lib/voiceSettings.ts";

import { api } from "../../lib/api.ts";
import { cloudLine, guessLine, usesLine } from "../../lib/memory.ts";
import { browserMicReason } from "../../lib/mic.ts";
import {
  readPreferences,
  savePreferences,
  SCALE_DEFAULT,
  SCALE_MAX,
  SCALE_MIN,
  SCALE_STEP,
} from "../../lib/preferences.ts";
import { loadSpokenAlerts, LONG_RUN_SECONDS, saveSpokenAlerts } from "../../lib/spokenAlerts.ts";
import { resolveVoiceSettings, saveVoiceSettings, TIMEOUT_MAX, TIMEOUT_MIN } from "../../lib/voiceSettings.ts";
import { CloudUsagePanel } from "../CloudUsagePanel/CloudUsagePanel.tsx";
import { DialsPanel } from "../DialsPanel/DialsPanel.tsx";
import { FeatureSettingsPanel } from "../FeatureSettingsPanel/FeatureSettingsPanel.tsx";
import { HeadsupPrefsPanel } from "../HeadsupPrefsPanel/HeadsupPrefsPanel.tsx";
import { NavOrderPanel } from "../NavOrderPanel/NavOrderPanel.tsx";
import { PageHeader } from "../PageHeader/PageHeader.tsx";
import { PolicyProposals } from "../PolicyProposals/PolicyProposals.tsx";
import { ProvidersPanel } from "../ProvidersPanel/ProvidersPanel.tsx";
import { RecipesPanel } from "../RecipesPanel/RecipesPanel.tsx";
import { StylesPanel } from "../StylesPanel/StylesPanel.tsx";
import { WaysOutPanel } from "../WaysOutPanel/WaysOutPanel.tsx";
import { WeeklyReviewPanel } from "../WeeklyReviewPanel/WeeklyReviewPanel.tsx";
import styles from "./SettingsView.module.css";

const THEMES: { label: string; value: ThemeChoice }[] = [
  { label: "System", value: "system" },
  { label: "Light", value: "light" },
  { label: "Dark", value: "dark" },
];

/** What each origin means, in words. An unknown one is shown as written rather than hidden. */
const ORIGIN_LABELS: Record<string, string> = {
  conversation: "conversation summary",
  date: "date you approved",
  friction: "tool failure note",
  interrupt: "from a dismissed notification",
  profile: "profile fact you approved",
  recipe: "recipe learned from a run",
  reflection: "reflection after a run",
  rejection: "from a rejected proposal",
  review: "you said so in the weekly review",
  reviewed_lesson: "lesson you read and kept",
  reviewed_memory: "memory you read and kept",
  reviewed_recipe: "recipe you read and kept",
  tool: "saved by the assistant",
};

/** Origin is set by code, never by the model. A row with none predates provenance; it is not guessed at. */
const originLabel = (m: Memory): string => (m.origin === null ? "before provenance" : (ORIGIN_LABELS[m.origin] ?? m.origin));

const TABS = [
  // The dials come first (section 15, R0 and R3): what it may do is the setting that matters most.
  { id: "dials", label: "What it may do" },
  // What each feature knows about you (M3.9): beside the dials, since both replace lines once kept in .env.
  { id: "features", label: "Features" },
  { id: "models", label: "Models" },
  { id: "ways-out", label: "What can leave" },
  { id: "general", label: "General" },
  { id: "projects", label: "Projects" },
  { id: "memory", label: "Memory" },
  { id: "headsup", label: "Heads-up" },
  { id: "menu", label: "Menu" },
  { id: "system", label: "Cloud and policy" },
] as const;
type TabId = (typeof TABS)[number]["id"];

/** The tab named in the address (?tab=memory), so a refresh or a link keeps your place. */
const tabFromUrl = (): TabId => {
  const t = new URLSearchParams(window.location.search).get("tab");
  return TABS.find((x) => x.id === t)?.id ?? "dials";
};

/**
 * Projects and Memory were menu places until the 2026-11-27 review (section 15, R12): projects are made
 * and named rarely, and Memory is opened to find out why it believes something. Both are tabs here now.
 * `projects` is the list, drawn by AppShell, which owns the project list and the naming dialog.
 */
export const SettingsView = ({ onOpenRun, projects }: { onOpenRun: (id: number) => void; projects: ReactNode }) => {
  const [memories, setMemories] = useState<Memory[]>([]);
  const [policy, setPolicy] = useState<null | Record<string, unknown>>(null);
  const [query, setQuery] = useState("");
  // Section 15, R6: show only what recall has not used in 90 days, and the row being fixed.
  const [unusedOnly, setUnusedOnly] = useState(false);
  const [fixing, setFixing] = useState<{ id: number; text: string } | null>(null);
  const [tab, setTab] = useState<TabId>(tabFromUrl);

  const pickTab = (t: TabId): void => {
    setTab(t);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", t);
      window.history.replaceState(window.history.state, "", url);
    } catch {
      /* the tab still switches; it just will not survive a refresh */
    }
  };
  // Read once, on mount. These live in localStorage rather than on the server because they
  // describe the screen you are reading on, not the assistant — see lib/preferences.ts.
  const [prefs, setPrefs] = useState(readPreferences);

  // Applied on every change rather than behind a Save button. There is nothing to validate
  // and nothing to fail, and seeing the result *is* the feedback — a preview that needed
  // confirming would just be a slower way to find out you had gone one step too far.
  const update = (next: Partial<typeof prefs>): void => {
    const merged = { ...prefs, ...next };
    setPrefs(merged);
    savePreferences(merged);
  };

  // Re-readable rather than fetched once: accepting an auto-approval proposal rewrites
  // policy.json, and the dump below has to show the file as it now is or the one control on
  // this page that changes policy would appear to have done nothing.
  const reloadPolicy = useCallback((): void => {
    void api.policy().then(setPolicy);
  }, []);

  useEffect(() => {
    reloadPolicy();
  }, [reloadPolicy]);

  // Voice: the server supplies the defaults and the live status; this browser's saved choice
  // wins over both. See lib/voiceSettings.ts.
  const [voiceStatus, setVoiceStatus] = useState<null | VoiceStatus>(null);
  const [voice, setVoice] = useState<null | VoiceSettings>(null);
  const [testing, setTesting] = useState(false);
  const [voiceError, setVoiceError] = useState<null | string>(null);

  // Read again on opening General and on coming back to this browser tab, not once on mount: on 2026-11-29
  // the speech service was started behind an open page, and both test buttons stayed disabled until a reload.
  // A failed re-read keeps the last answer, so the section does not vanish; a press then says what is wrong.
  useEffect(() => {
    if (tab !== "general") return;
    const read = (): void => {
      if (document.visibilityState !== "visible") return;
      void api.voiceStatus().then(
        (s) => {
          setVoiceStatus(s);
          setVoice((current) => current ?? resolveVoiceSettings(s.defaults));
        },
        () => undefined,
      );
    };
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [tab]);

  const updateVoice = (next: Partial<VoiceSettings>): void => {
    if (!voice) return;
    const merged = { ...voice, ...next };
    setVoice(merged);
    saveVoiceSettings(merged);
  };

  // The spoken alert (A8): per browser, off until switched on here.
  const [alerts, setAlerts] = useState(loadSpokenAlerts);
  const [alertNote, setAlertNote] = useState<null | string>(null);
  const tryAlert = (): void => {
    setAlertNote(null);
    void api
      .speak("An approval is waiting.")
      .then(async (blob) => {
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.onended = () => URL.revokeObjectURL(url);
        await audio.play();
      })
      .catch((err: Error) => setAlertNote(`It could not speak: ${err.message}`));
  };

  const testVoice = (): void => {
    setTesting(true);
    setVoiceError(null);
    void api
      .speak(`Hello. You can call me ${voice?.wakeWord ?? "by name"}, and I will answer like this.`)
      .then(async (blob) => {
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.onended = () => URL.revokeObjectURL(url);
        await audio.play();
      })
      .catch((err: Error) => setVoiceError(err.message))
      .finally(() => setTesting(false));
  };

  useEffect(() => {
    const timer = window.setTimeout(() => void api.listMemories(query || undefined, unusedOnly ? 90 : undefined).then(setMemories), 200);
    return () => clearTimeout(timer);
  }, [query, unusedOnly]);

  const reloadMemories = (): void => void api.listMemories(query || undefined, unusedOnly ? 90 : undefined).then(setMemories);

  // Retract one memory. Optimistic: drop it from the list immediately, and put it back if the
  // server rejects the delete, so a failed request doesn't silently look like a success.
  const forget = (id: number): void => {
    const prev = memories;
    setMemories((cur) => cur.filter((m) => m.id !== id));
    void api.deleteMemory(id).catch(() => setMemories(prev));
  };

  return (
    <div className={styles.page}>
      <PageHeader title="Settings" />

      <div aria-label="Settings sections" className={styles.tabs} role="tablist">
        {TABS.map((t) => (
          <button
            aria-selected={tab === t.id}
            className={styles.tab}
            key={t.id}
            onClick={() => pickTab(t.id)}
            role="tab"
            type="button"
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className={styles.panel} role="tabpanel">
      {tab === "projects" && projects}
      {tab === "general" && (
        <>
      <section>
        <h2 className={styles.subhead}>Appearance</h2>
        <p className={styles.note}>
          Kept in this browser rather than on the server, because these describe the screen
          you are reading on and not the assistant — the laptop and the monitor across the
          room are allowed different answers.
        </p>

        <div className={styles.field}>
          <span className={styles.fieldLabel}>Theme</span>
          <div aria-label="Theme" className={styles.segmented} role="group">
            {THEMES.map((option) => (
              <button
                aria-pressed={prefs.theme === option.value}
                className={`${styles.segment} ${prefs.theme === option.value ? styles.segmentOn : ""}`}
                key={option.value}
                onClick={() => update({ theme: option.value })}
                type="button"
              >
                {option.label}
              </button>
            ))}
          </div>
          <span className={styles.fieldHint}>
            {prefs.theme === "system"
              ? "Follows macOS, and switches with it while this page is open."
              : `Pinned to ${prefs.theme}, ignoring the system setting.`}
          </span>
        </div>

        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="ui-scale">
            Text size
          </label>
          <div className={styles.sliderRow}>
            <span className={styles.scaleMark}>A</span>
            <input
              className={styles.slider}
              id="ui-scale"
              max={SCALE_MAX}
              min={SCALE_MIN}
              onChange={(e) => update({ scale: Number(e.target.value) })}
              step={SCALE_STEP}
              type="range"
              value={prefs.scale}
            />
            <span className={styles.scaleMarkLarge}>A</span>
            <span className={styles.scaleValue}>{Math.round(prefs.scale * 100)}%</span>
            {prefs.scale !== SCALE_DEFAULT && (
              <button className={styles.reset} onClick={() => update({ scale: SCALE_DEFAULT })} type="button">
                Reset
              </button>
            )}
          </div>
          <span className={styles.fieldHint}>
            Scales text only — spacing and controls stay put, so the layout gets denser rather
            than merely larger. Starts from your browser's own font setting.
          </span>
        </div>
      </section>

      <section>
        <h2 className={styles.subhead}>Voice</h2>
        <p className={styles.note}>
          The Voice switch on the chat page: turn it on, talk, and hear the answer; the wake word brings it back
          after a silence. Kept in this
          browser, like appearance — the wake word is a property of the room. The wake word is matched on
          what Whisper hears, so it can be any word, and the spellings below are how Whisper tends to
          write it.
        </p>

        {voiceStatus && voice && (
          <>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="voice-wake">
                Wake word
              </label>
              <input
                className={styles.search}
                id="voice-wake"
                onChange={(e) => {
                  // The spellings belong to a particular word. Left in place after the word
                  // changes they would keep waking it on the old name, silently — so changing the
                  // word drops them, and returning to the server's own word restores its list.
                  const word = e.target.value;
                  const home = word.trim().toLowerCase() === voiceStatus.defaults.wakeWord.toLowerCase();
                  updateVoice({ aliases: home ? voiceStatus.defaults.aliases.join(", ") : "", wakeWord: word });
                }}
                value={voice.wakeWord}
              />
              <span className={styles.fieldHint}>
                Only counts at the start or the very end of a sentence, so a name that comes up in passing
                does not wake it.
              </span>
            </div>

            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="voice-aliases">
                Also accept spellings
              </label>
              <input
                className={styles.search}
                id="voice-aliases"
                onChange={(e) => updateVoice({ aliases: e.target.value })}
                placeholder="Other spellings, separated by commas"
                value={voice.aliases}
              />
              <span className={styles.fieldHint}>
                If it ignores you, look at the “heard …” text beside the Voice switch on the chat page
                and add whatever it wrote here.
              </span>
            </div>

            <div className={styles.field}>
              <label className={styles.checkRow} htmlFor="voice-sounds">
                <input
                  checked={voice.soundsAlike}
                  id="voice-sounds"
                  onChange={(e) => updateVoice({ soundsAlike: e.target.checked })}
                  type="checkbox"
                />
                <span className={styles.fieldLabel}>Accept words that sound like it</span>
              </label>
              <span className={styles.fieldHint}>
                Whisper rarely spells a name the way you meant — “Gianna” comes back as “Jaina” or “Jayana”.
                On, it catches those, and also near-homophones like “Jane” or “Gina”. Off, only the spellings
                above count, and a name it writes differently is simply missed. A more distinctive wake
                word needs this far less.
              </span>
            </div>

            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="voice-echo">
                Echo test
              </label>
              <select
                className={styles.search}
                id="voice-echo"
                onChange={(e) => updateVoice({ echoTest: e.target.value as EchoTest })}
                value={voice.echoTest}
              >
                <option value="off">Off</option>
                <option value="speakers-quiet">Speakers, nobody talking</option>
                <option value="speakers-talking">Speakers, talking over it</option>
                <option value="headphones-quiet">Headphones, nobody talking</option>
                <option value="headphones-talking">Headphones, talking over it</option>
              </select>
              <span className={styles.fieldHint}>
                Measures what the microphone hears while a reply plays. Each reply adds one “[voice echo]” line to
                the browser console. Nothing it hears is sent as a message, and the app doesn’t save it. Turn it off when you have
                your counts.
              </span>
            </div>

            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="voice-timeout">
                Stay listening for
              </label>
              <div className={styles.sliderRow}>
                <input
                  className={styles.slider}
                  id="voice-timeout"
                  max={TIMEOUT_MAX}
                  min={TIMEOUT_MIN}
                  onChange={(e) => updateVoice({ timeoutSeconds: Number(e.target.value) })}
                  step={5}
                  type="range"
                  value={voice.timeoutSeconds}
                />
                <span className={styles.scaleValue}>{voice.timeoutSeconds}s</span>
              </div>
              <span className={styles.fieldHint}>
                How long it waits in silence after it finishes speaking before it goes back to waiting for
                the wake word. It does not run while the assistant is thinking or talking.
              </span>
            </div>

            <div className={styles.field}>
              <label className={styles.checkRow} htmlFor="voice-alerts">
                <input
                  checked={alerts}
                  id="voice-alerts"
                  onChange={(e) => {
                    setAlerts(e.target.checked);
                    saveSpokenAlerts(e.target.checked);
                  }}
                  type="checkbox"
                />
                <span className={styles.fieldLabel}>Say when I am needed</span>
              </label>
              <span className={styles.fieldHint}>
                While this tab is open, it says one short line when an approval starts waiting, or when a reply
                that took over {LONG_RUN_SECONDS} seconds finishes while you are looking at something else. It never
                reads out a thread's title or what the reply says, and it is silent during quiet hours. This browser only;
                off unless you turn it on.
              </span>
              <div className={styles.sliderRow}>
                <button className={styles.button} disabled={!voiceStatus.speakReady} onClick={tryAlert} type="button">
                  Try it
                </button>
                {alertNote && <span className={styles.fieldHint}>{alertNote}</span>}
              </div>
            </div>

            <div className={styles.field}>
              <span className={styles.fieldLabel}>Status</span>
              <span className={styles.fieldHint}>
                {/* The browser's reason too: the chat shows the Voice switch disabled when it can't work here,
                    and this is where the reason is spelled out. */}
                Listening: {voiceStatus.listenReady ? (browserMicReason() ?? "ready") : voiceStatus.listenReason}.
                <br />
                Speaking ({voiceStatus.voice}): {voiceStatus.speakReady ? "ready" : voiceStatus.speakReason}.
              </span>
              <div className={styles.sliderRow}>
                <button
                  className={styles.button}
                  disabled={!voiceStatus.speakReady || testing}
                  onClick={testVoice}
                  type="button"
                >
                  {testing ? "Speaking…" : "Test the voice"}
                </button>
                {voiceError && <span className={styles.fieldHint}>{voiceError}</span>}
              </div>
            </div>
          </>
        )}
        {!voiceStatus && <div className={styles.empty}>Voice status unavailable.</div>}
      </section>

        </>
      )}

      {tab === "memory" && (
        <>
      <section>
        <h2 className={styles.subhead}>Memory</h2>
        <p className={styles.note}>
          What it has learned about you. <code>reflection</code> memories are written automatically after
          each run; <code>preference</code> memories come from rejections you explained. Hover a row and
          click <code>×</code> to forget one that is wrong or stale. Standing facts you want it to always
          know belong in <code>profile.md</code>, which nothing automated writes to. Under each memory is where it
          came from, set by the code and never by the model, with a link to the run that wrote it. Runs are
          pruned after 90 days by default, so an older memory says "run pruned"; one saved before this was
          tracked says "before provenance".
        </p>
        <input
          className={styles.search}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search memories…"
          value={query}
        />
        <label className={styles.unusedToggle}>
          <input checked={unusedOnly} onChange={(e) => setUnusedOnly(e.target.checked)} type="checkbox" /> Only what has not been used in 90 days
        </label>
        {memories.length === 0 && <div className={styles.empty}>No memories{query || unusedOnly ? " match" : " yet"}.</div>}
        {memories.map((m) => (
          <div className={styles.memory} key={m.id}>
            <span className={styles.kind}>{m.kind}</span>
            <span className={styles.text}>
              {fixing?.id === m.id ? (
                <span className={styles.fixRow}>
                  <input
                    aria-label="Fix this memory"
                    autoFocus
                    className={styles.search}
                    onChange={(e) => setFixing({ id: m.id, text: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setFixing(null);
                      if (e.key === "Enter" && fixing.text.trim()) void api.fixMemory(m.id, fixing.text).then(() => { setFixing(null); reloadMemories(); });
                    }}
                    value={fixing.text}
                  />
                </span>
              ) : (
                m.text
              )}
              <span className={styles.origin}>
                {guessLine(m.guess) && <span className={styles.guess}>{guessLine(m.guess)} · </span>}
                {usesLine(m.uses)}
                {m.lastUsed && `, last ${new Date(m.lastUsed).toLocaleDateString()}`}
                {` · ${cloudLine(m.cloudSafe)} · `}
                {originLabel(m)}
                {m.runId !== null && m.runPruned && " · run pruned"}
                {m.runId !== null && !m.runPruned && (
                  <>
                    {" · "}
                    <button className={styles.runLink} onClick={() => onOpenRun(m.runId as number)} type="button">
                      run #{m.runId}
                    </button>
                  </>
                )}
              </span>
            </span>
            <span className={styles.when}>{new Date(m.ts).toLocaleDateString()}</span>
            <span className={styles.memActions}>
              {m.guess && (
                <button className={styles.runLink} onClick={() => void api.confirmMemory(m.id).then(reloadMemories)} title="It is right: no longer a guess" type="button">
                  Confirm
                </button>
              )}
              <button className={styles.runLink} onClick={() => setFixing({ id: m.id, text: m.text })} title="Correct its words" type="button">
                Fix
              </button>
              {m.cloudSafe && (
                <button className={styles.runLink} onClick={() => void api.keepMemoryLocal(m.id).then(reloadMemories)} title="Keep it on the local model from now on" type="button">
                  Never use for the cloud
                </button>
              )}
            </span>
            <button
              aria-label={`Forget: ${m.text}`}
              className={styles.forget}
              onClick={() => forget(m.id)}
              title="Forget this"
              type="button"
            >
              ×
            </button>
          </div>
        ))}
      </section>

      <RecipesPanel />

      <StylesPanel />
        </>
      )}

      {tab === "headsup" && (
        <>
      <HeadsupPrefsPanel />

      <WeeklyReviewPanel />
        </>
      )}

      {tab === "dials" && <DialsPanel />}
      {tab === "features" && <FeatureSettingsPanel />}
      {tab === "models" && <ProvidersPanel />}
      {tab === "ways-out" && <WaysOutPanel />}
      {tab === "menu" && <NavOrderPanel />}

      {tab === "system" && (
        <>
      <CloudUsagePanel />

      <section>
        <h2 className={styles.subhead}>Policy</h2>
        <p className={styles.note}>
          The security boundary — deny by default. There is no field here that grants the assistant a new
          capability: this is the file that decides what it may touch, so it is edited in{" "}
          <code>policy.json</code> on disk rather than through a web form the agent's own API could reach.
          The one exception is below, and it only ever narrows a question you are already being asked.
          Changes take effect on the next run, no restart.
        </p>

        <PolicyProposals onApplied={reloadPolicy} />

        <pre className={styles.policy}>{policy ? JSON.stringify(policy, null, 2) : "Loading…"}</pre>
      </section>
        </>
      )}
      </div>
    </div>
  );
};
