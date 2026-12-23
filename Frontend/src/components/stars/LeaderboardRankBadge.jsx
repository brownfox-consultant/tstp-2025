"use client";

import React from "react";

/**
 * Shared modern vector rank crest used identically on both the Student Dashboard
 * (Current Leaderboard Rank) and the Leaderboard Top Scorer Board.
 * Rank 1 features a gold crowned championship shield; Ranks 2 & 3 feature
 * silver & bronze ribbon shields; Rank 4+ and unranked use clean slate crests.
 */
export default function LeaderboardRankBadge({ rank = null, size = 68, muted = false }) {
  const isFirst = rank === 1;
  const isSecond = rank === 2;
  const isThird = rank === 3;
  const hasRank = typeof rank === "number" && rank > 0;

  const palette = isFirst
    ? {
        outerGradStart: "#FEF08A",
        outerGradMid: "#F59E0B",
        outerGradEnd: "#B45309",
        innerFill: "#FFFBEB",
        stroke: "#D97706",
        text: "#92400E",
        crownFill: "#F59E0B",
        crownStroke: "#B45309",
        ribbonLeft: "#D97706",
        ribbonRight: "#B45309",
      }
    : isSecond
    ? {
        outerGradStart: "#F1F5F9",
        outerGradMid: "#94A3B8",
        outerGradEnd: "#475569",
        innerFill: "#F8FAFC",
        stroke: "#64748B",
        text: "#1E293B",
        ribbonLeft: "#64748B",
        ribbonRight: "#475569",
      }
    : isThird
    ? {
        outerGradStart: "#FFEDD5",
        outerGradMid: "#EA580C",
        outerGradEnd: "#9A3412",
        innerFill: "#FFF7ED",
        stroke: "#C2410C",
        text: "#7C2D12",
        ribbonLeft: "#C2410C",
        ribbonRight: "#9A3412",
      }
    : {
        outerGradStart: "#F8FAFC",
        outerGradMid: "#CBD5E1",
        outerGradEnd: "#64748B",
        innerFill: "#F8FAFC",
        stroke: "#94A3B8",
        text: "#334155",
        ribbonLeft: "#94A3B8",
        ribbonRight: "#64748B",
      };

  const gradId = `lb-crest-grad-${rank ?? "none"}-${size}`;
  const label = hasRank ? `#${rank}` : "—";
  const fontSize = label.length >= 3 ? 18 : 22;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 80 84"
      fill="none"
      aria-hidden="true"
      style={muted ? { opacity: 0.45 } : undefined}
    >
      <defs>
        <linearGradient id={gradId} x1="12" y1="8" x2="68" y2="74" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={palette.outerGradStart} />
          <stop offset="55%" stopColor={palette.outerGradMid} />
          <stop offset="100%" stopColor={palette.outerGradEnd} />
        </linearGradient>
      </defs>

      {/* Subtle medal ribbons extending below shield */}
      <path d="M27 59L21 79L31 73L36 80L38 64" fill={palette.ribbonLeft} opacity="0.88" />
      <path d="M53 59L59 79L49 73L44 80L42 64" fill={palette.ribbonRight} opacity="0.88" />

      {/* Championship trophy above crest for #1 */}
      {isFirst && !muted ? (
        <g>
          {/* Left & right trophy handles */}
          <path
            d="M33.2 5.2C29.4 5.2 29.2 10.6 33.9 11.1"
            fill="none"
            stroke={palette.crownStroke}
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <path
            d="M46.8 5.2C50.6 5.2 50.8 10.6 46.1 11.1"
            fill="none"
            stroke={palette.crownStroke}
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          {/* Trophy cup bowl */}
          <path
            d="M32.8 3.8H47.2L45.4 10.8C44.8 13.1 42.6 14.5 40 14.5C37.4 14.5 35.2 13.1 34.6 10.8L32.8 3.8Z"
            fill={palette.crownFill}
            stroke={palette.crownStroke}
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          {/* Inner cup highlight */}
          <path
            d="M36 5.6H39.2L38.3 11.8C37.1 11.2 36.4 10.2 36.2 9L36 5.6Z"
            fill="#FEF08A"
            opacity="0.7"
          />
          {/* Trophy stem & pedestal */}
          <path
            d="M38.4 14.5H41.6V17.4H44.4V19.2H35.6V17.4H38.4V14.5Z"
            fill={palette.crownFill}
            stroke={palette.crownStroke}
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </g>
      ) : null}

      {/* Main hexagonal championship shield */}
      <path
        d="M40 15L64 23V43.5C64 56.8 53.6 66.2 40 71C26.4 66.2 16 56.8 16 43.5V23L40 15Z"
        fill={`url(#${gradId})`}
        stroke={palette.stroke}
        strokeWidth="2"
        strokeLinejoin="round"
      />

      {/* Crisp inner bezel */}
      <path
        d="M40 20.5L58.5 26.8V43C58.5 53.4 50.4 60.9 40 65C29.6 60.9 21.5 53.4 21.5 43V26.8L40 20.5Z"
        fill={palette.innerFill}
        stroke={palette.stroke}
        strokeOpacity="0.35"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />

      {/* Rank Label */}
      <text
        x="40"
        y="46.5"
        textAnchor="middle"
        dominantBaseline="central"
        fill={palette.text}
        fontWeight="800"
        fontSize={fontSize}
        fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
      >
        {label}
      </text>
    </svg>
  );
}
