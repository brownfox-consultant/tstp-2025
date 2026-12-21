"use client";

import React from "react";
import { Alert, Button, Collapse, Skeleton } from "antd";
import { ReloadOutlined, StarFilled } from "@ant-design/icons";

const rankBadgeClass = (rank) => {
  if (rank === 1) return "bg-[#F59E0B] text-white";
  if (rank === 2) return "bg-[#0071BC] text-white";
  return "bg-[#C2410C] text-white";
};

/**
 * Shared month-wise collapsible Top 3 weekly leaderboard history table (Wednesday-Tuesday cycle).
 * Used identically by Admin Weekly History and Student/Parent Leaderboard Achievement History.
 */
export default function WeeklyHistoryAccordionTable({
  monthsData = null,
  loading = false,
  error = null,
  onRetry = null,
  activeMonthKeys = [],
  onChangeActiveMonthKeys = null,
  hideStudentName = false,
  emptyOverallMessage = "No weekly leaderboard history available for the last 6 months.",
  emptyMonthLabel = "No completed weeks",
  emptyMonthMessage = (monthLabel) =>
    `No qualifying Top 3 weekly scorers recorded in ${monthLabel}.`,
}) {
  if (loading) {
    return <Skeleton active paragraph={{ rows: 4 }} />;
  }

  if (error) {
    return (
      <Alert
        type="error"
        showIcon
        message={error}
        action={
          onRetry ? (
            <Button size="small" icon={<ReloadOutlined />} onClick={onRetry}>
              Retry
            </Button>
          ) : null
        }
      />
    );
  }

  if (!monthsData || monthsData.length === 0) {
    return (
      <div className="text-xs text-gray-700 text-center py-4">
        {emptyOverallMessage}
      </div>
    );
  }

  return (
    <Collapse
      activeKey={activeMonthKeys}
      onChange={(keys) => {
        if (onChangeActiveMonthKeys) {
          onChangeActiveMonthKeys(Array.isArray(keys) ? keys : [keys]);
        }
      }}
      className="bg-white border-gray-200"
      items={monthsData.map((month) => {
        const rows = month.rows || [];
        const distinctWeeks = new Set(rows.map((r) => r.week_start)).size;
        return {
          key: month.month_key,
          label: (
            <div className="flex items-center justify-between gap-2 pr-2">
              <span className="text-sm font-bold text-gray-900">
                {month.month_label}
              </span>
              <span className="text-xs font-medium text-gray-700">
                {distinctWeeks > 0
                  ? `${distinctWeeks} ${distinctWeeks === 1 ? "week" : "weeks"}`
                  : emptyMonthLabel}
              </span>
            </div>
          ),
          children:
            rows.length === 0 ? (
              <div className="text-xs text-gray-700 py-2">
                {emptyMonthMessage(month.month_label)}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-200 text-gray-900">
                      <th className="py-2 px-3 text-left font-semibold">Week</th>
                      <th className="py-2 px-3 text-left font-semibold w-20">Rank</th>
                      {!hideStudentName ? (
                        <th className="py-2 px-3 text-left font-semibold">Student Name</th>
                      ) : null}
                      <th className="py-2 px-3 text-center font-semibold w-24">Tests</th>
                      <th className="py-2 px-3 text-right font-semibold">Stars Earned</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, idx) => {
                      const prevRow = idx > 0 ? rows[idx - 1] : null;
                      const isNewWeek = prevRow && prevRow.week_start !== row.week_start;
                      return (
                        <tr
                          key={row.row_key}
                          className={`${
                            isNewWeek
                              ? "border-t-2 border-gray-200"
                              : idx > 0
                              ? "border-t border-gray-100"
                              : ""
                          } hover:bg-amber-50/35`}
                        >
                          <td className="py-2 px-3 text-gray-800 font-medium whitespace-nowrap">
                            {row.week_label}
                          </td>
                          <td className="py-2 px-3">
                            <span
                              className={`w-6 h-6 rounded-full text-[11px] font-bold inline-flex items-center justify-center ${rankBadgeClass(
                                row.rank
                              )}`}
                            >
                              {row.rank}
                            </span>
                          </td>
                          {!hideStudentName ? (
                            <td className="py-2 px-3 text-gray-900 font-semibold">
                              {row.student_name}
                            </td>
                          ) : null}
                          <td className="py-2 px-3 text-center text-gray-800 font-semibold tabular-nums whitespace-nowrap">
                            {(row.tests_count ?? 0).toLocaleString()}
                          </td>
                          <td className="py-2 px-3 text-right font-bold text-gray-900 tabular-nums whitespace-nowrap">
                            <span className="inline-flex items-center gap-1">
                              <StarFilled
                                style={{ color: "#F59E0B", fontSize: 12 }}
                                aria-hidden="true"
                              />
                              +{(row.stars_earned || 0).toLocaleString()}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ),
        };
      })}
    />
  );
}
