import dayjs from "dayjs";

/**
 * Classifies a session by local calendar day relative to today.
 * @returns {"TODAY" | "UPCOMING" | "PAST"}
 */
export function getSessionDayCategory(session) {
  if (!session?.start_at) return "PAST";
  const start = dayjs(session.start_at);
  const now = dayjs();
  if (start.isSame(now, "day")) return "TODAY";
  if (start.isAfter(now, "day")) return "UPCOMING";
  return "PAST";
}

function getBucketRank(category) {
  if (category === "TODAY") return 0;
  if (category === "UPCOMING") return 1;
  return 2;
}

/**
 * Compares two sessions so Today comes first (earliest first),
 * then Upcoming (soonest first), then Past (most recent first).
 */
export function compareSessionsTodayUpcomingFirst(a, b) {
  const catA = getSessionDayCategory(a);
  const catB = getSessionDayCategory(b);
  const rankDiff = getBucketRank(catA) - getBucketRank(catB);
  if (rankDiff !== 0) return rankDiff;

  const tA = a?.start_at ? new Date(a.start_at).getTime() : 0;
  const tB = b?.start_at ? new Date(b.start_at).getTime() : 0;
  if (catA === "PAST") {
    return tB - tA;
  }
  return tA - tB;
}

/**
 * Returns a new sorted array: Today -> Upcoming -> Past.
 */
export function sortSessionsTodayUpcomingFirst(sessions = []) {
  return [...sessions].sort(compareSessionsTodayUpcomingFirst);
}

/**
 * Returns Ant Design Table rowClassName with Today highlight
 * and alternating row shading across all sessions.
 */
export function getSessionRowClassName(record, index) {
  const cat = getSessionDayCategory(record);
  const isAlt = index % 2 === 1;
  if (cat === "TODAY") {
    return isAlt ? "tstp-row-today-alt" : "tstp-row-today";
  }
  return isAlt ? "tstp-row-odd" : "tstp-row-even";
}

export const SESSION_TABLE_ROW_CLASS_OVERRIDES = "";

/**
 * Builds Ant Design Table column filter options (with filterSearch) for
 * Type, Participants, Faculty, Mode, and Status columns.
 */
export function buildSessionColumnFilters(sessions = []) {
  const participantSet = new Set();
  const facultySet = new Set();
  const statusSet = new Set(["SCHEDULED", "COMPLETED", "CANCELLED", "MISSED"]);

  for (const s of sessions) {
    if (s.faculty_name) facultySet.add(s.faculty_name);
    if (s.status) statusSet.add(s.status);
    for (const p of s.participants || []) {
      const name = p.student_name || p.student_email;
      if (name) participantSet.add(name);
    }
  }

  return {
    typeFilters: [
      { text: "1 on 1", value: "ONE_TO_ONE" },
      { text: "Group", value: "GROUP" },
    ],
    participantFilters: [...participantSet]
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({ text: name, value: name })),
    facultyFilters: [...facultySet]
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({ text: name, value: name })),
    modeFilters: [
      { text: "Online", value: "ONLINE" },
      { text: "Offline", value: "OFFLINE" },
    ],
    statusFilters: [...statusSet].map((st) => ({ text: st, value: st })),
  };
}

/**
 * Normalizes a startAt value (Dayjs, ISO string, or "HH:mm" string) to a valid Dayjs instance.
 */
export function resolveSlotStartDayjs(startAt, fallbackDate = null) {
  if (!startAt) return null;
  if (dayjs.isDayjs(startAt)) return startAt.isValid() ? startAt : null;
  const parsed = dayjs(startAt);
  if (parsed.isValid()) return parsed;
  if (typeof startAt === "string" && /^\d{2}:\d{2}$/.test(startAt) && fallbackDate) {
    const base = dayjs.isDayjs(fallbackDate) ? fallbackDate : dayjs(fallbackDate);
    if (base.isValid()) {
      const [h, m] = startAt.split(":").map(Number);
      return base.hour(h).minute(m).second(0).millisecond(0);
    }
  }
  return null;
}

/**
 * Formats a start–end slot range compactly (e.g. "10:30 – 11:00 AM" or "11:45 AM – 12:15 PM").
 */
export function formatSlotTimeRange(startDt, endDt) {
  const s = dayjs.isDayjs(startDt) ? startDt : dayjs(startDt);
  if (!s.isValid()) return "";
  const e = dayjs.isDayjs(endDt) ? endDt : dayjs(endDt);
  if (!e.isValid()) return s.format("hh:mm A");
  if (s.format("A") === e.format("A")) {
    return `${s.format("hh:mm")} – ${e.format("hh:mm A")}`;
  }
  return `${s.format("hh:mm A")} – ${e.format("hh:mm A")}`;
}

/**
 * Evaluates highlight and overlap state for a slot tick relative to the selected window.
 * Includes the end boundary tick across all durations (including 15m) so e.g. 11:15 -> 11:30
 * highlights 11:15 and 11:30, matching 30m/60m/90m ranges while conflict window remains [start, end).
 */
export function getSlotSelectionState(slotStartDt, selectedStart, selectedEnd, durationMinutes = 15) {
  if (!selectedStart || !slotStartDt || !slotStartDt.isValid()) {
    return { isPrimarySelected: false, isInVisualRange: false, isInConflictWindow: false };
  }
  const isPrimarySelected = slotStartDt.isSame(selectedStart, "minute");
  const isInConflictWindow = Boolean(
    selectedEnd &&
      !slotStartDt.isBefore(selectedStart, "minute") &&
      slotStartDt.isBefore(selectedEnd, "minute")
  );
  const isInVisualRange = selectedEnd
    ? !slotStartDt.isBefore(selectedStart, "minute") && !slotStartDt.isAfter(selectedEnd, "minute")
    : isPrimarySelected;
  return { isPrimarySelected, isInVisualRange, isInConflictWindow };
}
