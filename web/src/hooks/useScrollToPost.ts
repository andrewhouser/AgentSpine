import { useEffect } from "react";

/** The element id of a queue card, so the calendar can send someone to it. */
export const cardId = (id: string): string => `post-${id}`;

/**
 * Brings the card the calendar asked for into view, once, when its row has loaded. `ready` goes from false to true a
 * single time for a target, so a reload after an approval does not pull the page back.
 */
export const useScrollToPost = (targetId: string | undefined, ready: boolean): void => {
  useEffect(() => {
    if (targetId && ready) document.getElementById(cardId(targetId))?.scrollIntoView({ block: "start" });
  }, [targetId, ready]);
};
