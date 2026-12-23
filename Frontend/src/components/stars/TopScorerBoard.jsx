"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Alert, Button, Skeleton } from "antd";
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  CalendarOutlined,
  DownOutlined,
  FireFilled,
  ReloadOutlined,
  StarFilled,
} from "@ant-design/icons";
import {
  getAdminTopScorerWeeklyHistory,
  getTopScorerBoard,
} from "@/app/services/starsService";
import WeeklyHistoryAccordionTable from "./WeeklyHistoryAccordionTable";
import LeaderboardRankBadge from "./LeaderboardRankBadge";

/** Clean stage backdrop (subtle warm champagne spotlight & fine dot texture, no background circles) */
function UniqueStageBackdrop() {
  return (
    <div
      className="pointer-events-none select-none absolute inset-0 overflow-hidden"
      aria-hidden="true"
      style={{
        background:
          "radial-gradient(circle at 50% 20%, rgba(254, 243, 199, 0.68) 0%, rgba(255, 250, 240, 0.92) 48%, #F8FAFC 100%)",
      }}
    >
      <div
        className="absolute inset-0 opacity-[0.32]"
        style={{
          backgroundImage:
            "radial-gradient(rgba(217, 119, 6, 0.14) 1px, transparent 1px)",
          backgroundSize: "22px 22px",
        }}
      />
    </div>
  );
}

/** Podium rising pillars: Rank 3 (shortest) -> Rank 2 (medium) -> Rank 1 (tallest) */
const PILLAR_CONFIG = {
  1: {
    orderClass: "order-1 md:order-2",
    heightClass: "md:min-h-[340px]",
    cardClass:
      "border-amber-300 bg-white shadow-md shadow-amber-200/50 ring-1 ring-amber-300/60",
    rankCircleClass: "bg-gradient-to-br from-amber-400 to-amber-600 text-white shadow-xs",
    avatarSizeClass: "w-20 h-20 text-2xl",
    avatarRingClass:
      "bg-gradient-to-br from-amber-400 via-amber-500 to-orange-500 border-amber-200 text-white",
    emptyCircleClass: "bg-amber-50/70 border-amber-200 text-amber-400",
    scoreTextClass: "text-amber-900",
    pedestalClass: "bg-gradient-to-r from-amber-400 via-amber-500 to-orange-400 text-white",
    placeText: "1st Place Champion",
    trophySize: 28,
  },
  2: {
    orderClass: "order-2 md:order-1",
    heightClass: "md:min-h-[280px]",
    cardClass: "border-blue-200 bg-white shadow-sm",
    rankCircleClass: "bg-gradient-to-br from-[#0071BC] to-slate-600 text-white shadow-xs",
    avatarSizeClass: "w-16 h-16 text-xl",
    avatarRingClass:
      "bg-gradient-to-br from-[#0071BC] to-slate-700 border-blue-100 text-white",
    emptyCircleClass: "bg-slate-50 border-slate-200 text-slate-400",
    scoreTextClass: "text-[#0071BC]",
    pedestalClass: "bg-gradient-to-r from-[#0071BC] to-slate-600 text-white",
    placeText: "2nd Place",
    trophySize: 26,
  },
  3: {
    orderClass: "order-3 md:order-3",
    heightClass: "md:min-h-[235px]",
    cardClass: "border-orange-200 bg-white shadow-sm",
    rankCircleClass: "bg-gradient-to-br from-orange-500 to-amber-700 text-white shadow-xs",
    avatarSizeClass: "w-14 h-14 text-lg",
    avatarRingClass:
      "bg-gradient-to-br from-orange-500 to-amber-700 border-orange-100 text-white",
    emptyCircleClass: "bg-orange-50/60 border-orange-200 text-orange-300",
    scoreTextClass: "text-orange-900",
    pedestalClass: "bg-gradient-to-r from-orange-500 to-amber-700 text-white",
    placeText: "3rd Place",
    trophySize: 24,
  },
};

export default function TopScorerBoard({
  role = "student",
  onScrollToDetails = null,
  className = "",
}) {
  const [period, setPeriod] = useState("weekly");
  const [board, setBoard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadBoard = useCallback(
    async (selectedPeriod = period, silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const res = await getTopScorerBoard({ period: selectedPeriod });
        setBoard(res?.data || null);
      } catch (err) {
        if (!silent) {
          setError(
            err?.response?.data?.detail || "Unable to load top scorer board."
          );
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [period]
  );

  useEffect(() => {
    loadBoard(period, false);
  }, [period, loadBoard]);

  // Refresh quietly when returning after finishing a test
  useEffect(() => {
    const handleFocusRefresh = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        loadBoard(period, true);
      }
    };
    window.addEventListener("focus", handleFocusRefresh);
    document.addEventListener("visibilitychange", handleFocusRefresh);
    return () => {
      window.removeEventListener("focus", handleFocusRefresh);
      document.removeEventListener("visibilitychange", handleFocusRefresh);
    };
  }, [period, loadBoard]);

  const top3 = board?.top_3 || [];
  const previousWinner = board?.previous_winner || null;
  const myStanding = board?.my_standing || null;
  const childrenStanding = board?.children_standing || [];

  // Staggered podium order on desktop: 2nd Left, 1st Center (tallest), 3rd Right (shortest)
  const podiumOrderSlots = [2, 1, 3].map(
    (rank) => top3.find((item) => item.rank === rank) || { rank, empty: true }
  );

  const showScrollArrow =
    (role === "student" || role === "parent") && typeof onScrollToDetails === "function";

  return (
    <div className={role === "admin" ? `space-y-4 ${className}` : className}>
      <section
        aria-label="Top scorer board"
        className={`relative overflow-hidden rounded-2xl border border-amber-200/90 shadow-sm flex flex-col ${
          showScrollArrow ? "md:min-h-[calc(100vh-145px)]" : ""
        }`}
      >
      <UniqueStageBackdrop />

      <div className="relative z-10 flex-1 flex flex-col justify-between p-4 md:p-6 gap-4">
        {/* Top Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-white border border-amber-300 shadow-xs flex items-center justify-center flex-shrink-0">
              <LeaderboardRankBadge rank={1} size={32} />
            </div>
            <div>
              <h2 className="text-lg md:text-xl font-extrabold text-gray-900 m-0 leading-tight">
                Top Scorer Board
              </h2>
              <div className="text-xs text-gray-800 mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                <span className="font-semibold text-gray-900">
                  {board?.period_label || (period === "weekly" ? "This Week" : "This Month")}
                </span>
                <span className="text-gray-300" aria-hidden="true">|</span>
                <span>{board?.reset_hint || "Resets automatically each period"}</span>
              </div>
            </div>
          </div>

          <div
            className="inline-flex rounded-xl border border-amber-200 bg-white p-1 gap-1 self-start sm:self-center shadow-xs"
            role="tablist"
            aria-label="Top scorer ranking period"
          >
            {[
              { key: "weekly", label: "This Week" },
              { key: "monthly", label: "This Month" },
            ].map((tab) => {
              const active = period === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setPeriod(tab.key)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold border-none cursor-pointer transition ${
                    active
                      ? "bg-[#F59403] text-white shadow-xs"
                      : "bg-transparent text-gray-800 hover:text-gray-950"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Center Podium Rising Pillars (Rank 3 < Rank 2 < Rank 1) */}
        <div className="flex-1 flex flex-col justify-center py-1">
          {loading && !board ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-end">
              {[2, 1, 3].map((k) => {
                const cfg = PILLAR_CONFIG[k];
                return (
                  <div
                    key={k}
                    className={`${cfg.orderClass} ${cfg.heightClass} rounded-2xl border border-amber-200/80 bg-white p-5 flex items-center`}
                  >
                    <Skeleton active paragraph={{ rows: 2 }} title={{ width: "60%" }} />
                  </div>
                );
              })}
            </div>
          ) : error ? (
            <Alert
              type="error"
              showIcon
              message={error}
              action={
                <Button size="small" icon={<ReloadOutlined />} onClick={() => loadBoard(period, false)}>
                  Retry
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-end pt-3">
              {podiumOrderSlots.map((slot) => {
                const cfg = PILLAR_CONFIG[slot.rank];

                if (slot.empty) {
                  return (
                    <div
                      key={`empty-${slot.rank}`}
                      className={`${cfg.orderClass} ${cfg.heightClass} relative rounded-2xl border border-dashed border-gray-300 bg-white/90 flex flex-col justify-between`}
                    >
                      {/* Center: Modern muted Rank Crest */}
                      <div className="flex-1 flex flex-col items-center justify-center text-center px-4 py-6 gap-3">
                        <LeaderboardRankBadge
                          rank={slot.rank}
                          size={slot.rank === 1 ? 82 : 70}
                          muted
                        />
                        <p className="text-xs font-medium text-gray-700 m-0 max-w-[210px]">
                          {role === "student"
                            ? "Spot open — complete a test to claim this rank!"
                            : "No qualifying test stars earned for this rank yet."}
                        </p>
                      </div>

                      <div className={`px-3 py-2 text-center text-xs font-bold opacity-85 rounded-b-2xl ${cfg.pedestalClass}`}>
                        {cfg.placeText}
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={`rank-${slot.rank}-${slot.student_id}`}
                    className={`${cfg.orderClass} ${cfg.heightClass} relative rounded-2xl border flex flex-col justify-between transition-transform duration-200 hover:-translate-y-0.5 ${cfg.cardClass}`}
                  >
                    {/* #1 Rank Highlight Ribbon sitting cleanly above the Champion card */}
                    {slot.rank === 1 ? (
                      <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 z-10 inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-gradient-to-r from-[#F59E0B] via-[#F59403] to-[#EA580C] text-white text-[11px] font-bold tracking-wide shadow-md whitespace-nowrap">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                          <path
                            d="M3 18H21L19 7L14 12L12 5L10 12L5 7L3 18Z"
                            fill="#FEF08A"
                            stroke="#FFFFFF"
                            strokeWidth="1.6"
                            strokeLinejoin="round"
                          />
                        </svg>
                        <span>Top Scorer Champion</span>
                      </div>
                    ) : null}

                    {/* Top row: subtle status tag (You / Your child) */}
                    <div className="flex items-center justify-end px-4 pt-3.5 min-h-[32px]">
                      {slot.is_self ? (
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#F59403] text-white shadow-xs">
                          You
                        </span>
                      ) : slot.is_linked_child ? (
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-600 text-white shadow-xs">
                          Your child
                        </span>
                      ) : null}
                    </div>

                    {/* Center: Shared Modern Vector Rank Crest + Student Name + Stars */}
                    <div className="flex-1 flex flex-col items-center justify-center text-center px-4 pb-4 gap-3">
                      <LeaderboardRankBadge
                        rank={slot.rank}
                        size={slot.rank === 1 ? 92 : 76}
                      />

                      <div className="w-full min-w-0">
                        <div
                          className={`${
                            slot.rank === 1 ? "text-lg" : "text-base"
                          } font-extrabold text-gray-900 truncate`}
                          title={slot.display_name}
                        >
                          {slot.display_name}
                        </div>
                      </div>

                      {/* Score Metric */}
                      <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-amber-50 border border-amber-200">
                        <span className="inline-flex items-center gap-1">
                          <StarFilled style={{ color: "#F59E0B", fontSize: 15 }} aria-hidden="true" />
                          <span className={`text-base font-extrabold tabular-nums ${cfg.scoreTextClass}`}>
                            +{(slot.stars || 0).toLocaleString()} stars
                          </span>
                        </span>
                        <span className="text-amber-300" aria-hidden="true">|</span>
                        <span className="text-xs font-semibold text-gray-800">
                          {slot.tests_count} {slot.tests_count === 1 ? "test" : "tests"}
                        </span>
                      </div>
                    </div>

                    {/* Podium Pedestal Base */}
                    <div className={`px-3 py-2 text-center text-xs font-bold tracking-wide rounded-b-2xl ${cfg.pedestalClass}`}>
                      {cfg.placeText}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Bottom Footer: Standing Strip + Viewport-Bottom Scroll Arrow */}
        <div className="space-y-3 mt-auto">
          {!loading && !error ? (
            <div className="rounded-xl bg-white border border-gray-200 px-4 py-3 flex flex-col gap-2 text-xs shadow-xs">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="min-w-0 text-gray-900">
                  {role === "student" && myStanding ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold">
                        Your {period === "weekly" ? "weekly" : "monthly"} standing:
                      </span>
                      {myStanding.rank ? (
                        <span className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-md bg-amber-50 border border-amber-200 font-semibold">
                          <span>Rank {myStanding.rank}</span>
                          <span className="text-amber-300" aria-hidden="true">|</span>
                          <span>{myStanding.stars.toLocaleString()} stars</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-gray-100 border border-gray-200 font-semibold text-gray-800">
                          0 stars earned yet
                        </span>
                      )}

                      {myStanding.rank_direction === "up" && myStanding.rank_change > 0 ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold">
                          <ArrowUpOutlined style={{ fontSize: 10 }} aria-hidden="true" />
                          <span>
                            Up {myStanding.rank_change} from last{" "}
                            {period === "weekly" ? "week" : "month"}
                            {myStanding.previous_rank ? ` (Rank ${myStanding.previous_rank})` : ""}
                          </span>
                        </span>
                      ) : myStanding.rank_direction === "down" ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-50 border border-red-200 text-red-700 font-semibold">
                          <ArrowDownOutlined style={{ fontSize: 10 }} aria-hidden="true" />
                          <span>
                            {myStanding.rank_change
                              ? `Down ${Math.abs(myStanding.rank_change)} from last ${
                                  period === "weekly" ? "week" : "month"
                                }${myStanding.previous_rank ? ` (Rank ${myStanding.previous_rank})` : ""}`
                              : `Dropped from Rank ${myStanding.previous_rank} last ${
                                  period === "weekly" ? "week" : "month"
                                }`}
                          </span>
                        </span>
                      ) : myStanding.rank_direction === "same" ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-gray-50 border border-gray-200 text-gray-700 font-medium">
                          Same rank as last {period === "weekly" ? "week" : "month"}
                        </span>
                      ) : myStanding.rank_direction === "new" ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-blue-800 font-semibold">
                          New on board this {period === "weekly" ? "week" : "month"}
                        </span>
                      ) : null}

                      {(() => {
                        const streakWeeks = myStanding.streak_weeks ?? 0;
                        const hasStreak = streakWeeks > 0;
                        return (
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md border font-semibold ${
                              hasStreak
                                ? "bg-orange-50 border-orange-200 text-orange-800"
                                : "bg-gray-50 border-gray-200 text-gray-700"
                            }`}
                          >
                            <FireFilled
                              style={{
                                color: hasStreak ? "#EA580C" : "#9CA3AF",
                                fontSize: 11,
                              }}
                              aria-hidden="true"
                            />
                            <span>{streakWeeks}-week active streak</span>
                          </span>
                        );
                      })()}
                    </div>
                  ) : role === "parent" && childrenStanding.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold">Your child&apos;s standing:</span>
                      {childrenStanding.map((c) => (
                        <span
                          key={c.student_id}
                          className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-amber-50/70 border border-amber-200 font-medium"
                        >
                          <strong className="text-gray-900">{c.student_name}</strong>
                          <span className="text-amber-300" aria-hidden="true">|</span>
                          <span>
                            {c.rank
                              ? `Rank ${c.rank} (${c.stars.toLocaleString()} stars)`
                              : "0 stars earned yet"}
                          </span>
                          {c.rank_direction === "up" && c.rank_change > 0 ? (
                            <span className="text-emerald-700 font-semibold">
                              ↑{c.rank_change}
                            </span>
                          ) : c.rank_direction === "down" && c.rank_change ? (
                            <span className="text-red-600 font-semibold">
                              ↓{Math.abs(c.rank_change)}
                            </span>
                          ) : null}
                          {(() => {
                            const childStreak = c.streak_weeks ?? 0;
                            const hasChildStreak = childStreak > 0;
                            return (
                              <span
                                className={`inline-flex items-center gap-1 font-semibold ${
                                  hasChildStreak ? "text-orange-800" : "text-gray-600"
                                }`}
                              >
                                <FireFilled
                                  style={{
                                    color: hasChildStreak ? "#EA580C" : "#9CA3AF",
                                    fontSize: 10,
                                  }}
                                  aria-hidden="true"
                                />
                                <span>{childStreak}w streak</span>
                              </span>
                            );
                          })()}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="font-medium text-gray-800">
                      Active scorers this {period === "weekly" ? "week" : "month"}:{" "}
                      <strong className="text-gray-900">
                        {(board?.active_scorers_count || 0).toLocaleString()}
                      </strong>
                    </span>
                  )}
                </div>

                {previousWinner ? (
                  <div className="flex items-center gap-1.5 text-gray-800 flex-shrink-0">
                    <StarFilled style={{ color: "#F59E0B", fontSize: 13 }} aria-hidden="true" />
                    <span>
                      {previousWinner.period_label} Champion:{" "}
                      <strong className="text-gray-900">{previousWinner.display_name}</strong> (
                      {previousWinner.stars.toLocaleString()} stars)
                    </span>
                  </div>
                ) : null}
              </div>

              {role === "student" && myStanding ? (
                <div className="border-t border-gray-100 pt-2 text-center text-gray-800 font-medium">
                  {myStanding.in_top_3 ? (
                    <span className="font-semibold text-amber-900">
                      You are in the Top 3!
                    </span>
                  ) : myStanding.stars === 0 ? (
                    <span>
                      Finish a practice or full-length test to compete for a Top 3 spot.
                    </span>
                  ) : (
                    <span>
                      {myStanding.stars_to_top_3.toLocaleString()} more star
                      {myStanding.stars_to_top_3 === 1 ? "" : "s"} needed to reach the Top 3.
                    </span>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}

          {showScrollArrow ? (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={onScrollToDetails}
                aria-label="Scroll down to view star balance and rewards"
                className="inline-flex items-center gap-2 px-5 py-2 rounded-full border border-amber-300 bg-white hover:bg-amber-50 text-xs font-semibold text-gray-900 shadow-sm cursor-pointer transition"
              >
                <ArrowDownOutlined style={{ color: "#D97706" }} />
                <span>View star balance &amp; rewards</span>
              </button>
            </div>
          ) : null}
        </div>
      </div>
      </section>

      {role === "admin" ? <AdminWeeklyHistorySection /> : null}
    </div>
  );
}

function AdminWeeklyHistorySection() {
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [monthsData, setMonthsData] = useState(null);
  const [activeMonthKeys, setActiveMonthKeys] = useState([]);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getAdminTopScorerWeeklyHistory({ months: 6 });
      const months = res?.data?.months || [];
      setMonthsData(months);
      const firstWithRows = months.find((m) => (m.rows || []).length > 0);
      setActiveMonthKeys(
        firstWithRows
          ? [firstWithRows.month_key]
          : months[0]
          ? [months[0].month_key]
          : []
      );
    } catch (err) {
      setError(err?.response?.data?.detail || "Unable to load weekly history.");
    } finally {
      setLoading(false);
    }
  }, []);

  const handleToggle = () => {
    const next = !expanded;
    setExpanded(next);
    if (next && monthsData === null && !loading) {
      loadHistory();
    }
  };

  return (
    <section
      aria-label="Admin weekly history"
      className="rounded-xl border border-gray-200 bg-white shadow-sm overflow-hidden"
    >
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between gap-3 px-4 md:px-5 py-3.5 bg-white hover:bg-gray-50 transition cursor-pointer border-0 text-left"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-center flex-shrink-0">
            <CalendarOutlined style={{ color: "#D97706", fontSize: 16 }} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm md:text-base font-bold text-gray-900 m-0">
              Weekly History (Last 6 Months)
            </h3>
            <p className="text-xs text-gray-700 m-0 mt-0.5">
              Month-wise top 3 weekly scorers (Wednesday – Tuesday)
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-gray-200 bg-gray-50 text-xs font-semibold text-gray-800 flex-shrink-0">
          <span>{expanded ? "Hide" : "Show"}</span>
          <DownOutlined
            style={{
              fontSize: 11,
              transform: expanded ? "rotate(180deg)" : "rotate(0deg)",
              transition: "transform 0.2s ease",
            }}
            aria-hidden="true"
          />
        </span>
      </button>

      {expanded ? (
        <div className="border-t border-gray-200 p-4 md:p-5 bg-gray-50/40">
          <WeeklyHistoryAccordionTable
            monthsData={monthsData}
            loading={loading}
            error={error}
            onRetry={loadHistory}
            activeMonthKeys={activeMonthKeys}
            onChangeActiveMonthKeys={setActiveMonthKeys}
          />
        </div>
      ) : null}
    </section>
  );
}
