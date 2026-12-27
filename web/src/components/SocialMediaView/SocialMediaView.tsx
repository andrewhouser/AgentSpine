import { useState } from "react";

import type { CalendarPlace } from "../../lib/socialCalendar.ts";
import type { PlannedChannel } from "../../lib/types.ts";

import { calendarStart } from "../../lib/socialCalendar.ts";
import { InstagramView } from "../InstagramView/InstagramView.tsx";
import { SocialCalendarView } from "../SocialCalendarView/SocialCalendarView.tsx";
import { SocialChannelView } from "../SocialChannelView/SocialChannelView.tsx";
import { TabbedPlace } from "../TabbedPlace/TabbedPlace.tsx";

/**
 * Social Media: a queue for each channel, and the calendar of all three. The calendar opens a post in its queue, so
 * which post that is, and where the calendar was, are held here above the tabs.
 */
export const SocialMediaView = () => {
  const [place, setPlace] = useState<CalendarPlace>(calendarStart);
  const [target, setTarget] = useState<{ channel: PlannedChannel; id: string } | null>(null);
  const targetOn = (channel: PlannedChannel): string | undefined => (target?.channel === channel ? target.id : undefined);

  return (
    <TabbedPlace
      // A tab pressed by hand opens at its top, not at the last post the calendar sent someone to.
      onPick={() => setTarget(null)}
      subtitle="Posts waiting for their slot on each channel. What you approve is exactly what goes out."
      tabs={[
        { content: <InstagramView embedded targetId={targetOn("instagram")} />, id: "instagram", label: "Instagram" },
        { content: <SocialChannelView embedded platform="bluesky" targetId={targetOn("bluesky")} />, id: "bluesky", label: "Bluesky" },
        { content: <SocialChannelView embedded platform="threads" targetId={targetOn("threads")} />, id: "threads", label: "Threads" },
        {
          content: (go) => (
            <SocialCalendarView
              onOpen={(channel, id) => {
                go(channel);
                setTarget({ channel, id });
              }}
              onPlace={setPlace}
              place={place}
            />
          ),
          id: "calendar",
          label: "Calendar",
        },
      ]}
      title="Social Media"
    />
  );
};
