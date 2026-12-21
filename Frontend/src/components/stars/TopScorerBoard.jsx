"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Alert, Button, Skeleton } from "antd";
import {
  ArrowDownOutlined,
  CalendarOutlined,
  DownOutlined,
  ReloadOutlined,
  StarFilled,
} from "@ant-design/icons";
import {
  getAdminTopScorerWeeklyHistory,
  getTopScorerBoard,
} from "@/app/services/starsService";
import WeeklyHistoryAccordionTable from "./WeeklyHistoryAccordionTable";

/** Custom Trophy Cup SVG per podium rank (1 = Gold, 2 = Silver, 3 = Bronze) */
function TrophyCupIcon({ rank = 1, size = 30, muted = false }) {
  const palette =
    rank === 1
      ? {
          cupLight: "#FDE68A",
          cupMid: "#F59E0B",
          cupDark: "#B45309",
          rim: "#FEF3C7",
          base: "#92400E",
          star: "#FFFBEB",
        }
      : rank === 2
      ? {
          cupLight: "#E2E8F0",
          cupMid: "#64748B",
          cupDark: "#334155",
          rim: "#F8FAFC",
          base: "#1E293B",
          star: "#FFFFFF",
        }
      : {
          cupLight: "#FED7AA",
          cupMid: "#EA580C",
          cupDark: "#9A3412",
          rim: "#FFEDD5",
          base: "#7C2D12",
          star: "#FFF7ED",
        };

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      style={muted ? { opacity: 0.45 } : undefined}
    >
      <path
        d="M18 16H11C9.3 16 8 17.4 8 19.2C8 25.5 12.2 30.8 18.8 31.8"
        stroke={palette.cupDark}
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M46 16H53C54.7 16 56 17.4 56 19.2C56 25.5 51.8 30.8 45.2 31.8"
        stroke={palette.cupDark}
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M18 12H46V24C46 33.4 39.8 40 32 40C24.2 40 18 33.4 18 24V12Z"
        fill={palette.cupMid}
        stroke={palette.cupDark}
        strokeWidth="2"
      />
      <path
        d="M21 15H27V24C27 30.2 29 35 31.5 37.5C25.5 36.8 21 31.2 21 24V15Z"
        fill={palette.cupLight}
        opacity="0.7"
      />
      <rect
        x="15"
        y="9"
        width="34"
        height="5"
        rx="2.5"
        fill={palette.rim}
        stroke={palette.cupDark}
        strokeWidth="1.8"
      />
      <path
        d="M32 18.5L34.1 22.8L38.8 23.5L35.4 26.8L36.2 31.5L32 29.3L27.8 31.5L28.6 26.8L25.2 23.5L29.9 22.8L32 18.5Z"
        fill={palette.star}
      />
      <rect x="28.5" y="40" width="7" height="9" fill={palette.cupDark} />
      <path
        d="M21 49H43L45 55H19L21 49Z"
        fill={palette.base}
        stroke={palette.cupDark}
        strokeWidth="1.5"
      />
      <rect x="17" y="55" width="30" height="4" rx="2" fill={palette.cupDark} />
    </svg>
  );
}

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
              <TrophyCupIcon rank={1} size={30} />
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
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-end">
              {podiumOrderSlots.map((slot) => {
                const cfg = PILLAR_CONFIG[slot.rank];

                if (slot.empty) {
                  return (
                    <div
                      key={`empty-${slot.rank}`}
                      className={`${cfg.orderClass} ${cfg.heightClass} rounded-2xl border border-dashed border-gray-300 bg-white/90 overflow-hidden flex flex-col justify-between`}
                    >
                      {/* Top-left properly aligned Trophy + Rank number */}
                      <div className="flex items-center justify-between px-4 pt-3.5">
                        <div className="inline-flex items-center gap-2">
                          <TrophyCupIcon rank={slot.rank} size={cfg.trophySize} muted />
                          <span
                            className={`w-6 h-6 rounded-full text-xs font-bold inline-flex items-center justify-center opacity-80 ${cfg.rankCircleClass}`}
                            aria-label={`Rank ${slot.rank}`}
                          >
                            {slot.rank}
                          </span>
                        </div>
                        <span />
                      </div>

                      {/* Big centered name-monogram style empty circle */}
                      <div className="flex-1 flex flex-col items-center justify-center text-center px-4 py-4 gap-3">
                        <div
                          className={`${cfg.avatarSizeClass} rounded-full border-4 font-extrabold flex items-center justify-center shadow-xs ${cfg.emptyCircleClass}`}
                          aria-hidden="true"
                        >
                          —
                        </div>
                        <p className="text-xs font-medium text-gray-800 m-0 max-w-[210px]">
                          {role === "student"
                            ? "Spot open — complete a test to claim this rank!"
                            : "No qualifying test stars earned for this rank yet."}
                        </p>
                      </div>

                      <div className={`px-3 py-2 text-center text-xs font-bold opacity-85 ${cfg.pedestalClass}`}>
                        {cfg.placeText}
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={`rank-${slot.rank}-${slot.student_id}`}
                    className={`${cfg.orderClass} ${cfg.heightClass} rounded-2xl border overflow-hidden flex flex-col justify-between transition-transform duration-200 hover:-translate-y-0.5 ${cfg.cardClass}`}
                  >
                    {/* Top row: properly aligned upright Trophy + Rank number & self/child tag */}
                    <div className="flex items-center justify-between px-4 pt-3.5">
                      <div className="inline-flex items-center gap-2">
                        <TrophyCupIcon rank={slot.rank} size={cfg.trophySize} />
                        <span
                          className={`w-6 h-6 rounded-full text-xs font-extrabold inline-flex items-center justify-center ${cfg.rankCircleClass}`}
                          aria-label={`Rank ${slot.rank}`}
                        >
                          {slot.rank}
                        </span>
                      </div>

                      {slot.is_self ? (
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#F59403] text-white shadow-xs">
                          You
                        </span>
                      ) : slot.is_linked_child ? (
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-600 text-white shadow-xs">
                          Your child
                        </span>
                      ) : (
                        <span />
                      )}
                    </div>

                    {/* Center: Big Name-Initials Icon Circle + Student Name + Stars */}
                    <div className="flex-1 flex flex-col items-center justify-center text-center px-4 py-4 gap-3">
                      <div
                        className={`${cfg.avatarSizeClass} rounded-full border-4 shadow-md font-extrabold tracking-wide flex items-center justify-center ${cfg.avatarRingClass}`}
                        aria-hidden="true"
                      >
                        {slot.initials}
                      </div>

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
                    <div className={`px-3 py-2 text-center text-xs font-bold tracking-wide ${cfg.pedestalClass}`}>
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
                    </div>
                  ) : role === "parent" && childrenStanding.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold">Your child&apos;s standing:</span>
                      {childrenStanding.map((c) => (
                        <span
                          key={c.student_id}
                          className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-md bg-amber-50/70 border border-amber-200 font-medium"
                        >
                          <strong className="text-gray-900">{c.student_name}</strong>
                          <span className="text-amber-300" aria-hidden="true">|</span>
                          <span>
                            {c.rank
                              ? `Rank ${c.rank} (${c.stars.toLocaleString()} stars)`
                              : "0 stars earned yet"}
                          </span>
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
