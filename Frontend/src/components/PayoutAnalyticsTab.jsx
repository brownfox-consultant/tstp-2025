"use client";

import React, { useMemo, useState } from "react";
import { Button, Empty, Segmented, Spin, Table, Tag, Tooltip } from "antd";
import { ReloadOutlined } from "@ant-design/icons";
import dayjs from "dayjs";

const formatINR = (val) =>
  Number(val || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

const STATUS_META = {
  PREVIEW: { label: "Upcoming", color: "blue" },
  READY: { label: "Ready to Pay", color: "orange" },
  PARTIALLY_PAID: { label: "Partially Paid", color: "cyan" },
  PAID: { label: "Paid", color: "purple" },
  APPROVED: { label: "Approved", color: "green" },
};

export default function PayoutAnalyticsTab({
  allPayouts = [],
  ledgerData = [],
  facultyRates = [],
  loading = false,
  onRefresh,
  isFaculty = false,
  search = "",
  reportType: controlledReportType,
  onReportTypeChange,
}) {
  const [localReportType, setLocalReportType] = useState("summary");
  const reportType = controlledReportType ?? localReportType;
  const setReportType = onReportTypeChange ?? setLocalReportType;

  const q = search.trim().toLowerCase();

  const summaryRows = useMemo(() => {
    const rows = allPayouts || [];
    if (!q) return rows;
    return rows.filter(
      (r) =>
        (r.faculty_name || "").toLowerCase().includes(q) ||
        (r.faculty_email || "").toLowerCase().includes(q) ||
        (r.month || "").toLowerCase().includes(q)
    );
  }, [allPayouts, q]);

  const deductionRows = useMemo(() => {
    return summaryRows.filter((r) => Number(r.deduction_minutes || 0) > 0);
  }, [summaryRows]);

  const transactionRows = useMemo(() => {
    const rows = ledgerData || [];
    if (!q) return rows;
    return rows.filter(
      (r) =>
        (r.faculty_name || "").toLowerCase().includes(q) ||
        (r.faculty_email || "").toLowerCase().includes(q) ||
        (r.payout_month || "").toLowerCase().includes(q) ||
        (r.payment_mode || "").toLowerCase().includes(q)
    );
  }, [ledgerData, q]);

  const rateRows = useMemo(() => {
    const rows = facultyRates || [];
    if (!q) return rows;
    return rows.filter(
      (r) =>
        (r.faculty_name || "").toLowerCase().includes(q) ||
        (r.faculty_email || "").toLowerCase().includes(q)
    );
  }, [facultyRates, q]);

  const totals = useMemo(() => {
    return summaryRows.reduce(
      (acc, r) => {
        const net = Number(r.amount || 0);
        const paid = Number(r.total_paid_amount || 0);
        const rem =
          r.remaining_amount !== null && r.remaining_amount !== undefined
            ? Number(r.remaining_amount)
            : Math.max(0, net - paid);
        acc.net += net;
        acc.paid += paid;
        acc.remaining += rem;
        acc.deductions += Number(r.deduction_minutes || 0);
        return acc;
      },
      { net: 0, paid: 0, remaining: 0, deductions: 0 }
    );
  }, [summaryRows]);

  const summaryColumns = [
    {
      title: "Month",
      dataIndex: "month",
      key: "month",
      render: (m) => <span className="font-semibold text-gray-900">{m}</span>,
    },
    {
      title: "Faculty",
      key: "faculty",
      render: (_, r) => (
        <div>
          <div className="font-semibold text-gray-900">{r.faculty_name || r.faculty_email}</div>
          {r.faculty_email && <div className="text-xs font-semibold text-gray-900">{r.faculty_email}</div>}
        </div>
      ),
    },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      render: (st) => {
        const meta = STATUS_META[st] || { label: st, color: "default" };
        return <Tag color={meta.color} className="m-0 font-semibold">{meta.label}</Tag>;
      },
    },
    {
      title: "Payable Mins",
      dataIndex: "payable_minutes",
      key: "payable_minutes",
      align: "right",
      render: (v) => <span className="tabular-nums font-semibold text-gray-900">{v || 0}m</span>,
    },
    {
      title: "Net Payable",
      dataIndex: "amount",
      key: "amount",
      align: "right",
      render: (v) => <span className="tabular-nums font-semibold text-gray-900">₹{formatINR(v)}</span>,
    },
    {
      title: "Paid",
      dataIndex: "total_paid_amount",
      key: "total_paid_amount",
      align: "right",
      render: (v) => <span className="tabular-nums font-semibold text-gray-900">₹{formatINR(v)}</span>,
    },
    {
      title: "Remaining",
      dataIndex: "remaining_amount",
      key: "remaining_amount",
      align: "right",
      render: (v) => <span className="tabular-nums font-semibold text-gray-900">₹{formatINR(v)}</span>,
    },
  ];

  const sessionColumns = [
    {
      title: "Month",
      dataIndex: "month",
      key: "month",
      render: (m) => <span className="font-semibold text-gray-900">{m}</span>,
    },
    {
      title: "Faculty",
      key: "faculty",
      render: (_, r) => (
        <div>
          <div className="font-semibold text-gray-900">{r.faculty_name || r.faculty_email}</div>
          {r.faculty_email && <div className="text-xs font-semibold text-gray-900">{r.faculty_email}</div>}
        </div>
      ),
    },
    {
      title: "Sessions",
      dataIndex: "session_count",
      key: "session_count",
      align: "right",
      render: (v) => <span className="tabular-nums font-semibold text-gray-900">{v || 0}</span>,
    },
    {
      title: "Total Mins",
      dataIndex: "total_minutes",
      key: "total_minutes",
      align: "right",
      render: (v) => <span className="tabular-nums font-semibold text-gray-900">{v || 0}m</span>,
    },
    {
      title: "Hourly Rate",
      dataIndex: "hourly_rate_snapshot",
      key: "hourly_rate_snapshot",
      align: "right",
      render: (v) => <span className="tabular-nums font-semibold text-gray-900">₹{formatINR(v)}</span>,
    },
    {
      title: "Net Payable",
      dataIndex: "amount",
      key: "amount",
      align: "right",
      render: (v) => <span className="tabular-nums font-semibold text-gray-900">₹{formatINR(v)}</span>,
    },
  ];

  const transactionColumns = [
    {
      title: "Date",
      dataIndex: "payment_date",
      key: "payment_date",
      render: (d, r) => (
        <span className="font-semibold text-gray-900">
          {d || (r.created_at ? dayjs(r.created_at).format("YYYY-MM-DD") : "-")}
        </span>
      ),
    },
    {
      title: "Faculty",
      key: "faculty",
      render: (_, r) => (
        <div>
          <div className="font-semibold text-gray-900">{r.faculty_name || r.faculty_email}</div>
          {r.faculty_email && <div className="text-xs font-semibold text-gray-900">{r.faculty_email}</div>}
        </div>
      ),
    },
    {
      title: "Month",
      dataIndex: "payout_month",
      key: "payout_month",
      render: (m) => <span className="font-semibold text-gray-900">{m || "-"}</span>,
    },
    {
      title: "Type",
      dataIndex: "transaction_type",
      key: "transaction_type",
      render: (t) => <span className="font-semibold text-gray-900">{t}</span>,
    },
    {
      title: "Mode",
      dataIndex: "payment_mode",
      key: "payment_mode",
      render: (m) => <span className="font-semibold text-gray-900">{m || "-"}</span>,
    },
    {
      title: "Amount",
      dataIndex: "amount",
      key: "amount",
      align: "right",
      render: (v, r) => (
        <span className="tabular-nums font-semibold text-gray-900">
          {r.entry_type === "CREDIT" ? "+" : "-"}₹{formatINR(v)}
        </span>
      ),
    },
  ];

  const deductionColumns = [
    {
      title: "Month",
      dataIndex: "month",
      key: "month",
      render: (m) => <span className="font-semibold text-gray-900">{m}</span>,
    },
    {
      title: "Faculty",
      key: "faculty",
      render: (_, r) => (
        <div>
          <div className="font-semibold text-gray-900">{r.faculty_name || r.faculty_email}</div>
          {r.faculty_email && <div className="text-xs font-semibold text-gray-900">{r.faculty_email}</div>}
        </div>
      ),
    },
    {
      title: "Total Mins",
      dataIndex: "total_minutes",
      key: "total_minutes",
      align: "right",
      render: (v) => <span className="tabular-nums font-semibold text-gray-900">{v || 0}m</span>,
    },
    {
      title: "Deducted Mins",
      dataIndex: "deduction_minutes",
      key: "deduction_minutes",
      align: "right",
      render: (v) => <span className="tabular-nums font-semibold text-gray-900">-{v || 0}m</span>,
    },
    {
      title: "Payable Mins",
      dataIndex: "payable_minutes",
      key: "payable_minutes",
      align: "right",
      render: (v) => <span className="tabular-nums font-semibold text-gray-900">{v || 0}m</span>,
    },
  ];

  const rateColumns = [
    {
      title: "Faculty",
      key: "faculty",
      render: (_, r) => (
        <div>
          <div className="font-semibold text-gray-900">{r.faculty_name || r.faculty_email}</div>
          {r.faculty_email && <div className="text-xs font-semibold text-gray-900">{r.faculty_email}</div>}
        </div>
      ),
    },
    {
      title: "Hourly Rate",
      dataIndex: "hourly_rate",
      key: "hourly_rate",
      align: "right",
      render: (v) => <span className="tabular-nums font-semibold text-gray-900">₹{formatINR(v)}</span>,
    },
    {
      title: "Last Updated",
      dataIndex: "updated_at",
      key: "updated_at",
      render: (d) => <span className="font-semibold text-gray-900">{d ? dayjs(d).format("DD MMM YYYY") : "-"}</span>,
    },
  ];

  return (
    <div className="space-y-4">
      {/* Top Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={reportType}
          onChange={(val) => setReportType(val)}
          options={[
            { label: "Monthly Summary", value: "summary" },
            { label: "Session Breakdown", value: "sessions" },
            { label: "Transactions", value: "transactions" },
            { label: "Refund Deductions", value: "deductions" },
            ...(!isFaculty ? [{ label: "Faculty Rates", value: "rates" }] : []),
          ]}
        />
        {onRefresh && (
          <Tooltip title="Refresh">
            <Button
              icon={<ReloadOutlined />}
              onClick={onRefresh}
              loading={loading}
              className="rounded-lg h-8 w-8 p-0 flex items-center justify-center shrink-0"
            />
          </Tooltip>
        )}
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-gray-200 rounded-xl px-4 py-3">
          <div className="text-xs font-medium text-gray-500">Net Payable</div>
          <div className="text-xl font-bold text-gray-900 mt-0.5 tabular-nums">
            ₹{formatINR(totals.net)}
          </div>
        </div>
        <div className="bg-white border border-gray-200 rounded-xl px-4 py-3">
          <div className="text-xs font-medium text-gray-500">Total Paid</div>
          <div className="text-xl font-bold text-emerald-700 mt-0.5 tabular-nums">
            ₹{formatINR(totals.paid)}
          </div>
        </div>
        <div className="bg-white border border-gray-200 rounded-xl px-4 py-3">
          <div className="text-xs font-medium text-gray-500">Remaining Balance</div>
          <div className="text-xl font-bold text-[#d97706] mt-0.5 tabular-nums">
            ₹{formatINR(totals.remaining)}
          </div>
        </div>
        <div className="bg-white border border-gray-200 rounded-xl px-4 py-3">
          <div className="text-xs font-medium text-gray-500">Refund Deductions</div>
          <div className="text-xl font-bold text-rose-600 mt-0.5 tabular-nums">
            {totals.deductions}m
          </div>
        </div>
      </div>

      {/* Report Table */}
      <div className="bg-white border border-gray-200 rounded-xl overflow-hidden [&_.ant-table-tbody>tr:last-child>td]:border-b-0">
        {loading && summaryRows.length === 0 ? (
          <div className="py-16 flex justify-center">
            <Spin size="large" />
          </div>
        ) : reportType === "summary" ? (
          <Table
            columns={summaryColumns}
            dataSource={summaryRows}
            rowKey="id"
            size="small"
            pagination={{ pageSize: 10, hideOnSinglePage: true }}
            locale={{ emptyText: <Empty description="No monthly summary data found." /> }}
          />
        ) : reportType === "sessions" ? (
          <Table
            columns={sessionColumns}
            dataSource={summaryRows}
            rowKey="id"
            size="small"
            pagination={{ pageSize: 10, hideOnSinglePage: true }}
            locale={{ emptyText: <Empty description="No session breakdown data found." /> }}
          />
        ) : reportType === "transactions" ? (
          <Table
            columns={transactionColumns}
            dataSource={transactionRows}
            rowKey="id"
            size="small"
            pagination={{ pageSize: 10, hideOnSinglePage: true }}
            locale={{ emptyText: <Empty description="No transactions found." /> }}
          />
        ) : reportType === "deductions" ? (
          <Table
            columns={deductionColumns}
            dataSource={deductionRows}
            rowKey="id"
            size="small"
            pagination={{ pageSize: 10, hideOnSinglePage: true }}
            locale={{ emptyText: <Empty description="No refund deductions found." /> }}
          />
        ) : (
          <Table
            columns={rateColumns}
            dataSource={rateRows}
            rowKey="id"
            size="small"
            pagination={{ pageSize: 10, hideOnSinglePage: true }}
            locale={{ emptyText: <Empty description="No faculty rates found." /> }}
          />
        )}
      </div>
    </div>
  );
}
