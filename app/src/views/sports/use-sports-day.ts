import { useCallback } from "react";
import { useLocalDay } from "@/hooks/use-local-day";
import { useSessionState } from "@/lib/session-state";
import { dayStamp } from "@/lib/sports/hub-data";

/** The day the Schedule shows. Today is not stored, so it moves on at midnight; a picked day stays. */
export function useSportsDay(active: boolean) {
  const today = dayStamp(useLocalDay(active));
  const [picked, setPicked] = useSessionState<string | null>("sports.day", null);
  const setDay = useCallback(
    (day: string) => setPicked(day === today ? null : day),
    [setPicked, today],
  );
  return { today, day: picked ?? today, setDay };
}
