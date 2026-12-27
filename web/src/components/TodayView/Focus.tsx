import { type FormEvent, useState } from "react";

import type { FocusBoard, FocusGoal } from "../../lib/types.ts";

import own from "./TodayView.module.css";

type Update = (change: Record<string, unknown>) => Promise<void>;
function GoalForm({ goal, update }: { goal?: FocusGoal; update: Update }) {
  const [kind, setKind] = useState(goal?.kind ?? "goal");
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    const change: Record<string, unknown> = {
      action: "save",
      id: goal?.id,
      kind,
      next: fields.next,
      priority: Number(fields.priority),
      progress: fields.progress,
      title: fields.title,
      version: goal?.version,
    };
    if (fields.days && Number(fields.days) !== goal?.days) change.days = Number(fields.days);
    if (fields.check && fields.check !== goal?.check) change.check = fields.check;
    await update(change);
    if (!goal) {
      form.reset();
      setKind("goal");
    }
  };
  return (
    <form className={own.focusForm} onSubmit={(e) => void submit(e).catch(() => {})}>
      {!goal && (
        <label>
          Track
          <select onChange={(e) => setKind(e.target.value)} value={kind}>
            <option value="goal">Goal</option>
            <option value="interest">Interest</option>
          </select>
        </label>
      )}
      <label>
        {kind === "goal" ? "What do you want to achieve?" : "What should I explore?"}
        <input defaultValue={goal?.title} maxLength={140} name="title" required />
      </label>
      <label>
        {kind === "goal" ? "Next step" : "Angle to explore"}
        <input defaultValue={goal?.next} maxLength={240} name="next" />
      </label>
      <label>
        Priority
        <select defaultValue={goal?.priority ?? 2} name="priority">
          <option value={1}>High</option>
          <option value={2}>Medium</option>
          <option value={3}>Low</option>
        </select>
      </label>
      {kind === "goal" && (
        <>
          <label>
            Check in every (days)
            <input defaultValue={goal?.days ?? 7} max="90" min="1" name="days" required type="number" />
          </label>
          <label>
            Next check-in
            <input defaultValue={goal?.check} name="check" type="date" />
          </label>
          {goal && (
            <label>
              Progress since last time
              <input maxLength={400} name="progress" />
            </label>
          )}
        </>
      )}
      <button className={own.chipButton} type="submit">
        {goal ? "Save changes" : "Add " + kind}
      </button>
    </form>
  );
}

export function Focus({
  ask,
  board,
  openMeeting,
  update,
}: {
  ask: (text: string, project?: number) => Promise<void>;
  board: FocusBoard;
  openMeeting: (id: number) => void;
  update: Update;
}) {
  const [index, setIndex] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const change: Update = async (payload) => {
    setError("");
    setBusy(true);
    try {
      await update(payload);
      setIndex(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      setBusy(false);
    }
  };
  const act = (payload: Record<string, unknown>) => void change(payload).catch(() => {});
  const idea = board.ideas[index] ?? board.ideas[0];
  return (
    <section aria-label="For you" className={own.focus}>
      <div className={own.focusLine}>
        <h2 className={own.bandLabel}>For you</h2>
        {board.ideas.length > 1 &&
          board.ideas.map((item, i) => (
            <button
              aria-label={item.title}
              aria-pressed={idea.id === item.id}
              className={own.chipButton}
              key={item.id}
              onClick={() => setIndex(i)}
              type="button"
            >
              {i + 1}
            </button>
          ))}
      </div>
      {idea ? (
        <article key={idea.id}>
          <div className={own.sub}>
            {idea.prepared ? "Prepared draft" : "Suggested next step"} · {idea.why}
          </div>
          <h3>{idea.title}</h3>
          <p>{idea.draft}</p>
          <details>
            <summary>What this draws on</summary>
            <p>{idea.source}</p>
            {idea.meeting != null && (
              <button className={own.quiet} onClick={() => openMeeting(idea.meeting!)} type="button">
                Open latest meeting
              </button>
            )}
          </details>
          <div className={own.focusLine}>
            <button
              className={own.chipButton}
              onClick={() =>
                void ask(
                  "Use focus_review with id " +
                    idea.id +
                    " and help me develop this Today idea. Give me a concrete first pass. Do not send anything.",
                  idea.project ?? undefined,
                )
              }
              type="button"
            >
              Work on this
            </button>
            <button className={own.quiet} disabled={busy} onClick={() => act({ action: "more", id: idea.id })} type="button">
              More like this
            </button>
            <button className={own.quiet} disabled={busy} onClick={() => act({ action: "less", id: idea.id })} type="button">
              Less like this
            </button>
            <button className={own.quiet} disabled={busy} onClick={() => act({ action: "dismiss", id: idea.id })} type="button">
              Dismiss
            </button>
          </div>
        </article>
      ) : (
        <p>What would make this year a success? Start with one outcome and a small first step.</p>
      )}
      <details className={own.focusSettings} open={(!board.goals.length && !idea) || undefined}>
        <summary>Goals &amp; interests · {board.goals.length}</summary>
        <button
          className={own.quiet}
          onClick={() =>
            void ask(
              "Help me set my 2027 goals, including how I want to grow as a CX tech lead. Ask one question at a time. Review my existing goals first. Ask before proposing anything to save.",
            )
          }
          type="button"
        >
          Talk through my 2027 goals
        </button>
        {board.goals.map((g) => (
          <details key={g.id + "-" + g.version}>
            <summary>
              {g.title} · {g.status === "active" ? (g.kind === "goal" ? "Check in " + g.check : "Following") : g.status}
            </summary>
            {g.history.map((h, i) => (
              <p key={i}>
                {h.at} · {h.note}
              </p>
            ))}
            <GoalForm goal={g} update={change} />
            <div className={own.focusLine}>
              {(g.status === "active" ? ["paused", "done"] : ["active"]).map((status) => (
                <button
                  className={own.quiet}
                  key={status}
                  onClick={() => act({ action: "save", id: g.id, status, version: g.version })}
                  type="button"
                >
                  {status === "active" ? "Resume" : status === "paused" ? "Pause" : "Complete"}
                </button>
              ))}
              <button
                className={own.quiet}
                onClick={() => {
                  if (window.confirm("Remove this item and its progress history?"))
                    act({ action: "remove", id: g.id, version: g.version });
                }}
                type="button"
              >
                Remove
              </button>
            </div>
          </details>
        ))}
        <details open={!board.goals.length || undefined}>
          <summary>Add a goal or interest</summary>
          <GoalForm update={change} />
        </details>
        <label>
          <input checked={board.prepare} onChange={(e) => act({ action: "toggle", enabled: e.target.checked })} type="checkbox" />{" "}
          Prepare drafts in the background
        </label>
        {!!board.feedback && (
          <button className={own.quiet} onClick={() => act({ action: "reset" })} type="button">
            Reset feedback ({board.feedback})
          </button>
        )}
      </details>
      {error && (
        <p className={own.error} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
