"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Alert, Collapse, Empty, Progress, Spin, Table, Tooltip } from "antd";
import { HistoryOutlined, InfoCircleOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import {
  getMyCreditCycles,
  getMyCreditSummary,
  getStudentCreditCycles,
  getStudentCreditSummary,
} from "@/app/services/tutoringService";

export const formatIndianMinutes = (val) => {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num)) return "0 min";
  return `${num.toLocaleString("en-IN")} min`;
};

export const formatSignedIndianMinutes = (val) => {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num) || num === 0) return "0 min";
  const absFormatted = Math.abs(num).toLocaleString("en-IN");
  return num > 0 ? `+${absFormatted} min` : `-${absFormatted} min`;
};

export default function CreditUtilizationSection({
  mode = "me", // "admin" | "me"
  studentId = null,
  initialSummary = null,
  refreshTrigger = 0,
}) {
  const [summary, setSummary] = useState(initialSummary);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState(null);

  const [cyclesExpanded, setCyclesExpanded] = useState(false);
  const [cyclesData, setCyclesData] = useState([]);
  const [cyclesLoading, setCyclesLoading] = useState(false);
  const [cyclesError, setCyclesError] = useState(null);
  const [cyclesPagination, setCyclesPagination] = useState({
    current: 1,
    pageSize: 10,
    total: 0,
  });

  useEffect(() => {
    if (initialSummary) {
      setSummary(initialSummary);
    }
  }, [initialSummary]);

  const fetchSummary = useCallback(async () => {
    if (mode === "admin" && !studentId) return;
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      const res =
        mode === "admin"
          ? await getStudentCreditSummary(studentId, "CURRENT_CYCLE")
          : await getMyCreditSummary({
              period: "CURRENT_CYCLE",
              ...(studentId ? { student_id: studentId } : {}),
            });
      setSummary(res.data || null);
    } catch (err) {
      console.error("Failed to fetch credit summary:", err);
      setSummaryError(err?.response?.data?.detail || "Could not load credit summary.");
    } finally {
      setSummaryLoading(false);
    }
  }, [mode, studentId]);

  const fetchCycles = useCallback(
    async (page = 1, pageSize = cyclesPagination.pageSize || 10) => {
      if (mode === "admin" && !studentId) return;
      setCyclesLoading(true);
      setCyclesError(null);
      try {
        const res =
          mode === "admin"
            ? await getStudentCreditCycles(studentId, page, pageSize)
            : await getMyCreditCycles({
                page,
                page_size: pageSize,
                ...(studentId ? { student_id: studentId } : {}),
              });
        setCyclesData(res.data?.results || []);
        setCyclesPagination((prev) => ({
          ...prev,
          current: page,
          pageSize,
          total: res.data?.count ?? 0,
        }));
      } catch (err) {
        console.error("Failed to fetch previous credit cycles:", err);
        setCyclesError(err?.response?.data?.detail || "Could not load previous cycles.");
      } finally {
        setCyclesLoading(false);
      }
    },
    [mode, studentId, cyclesPagination.pageSize]
  );

  useEffect(() => {
    fetchSummary();
  }, [refreshTrigger, fetchSummary]);

  useEffect(() => {
    if (cyclesExpanded) {
      fetchCycles(1, cyclesPagination.pageSize);
    }
  }, [cyclesExpanded, refreshTrigger, studentId, fetchCycles, cyclesPagination.pageSize]);

  const s = summary || initialSummary || {};
  const totalVal = s.total ?? s.total_allocated ?? 0;
  const netUsedVal = s.net_used ?? s.consumed ?? s.total_consumed ?? 0;
  const remainingVal = s.remaining ?? s.remaining_balance ?? totalVal - netUsedVal;
  const openingVal = s.opening ?? 0;
  const addedVal = s.added ?? 0;
  const adjustmentsVal = s.adjustments ?? 0;
  const usedVal = s.used ?? 0;
  const refundedVal = s.refunded ?? 0;

  const usedPct = Number(s.used_pct ?? s.utilization_rate ?? 0);
  const remainingPct =
    s.remaining_pct !== undefined
      ? Number(s.remaining_pct)
      : totalVal > 0
      ? Math.max(0, Math.round((100 - usedPct) * 10) / 10)
      : 0;
  const barPercent = totalVal <= 0 || netUsedVal < 0 ? 0 : Math.min(100, Math.max(0, usedPct));

  const cycleColumns = [
    {
      title: "Cycle",
      dataIndex: "cycle_number",
      key: "cycle_number",
      width: 90,
      render: (num) => <span className="font-semibold text-gray-800">Cycle {num}</span>,
    },
    {
      title: "Period",
      key: "period_range",
      render: (_, r) => (
        <span className="text-xs font-medium text-gray-700 whitespace-nowrap">
          {r.start_at ? dayjs(r.start_at).format("DD MMM YYYY") : "—"} –{" "}
          {r.end_at ? dayjs(r.end_at).format("DD MMM YYYY") : "—"}
        </span>
      ),
    },
    {
      title: "Carry-over",
      dataIndex: "opening",
      key: "opening",
      align: "right",
      render: (v) => <span className="text-xs text-gray-700 whitespace-nowrap">{formatIndianMinutes(v)}</span>,
    },
    {
      title: "Added",
      dataIndex: "added",
      key: "added",
      align: "right",
      render: (v) => (
        <span className="text-xs font-semibold text-emerald-700 whitespace-nowrap">
          +{formatIndianMinutes(v)}
        </span>
      ),
    },
    {
      title: "Adjustments",
      dataIndex: "adjustments",
      key: "adjustments",
      align: "right",
      render: (v) => (
        <span
          className={`text-xs font-medium whitespace-nowrap ${
            v > 0 ? "text-emerald-700" : v < 0 ? "text-rose-600" : "text-gray-600"
          }`}
        >
          {formatSignedIndianMinutes(v)}
        </span>
      ),
    },
    {
      title: "Used",
      dataIndex: "used",
      key: "used",
      align: "right",
      render: (v) => <span className="text-xs text-gray-700 whitespace-nowrap">{formatIndianMinutes(v)}</span>,
    },
    {
      title: "Refunds",
      dataIndex: "refunded",
      key: "refunded",
      align: "right",
      render: (v) => (
        <span className="text-xs text-blue-700 whitespace-nowrap">
          {v > 0 ? `+${formatIndianMinutes(v)}` : "0 min"}
        </span>
      ),
    },
    {
      title: "Consumed",
      dataIndex: "net_used",
      key: "net_used",
      align: "right",
      render: (v) => (
        <span className="text-xs font-semibold text-gray-900 whitespace-nowrap">
          {formatIndianMinutes(v)}
        </span>
      ),
    },
    {
      title: "Closing Balance",
      dataIndex: "closing_balance",
      key: "closing_balance",
      align: "right",
      render: (v) => (
        <span className="text-xs font-bold text-gray-900 whitespace-nowrap">
          {formatIndianMinutes(v)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm space-y-4">
        <Spin spinning={summaryLoading}>
          <div className="space-y-3.5">
            {/* Header + Uniform 3 Metrics (Total -> Consumed -> Remaining) */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-sm sm:text-base font-semibold text-gray-800">
                  Credit Utilization
                </span>
                {s.period_label && (
                  <span className="text-xs font-medium text-gray-500">
                    ({s.period_label})
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 text-xs sm:text-sm">
                <span className="inline-flex items-center gap-1 text-gray-700 bg-gray-50 border border-gray-200 px-2.5 py-1 rounded-lg whitespace-nowrap">
                  <span className="text-gray-500">Total:</span>
                  <strong className="text-gray-900 font-semibold">{formatIndianMinutes(totalVal)}</strong>
                  <Tooltip title="Total = Carry-over + Added + Adjustments">
                    <InfoCircleOutlined className="text-gray-400 text-xs cursor-help" />
                  </Tooltip>
                </span>

                <span className="inline-flex items-center gap-1 text-gray-700 bg-gray-50 border border-gray-200 px-2.5 py-1 rounded-lg whitespace-nowrap">
                  <span className="text-gray-500">Consumed:</span>
                  <strong className="text-gray-900 font-semibold">{formatIndianMinutes(netUsedVal)}</strong>
                  <Tooltip title="Consumed = Used - Refunds">
                    <InfoCircleOutlined className="text-gray-400 text-xs cursor-help" />
                  </Tooltip>
                </span>

                <span className="inline-flex items-center gap-1 text-gray-700 bg-gray-50 border border-gray-200 px-2.5 py-1 rounded-lg whitespace-nowrap">
                  <span className="text-gray-500">Remaining:</span>
                  <strong className="text-gray-900 font-semibold">{formatIndianMinutes(remainingVal)}</strong>
                  <Tooltip title="Remaining = Total - Consumed">
                    <InfoCircleOutlined className="text-gray-400 text-xs cursor-help" />
                  </Tooltip>
                </span>
              </div>
            </div>

            {summaryError && (
              <Alert
                type="error"
                showIcon
                message={summaryError}
                className="rounded-xl text-xs"
              />
            )}

            {/* Progress Bar & Consistent Percentages */}
            <div>
              <Progress
                percent={barPercent}
                strokeColor="#F59403"
                trailColor="#F1F5F9"
                showInfo={false}
                strokeWidth={12}
                className="m-0"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm font-medium text-gray-600 pt-1.5">
                <span>
                  {usedPct}% used
                  {netUsedVal < 0 && (
                    <span className="text-xs text-blue-600 ml-1.5 font-normal">
                      (Net consumed: {formatSignedIndianMinutes(netUsedVal)} due to refunds)
                    </span>
                  )}
                </span>
                <span>{remainingPct}% remaining</span>
              </div>
            </div>

            {/* Breakdown Row */}
            <div className="pt-3 border-t border-gray-100 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
              <div>
                <div className="text-gray-500 font-medium">Carry-over</div>
                <div className="text-gray-900 font-semibold mt-0.5 whitespace-nowrap">
                  {formatIndianMinutes(openingVal)}
                </div>
              </div>
              <div>
                <div className="text-gray-500 font-medium">Added</div>
                <div className="text-emerald-700 font-semibold mt-0.5 whitespace-nowrap">
                  +{formatIndianMinutes(addedVal)}
                </div>
              </div>
              <div>
                <div className="text-gray-500 font-medium">Adjustments</div>
                <div
                  className={`font-semibold mt-0.5 whitespace-nowrap ${
                    adjustmentsVal > 0
                      ? "text-emerald-700"
                      : adjustmentsVal < 0
                      ? "text-rose-600"
                      : "text-gray-900"
                  }`}
                >
                  {formatSignedIndianMinutes(adjustmentsVal)}
                </div>
              </div>
              <div>
                <div className="text-gray-500 font-medium">Refunds</div>
                <div className="text-blue-700 font-semibold mt-0.5 whitespace-nowrap">
                  {refundedVal > 0 ? `+${formatIndianMinutes(refundedVal)}` : "0 min"}
                </div>
              </div>
              <div>
                <div className="text-gray-500 font-medium">Used</div>
                <div className="text-gray-900 font-semibold mt-0.5 whitespace-nowrap">
                  {formatIndianMinutes(usedVal)}
                </div>
              </div>
            </div>
          </div>
        </Spin>
      </div>

      {/* Collapsible Previous Cycles Table */}
      <Collapse
        activeKey={cyclesExpanded ? ["previous-cycles"] : []}
        onChange={(keys) => setCyclesExpanded(keys.includes("previous-cycles"))}
        className="bg-white rounded-2xl border border-gray-100 shadow-sm [&_.ant-collapse-item]:!border-none"
        items={[
          {
            key: "previous-cycles",
            label: (
              <div className="flex items-center gap-2 font-semibold text-gray-800 text-sm">
                <HistoryOutlined className="text-[#F59403]" />
                <span>
                  Previous cycles
                  {typeof s.previous_cycles_count === "number"
                    ? ` (${s.previous_cycles_count})`
                    : ""}
                </span>
              </div>
            ),
            children: cyclesError ? (
              <Alert type="error" showIcon message={cyclesError} className="rounded-xl text-xs" />
            ) : (
              <Table
                columns={cycleColumns}
                dataSource={cyclesData}
                rowKey="cycle_number"
                loading={cyclesLoading}
                size="small"
                scroll={{ x: "max-content" }}
                pagination={
                  cyclesPagination.total > cyclesPagination.pageSize
                    ? {
                        current: cyclesPagination.current,
                        pageSize: cyclesPagination.pageSize,
                        total: cyclesPagination.total,
                        showSizeChanger: false,
                        onChange: (p) => fetchCycles(p, cyclesPagination.pageSize),
                      }
                    : false
                }
                locale={{
                  emptyText: (
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="No previous credit cycles yet."
                    />
                  ),
                }}
              />
            ),
          },
        ]}
      />
    </div>
  );
}
