import type { CalendarPlace } from "../../lib/socialCalendar.ts";
import type { Planned, PlannedChannel, PlannedPost, PlannedState } from "../../lib/types.ts";

import { useResource } from "../../hooks/useResource.ts";
import { api } from "../../lib/api.ts";
import { byDay, dayLabel, monthDays, monthLabel, monthOf, monthSummary, shiftMonth, shortTime, shownDay, todayText } from "../../lib/socialCalendar.ts";
import list from "../ListPage/ListPage.module.css";
import { PageHeader } from "../PageHeader/PageHeader.tsx";
import styles from "./SocialCalendarView.module.css";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const CHANNEL: Record<PlannedChannel, string> = { bluesky: "Bluesky", instagram: "Instagram", threads: "Threads" };
/** Posts named in a square before the rest become a count. A slot that posts everywhere is three. */
const IN_SQUARE = 3;

/** Colour says how a post stands; which channel it is for is always written out. */
const TONE: Record<PlannedState, string> = {
  "dry-run": styles.dry,
  failed: styles.failed,
  "needs-approval": styles.needs,
  off: styles.off,
  posted: styles.posted,
  scheduled: styles.scheduled,
  skipped: styles.off,
};
const LEGEND: readonly [PlannedState, string][] = [
  ["scheduled", "Scheduled"],
  ["needs-approval", "Needs approval"],
  ["dry-run", "Dry run"],
  ["failed", "Failed"],
  ["off", "Switched off"],
  ["posted", "Posted"],
];

interface MonthProps {
  onOpen: (channel: PlannedChannel, id: string) => void;
  onPlace: (place: CalendarPlace) => void;
  place: CalendarPlace;
}

type Loaded = { error: string } | null | Planned;

/** One post under the grid: enough to know which it is. Approving is on its queue card, under the whole of it. */
const PostLine = ({ onOpen, post: p }: { onOpen: () => void; post: PlannedPost }) => (
  <li className={styles.line}>
    <span className={styles.time}>{p.time}</span>
    <div className={styles.about}>
      <div className={styles.chips}>
        <span className={styles.channel}>{p.label}</span>
        <span className={`${styles.word} ${TONE[p.state]}`} title={p.standing}>
          {p.word}
        </span>
        {p.onlyIf && <span className={styles.note}>{p.onlyIf}</span>}
      </div>
      <p className={styles.title}>{p.title}</p>
      {p.text && <p className={styles.text}>{p.text}</p>}
    </div>
    {/* A posted one is best seen where it was posted, and an old one may have left the queue screen. */}
    {p.state === "posted" && p.permalink ? (
      <a className={list.button} href={p.permalink} rel="noreferrer" target="_blank">
        View on {CHANNEL[p.channel]}
      </a>
    ) : (
      <button aria-label={`Open ${p.title} in the ${CHANNEL[p.channel]} queue`} className={list.button} onClick={onOpen} type="button">
        Open in {CHANNEL[p.channel]}
      </button>
    )}
  </li>
);

/** A month of posts. Mounted afresh for each month, so one month's posts are never drawn under another's name. */
const Month = ({ onOpen, onPlace, place }: MonthProps) => {
  const { month, picked, skipped } = place;
  const days = monthDays(month);
  const [data, reload] = useResource<Loaded>(
    () => api.socialCalendar(days[0], days[days.length - 1]).catch((err: unknown) => ({ error: err instanceof Error ? err.message : String(err) })),
    null,
  );
  const planned = data && "posts" in data ? data : null;
  const all = planned?.posts ?? [];
  const gone = all.filter((p) => p.state === "skipped" && monthOf(p.day) === month).length;
  const posts = skipped ? all : all.filter((p) => p.state !== "skipped");
  const grouped = byDay(posts);
  const today = todayText();
  const day = shownDay(picked, month, today, posts);
  const shown = day ? (grouped.get(day) ?? []) : [];

  return (
    <>
      <p aria-live="polite" className={styles.summary}>
        {data === null ? "Loading…" : planned ? monthSummary(posts, month) : ""}
      </p>
      {data && "error" in data && (
        <p className={list.error}>
          The calendar could not be loaded: {data.error}{" "}
          <button className={list.button} onClick={reload} type="button">
            Try again
          </button>
        </p>
      )}
      <div aria-hidden className={styles.weekdays}>
        {WEEKDAYS.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div aria-label={monthLabel(month)} className={styles.grid} role="group">
        {days.map((d) => {
          const here = grouped.get(d) ?? [];
          return (
            <button
              aria-current={d === today ? "date" : undefined}
              aria-label={`${dayLabel(d)}, ${here.length === 0 ? "no posts" : here.map((p) => `${p.time} ${p.label}, ${p.word}`).join("; ")}`}
              aria-pressed={d === day}
              className={`${styles.day} ${monthOf(d) === month ? "" : styles.outside}`}
              key={d}
              onClick={() => onPlace({ ...place, picked: d })}
              type="button"
            >
              <span className={styles.number}>{Number(d.slice(8))}</span>
              {here.slice(0, IN_SQUARE).map((p) => (
                <span className={`${styles.post} ${TONE[p.state]}`} key={`${p.channel}:${p.id}`}>
                  <span className={styles.postText}>
                    {shortTime(p.time)} {CHANNEL[p.channel]}
                  </span>
                </span>
              ))}
              {here.length > IN_SQUARE && <span className={styles.more}>+{here.length - IN_SQUARE}</span>}
            </button>
          );
        })}
      </div>
      <div className={styles.under}>
        <ul className={styles.legend}>
          {LEGEND.filter(([state]) => posts.some((p) => p.state === state)).map(([state, word]) => (
            <li key={state}>
              <span className={`${styles.swatch} ${TONE[state]}`} />
              {word}
            </li>
          ))}
        </ul>
        {gone > 0 && (
          <button className={list.button} onClick={() => onPlace({ ...place, skipped: !skipped })} type="button">
            {skipped ? "Hide skipped" : `Show skipped (${gone})`}
          </button>
        )}
      </div>
      {planned && planned.unplaced > 0 && <p className={list.error}>{planned.unplaced} left out, because the time zone on the post could not be read.</p>}
      {planned && day && (
        <section aria-label={dayLabel(day)} className={styles.list}>
          <h2 className={styles.heading}>{dayLabel(day)}</h2>
          {shown.length === 0 ? (
            <p className={styles.nothing}>Nothing goes out on this day.</p>
          ) : (
            <ul className={styles.lines}>
              {shown.map((p) => (
                <PostLine key={`${p.channel}:${p.id}`} onOpen={() => onOpen(p.channel, p.id)} post={p} />
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
};

/**
 * When every channel's posts go out, a month at a time (docs/SOCIAL.md, "The calendar on the screen"). It only shows:
 * a post is approved, changed or deleted on its queue card, which `onOpen` goes to. Where it stands (`place`) is the
 * caller's, so coming back from a card finds the same month and day.
 */
export const SocialCalendarView = ({ onOpen, onPlace, place }: MonthProps) => (
  <div>
    <PageHeader compact subtitle="When each post goes out, on every channel. Pick a day to see its posts." title="Calendar" />
    <div className={styles.bar}>
      <h2 className={styles.month}>{monthLabel(place.month)}</h2>
      <button aria-label="Previous month" className={list.button} onClick={() => onPlace({ ...place, month: shiftMonth(place.month, -1), picked: null })} type="button">
        ‹
      </button>
      <button className={list.button} onClick={() => onPlace({ ...place, month: monthOf(todayText()), picked: todayText() })} type="button">
        Today
      </button>
      <button aria-label="Next month" className={list.button} onClick={() => onPlace({ ...place, month: shiftMonth(place.month, 1), picked: null })} type="button">
        ›
      </button>
    </div>
    <Month key={place.month} onOpen={onOpen} onPlace={onPlace} place={place} />
  </div>
);
