"use client";

import { useCallback, useEffect, useState } from "react";
import { message } from "antd";
import dayjs from "dayjs";
import { exportAdminPayoutReport } from "@/app/services/payoutService";

/**
 * Shared state controller for search, dropdown/date filters, export, and reset
 * across Admin and Faculty Payouts portals.
 */
export default function usePayoutModuleControls({
  role = "ADMIN",
  defaultTab = "overview",
} = {}) {
  const [activeTab, setActiveTab] = useState(defaultTab);

  // Overview
  const [overviewFacultyId, setOverviewFacultyId] = useState("ALL");
  const [overviewMonthLimit, setOverviewMonthLimit] = useState(6);

  // Payable
  const [payableSearch, setPayableSearch] = useState("");
  const [debouncedPayableSearch, setDebouncedPayableSearch] = useState("");

  // Paid
  const [paidSearch, setPaidSearch] = useState("");
  const [debouncedPaidSearch, setDebouncedPaidSearch] = useState("");

  // All Payouts
  const [allSearch, setAllSearch] = useState("");
  const [debouncedAllSearch, setDebouncedAllSearch] = useState("");
  const [allStatusFilter, setAllStatusFilter] = useState("ALL");

  // Transaction History (Ledger)
  const [ledgerSearch, setLedgerSearch] = useState("");
  const [debouncedLedgerSearch, setDebouncedLedgerSearch] = useState("");
  const [ledgerFacultyFilter, setLedgerFacultyFilter] = useState("ALL");
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState("ALL");
  const [ledgerDateRange, setLedgerDateRange] = useState(null);

  // Faculty Rates (Admin)
  const [ratesSearch, setRatesSearch] = useState("");
  const [debouncedRatesSearch, setDebouncedRatesSearch] = useState("");

  // Analytics
  const [analyticsSearch, setAnalyticsSearch] = useState("");
  const [analyticsReportType, setAnalyticsReportType] = useState("summary");
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedPayableSearch(payableSearch), 300);
    return () => clearTimeout(t);
  }, [payableSearch]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedPaidSearch(paidSearch), 300);
    return () => clearTimeout(t);
  }, [paidSearch]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedAllSearch(allSearch), 300);
    return () => clearTimeout(t);
  }, [allSearch]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedLedgerSearch(ledgerSearch), 300);
    return () => clearTimeout(t);
  }, [ledgerSearch]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedRatesSearch(ratesSearch), 300);
    return () => clearTimeout(t);
  }, [ratesSearch]);

  const handleExportAnalytics = useCallback(async () => {
    if (role !== "ADMIN") return;
    setExporting(true);
    try {
      const res = await exportAdminPayoutReport({ report_type: analyticsReportType });
      const blob = new Blob([res.data], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `faculty_payout_${analyticsReportType}_${dayjs().format("YYYY-MM-DD")}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      message.success("Excel report exported.");
    } catch (err) {
      console.error("Failed to export payout report:", err);
      message.error("Failed to export Excel report.");
    } finally {
      setExporting(false);
    }
  }, [role, analyticsReportType]);

  const handleReset = useCallback(() => {
    if (activeTab === "overview") {
      setOverviewFacultyId("ALL");
      setOverviewMonthLimit(6);
    } else if (activeTab === "payable") {
      setPayableSearch("");
      setDebouncedPayableSearch("");
    } else if (activeTab === "paid") {
      setPaidSearch("");
      setDebouncedPaidSearch("");
    } else if (activeTab === "all") {
      setAllSearch("");
      setDebouncedAllSearch("");
      setAllStatusFilter("ALL");
    } else if (activeTab === "ledger") {
      setLedgerSearch("");
      setDebouncedLedgerSearch("");
      setLedgerFacultyFilter("ALL");
      setLedgerTypeFilter("ALL");
      setLedgerDateRange(null);
    } else if (activeTab === "rates") {
      setRatesSearch("");
      setDebouncedRatesSearch("");
    } else if (activeTab === "analytics") {
      setAnalyticsSearch("");
    }
  }, [activeTab]);

  return {
    activeTab,
    setActiveTab,
    // Overview
    overviewFacultyId,
    setOverviewFacultyId,
    overviewMonthLimit,
    setOverviewMonthLimit,
    // Payable
    payableSearch,
    setPayableSearch,
    debouncedPayableSearch,
    // Paid
    paidSearch,
    setPaidSearch,
    debouncedPaidSearch,
    // All
    allSearch,
    setAllSearch,
    debouncedAllSearch,
    allStatusFilter,
    setAllStatusFilter,
    // Ledger
    ledgerSearch,
    setLedgerSearch,
    debouncedLedgerSearch,
    ledgerFacultyFilter,
    setLedgerFacultyFilter,
    ledgerTypeFilter,
    setLedgerTypeFilter,
    ledgerDateRange,
    setLedgerDateRange,
    // Rates
    ratesSearch,
    setRatesSearch,
    debouncedRatesSearch,
    // Analytics
    analyticsSearch,
    setAnalyticsSearch,
    analyticsReportType,
    setAnalyticsReportType,
    exporting,
    handleExportAnalytics,
    // Reset
    handleReset,
  };
}
