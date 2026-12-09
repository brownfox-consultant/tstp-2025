"use client";

import React, { useMemo } from "react";
import { Empty, Spin, Table, Tag } from "antd";
import dayjs from "dayjs";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";

const formatINR = (val) =>
  Number(val || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

const formatMonthShort = (ym) => {
  const d = dayjs(`${ym}-01`);
  return d.isValid() ? d.format("MMM YY") : ym;
};

const formatMonthFull = (ym) => {
  const d = dayjs(`${ym}-01`);
  return d.isValid() ? d.format("MMM YYYY") : ym;
};

const STATUS_META = {
  PREVIEW: { label: "Upcoming", color: "blue" },
  READY: { label: "Ready to Pay", color: "orange" },
  PARTIALLY_PAID: { label: "Partially Paid", color: "cyan" },
  PAID: { label: "Paid", color: "purple" },
  APPROVED: { label: "Approved", color: "green" },
};

function SessionsTooltip({ active, payload }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  return (
    <div className="bg-white border border-gray-200 rounded-lg shadow-md px-3 py-2 text-xs">
      <div className="font-semibold text-gray-800 mb-1">{formatMonthFull(row.month)}</div>
      <div className="flex items-center justify-between gap-4 text-gray-600">
        <span className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-[#f59403]" />
          Sessions
        </span>
        <span className="font-semibold text-gray-900 tabular-nums">{row.sessions}</span>
      </div>
      <div className="flex items-center justify-between gap-4 text-gray-600 mt-0.5">
        <span>Payable Duration</span>
        <span className="font-semibold text-gray-900 tabular-nums">{row.payableMinutes}m</span>
      </div>
    </div>
  );
}

function PayoutsTooltip({ active, payload }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  return (
    <div className="bg-white border border-gray-200 rounded-lg shadow-md px-3 py-2 text-xs min-w-[170px]">
      <div className="font-semibold text-gray-800 mb-1.5">{formatMonthFull(row.month)}</div>
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-4 text-gray-600">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#0f766e]" />
            Approved
          </span>
          <span className="font-semibold text-gray-900 tabular-nums">₹{formatINR(row.approved)}</span>
        </div>
        <div className="flex items-center justify-between gap-4 text-gray-600">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#3b82f6]" />
            Paid
          </span>
          <span className="font-semibold text-gray-900 tabular-nums">₹{formatINR(row.paid)}</span>
        </div>
        <div className="flex items-center justify-between gap-4 text-gray-600">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#f59403]" />
            Pending
          </span>
          <span className="font-semibold text-gray-900 tabular-nums">₹{formatINR(row.pending)}</span>
        </div>
        <div className="flex items-center justify-between gap-4 text-gray-600">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#cbd5e1]" />
            Upcoming
          </span>
          <span className="font-semibold text-gray-900 tabular-nums">₹{formatINR(row.upcoming)}</span>
        </div>
      </div>
    </div>
  );
}

export default function PayoutOverviewTab({
  allPayouts = [],
  loading = false,
  onInspectPayout,
  selectedFacultyId = "ALL",
  monthLimit = 6,
}) {
  const filteredRecords = useMemo(() => {
    if (selectedFacultyId === "ALL") return allPayouts || [];
    return (allPayouts || []).filter((p) => String(p.faculty) === String(selectedFacultyId));
  }, [allPayouts, selectedFacultyId]);

  // Aggregate records by month (YYYY-MM)
  const monthlyRowsDesc = useMemo(() => {
    const byMonth = new Map();
    filteredRecords.forEach((p) => {
      const m = p.month;
      if (!m) return;
      if (!byMonth.has(m)) {
        byMonth.set(m, {
          key: m,
          month: m,
          sessions: 0,
          totalMinutes: 0,
          deductionMinutes: 0,
          payableMinutes: 0,
          netPayable: 0,
          paidAmount: 0,
          remainingAmount: 0,
          approved: 0,
          paid: 0,
          pending: 0,
          upcoming: 0,
          statuses: new Set(),
          singleRecord: null,
        });
      }
      const bucket = byMonth.get(m);
      const net = Number(p.amount || 0);
      const paid = Number(p.total_paid_amount || 0);
      const rem =
        p.remaining_amount !== null && p.remaining_amount !== undefined
          ? Number(p.remaining_amount)
          : Math.max(0, net - paid);

      bucket.sessions += Number(p.session_count || 0);
      bucket.totalMinutes += Number(p.total_minutes || 0);
      bucket.deductionMinutes += Number(p.deduction_minutes || 0);
      bucket.payableMinutes += Number(p.payable_minutes || 0);
      bucket.netPayable += net;
      bucket.paidAmount += paid;
      bucket.remainingAmount += rem;
      bucket.statuses.add(p.status);
      bucket.singleRecord = p;

      if (p.status === "APPROVED") {
        bucket.approved += net;
      } else if (p.status === "PAID") {
        bucket.paid += net;
      } else if (p.status === "READY" || p.status === "PARTIALLY_PAID") {
        bucket.pending += rem;
        if (paid > 0) bucket.paid += paid;
      } else if (p.status === "PREVIEW") {
        bucket.upcoming += net;
      }
    });

    const sortedDesc = Array.from(byMonth.values()).sort((a, b) =>
      b.month.localeCompare(a.month)
    );
    if (monthLimit === "THIS_YEAR") {
      const currentYearPrefix = `${dayjs().year()}-`;
      return sortedDesc.filter((r) => r.month.startsWith(currentYearPrefix));
    }
    return sortedDesc.slice(0, Number(monthLimit) || 6);
  }, [filteredRecords, monthLimit]);

  const chartDataAsc = useMemo(() => {
    return [...monthlyRowsDesc]
      .sort((a, b) => a.month.localeCompare(b.month))
      .map((r) => ({
        ...r,
        label: formatMonthShort(r.month),
      }));
  }, [monthlyRowsDesc]);

  const summary = useMemo(() => {
    return monthlyRowsDesc.reduce(
      (acc, r) => {
        acc.sessions += r.sessions;
        acc.totalMinutes += r.totalMinutes;
        acc.deductionMinutes += r.deductionMinutes;
        acc.payableMinutes += r.payableMinutes;
        acc.netPayable += r.netPayable;
        acc.paidAmount += r.paidAmount;
        acc.remainingAmount += r.remainingAmount;
        return acc;
      },
      {
        sessions: 0,
        totalMinutes: 0,
        deductionMinutes: 0,
        payableMinutes: 0,
        netPayable: 0,
        paidAmount: 0,
        remainingAmount: 0,
      }
    );
  }, [monthlyRowsDesc]);

  const sessionTableColumns = [
    {
      title: "Month",
      dataIndex: "month",
      key: "month",
      render: (m) => <span className="font-medium text-gray-800">{formatMonthFull(m)}</span>,
    },
    {
      title: "Sessions",
      dataIndex: "sessions",
      key: "sessions",
      align: "right",
      render: (v) => <span className="tabular-nums text-gray-800">{v}</span>,
    },
    {
      title: "Total Mins",
      dataIndex: "totalMinutes",
      key: "totalMinutes",
      align: "right",
      render: (v) => (
        <span className="tabular-nums text-gray-600">{v > 0 ? `${v}m` : "-"}</span>
      ),
    },
    {
      title: "Deductions",
      dataIndex: "deductionMinutes",
      key: "deductionMinutes",
      align: "right",
      render: (v) => (
        <span className={`tabular-nums ${v > 0 ? "text-rose-600 font-medium" : "text-gray-400"}`}>
          {v > 0 ? `-${v}m` : "-"}
        </span>
      ),
    },
    {
      title: "Payable Mins",
      dataIndex: "payableMinutes",
      key: "payableMinutes",
      align: "right",
      render: (v) => (
        <span className="tabular-nums font-semibold text-gray-900">{v > 0 ? `${v}m` : "-"}</span>
      ),
    },
  ];

  const payoutTableColumns = [
    {
      title: "Month",
      dataIndex: "month",
      key: "month",
      render: (m) => <span className="font-medium text-gray-800">{formatMonthFull(m)}</span>,
    },
    {
      title: "Net Payable",
      dataIndex: "netPayable",
      key: "netPayable",
      align: "right",
      render: (v) => <span className="tabular-nums text-gray-900 font-medium">₹{formatINR(v)}</span>,
    },
    {
      title: "Paid",
      dataIndex: "paidAmount",
      key: "paidAmount",
      align: "right",
      render: (v) => <span className="tabular-nums text-emerald-700">₹{formatINR(v)}</span>,
    },
    {
      title: "Remaining",
      dataIndex: "remainingAmount",
      key: "remainingAmount",
      align: "right",
      render: (v) => (
        <span className={`tabular-nums font-semibold ${v > 0 ? "text-[#d97706]" : "text-gray-500"}`}>
          ₹{formatINR(v)}
        </span>
      ),
    },
    ...(selectedFacultyId !== "ALL"
      ? [
          {
            title: "Status",
            key: "status",
            align: "right",
            render: (_, row) => {
              const st = row.singleRecord?.status;
              const meta = STATUS_META[st] || { label: st || "-", color: "default" };
              return (
                <Tag color={meta.color} className="m-0 text-[11px] font-medium">
                  {meta.label}
                </Tag>
              );
            },
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-4">
      {loading && (!allPayouts || allPayouts.length === 0) ? (
        <div className="py-16 flex justify-center">
          <Spin size="large" />
        </div>
      ) : monthlyRowsDesc.length === 0 ? (
        <div className="py-14 bg-white border border-gray-200 rounded-xl">
          <Empty description="No payout overview data found." />
        </div>
      ) : (
        <>
          {/* KPI Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-gray-200 rounded-xl px-4 py-3.5">
              <div className="text-xs font-semibold text-gray-900">Sessions</div>
              <div className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">
                {summary.sessions}
              </div>
            </div>

            <div className="bg-white border border-gray-200 rounded-xl px-4 py-3.5">
              <div className="text-xs font-semibold text-gray-900">Payable Duration</div>
              <div className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">
                {summary.payableMinutes}m
              </div>
              {summary.deductionMinutes > 0 && (
                <div className="text-[11px] font-semibold text-rose-600 mt-0.5 tabular-nums">
                  {summary.deductionMinutes}m deducted
                </div>
              )}
            </div>

            <div className="bg-white border border-gray-200 rounded-xl px-4 py-3.5">
              <div className="text-xs font-semibold text-gray-900">Net Payable</div>
              <div className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">
                ₹{formatINR(summary.netPayable)}
              </div>
            </div>

            <div className="bg-white border border-gray-200 rounded-xl px-4 py-3.5">
              <div className="text-xs font-semibold text-gray-900">Remaining Balance</div>
              <div className="text-2xl font-bold text-[#d97706] mt-1 tabular-nums">
                ₹{formatINR(summary.remainingAmount)}
              </div>
              <div className="text-[11px] font-semibold text-gray-900 mt-0.5 tabular-nums">
                Paid: ₹{formatINR(summary.paidAmount)}
              </div>
            </div>
          </div>

          {/* Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Left Chart: Sessions */}
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <div className="flex items-center justify-between mb-3">
                <span className="text-sm font-semibold text-gray-900">Sessions</span>
                <span className="flex items-center gap-1.5 text-xs font-semibold text-gray-900">
                  <span className="w-2 h-2 rounded-full bg-[#f59403]" />
                  Completed Sessions
                </span>
              </div>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartDataAsc} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: "#111827", fontWeight: 600 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: "#111827", fontWeight: 600 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <RechartsTooltip content={<SessionsTooltip />} cursor={{ fill: "#f8fafc" }} />
                    <Bar
                      dataKey="sessions"
                      fill="#f59403"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={44}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Right Chart: Payouts (INR) */}
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <span className="text-sm font-semibold text-gray-900">Payouts (INR)</span>
                <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-gray-900">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[#0f766e]" />
                    Approved
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[#3b82f6]" />
                    Paid
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[#f59403]" />
                    Pending
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[#cbd5e1]" />
                    Upcoming
                  </span>
                </div>
              </div>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartDataAsc} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: "#111827", fontWeight: 600 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: "#111827", fontWeight: 600 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <RechartsTooltip content={<PayoutsTooltip />} cursor={{ fill: "#f8fafc" }} />
                    <Bar dataKey="approved" stackId="a" fill="#0f766e" maxBarSize={44} />
                    <Bar dataKey="paid" stackId="a" fill="#3b82f6" maxBarSize={44} />
                    <Bar dataKey="pending" stackId="a" fill="#f59403" maxBarSize={44} />
                    <Bar
                      dataKey="upcoming"
                      stackId="a"
                      fill="#cbd5e1"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={44}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Monthly Breakdown Tables Row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-gray-200 rounded-xl overflow-hidden [&_.ant-table-tbody>tr:last-child>td]:border-b-0">
              <Table
                columns={sessionTableColumns}
                dataSource={monthlyRowsDesc}
                rowKey="key"
                pagination={false}
                size="small"
                onRow={(record) => ({
                  onClick: () => {
                    if (selectedFacultyId !== "ALL" && record.singleRecord && onInspectPayout) {
                      onInspectPayout(record.singleRecord);
                    }
                  },
                  className:
                    selectedFacultyId !== "ALL" && record.singleRecord && onInspectPayout
                      ? "cursor-pointer hover:bg-amber-50/40"
                      : "",
                })}
              />
            </div>

            <div className="bg-white border border-gray-200 rounded-xl overflow-hidden [&_.ant-table-tbody>tr:last-child>td]:border-b-0">
              <Table
                columns={payoutTableColumns}
                dataSource={monthlyRowsDesc}
                rowKey="key"
                pagination={false}
                size="small"
                onRow={(record) => ({
                  onClick: () => {
                    if (selectedFacultyId !== "ALL" && record.singleRecord && onInspectPayout) {
                      onInspectPayout(record.singleRecord);
                    }
                  },
                  className:
                    selectedFacultyId !== "ALL" && record.singleRecord && onInspectPayout
                      ? "cursor-pointer hover:bg-amber-50/40"
                      : "",
                })}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
