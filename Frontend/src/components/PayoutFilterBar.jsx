"use client";

import React, { useMemo } from "react";
import { Button, DatePicker, Input, Select } from "antd";
import {
  DownloadOutlined,
  ReloadOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";

const { RangePicker } = DatePicker;

const ALL_STATUS_OPTIONS = [
  { label: "All Statuses", value: "ALL" },
  { label: "Upcoming", value: "PREVIEW" },
  { label: "Ready to Pay", value: "READY" },
  { label: "Partially Paid", value: "PARTIALLY_PAID" },
  { label: "Paid", value: "PAID" },
  { label: "Approved", value: "APPROVED" },
];

const LEDGER_TYPE_OPTIONS = [
  { label: "All Types", value: "ALL" },
  { label: "Session Earnings (+)", value: "EARNING" },
  { label: "Midway Payments (−)", value: "MIDWAY_PAYMENT" },
  { label: "Final Payouts (−)", value: "FINAL_PAYOUT" },
  { label: "Audit Adjustments (±)", value: "ADJUSTMENT" },
];

/**
 * Unified compact Search & Controls bar rendered above the main Faculty Payouts Card.
 * Maintains identical control order across Admin and Faculty portals:
 * Search -> Dropdown / Date Controls -> Export (Admin Analytics only) -> Reset
 */
export default function PayoutFilterBar({
  activeTab = "overview",
  role = "ADMIN",
  // Faculty options list: [{ value, label }]
  facultyOptions = [],
  // Overview
  overviewFacultyId = "ALL",
  onOverviewFacultyChange,
  overviewMonthLimit = 6,
  onOverviewMonthLimitChange,
  // Payable
  payableSearch = "",
  onPayableSearchChange,
  // Paid
  paidSearch = "",
  onPaidSearchChange,
  // All Payouts
  allSearch = "",
  onAllSearchChange,
  allStatusFilter = "ALL",
  onAllStatusChange,
  // Transaction History (Ledger)
  ledgerSearch = "",
  onLedgerSearchChange,
  ledgerFacultyFilter = "ALL",
  onLedgerFacultyChange,
  ledgerTypeFilter = "ALL",
  onLedgerTypeChange,
  ledgerDateRange = null,
  onLedgerDateRangeChange,
  // Faculty Rates (Admin)
  ratesSearch = "",
  onRatesSearchChange,
  // Analytics
  analyticsSearch = "",
  onAnalyticsSearchChange,
  onExport,
  exporting = false,
  // Reset
  onReset,
}) {
  const isAdmin = role === "ADMIN";
  const selectCls = "!h-8 [&_.ant-select-selector]:!h-8";
  const pickerCls = "!h-8 rounded-lg";

  const periodOptions = useMemo(
    () => [
      { label: "Last 6 Months", value: 6 },
      { label: "Last 12 Months", value: 12 },
      { label: `This Year (${dayjs().year()})`, value: "THIS_YEAR" },
    ],
    []
  );

  const normalizedFacultyOptions = useMemo(() => {
    const base = (facultyOptions || []).filter((f) => f && f.value !== "ALL");
    return [{ label: "All Faculties", value: "ALL" }, ...base];
  }, [facultyOptions]);

  const showSearch = activeTab !== "overview";

  const currentSearchValue = useMemo(() => {
    if (activeTab === "payable") return payableSearch;
    if (activeTab === "paid") return paidSearch;
    if (activeTab === "all") return allSearch;
    if (activeTab === "ledger") return ledgerSearch;
    if (activeTab === "rates") return ratesSearch;
    if (activeTab === "analytics") return analyticsSearch;
    return "";
  }, [
    activeTab,
    payableSearch,
    paidSearch,
    allSearch,
    ledgerSearch,
    ratesSearch,
    analyticsSearch,
  ]);

  const handleSearchInputChange = (e) => {
    const val = e.target.value;
    if (activeTab === "payable") onPayableSearchChange?.(val);
    else if (activeTab === "paid") onPaidSearchChange?.(val);
    else if (activeTab === "all") onAllSearchChange?.(val);
    else if (activeTab === "ledger") onLedgerSearchChange?.(val);
    else if (activeTab === "rates") onRatesSearchChange?.(val);
    else if (activeTab === "analytics") onAnalyticsSearchChange?.(val);
  };

  const searchPlaceholder = useMemo(() => {
    if (activeTab === "payable") {
      return isAdmin
        ? "Search payable faculty, email..."
        : "Search month, status...";
    }
    if (activeTab === "paid") {
      return isAdmin
        ? "Search paid faculty, email, month..."
        : "Search paid month...";
    }
    if (activeTab === "all") {
      return isAdmin
        ? "Search faculty, email, month, amount..."
        : "Search month, status...";
    }
    if (activeTab === "ledger") {
      return isAdmin
        ? "Search faculty, reference, notes..."
        : "Search notes, mode, reference...";
    }
    if (activeTab === "rates") {
      return "Search faculty name or email...";
    }
    if (activeTab === "analytics") {
      return isAdmin ? "Search faculty, month..." : "Search month...";
    }
    return "Search...";
  }, [activeTab, isAdmin]);

  const hasActiveControls = useMemo(() => {
    if (activeTab === "overview") {
      return (isAdmin && overviewFacultyId !== "ALL") || overviewMonthLimit !== 6;
    }
    if (activeTab === "payable") {
      return Boolean(payableSearch && payableSearch.trim());
    }
    if (activeTab === "paid") {
      return Boolean(paidSearch && paidSearch.trim());
    }
    if (activeTab === "all") {
      return Boolean(allSearch && allSearch.trim()) || allStatusFilter !== "ALL";
    }
    if (activeTab === "ledger") {
      return Boolean(
        (ledgerSearch && ledgerSearch.trim()) ||
          (isAdmin && ledgerFacultyFilter !== "ALL") ||
          ledgerTypeFilter !== "ALL" ||
          (ledgerDateRange && ledgerDateRange.length === 2)
      );
    }
    if (activeTab === "rates") {
      return Boolean(ratesSearch && ratesSearch.trim());
    }
    if (activeTab === "analytics") {
      return Boolean(analyticsSearch && analyticsSearch.trim());
    }
    return false;
  }, [
    activeTab,
    isAdmin,
    overviewFacultyId,
    overviewMonthLimit,
    payableSearch,
    paidSearch,
    allSearch,
    allStatusFilter,
    ledgerSearch,
    ledgerFacultyFilter,
    ledgerTypeFilter,
    ledgerDateRange,
    ratesSearch,
    analyticsSearch,
  ]);

  return (
    <div className="bg-white rounded-xl border border-gray-200 px-3.5 py-2.5 shadow-2xs space-y-1.5">
      <div className="text-xs font-semibold text-gray-600">
        Search &amp; Controls
      </div>

      {/* Consistent Order: Search -> Dropdown / Date Controls -> Export -> Reset */}
      <div className="flex flex-wrap lg:flex-nowrap items-center gap-2">
        {/* 1. Search */}
        {showSearch && (
          <Input
            size="middle"
            placeholder={searchPlaceholder}
            prefix={<SearchOutlined className="text-gray-400 text-xs" />}
            value={currentSearchValue}
            onChange={handleSearchInputChange}
            allowClear
            className="!w-full sm:!w-52 shrink-0 rounded-lg !h-8"
          />
        )}

        {/* 2a. Overview Controls: Faculty (Admin) -> Period */}
        {activeTab === "overview" && (
          <>
            {isAdmin && (
              <Select
                size="middle"
                showSearch
                value={overviewFacultyId}
                onChange={onOverviewFacultyChange}
                options={normalizedFacultyOptions}
                filterOption={(input, option) =>
                  (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                }
                className={`w-56 ${selectCls}`}
                placeholder="Select Faculty"
              />
            )}
            <Select
              size="middle"
              value={overviewMonthLimit}
              onChange={onOverviewMonthLimitChange}
              options={periodOptions}
              className={`w-44 ${selectCls}`}
              placeholder="Period"
            />
          </>
        )}

        {/* 2b. All Payouts Controls: Status */}
        {activeTab === "all" && (
          <Select
            size="middle"
            value={allStatusFilter}
            onChange={onAllStatusChange}
            options={ALL_STATUS_OPTIONS}
            className={`w-40 ${selectCls}`}
            placeholder="Status"
          />
        )}

        {/* 2c. Transaction History Controls: Faculty (Admin) -> Type -> Date Range */}
        {activeTab === "ledger" && (
          <>
            {isAdmin && (
              <Select
                size="middle"
                showSearch
                value={ledgerFacultyFilter}
                onChange={onLedgerFacultyChange}
                options={normalizedFacultyOptions}
                filterOption={(input, option) =>
                  (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                }
                className={`w-44 shrink-0 ${selectCls}`}
                placeholder="All Faculties"
              />
            )}
            <Select
              size="middle"
              value={ledgerTypeFilter}
              onChange={onLedgerTypeChange}
              options={LEDGER_TYPE_OPTIONS}
              className={`w-44 shrink-0 ${selectCls}`}
              placeholder="All Types"
            />
            <RangePicker
              size="middle"
              value={ledgerDateRange}
              onChange={onLedgerDateRangeChange}
              format="YYYY-MM-DD"
              className={`!w-full sm:!w-56 shrink-0 ${pickerCls}`}
            />
          </>
        )}

        {/* 3. Export (Admin Analytics only) */}
        {activeTab === "analytics" && isAdmin && onExport && (
          <Button
            size="middle"
            icon={<DownloadOutlined />}
            onClick={onExport}
            loading={exporting}
            className="!h-8 px-3 rounded-lg bg-[#f59403] hover:bg-[#e08500] text-white border-none shrink-0 inline-flex items-center"
          >
            Export
          </Button>
        )}

        {/* 4. Common Reset */}
        <Button
          size="middle"
          icon={<ReloadOutlined />}
          onClick={onReset}
          disabled={!hasActiveControls}
          className="!h-8 px-3 rounded-lg shrink-0 inline-flex items-center"
        >
          Reset
        </Button>
      </div>
    </div>
  );
}
