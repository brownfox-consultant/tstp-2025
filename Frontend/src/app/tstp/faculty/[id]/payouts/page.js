"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  Card,
  Tabs,
  Table,
  Button,
  Input,
  Select,
  Tag,
  message,
  Empty,
  Spin,
  Alert,
  Modal,
  Collapse,
  Tooltip,
  DatePicker,
  Badge,
} from "antd";
import {
  DollarCircleOutlined,
  SyncOutlined,
  SearchOutlined,
  EyeOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  ExclamationCircleOutlined,
  DownloadOutlined,
  InfoCircleOutlined,
  CalendarOutlined,
  PlusCircleOutlined,
  EditOutlined,
  CheckOutlined,
  HistoryOutlined,
  RollbackOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { useParams } from "next/navigation";
import {
  getFacultyPayouts,
  getFacultyPayoutDetail,
  approveFacultyPayout,
  getFacultyLedger,
} from "@/app/services/payoutService";
import PayoutOverviewTab from "@/components/PayoutOverviewTab";
import PayoutAnalyticsTab from "@/components/PayoutAnalyticsTab";
import PayoutFilterBar from "@/components/PayoutFilterBar";
import usePayoutModuleControls from "@/hooks/usePayoutModuleControls";

const { TextArea } = Input;

// ==============================================================================
// Year and Month-wise Collapsible Payouts Component (Matching Admin Exactly)
// ==============================================================================
const sanitizeTableColumns = (cols) =>
  Array.isArray(cols)
    ? cols
        .filter((c) => c && typeof c === "object")
        .map((c) => {
          if ("children" in c && !Array.isArray(c.children)) {
            const { children, ...rest } = c;
            return rest;
          }
          return c;
        })
    : [];

function YearMonthPayoutCollapse({
  data,
  columns,
  emptyDescription = "No payout records found.",
  searchQuery = "",
  actionsNode = null,
}) {
  // Group records by Year and Month
  const grouped = useMemo(() => {
    const res = {};
    data.forEach((item) => {
      const m = item.month || "Unknown";
      const year = m.includes("-") ? m.split("-")[0] : "Other";
      if (!res[year]) res[year] = {};
      if (!res[year][m]) res[year][m] = [];
      res[year][m].push(item);
    });
    return res;
  }, [data]);

  const years = useMemo(() => Object.keys(grouped).sort((a, b) => b.localeCompare(a)), [grouped]);

  const allYearKeys = years;
  const allMonthKeys = useMemo(() => {
    const keys = [];
    years.forEach((yr) => {
      Object.keys(grouped[yr] || {}).forEach((m) => keys.push(`${yr}-${m}`));
    });
    return keys;
  }, [years, grouped]);

  const latestYear = years[0] || null;
  const latestMonth = latestYear
    ? Object.keys(grouped[latestYear]).sort((a, b) => b.localeCompare(a))[0]
    : null;

  const [activeYears, setActiveYears] = useState(latestYear ? [latestYear] : []);
  const [activeMonths, setActiveMonths] = useState(
    latestMonth ? [`${latestYear}-${latestMonth}`] : []
  );

  // Auto-expand all panels when searching
  useEffect(() => {
    if (searchQuery.trim()) {
      setActiveYears(allYearKeys);
      setActiveMonths(allMonthKeys);
    }
  }, [searchQuery, allYearKeys, allMonthKeys]);

  const allExpanded =
    activeYears.length === allYearKeys.length && activeMonths.length === allMonthKeys.length;

  const handleToggleExpandAll = () => {
    if (allExpanded) {
      setActiveYears([]);
      setActiveMonths([]);
    } else {
      setActiveYears(allYearKeys);
      setActiveMonths(allMonthKeys);
    }
  };

  // Calculate minimum horizontal scroll threshold based on column widths
  const computedScrollX = useMemo(() => {
    if (!columns || !columns.length) return 960;
    return columns.reduce((sum, col) => {
      const w = typeof col.width === "number" ? col.width : 140;
      return sum + w;
    }, 0);
  }, [columns]);

  if (years.length === 0) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={emptyDescription}
        className="my-10"
      />
    );
  }

  const yearItems = years.map((year) => {
    const monthsObj = grouped[year] || {};
    const months = Object.keys(monthsObj).sort((a, b) => b.localeCompare(a));
    const yearRecords = months.flatMap((m) => monthsObj[m]);
    const yearTotalAmount = yearRecords.reduce(
      (sum, r) => sum + parseFloat(r.amount || 0),
      0
    );

    const monthItems = months.map((m) => {
      const monthRecords = monthsObj[m];
      const monthTotalAmount = monthRecords.reduce(
        (sum, r) => sum + parseFloat(r.amount || 0),
        0
      );
      const readyCount = monthRecords.filter((r) => r.status === "READY").length;
      const upcomingCount = monthRecords.filter((r) => r.status === "PREVIEW").length;
      const paidCount = monthRecords.filter((r) => r.status === "PAID").length;
      const approvedCount = monthRecords.filter((r) => r.status === "APPROVED").length;

      const formattedMonth = dayjs(m, "YYYY-MM").isValid()
        ? dayjs(m, "YYYY-MM").format("MMMM YYYY")
        : m;

      return {
        key: `${year}-${m}`,
        label: (
          <div className="flex flex-wrap items-center justify-between gap-2 w-full pr-3">
            <div className="flex items-center gap-2">
              <ClockCircleOutlined className="text-gray-400 text-xs" />
              <span className="font-semibold text-gray-800 text-xs sm:text-sm">
                {formattedMonth} ({m})
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {readyCount > 0 && (
                <Tag color="orange" className="rounded-md font-semibold text-[11px]">
                  {readyCount} Ready to Pay
                </Tag>
              )}
              {upcomingCount > 0 && (
                <Tag color="blue" className="rounded-md font-semibold text-[11px]">
                  {upcomingCount} Upcoming
                </Tag>
              )}
              {paidCount > 0 && (
                <Tag color="purple" className="rounded-md font-semibold text-[11px]">
                  {paidCount} Paid
                </Tag>
              )}
              {approvedCount > 0 && (
                <Tag color="green" className="rounded-md font-semibold text-[11px]">
                  {approvedCount} Approved
                </Tag>
              )}
              <Tag className="rounded-md text-[11px] font-medium">
                {monthRecords.length} {monthRecords.length === 1 ? "Record" : "Records"}
              </Tag>
              <span className="font-bold text-xs sm:text-sm text-emerald-600">
                ₹{monthTotalAmount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>
        ),
        children: (
          <div className="w-full overflow-x-auto bg-white border-t border-gray-100">
            <Table
              columns={sanitizeTableColumns(columns)}
              dataSource={monthRecords}
              rowKey="id"
              size="small"
              tableLayout="fixed"
              scroll={{ x: computedScrollX }}
              showSorterTooltip={false}
              rowClassName="hover:bg-gray-50/80 transition-colors"
              className="tablestyles [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-1.5 [&_.ant-table-thead>tr>th]:!py-2 [&_.ant-table-thead>tr>th]:!whitespace-nowrap [&_.ant-table]:!border-0 [&_.ant-table-container]:!rounded-none"
              pagination={
                monthRecords.length > 10
                  ? { pageSize: 10, position: ["bottomRight"], showSizeChanger: false, className: "!px-4 !py-2 !mb-0" }
                  : false
              }
              locale={{
                emptyText: (
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description="No payout records in this month."
                  />
                ),
              }}
            />
          </div>
        ),
      };
    });

    return {
      key: year,
      label: (
        <div className="flex flex-wrap items-center justify-between gap-2 w-full pr-3">
          <div className="flex items-center gap-2 font-bold text-gray-900 text-sm">
            <CalendarOutlined className="text-[#f59403]" />
            <span>Year {year}</span>
          </div>
          <div className="flex items-center gap-3">
            <Tag className="rounded-md font-semibold text-xs">
              {months.length} Month{months.length > 1 ? "s" : ""} • {yearRecords.length} Record{yearRecords.length > 1 ? "s" : ""}
            </Tag>
            <span className="font-bold text-sm text-emerald-600">
              Total: ₹{yearTotalAmount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
            </span>
          </div>
        </div>
      ),
      children: (
        <div className="w-full space-y-2.5">
          <Collapse
            activeKey={activeMonths}
            onChange={(keys) => setActiveMonths(Array.isArray(keys) ? keys : [keys])}
            items={monthItems}
            className="bg-white rounded-xl border border-gray-200 overflow-hidden shadow-2xs [&_.ant-collapse-content-box]:!p-0 [&_.ant-collapse-item]:!border-b [&_.ant-collapse-item:last-child]:!border-b-0"
          />
        </div>
      ),
    };
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-gray-500">
          Showing <strong>{data.length}</strong> record{data.length !== 1 ? "s" : ""} grouped across{" "}
          <strong>{years.length}</strong> year{years.length !== 1 ? "s" : ""}
        </span>
        <div className="flex items-center gap-2">
          {actionsNode}
          <Button
            size="small"
            onClick={handleToggleExpandAll}
            className="text-xs rounded-lg font-medium"
          >
            {allExpanded ? "Collapse All" : "Expand All"}
          </Button>
        </div>
      </div>

      <Collapse
        activeKey={activeYears}
        onChange={(keys) => setActiveYears(Array.isArray(keys) ? keys : [keys])}
        items={yearItems}
        className="bg-gray-50/50 rounded-2xl border border-gray-200 overflow-hidden [&_.ant-collapse-content-box]:!p-2.5 sm:[&_.ant-collapse-content-box]:!p-3"
      />
    </div>
  );
}

// ==============================================================================
// MAIN COMPONENT: FACULTY PAYOUTS PAGE
// ==============================================================================
export default function FacultyMyPayoutsPage() {
  const params = useParams();

  const controls = usePayoutModuleControls({ role: "FACULTY", defaultTab: "overview" });
  const {
    activeTab,
    setActiveTab,
    overviewMonthLimit,
    setOverviewMonthLimit,
    payableSearch,
    setPayableSearch,
    paidSearch,
    setPaidSearch,
    allSearch,
    setAllSearch,
    allStatusFilter,
    setAllStatusFilter,
    ledgerSearch,
    setLedgerSearch,
    debouncedLedgerSearch,
    ledgerTypeFilter,
    setLedgerTypeFilter,
    ledgerDateRange,
    setLedgerDateRange,
    analyticsSearch,
    setAnalyticsSearch,
    analyticsReportType,
    setAnalyticsReportType,
    handleReset: handleControlReset,
  } = controls;

  // ============================================================================
  // PAYOUTS STATE (Strictly restricted to logged-in faculty)
  // ============================================================================
  const [loading, setLoading] = useState(false);
  const [payoutsList, setPayoutsList] = useState([]);

  // ============================================================================
  // TRANSACTION LEDGER STATE
  // ============================================================================
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerData, setLedgerData] = useState([]);
  const [ledgerSummary, setLedgerSummary] = useState({
    total_earned: "0.00",
    total_paid: "0.00",
    total_midway: "0.00",
    total_final: "0.00",
    pending_balance: "0.00",
  });
  const [ledgerPagination, setLedgerPagination] = useState({
    current: 1,
    pageSize: 15,
    total: 0,
  });

  // ============================================================================
  // DETAIL / BREAKDOWN MODAL STATE
  // ============================================================================
  const [breakdownModalVisible, setBreakdownModalVisible] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedPayout, setSelectedPayout] = useState(null);

  // ============================================================================
  // APPROVAL MODAL STATE (For PAID payouts awaiting faculty acknowledgement)
  // ============================================================================
  const [approvalModalVisible, setApprovalModalVisible] = useState(false);
  const [remarks, setRemarks] = useState("");
  const [approving, setApproving] = useState(false);

  // ============================================================================
  // DATA FETCHING
  // ============================================================================
  const fetchPayouts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getFacultyPayouts({ month: "" });
      const list = Array.isArray(res.data) ? res.data : (res.data?.results || []);
      setPayoutsList(list);
    } catch (err) {
      console.error("Error fetching faculty payouts:", err);
      message.error("Failed to load your payouts.");
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchLedger = useCallback(async () => {
    setLedgerLoading(true);
    try {
      const paramsObj = {
        page: ledgerPagination.current,
        page_size: ledgerPagination.pageSize,
      };
      if (debouncedLedgerSearch.trim()) paramsObj.search = debouncedLedgerSearch.trim();
      if (ledgerTypeFilter !== "ALL") paramsObj.transaction_type = ledgerTypeFilter;
      if (ledgerDateRange && ledgerDateRange[0] && ledgerDateRange[1]) {
        paramsObj.start_date = ledgerDateRange[0].format("YYYY-MM-DD");
        paramsObj.end_date = ledgerDateRange[1].format("YYYY-MM-DD");
      }

      const res = await getFacultyLedger(paramsObj);
      setLedgerData(res.data?.results || []);
      if (res.data?.summary) {
        setLedgerSummary(res.data.summary);
      }
      setLedgerPagination((prev) => ({
        ...prev,
        total: res.data?.count || 0,
      }));
    } catch (err) {
      console.error("Error fetching faculty ledger:", err);
      message.error("Failed to load your transaction ledger.");
    } finally {
      setLedgerLoading(false);
    }
  }, [
    ledgerPagination.current,
    ledgerPagination.pageSize,
    debouncedLedgerSearch,
    ledgerTypeFilter,
    ledgerDateRange,
  ]);

  const handleReset = useCallback(() => {
    handleControlReset();
    if (activeTab === "ledger") {
      setLedgerPagination((p) => ({ ...p, current: 1 }));
    }
  }, [handleControlReset, activeTab]);

  useEffect(() => {
    fetchPayouts();
  }, [fetchPayouts]);

  useEffect(() => {
    if (activeTab === "ledger" || activeTab === "analytics") {
      fetchLedger();
    }
  }, [activeTab, fetchLedger]);

  // ============================================================================
  // BREAKDOWN & APPROVAL HANDLERS
  // ============================================================================
  const handleOpenDetail = async (payoutRecord) => {
    setDetailLoading(true);
    setBreakdownModalVisible(true);
    try {
      const res = await getFacultyPayoutDetail(payoutRecord.id);
      setSelectedPayout(res.data);
    } catch (err) {
      console.error("Error fetching breakdown:", err);
      message.error("Failed to load payout breakdown.");
      setBreakdownModalVisible(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleOpenApprovalModal = () => {
    setRemarks("");
    setApprovalModalVisible(true);
  };

  const handleConfirmApproval = async () => {
    if (!selectedPayout) return;
    setApproving(true);
    try {
      const res = await approveFacultyPayout(selectedPayout.id, { remarks });
      message.success("Payout acknowledged and approved successfully!");
      setApprovalModalVisible(false);
      const updated = res.data?.payout || res.data;
      setSelectedPayout(updated);
      fetchPayouts();
      if (activeTab === "ledger") fetchLedger();
    } catch (err) {
      console.error("Approval error:", err);
      message.error(err.response?.data?.error || "Failed to approve payout.");
    } finally {
      setApproving(false);
    }
  };

  // ============================================================================
  // STATUS TAG FORMATTER (Matching Admin Design Exactly)
  // ============================================================================
  const renderStatusTag = (status) => {
    switch (status) {
      case "PREVIEW":
        return (
          <Tooltip title="Current or upcoming month in progress. Teaching minutes accrue until the month closes, unlocking for payment on the 1st of next month.">
            <Tag color="blue" className="font-semibold px-2 py-0.5 text-xs whitespace-nowrap">
              <ClockCircleOutlined className="mr-1" /> Upcoming
            </Tag>
          </Tooltip>
        );
      case "READY":
        return (
          <Tooltip title="Month concluded • Calculation finalized • Ready for Admin payment disbursement">
            <Tag color="orange" className="font-semibold px-2 py-0.5 text-xs whitespace-nowrap">
              <ExclamationCircleOutlined className="mr-1" /> Ready to Pay
            </Tag>
          </Tooltip>
        );
      case "PARTIALLY_PAID":
        return (
          <Tooltip title="Midway advance/partial payment received • Remaining balance pending">
            <Tag color="cyan" className="font-semibold px-2 py-0.5 text-xs whitespace-nowrap">
              <ClockCircleOutlined className="mr-1" /> Partially Paid
            </Tag>
          </Tooltip>
        );
      case "PAID":
        return (
          <Tooltip title="Payment processed with proof receipt • Please review calculation breakdown and click Approve Payout">
            <Tag color="purple" className="font-semibold px-2 py-0.5 text-xs whitespace-nowrap">
              <CheckCircleOutlined className="mr-1" /> Paid - Action Required
            </Tag>
          </Tooltip>
        );
      case "APPROVED":
        return (
          <Tooltip title="Faculty reviewed and approved • Payout is permanently finalized & settled">
            <Tag color="green" className="font-semibold px-1.5 py-0.5 text-[11px] whitespace-nowrap">
              <CheckCircleOutlined className="mr-1" /> Approved & Finalized
            </Tag>
          </Tooltip>
        );
      default:
        return <Tag className="text-xs whitespace-nowrap">{status}</Tag>;
    }
  };

  // ============================================================================
  // FILTERED DATASETS
  // ============================================================================
  // 1. Payable dataset: Upcoming (PREVIEW), Ready (READY), Partially Paid, or Paid awaiting approval
  const payableData = useMemo(() => {
    return payoutsList.filter((item) => {
      const isPayableStatus =
        item.status === "PREVIEW" ||
        item.status === "READY" ||
        item.status === "PARTIALLY_PAID" ||
        item.status === "PAID";
      if (!isPayableStatus) return false;
      if (payableSearch.trim()) {
        const q = payableSearch.trim().toLowerCase();
        const monthMatch = (item.month || "").toLowerCase().includes(q);
        const statusMatch = (item.status || "").toLowerCase().includes(q);
        if (!monthMatch && !statusMatch) return false;
      }
      return true;
    });
  }, [payoutsList, payableSearch]);

  const totalPayableAmount = useMemo(() => {
    const total = payableData.reduce((sum, r) => {
      const isCompleted = r.status === "PAID" || r.status === "APPROVED";
      const amt = isCompleted
        ? parseFloat(r.amount || 0)
        : parseFloat(r.remaining_amount !== undefined ? r.remaining_amount : r.amount) || 0;
      return sum + amt;
    }, 0);
    return total.toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }, [payableData]);

  // Actionable count (Ready for Payment or Paid awaiting faculty approval)
  const pendingActionCount = useMemo(() => {
    return payoutsList.filter(
      (r) => r.status === "READY" || r.status === "PAID"
    ).length;
  }, [payoutsList]);

  // 2. Paid dataset: Only PAID or APPROVED
  const paidData = useMemo(() => {
    return payoutsList.filter((item) => {
      const isPaid = item.status === "PAID" || item.status === "APPROVED";
      if (!isPaid) return false;
      if (paidSearch.trim()) {
        const q = paidSearch.trim().toLowerCase();
        const monthMatch = (item.month || "").toLowerCase().includes(q);
        if (!monthMatch) return false;
      }
      return true;
    });
  }, [payoutsList, paidSearch]);

  const totalPaidAmount = useMemo(() => {
    const total = paidData.reduce((sum, r) => sum + parseFloat(r.amount || 0), 0);
    return total.toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }, [paidData]);

  // 3. All Payouts dataset
  const allPayoutsData = useMemo(() => {
    return payoutsList.filter((item) => {
      if (allStatusFilter !== "ALL" && item.status !== allStatusFilter) return false;
      if (allSearch.trim()) {
        const q = allSearch.trim().toLowerCase();
        const monthMatch = (item.month || "").toLowerCase().includes(q);
        if (!monthMatch) return false;
      }
      return true;
    });
  }, [payoutsList, allStatusFilter, allSearch]);

  const totalAllAmount = useMemo(() => {
    const total = allPayoutsData.reduce((sum, r) => sum + parseFloat(r.amount || 0), 0);
    return total.toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }, [allPayoutsData]);

  // ============================================================================
  // TABLE COLUMNS CONFIGURATION
  // ============================================================================

  const formatRate = (val) => {
    const num = parseFloat(val || 0);
    if (isNaN(num)) return "0";
    return num % 1 === 0
      ? num.toLocaleString("en-IN")
      : num.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  };

  // 1. Payable Columns
  const payableColumns = [
    {
      title: "Month",
      dataIndex: "month",
      key: "month",
      width: 120,
      render: (m) => <span className="font-bold text-gray-800 whitespace-nowrap">{m}</span>,
    },
    {
      title: "Completed Mins",
      dataIndex: "total_minutes",
      key: "total_minutes",
      width: 130,
      align: "right",
      render: (mins) => <span className="font-medium text-gray-700 whitespace-nowrap">{mins || 0}m</span>,
    },
    {
      title: "Deductions",
      dataIndex: "deduction_minutes",
      key: "deduction_minutes",
      width: 110,
      align: "right",
      render: (mins) =>
        mins > 0 ? (
          <span className="text-red-500 font-semibold whitespace-nowrap">-{mins}m</span>
        ) : (
          <span className="text-gray-400 whitespace-nowrap">0m</span>
        ),
    },
    {
      title: "Payable Mins",
      dataIndex: "payable_minutes",
      key: "payable_minutes",
      width: 120,
      align: "right",
      render: (mins) => <span className="font-bold text-gray-900 whitespace-nowrap">{mins || 0}m</span>,
    },
    {
      title: "Hourly Rate",
      key: "rate",
      width: 130,
      align: "right",
      render: (_, r) => (
        <div className="whitespace-nowrap text-right">
          <div className="font-semibold text-gray-800">
            ₹{formatRate(r.hourly_rate_snapshot)}/hr
          </div>
          <div className="text-xs text-gray-400">
            ₹{formatRate(r.per_minute_rate_snapshot)}/min
          </div>
        </div>
      ),
    },
    {
      title: "Amount",
      dataIndex: "amount",
      key: "amount",
      width: 210,
      align: "right",
      render: (amt, r) => {
        const hasMidway = parseFloat(r.total_paid_amount || 0) > 0;
        const remaining = r.remaining_amount !== undefined ? r.remaining_amount : amt;
        const isCompleted = r.status === "PAID" || r.status === "APPROVED";
        const displayVal = parseFloat(isCompleted ? amt : remaining || 0).toLocaleString("en-IN", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        const totalVal = parseFloat(amt || 0).toLocaleString("en-IN", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        const paidVal = parseFloat(r.total_paid_amount || 0).toLocaleString("en-IN", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });

        return (
          <div className="text-right whitespace-nowrap">
            <span className="text-base font-bold text-emerald-600">₹{displayVal}</span>
            {hasMidway && !isCompleted && (
              <div className="text-xs font-semibold text-gray-700 mt-0.5">
                Total: <span className="font-bold text-gray-900">₹{totalVal}</span>{" "}
                <span className="text-cyan-800 font-bold">(Paid: ₹{paidVal})</span>
              </div>
            )}
            {hasMidway && isCompleted && (
              <div className="text-xs font-semibold text-gray-500 mt-0.5">
                Inc. Midway: <span className="font-bold text-gray-700">₹{paidVal}</span>
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      width: 140,
      align: "center",
      render: (status) => renderStatusTag(status),
    },
    {
      title: "Actions",
      key: "actions",
      width: 100,
      align: "center",
      render: (_, r) => (
        <div className="flex items-center justify-center gap-1.5 flex-nowrap">
          <Tooltip title="View Breakdown" placement="top">
            <Button
              size="small"
              icon={<EyeOutlined />}
              onClick={() => handleOpenDetail(r)}
              className="w-7.5 h-7.5 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center p-0 text-gray-700 hover:text-gray-900 border border-gray-300 hover:border-gray-400 bg-white hover:bg-gray-50 shadow-2xs"
            />
          </Tooltip>
          {r.status === "PAID" && (
            <Tooltip title="Acknowledge & Approve Payout" placement="top">
              <Button
                size="small"
                type="primary"
                icon={<CheckOutlined />}
                onClick={() => {
                  setSelectedPayout(r);
                  handleOpenApprovalModal();
                }}
                className="w-7.5 h-7.5 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center p-0 bg-emerald-600 hover:bg-emerald-700 border-none shadow-2xs text-white"
              />
            </Tooltip>
          )}
        </div>
      ),
    },
  ];

  // 2. Paid Columns
  const paidColumns = [
    {
      title: "Month",
      dataIndex: "month",
      key: "month",
      width: 120,
      render: (m) => <span className="font-bold text-gray-800 whitespace-nowrap">{m}</span>,
    },
    {
      title: "Payable Mins",
      dataIndex: "payable_minutes",
      key: "payable_minutes",
      width: 120,
      align: "right",
      render: (mins) => <span className="font-bold text-gray-900 whitespace-nowrap">{mins}m</span>,
    },
    {
      title: "Hourly Rate",
      key: "rate",
      width: 130,
      align: "right",
      render: (_, r) => (
        <div className="whitespace-nowrap text-right">
          <div className="font-semibold text-gray-800">
            ₹{formatRate(r.hourly_rate_snapshot)}/hr
          </div>
          <div className="text-xs text-gray-400">
            ₹{formatRate(r.per_minute_rate_snapshot)}/min
          </div>
        </div>
      ),
    },
    {
      title: "Paid Amount",
      dataIndex: "amount",
      key: "amount",
      width: 140,
      align: "right",
      render: (amt, r) => {
        const hasMidway = parseFloat(r.total_paid_amount || 0) > 0;
        const formattedAmt = parseFloat(amt || 0).toLocaleString("en-IN", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        const formattedMidway = parseFloat(r.total_paid_amount || 0).toLocaleString("en-IN", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        return (
          <div className="text-right whitespace-nowrap">
            <span className="text-base font-bold text-emerald-600">₹{formattedAmt}</span>
            {hasMidway && (
              <div className="text-[11px] text-gray-400">
                Inc. Midway: ₹{formattedMidway}
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "Payment Date",
      dataIndex: "paid_date",
      key: "paid_date",
      width: 130,
      align: "center",
      render: (d) => (d ? <span className="whitespace-nowrap text-gray-800 text-xs">{dayjs(d).format("DD MMM YYYY")}</span> : "—"),
    },
    {
      title: "Proof",
      key: "proof",
      width: 80,
      align: "center",
      render: (_, r) =>
        r.has_proof ? (
          <Tooltip title="View / Download Proof Receipt" placement="top">
            <Button
              size="small"
              icon={<DownloadOutlined />}
              href={r.proof_url}
              target="_blank"
              className="w-7.5 h-7.5 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center p-0 text-cyan-800 bg-cyan-50 hover:bg-cyan-100 border border-cyan-300 shadow-2xs"
            />
          </Tooltip>
        ) : (
          <span className="text-gray-400 text-xs">—</span>
        ),
    },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      width: 140,
      align: "center",
      render: (status) => renderStatusTag(status),
    },
    {
      title: "Actions",
      key: "actions",
      width: 80,
      align: "center",
      render: (_, r) => (
        <div className="flex items-center justify-center gap-1.5 flex-nowrap">
          <Tooltip title="View Breakdown" placement="top">
            <Button
              size="small"
              icon={<EyeOutlined />}
              onClick={() => handleOpenDetail(r)}
              className="w-7.5 h-7.5 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center p-0 text-gray-700 hover:text-gray-900 border border-gray-300 hover:border-gray-400 bg-white hover:bg-gray-50 shadow-2xs"
            />
          </Tooltip>
        </div>
      ),
    },
  ];

  // 3. All Payouts Columns
  const allColumns = [
    {
      title: "Month",
      dataIndex: "month",
      key: "month",
      width: 120,
      render: (m) => <span className="font-bold text-gray-800 whitespace-nowrap">{m}</span>,
    },
    {
      title: "Completed Mins",
      dataIndex: "total_minutes",
      key: "total_minutes",
      width: 130,
      align: "right",
      render: (mins) => <span className="font-medium text-gray-700 whitespace-nowrap">{mins || 0}m</span>,
    },
    {
      title: "Deductions",
      dataIndex: "deduction_minutes",
      key: "deduction_minutes",
      width: 110,
      align: "right",
      render: (mins) =>
        mins > 0 ? (
          <span className="text-red-500 font-semibold whitespace-nowrap">-{mins}m</span>
        ) : (
          <span className="text-gray-400 whitespace-nowrap">0m</span>
        ),
    },
    {
      title: "Payable Mins",
      dataIndex: "payable_minutes",
      key: "payable_minutes",
      width: 120,
      align: "right",
      render: (mins) => <span className="font-bold text-gray-900 whitespace-nowrap">{mins || 0}m</span>,
    },
    {
      title: "Hourly Rate",
      key: "rate",
      width: 130,
      align: "right",
      render: (_, r) => (
        <div className="whitespace-nowrap text-right">
          <div className="font-semibold text-gray-800">
            ₹{formatRate(r.hourly_rate_snapshot)}/hr
          </div>
          <div className="text-xs text-gray-400">
            ₹{formatRate(r.per_minute_rate_snapshot)}/min
          </div>
        </div>
      ),
    },
    {
      title: "Amount",
      dataIndex: "amount",
      key: "amount",
      width: 210,
      align: "right",
      render: (amt, r) => {
        const hasMidway = parseFloat(r.total_paid_amount || 0) > 0;
        const remaining = r.remaining_amount !== undefined ? r.remaining_amount : amt;
        const isCompleted = r.status === "PAID" || r.status === "APPROVED";
        const displayVal = parseFloat(isCompleted ? amt : remaining || 0).toLocaleString("en-IN", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        const totalVal = parseFloat(amt || 0).toLocaleString("en-IN", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        const paidVal = parseFloat(r.total_paid_amount || 0).toLocaleString("en-IN", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        return (
          <div className="text-right whitespace-nowrap">
            <span className="text-base font-bold text-emerald-600">₹{displayVal}</span>
            {hasMidway && !isCompleted && (
              <div className="text-xs font-semibold text-gray-700 mt-0.5">
                Total: <span className="font-bold text-gray-900">₹{totalVal}</span>{" "}
                <span className="text-cyan-800 font-bold">(Paid: ₹{paidVal})</span>
              </div>
            )}
            {hasMidway && isCompleted && (
              <div className="text-xs font-semibold text-gray-500 mt-0.5">
                Inc. Midway: <span className="font-bold text-gray-700">₹{paidVal}</span>
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      width: 140,
      align: "center",
      render: (status) => renderStatusTag(status),
    },
    {
      title: "Actions",
      key: "actions",
      width: 100,
      align: "center",
      render: (_, r) => (
        <div className="flex items-center justify-center gap-1.5 flex-nowrap">
          <Tooltip title="View Breakdown" placement="top">
            <Button
              size="small"
              icon={<EyeOutlined />}
              onClick={() => handleOpenDetail(r)}
              className="w-7.5 h-7.5 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center p-0 text-gray-700 hover:text-gray-900 border border-gray-300 hover:border-gray-400 bg-white hover:bg-gray-50 shadow-2xs"
            />
          </Tooltip>
          {r.status === "PAID" && (
            <Tooltip title="Acknowledge & Approve Payout" placement="top">
              <Button
                size="small"
                type="primary"
                icon={<CheckOutlined />}
                onClick={() => {
                  setSelectedPayout(r);
                  handleOpenApprovalModal();
                }}
                className="w-7.5 h-7.5 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center p-0 bg-emerald-600 hover:bg-emerald-700 border-none shadow-2xs text-white"
              />
            </Tooltip>
          )}
        </div>
      ),
    },
  ];

  // 4. Transaction History Columns (Exact columns: Date, Faculty, Payment Details, Type, Amount, Balance, Month)
  const ledgerColumns = [
    {
      title: "Date",
      key: "date",
      width: 130,
      sorter: (a, b) => (a.payment_date || a.created_at || "").localeCompare(b.payment_date || b.created_at || ""),
      render: (_, r) => {
        const d = r.payment_date || r.created_at;
        return (
          <div>
            <div className="font-semibold text-gray-800 text-xs">
              {d ? dayjs(d).format("DD MMM YYYY") : "—"}
            </div>
            {r.created_at && (
              <div className="text-[10px] text-gray-400">
                {dayjs(r.created_at).format("hh:mm A")}
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "Faculty",
      key: "faculty",
      width: 170,
      render: (_, r) => (
        <div className="truncate">
          <div className="font-semibold text-gray-900 text-xs truncate">{r.faculty_name || name || "Faculty"}</div>
          <div className="text-[11px] text-gray-500 truncate">{r.faculty_email || email}</div>
        </div>
      ),
    },
    {
      title: "Payment Details",
      key: "details",
      render: (_, r) => (
        <div className="text-xs space-y-0.5">
          {r.payment_reference ? (
            <div className="font-mono text-gray-800 flex items-center gap-1">
              <span className="text-[10px] text-gray-400 font-sans">Ref:</span>
              <span className="font-semibold">{r.payment_reference}</span>
            </div>
          ) : null}
          {r.payment_mode ? (
            <div className="text-[11px] text-gray-500">
              Mode: <span className="text-gray-700 font-medium">{r.payment_mode_display || r.payment_mode}</span>
            </div>
          ) : null}
          {r.notes ? (
            <div className="text-[11px] text-gray-500 italic max-w-xs truncate" title={r.notes}>
              &ldquo;{r.notes}&rdquo;
            </div>
          ) : null}
          {r.has_proof && r.proof_url ? (
            <div className="pt-0.5">
              <Button
                size="small"
                type="link"
                icon={<DownloadOutlined />}
                href={r.proof_url}
                target="_blank"
                className="text-xs p-0 text-[#0071BC] font-medium h-auto flex items-center gap-1"
              >
                Receipt
              </Button>
            </div>
          ) : null}
          {!r.payment_reference && !r.payment_mode && !r.notes && !r.has_proof && (
            <span className="text-gray-400 text-xs">—</span>
          )}
        </div>
      ),
    },
    {
      title: "Type",
      dataIndex: "transaction_type",
      key: "transaction_type",
      width: 150,
      render: (type) => {
        switch (type) {
          case "EARNING":
            return (
              <Tag color="blue" className="font-semibold text-xs py-0.5 px-2 rounded-md">
                <PlusCircleOutlined className="mr-1" /> Earning
              </Tag>
            );
          case "MIDWAY_PAYMENT":
            return (
              <Tag color="cyan" className="font-semibold text-xs py-0.5 px-2 rounded-md">
                <ClockCircleOutlined className="mr-1" /> Midway Payout
              </Tag>
            );
          case "FINAL_PAYOUT":
            return (
              <Tag color="purple" className="font-semibold text-xs py-0.5 px-2 rounded-md">
                <CheckCircleOutlined className="mr-1" /> Final Settlement
              </Tag>
            );
          case "ADJUSTMENT":
            return (
              <Tag color="orange" className="font-semibold text-xs py-0.5 px-2 rounded-md">
                <EditOutlined className="mr-1" /> Adjustment
              </Tag>
            );
          default:
            return <Tag className="text-xs">{type}</Tag>;
        }
      },
    },
    {
      title: "Amount",
      key: "amount",
      align: "right",
      width: 130,
      sorter: (a, b) => (parseFloat(a.amount) || 0) - (parseFloat(b.amount) || 0),
      render: (_, r) => {
        const isCredit = r.entry_type === "CREDIT";
        const formattedAmt = parseFloat(r.amount || 0).toLocaleString("en-IN", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
        return (
          <div className="text-right">
            <span
              className={`font-semibold text-xs px-2.5 py-0.5 rounded inline-block font-mono ${
                isCredit
                  ? "text-emerald-700 bg-emerald-50 border border-emerald-200/60"
                  : "text-rose-700 bg-rose-50 border border-rose-200/60"
              }`}
            >
              {isCredit ? "+" : "-"}₹{formattedAmt}
            </span>
          </div>
        );
      },
    },
    {
      title: "Balance",
      dataIndex: "running_balance",
      key: "running_balance",
      align: "right",
      width: 130,
      sorter: (a, b) => (parseFloat(a.running_balance) || 0) - (parseFloat(b.running_balance) || 0),
      render: (bal) => (
        <div className="text-right">
          <span className="font-bold text-xs text-gray-800 font-mono">
            ₹{parseFloat(bal || 0).toLocaleString("en-IN", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </span>
        </div>
      ),
    },
    {
      title: "Month",
      dataIndex: "payout_month",
      key: "payout_month",
      width: 100,
      align: "center",
      render: (m) => (
        <span className="font-semibold text-xs text-gray-700 bg-gray-100 px-2 py-0.5 rounded">
          {m || "—"}
        </span>
      ),
    },
  ];

  // ============================================================================
  // TAB ITEMS DEFINITION (Matching Admin Layout & Structure Exactly)
  // ============================================================================
  const tabItems = [
    {
      key: "overview",
      label: <span className="font-semibold px-1">Overview</span>,
      children: (
        <PayoutOverviewTab
          allPayouts={payoutsList}
          loading={loading}
          onInspectPayout={handleOpenDetail}
          monthLimit={overviewMonthLimit}
          hideFacultyFilter
        />
      ),
    },
    // --------------------------------------------------------------------------
    // TAB 1: PAYABLE
    // --------------------------------------------------------------------------
    {
      key: "payable",
      label: (
        <span>
          <Badge
            count={pendingActionCount}
            offset={[8, 0]}
            size="small"
            style={{ backgroundColor: "#f7941d" }}
          >
            <span className="font-semibold px-1">Payable</span>
          </Badge>
        </span>
      ),
      children: (
        <div className="space-y-3">
          {/* Compact Total & Refresh Strip */}
          <div className="flex items-center justify-end gap-2">
     
            <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-gray-50 border border-gray-200/80 rounded-lg text-xs text-gray-600">
              <span className="font-medium text-gray-700">Total:</span>
              <strong className="text-sm font-bold text-emerald-600">
                ₹{totalPayableAmount}
              </strong>
            </div>
          </div>

          {/* Payable Table */}
          <div className="w-full overflow-x-auto rounded-xl border border-gray-200/80 bg-white shadow-2xs">
            <Table
              columns={sanitizeTableColumns(payableColumns)}
              dataSource={payableData}
              rowKey="id"
              loading={loading}
              size="small"
              tableLayout="fixed"
              scroll={{ x: 1060 }}
              showSorterTooltip={false}
              rowClassName="hover:bg-gray-50/80 transition-colors"
              className="tablestyles [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-1.5 [&_.ant-table-thead>tr>th]:!py-2 [&_.ant-table-thead>tr>th]:!whitespace-nowrap [&_.ant-table]:!border-0 [&_.ant-table-container]:!rounded-none"
              pagination={
                payableData.length > 10
                  ? { pageSize: 10, position: ["bottomRight"], showSizeChanger: false, className: "!px-4 !py-2 !mb-0" }
                  : false
              }
              locale={{
                emptyText: (
                  <Empty
                    description="No pending or payable payouts found."
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                  />
                ),
              }}
            />
          </div>
        </div>
      ),
    },

    // --------------------------------------------------------------------------
    // TAB 2: PAID (COMPLETED)
    // --------------------------------------------------------------------------
    {
      key: "paid",
      label: (
        <span className="font-semibold px-1 flex items-center gap-1.5">
          <CheckCircleOutlined className="text-emerald-600" />
          <span>Paid</span>
        </span>
      ),
      children: (
        <div className="space-y-3">
          {/* Compact Total & Refresh Strip */}
          <div className="flex items-center justify-end gap-2">
        
            <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-gray-50 border border-gray-200/80 rounded-lg text-xs text-gray-600">
              <span>Total:</span>
              <strong className="text-sm font-bold text-emerald-600">
                ₹{totalPaidAmount}
              </strong>
            </div>
          </div>

          {/* Year and Month-wise Collapse */}
          {loading ? (
            <div className="flex items-center justify-center p-12">
              <Spin size="large" />
            </div>
          ) : (
            <YearMonthPayoutCollapse
              data={paidData}
              columns={paidColumns}
              emptyDescription="No completed payout records found."
              searchQuery={paidSearch}
            />
          )}
        </div>
      ),
    },

    // --------------------------------------------------------------------------
    // TAB 3: ALL PAYOUTS
    // --------------------------------------------------------------------------
    {
      key: "all",
      label: <span className="font-semibold px-1">All Payouts</span>,
      children: (
        <div className="space-y-3">
          {/* Compact Total & Refresh Strip */}
          <div className="flex items-center justify-end gap-2">
  
            <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-gray-50 border border-gray-200/80 rounded-lg text-xs text-gray-600 shrink-0">
              <span>Total:</span>
              <strong className="text-sm font-bold text-emerald-600">
                ₹{totalAllAmount}
              </strong>
            </div>
          </div>

          {/* Year and Month-wise Collapse */}
          {loading ? (
            <div className="flex items-center justify-center p-12">
              <Spin size="large" />
            </div>
          ) : (
            <YearMonthPayoutCollapse
              data={allPayoutsData}
              columns={allColumns}
              emptyDescription="No payout records matching criteria."
              searchQuery={allSearch}
            />
          )}
        </div>
      ),
    },

    // --------------------------------------------------------------------------
    // TAB 4: TRANSACTION HISTORY
    // --------------------------------------------------------------------------
    {
      key: "ledger",
      label: (
        <span className="font-semibold px-1 flex items-center gap-1.5">
          <HistoryOutlined className="text-[#0071BC]" />
          <span>Transaction History</span>
        </span>
      ),
      children: (
        <div className="space-y-4">
          {/* Summary KPI Cards (Matching Admin Exactly) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white p-3.5 rounded-xl border border-gray-100 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-xs text-gray-500 font-medium">Total Earned</span>
                <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center text-sm">
                  <DollarCircleOutlined />
                </div>
              </div>
              <div className="text-xl font-bold text-gray-900 mt-1">
                ₹{parseFloat(ledgerSummary.total_earned || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
            </div>

            <div className="bg-white p-3.5 rounded-xl border border-gray-100 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-xs text-gray-500 font-medium">Midway Payments</span>
                <div className="w-7 h-7 rounded-lg bg-cyan-50 text-cyan-600 flex items-center justify-center text-sm">
                  <ClockCircleOutlined />
                </div>
              </div>
              <div className="text-xl font-bold text-cyan-700 mt-1">
                ₹{parseFloat(ledgerSummary.total_midway || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
            </div>

            <div className="bg-white p-3.5 rounded-xl border border-gray-100 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-xs text-gray-500 font-medium">Final Settlements</span>
                <div className="w-7 h-7 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center text-sm">
                  <CheckCircleOutlined />
                </div>
              </div>
              <div className="text-xl font-bold text-purple-700 mt-1">
                ₹{parseFloat(ledgerSummary.total_final || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
            </div>

            <div className="bg-white p-3.5 rounded-xl border border-amber-200/80 bg-gradient-to-r from-amber-50/40 to-white shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-xs text-amber-800 font-medium">Remaining Pending</span>
                <div className="w-7 h-7 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center text-sm font-bold">
                  ₹
                </div>
              </div>
              <div className="text-xl font-bold text-amber-700 mt-1">
                ₹{parseFloat(ledgerSummary.pending_balance || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
            </div>
          </div>

      
          {/* Ledger Table */}
          <div className="w-full overflow-x-auto rounded-xl border border-gray-200/80 bg-white shadow-2xs">
            <Table
              columns={sanitizeTableColumns(ledgerColumns)}
              dataSource={ledgerData}
              rowKey="id"
              loading={ledgerLoading}
              size="small"
              scroll={{ x: 950 }}
              rowClassName="hover:bg-gray-50/80 transition-colors"
              className="tablestyles [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-2 [&_.ant-table-thead>tr>th]:!py-2.5 [&_.ant-table]:!border-0 [&_.ant-table-container]:!rounded-none"
              pagination={{
                current: ledgerPagination.current,
                pageSize: ledgerPagination.pageSize,
                total: ledgerPagination.total,
                showSizeChanger: true,
                pageSizeOptions: ["10", "15", "25", "50"],
                onChange: (page, pageSize) => {
                  setLedgerPagination({ current: page, pageSize, total: ledgerPagination.total });
                },
                className: "!px-4 !py-2 !mb-0",
              }}
              locale={{
                emptyText: (
                  <Empty
                    description="No transaction history found."
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                  />
                ),
              }}
            />
          </div>
        </div>
      ),
    },
    {
      key: "analytics",
      label: <span className="font-semibold px-1">Analytics</span>,
      children: (
        <PayoutAnalyticsTab
          allPayouts={payoutsList}
          ledgerData={ledgerData}
          loading={loading || ledgerLoading}
          search={analyticsSearch}
          reportType={analyticsReportType}
          onReportTypeChange={setAnalyticsReportType}
          onRefresh={() => {
            fetchPayouts();
            fetchLedger();
          }}
          isFaculty
        />
      ),
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-4">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
            <DollarCircleOutlined className="text-[#F59403]" />
            <span>Faculty Payouts</span>
            <Tooltip
              title={
                <span className="text-xs leading-relaxed">
                  <strong>Note: </strong>
                  Payouts are calculated based on completed teaching sessions for each monthly cycle. The current month remains in{" "}
                  <strong>Upcoming</strong> status; the previous month unlocks for payment settlement on the 1st of each month as{" "}
                  <strong>Ready to Pay</strong>.
                </span>
              }
              placement="right"
            >
              <InfoCircleOutlined className="text-base text-[#f59403] cursor-help" />
            </Tooltip>
          </h1>
          <p className="text-sm text-gray-500">
            Monthly teaching session compensation, refund deduction settlement, and payment proofs
          </p>
        </div>
      </div>

      <PayoutFilterBar
        activeTab={activeTab}
        role="FACULTY"
        overviewMonthLimit={overviewMonthLimit}
        onOverviewMonthLimitChange={setOverviewMonthLimit}
        payableSearch={payableSearch}
        onPayableSearchChange={setPayableSearch}
        paidSearch={paidSearch}
        onPaidSearchChange={setPaidSearch}
        allSearch={allSearch}
        onAllSearchChange={setAllSearch}
        allStatusFilter={allStatusFilter}
        onAllStatusChange={setAllStatusFilter}
        ledgerSearch={ledgerSearch}
        onLedgerSearchChange={(val) => {
          setLedgerSearch(val);
          setLedgerPagination((p) => ({ ...p, current: 1 }));
        }}
        ledgerTypeFilter={ledgerTypeFilter}
        onLedgerTypeChange={(val) => {
          setLedgerTypeFilter(val);
          setLedgerPagination((p) => ({ ...p, current: 1 }));
        }}
        ledgerDateRange={ledgerDateRange}
        onLedgerDateRangeChange={(dates) => {
          setLedgerDateRange(dates);
          setLedgerPagination((p) => ({ ...p, current: 1 }));
        }}
        analyticsSearch={analyticsSearch}
        onAnalyticsSearchChange={setAnalyticsSearch}
        onReset={handleReset}
      />

      {/* Main Tabs Container inside Card (Matching Admin Exactly) */}
      <Card className="rounded-2xl shadow-sm border border-gray-100 p-0">
        <Tabs
          activeKey={activeTab}
          onChange={(key) => setActiveTab(key)}
          items={tabItems}
          size="middle"
          // className="px-4 py-2 [&_.ant-tabs-tab]:!pt-0"
        />
      </Card>

      {/* ========================================================================
          PAYOUT BREAKDOWN MODAL (Centered, Matching Admin Modal Structure)
      ======================================================================== */}
      <Modal
        title={
          selectedPayout ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pr-6 pb-2.5 border-b border-gray-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-orange-100/80 border border-orange-200 flex items-center justify-center text-[#f59403] font-bold text-base shadow-2xs">
                  <DollarCircleOutlined />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-base font-bold text-gray-900">
                      {selectedPayout.month} Payout Calculation Breakdown
                    </span>
                    <Tag className="rounded-md font-medium text-xs border-gray-200 text-gray-700 bg-gray-50 flex items-center gap-1 m-0">
                      <CalendarOutlined className="text-[#f59403]" />
                      {dayjs(selectedPayout.month).isValid()
                        ? dayjs(selectedPayout.month).format("MMMM YYYY")
                        : selectedPayout.month}
                    </Tag>
                  </div>
                  <div className="text-xs text-gray-400 mt-0.5">
                    Detailed teaching session log, refund deductions, and compensation audit trail
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {renderStatusTag(selectedPayout.status)}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-base font-bold text-gray-800">
              <DollarCircleOutlined className="text-[#f59403]" />
              Payout Calculation Breakdown
            </div>
          )
        }
        open={breakdownModalVisible}
        onCancel={() => setBreakdownModalVisible(false)}
        footer={
          selectedPayout ? (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-2 pt-2 border-t border-gray-100">
              <div className="text-xs text-gray-500 flex items-center gap-2 flex-wrap">
                <span>Month: <strong className="text-gray-800">{selectedPayout.month}</strong></span>
                <span className="text-gray-300">•</span>
                <span>Payable: <strong className="text-emerald-600">{selectedPayout.payable_minutes} mins</strong></span>
                <span className="text-gray-300">•</span>
                <span>Total: <strong className="text-gray-800 font-bold">₹{selectedPayout.amount}</strong></span>
                {parseFloat(selectedPayout.total_paid_amount || 0) > 0 && (
                  <>
                    <span className="text-gray-300">•</span>
                    <span className="text-cyan-800 font-medium">Midway Paid: <strong>₹{selectedPayout.total_paid_amount}</strong></span>
                  </>
                )}
                <span className="text-gray-300">•</span>
                <span>Pending: <strong className="text-emerald-700 text-sm font-bold">₹{selectedPayout.remaining_amount !== undefined ? selectedPayout.remaining_amount : selectedPayout.amount}</strong></span>
              </div>
              <div className="flex items-center gap-2.5">
                {selectedPayout.status === "PAID" && (
                  <Button
                    type="primary"
                    icon={<CheckCircleOutlined />}
                    onClick={handleOpenApprovalModal}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold px-4"
                  >
                    Approve Payout
                  </Button>
                )}
                <Button
                  onClick={() => setBreakdownModalVisible(false)}
                  className="rounded-xl px-5 text-xs font-medium"
                >
                  Close
                </Button>
              </div>
            </div>
          ) : null
        }
        width={940}
        centered
        destroyOnClose
        className="max-w-[95vw]"
      >
        {detailLoading || !selectedPayout ? (
          <div className="flex flex-col items-center justify-center p-16 space-y-3">
            <Spin size="large" />
            <span className="text-xs text-gray-400">Loading payout calculation details...</span>
          </div>
        ) : (() => {
          const teachingSessions = selectedPayout.lines?.filter((l) => l.line_type === "SESSION") || [];
          const deductionLines = selectedPayout.lines?.filter((l) => l.line_type !== "SESSION") || [];

          return (
            <div className="space-y-4 my-1">
              {/* TOP HERO: Payout Mathematical Formula & Overview Card */}
              <div className="bg-gradient-to-r from-orange-50/80 via-amber-50/50 to-orange-50/80 border border-orange-200/90 rounded-2xl p-4 shadow-2xs">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {/* 1. Completed Teaching Duration */}
                  <div className="bg-white/95 rounded-xl p-3 border border-orange-100/90 flex flex-col justify-between shadow-2xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                        Completed Teaching
                      </span>
                      <ClockCircleOutlined className="text-blue-500 text-sm" />
                    </div>
                    <div className="mt-1">
                      <span className="text-2xl font-black text-gray-900">
                        {selectedPayout.total_minutes}
                      </span>
                      <span className="text-xs text-gray-500 font-medium ml-1">mins</span>
                    </div>
                    <div className="text-[11px] text-gray-400 mt-0.5">
                      {teachingSessions.length} {teachingSessions.length === 1 ? "session" : "sessions"}
                    </div>
                  </div>

                  {/* 2. Refund Deductions */}
                  <div className="bg-white/95 rounded-xl p-3 border border-orange-100/90 flex flex-col justify-between shadow-2xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                        Refund Deductions
                      </span>
                      <RollbackOutlined className="text-rose-500 text-sm" />
                    </div>
                    <div className="mt-1">
                      <span className={`text-2xl font-black ${selectedPayout.deduction_minutes > 0 ? "text-rose-600" : "text-gray-700"}`}>
                        {selectedPayout.deduction_minutes > 0 ? `-${selectedPayout.deduction_minutes}` : "0"}
                      </span>
                      <span className="text-xs text-gray-500 font-medium ml-1">mins</span>
                    </div>
                    <div className="text-[11px] text-gray-400 mt-0.5">
                      {deductionLines.length} {deductionLines.length === 1 ? "deduction" : "deductions"}
                    </div>
                  </div>

                  {/* 3. Payable Minutes */}
                  <div className="bg-white/95 rounded-xl p-3 border border-orange-100/90 flex flex-col justify-between shadow-2xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                        Payable Duration
                      </span>
                      <CheckCircleOutlined className="text-emerald-500 text-sm" />
                    </div>
                    <div className="mt-1">
                      <span className="text-2xl font-black text-emerald-600">
                        {selectedPayout.payable_minutes}
                      </span>
                      <span className="text-xs text-gray-500 font-medium ml-1">mins</span>
                    </div>
                    <div className="text-[11px] text-emerald-700/80 font-medium mt-0.5">
                      Net approved duration
                    </div>
                  </div>

                  {/* 4. Applied Rate & Final Total */}
                  <div className="bg-white/95 rounded-xl p-3 border border-orange-200 flex flex-col justify-between shadow-2xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                        {parseFloat(selectedPayout.total_paid_amount || 0) > 0 ? "Pending Balance" : "Total Amount"}
                      </span>
                      <DollarCircleOutlined className="text-emerald-600 text-sm" />
                    </div>
                    <div className="mt-1 flex items-baseline gap-1">
                      <span className="text-2xl font-black text-emerald-600">
                        ₹{selectedPayout.remaining_amount !== undefined ? selectedPayout.remaining_amount : selectedPayout.amount}
                      </span>
                      {parseFloat(selectedPayout.total_paid_amount || 0) > 0 && (
                        <span className="text-xs text-gray-400 font-medium">
                          / ₹{selectedPayout.amount}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between mt-0.5 text-[11px]">
                      <span className="text-gray-500">
                        ₹{formatRate(selectedPayout.hourly_rate_snapshot)}/hr <span className="text-gray-400 font-mono">(₹{formatRate(selectedPayout.per_minute_rate_snapshot)}/m)</span>
                      </span>
                      {parseFloat(selectedPayout.total_paid_amount || 0) > 0 && (
                        <Tag color="cyan" className="font-semibold text-[10px] py-0 px-1 rounded m-0">
                          Paid: ₹{selectedPayout.total_paid_amount}
                        </Tag>
                      )}
                      {selectedPayout.is_manually_adjusted && (
                        <Tag color="orange" className="font-semibold text-[9px] py-0 px-1 rounded m-0">
                          Adjusted
                        </Tag>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Action Required Alert (if PAID awaiting approval) */}
              {selectedPayout.status === "PAID" && (
                <Alert
                  type="info"
                  showIcon
                  icon={<CheckCircleOutlined className="text-emerald-600" />}
                  message="Payment Processed by Admin — Your Review & Approval Required"
                  description={
                    <div className="mt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                      <span>
                        Admin has disbursed compensation for this cycle. Please review the breakdown below and confirm approval.
                      </span>
                      <Button
                        type="primary"
                        size="small"
                        icon={<CheckOutlined />}
                        onClick={handleOpenApprovalModal}
                        className="bg-emerald-600 hover:bg-emerald-700 border-none rounded-lg text-xs font-semibold shrink-0"
                      >
                        Approve Payout
                      </Button>
                    </div>
                  }
                  className="rounded-xl border-emerald-200 bg-emerald-50/60"
                />
              )}

              {/* Approved Banner */}
              {selectedPayout.status === "APPROVED" && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 flex items-center justify-between text-xs text-emerald-900">
                  <span className="flex items-center gap-1.5 font-medium">
                    <CheckCircleOutlined className="text-emerald-600" />
                    Payout approved by you on{" "}
                    <strong>{selectedPayout.faculty_approved_at ? dayjs(selectedPayout.faculty_approved_at).format("DD MMM YYYY, hh:mm A") : "—"}</strong>
                  </span>
                  {selectedPayout.faculty_remarks && (
                    <span className="italic text-gray-600">&ldquo;{selectedPayout.faculty_remarks}&rdquo;</span>
                  )}
                </div>
              )}

              {/* TABS FOR BREAKDOWN DETAILS (Matching Admin Exactly) */}
              <Tabs
                defaultActiveKey="sessions"
                className="payout-breakdown-tabs"
                items={[
                  {
                    key: "sessions",
                    label: (
                      <span className="flex items-center gap-1.5 font-medium text-xs">
                        <ClockCircleOutlined />
                        Completed Sessions
                        <Tag className="rounded-full text-[10px] px-1.5 py-0 font-bold bg-gray-100 text-gray-700 border-none m-0 ml-1">
                          {teachingSessions.length}
                        </Tag>
                      </span>
                    ),
                    children: (
                      <div className="space-y-3 pt-1">
                        <Table
                          size="small"
                          rowClassName="hover:bg-gray-50/80 transition-colors"
                          className="tablestyles [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-2 [&_.ant-table-thead>tr>th]:!py-2 [&_.ant-table-thead>tr>th]:!whitespace-nowrap border border-gray-100 rounded-xl overflow-hidden"
                          pagination={false}
                          rowKey="id"
                          dataSource={teachingSessions}
                          columns={[
                            {
                              title: "Date & Time",
                              dataIndex: "session_date",
                              key: "session_date",
                              width: 175,
                              sorter: (a, b) => (a.session_date || "").localeCompare(b.session_date || ""),
                              render: (d, line) => (
                                <div className="space-y-0.5">
                                  <span className="font-medium text-gray-800 flex items-center gap-1.5">
                                    <CalendarOutlined className="text-gray-400 text-xs" />
                                    {d ? dayjs(d).format("DD MMM YYYY") : "N/A"}
                                  </span>
                                  {line.session_time && (
                                    <div className="text-[11px] text-gray-500 pl-4">{line.session_time}</div>
                                  )}
                                </div>
                              ),
                            },
                            {
                              title: "Session Title",
                              dataIndex: "session_title",
                              key: "session_title",
                              sorter: (a, b) => (a.session_title || "").localeCompare(b.session_title || ""),
                              render: (t, line) => (
                                <span className="font-semibold text-gray-900">
                                  {t || line.course_subject_name || "Tutoring Session"}
                                </span>
                              ),
                            },
                            {
                              title: "Course / Subject",
                              dataIndex: "course_subject_name",
                              key: "course_subject_name",
                              sorter: (a, b) => (a.course_subject_name || "").localeCompare(b.course_subject_name || ""),
                              render: (name) => <span className="font-medium text-gray-700">{name}</span>,
                            },
                            {
                              title: "Type",
                              dataIndex: "session_type",
                              key: "session_type",
                              width: 120,
                              render: (t) => (
                                <Tag color={t === "GROUP" ? "cyan" : "geekblue"} className="font-medium rounded-md">
                                  {t === "GROUP" ? "Group" : "1 on 1"}
                                </Tag>
                              ),
                            },
                            {
                              title: "Duration",
                              dataIndex: "minutes",
                              key: "minutes",
                              width: 130,
                              align: "right",
                              sorter: (a, b) => (a.minutes || 0) - (b.minutes || 0),
                              render: (m, line) => (
                                <div className="flex items-center justify-end gap-1.5">
                                  <span className="font-bold text-gray-900">{m} mins</span>
                                  {line.is_duration_adjusted && (
                                    <Tooltip title={`Scheduled: ${line.scheduled_minutes || '—'}m | Actual: ${m}m`}>
                                      <Tag color="orange" className="text-[10px] py-0 px-1 font-semibold rounded cursor-pointer m-0">
                                        Adjusted
                                      </Tag>
                                    </Tooltip>
                                  )}
                                </div>
                              ),
                            },
                          ]}
                          summary={() => (
                            <Table.Summary fixed>
                              <Table.Summary.Row className="bg-gray-50/70 font-semibold text-xs text-gray-800">
                                <Table.Summary.Cell index={0} colSpan={4}>
                                  Total Completed Teaching Duration
                                </Table.Summary.Cell>
                                <Table.Summary.Cell index={1} align="right">
                                  <span className="text-sm font-bold text-gray-900">
                                    {selectedPayout.total_minutes} mins
                                  </span>
                                </Table.Summary.Cell>
                              </Table.Summary.Row>
                            </Table.Summary>
                          )}
                          locale={{
                            emptyText: (
                              <Empty
                                image={Empty.PRESENTED_IMAGE_SIMPLE}
                                description="No completed sessions in this month."
                              />
                            ),
                          }}
                        />

                        {/* Not Counted Past Sessions Warning */}
                        {selectedPayout.not_counted_sessions && selectedPayout.not_counted_sessions.length > 0 && (
                          <Alert
                            type="warning"
                            showIcon
                            icon={<WarningOutlined className="text-orange-500" />}
                            className="rounded-xl border-orange-200 bg-orange-50/60"
                            message={
                              <span className="font-semibold text-orange-950 text-xs">
                                Not Counted Past Sessions ({selectedPayout.not_counted_sessions.length})
                              </span>
                            }
                            description={
                              <div className="space-y-1.5 mt-1.5">
                                <p className="text-xs text-orange-900/80 m-0">
                                  The following sessions in {selectedPayout.month} were NOT completed (SCHEDULED, MISSED, or CANCELLED) and are excluded from payout:
                                </p>
                                <div className="max-h-32 overflow-y-auto border border-orange-200/80 rounded-lg bg-white p-2 divide-y divide-gray-100">
                                  {selectedPayout.not_counted_sessions.map((unc, idx) => (
                                    <div key={idx} className="flex justify-between items-center py-1 text-xs">
                                      <div>
                                        {unc.session_title && (
                                          <span className="font-bold text-gray-900 mr-2">{unc.session_title}</span>
                                        )}
                                        <span className="font-semibold text-gray-800">
                                          {unc.session_date} ({unc.start_time} - {unc.end_time})
                                        </span>
                                        <span className="text-gray-500 ml-2">{unc.course_subject_name}</span>
                                      </div>
                                      <div className="flex items-center gap-2">
                                        <Tag color="volcano" className="m-0 text-[10px]">{unc.status}</Tag>
                                        <span className="text-gray-500 font-mono">{unc.duration_minutes}m</span>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            }
                          />
                        )}
                      </div>
                    ),
                  },
                  {
                    key: "deductions",
                    label: (
                      <span className="flex items-center gap-1.5 font-medium text-xs">
                        <RollbackOutlined />
                        Refund Deductions
                        <Tag className={`rounded-full text-[10px] px-1.5 py-0 font-bold border-none m-0 ml-1 ${deductionLines.length > 0 ? "bg-rose-100 text-rose-700" : "bg-gray-100 text-gray-700"}`}>
                          {deductionLines.length}
                        </Tag>
                      </span>
                    ),
                    children: (
                      <div className="space-y-3 pt-1">
                        <Table
                          size="small"
                          rowClassName="hover:bg-gray-50/80 transition-colors"
                          className="tablestyles [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-2 [&_.ant-table-thead>tr>th]:!py-2 [&_.ant-table-thead>tr>th]:!whitespace-nowrap border border-gray-100 rounded-xl overflow-hidden"
                          pagination={false}
                          rowKey="id"
                          dataSource={deductionLines}
                          columns={[
                            {
                              title: "Student Name",
                              dataIndex: "student_name",
                              key: "student_name",
                              sorter: (a, b) => (a.student_name || "").localeCompare(b.student_name || ""),
                              render: (name) => <span className="font-semibold text-gray-900">{name}</span>,
                            },
                            {
                              title: "Session",
                              key: "session_info",
                              render: (_, line) => (
                                <div className="space-y-0.5 text-xs">
                                  <div className="font-semibold text-gray-900">
                                    {line.session_title || line.course_subject_name || "Tutoring Session"}
                                  </div>
                                  {(line.session_date || line.session_time) && (
                                    <div className="text-[11px] text-gray-500">
                                      {line.session_date ? dayjs(line.session_date).format("DD MMM YYYY") : ""}
                                      {line.session_time ? ` · ${line.session_time}` : ""}
                                    </div>
                                  )}
                                </div>
                              ),
                            },
                            {
                              title: "Refund Reason",
                              dataIndex: "refund_reason",
                              key: "refund_reason",
                              render: (r) => <span className="text-xs text-gray-600">{r || "No reason specified"}</span>,
                            },
                            {
                              title: "Type",
                              dataIndex: "is_carryover",
                              key: "is_carryover",
                              width: 140,
                              render: (co) => (
                                co ? <Tag color="magenta">Carry-over</Tag> : <Tag color="orange">Month Refund</Tag>
                              ),
                            },
                            {
                              title: "Deduction",
                              dataIndex: "minutes",
                              key: "minutes",
                              width: 130,
                              align: "right",
                              sorter: (a, b) => (a.minutes || 0) - (b.minutes || 0),
                              render: (m) => <span className="font-bold text-rose-600">-{m} mins</span>,
                            },
                          ]}
                          summary={() => (
                            <Table.Summary fixed>
                              <Table.Summary.Row className="bg-gray-50/70 font-semibold text-xs text-gray-800">
                                <Table.Summary.Cell index={0} colSpan={4}>
                                  Total Refund Deductions
                                </Table.Summary.Cell>
                                <Table.Summary.Cell index={1} align="right">
                                  <span className="text-sm font-bold text-rose-600">
                                    -{selectedPayout.deduction_minutes || 0} mins
                                  </span>
                                </Table.Summary.Cell>
                              </Table.Summary.Row>
                            </Table.Summary>
                          )}
                          locale={{
                            emptyText: (
                              <Empty
                                image={Empty.PRESENTED_IMAGE_SIMPLE}
                                description="No refund deductions for this month."
                              />
                            ),
                          }}
                        />
                      </div>
                    ),
                  },
                  {
                    key: "history",
                    label: (
                      <span className="flex items-center gap-1.5 font-medium text-xs">
                        <ClockCircleOutlined />
                        Disbursement & Audit
                        {(selectedPayout.adjustments?.length > 0 || selectedPayout.status === "PAID" || selectedPayout.status === "APPROVED") && (
                          <span className="w-2 h-2 rounded-full bg-[#f59403]"></span>
                        )}
                      </span>
                    ),
                    children: (
                      <div className="space-y-4 pt-1">
                        {/* Payout Transaction Ledger & Activity */}
                        <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-2xs space-y-3">
                          <div className="flex items-center justify-between">
                            <h4 className="text-xs font-bold text-gray-800 uppercase tracking-wider m-0 flex items-center gap-1.5">
                              <HistoryOutlined className="text-[#0071BC]" />
                              Payout Transaction Ledger ({selectedPayout.transactions?.length || 0})
                            </h4>
                            <div className="text-xs font-semibold text-gray-600">
                              Pending Balance: <span className="text-emerald-600 font-bold">₹{selectedPayout.remaining_amount !== undefined ? selectedPayout.remaining_amount : selectedPayout.amount}</span>
                            </div>
                          </div>
                          {selectedPayout.transactions && selectedPayout.transactions.length > 0 ? (
                            <Table
                              size="small"
                              rowKey="id"
                              dataSource={selectedPayout.transactions}
                              pagination={false}
                              className="tablestyles [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-1.5 [&_.ant-table-thead>tr>th]:!py-1.5 border border-gray-100 rounded-lg overflow-hidden"
                              columns={[
                                {
                                  title: "Date",
                                  key: "date",
                                  width: 120,
                                  render: (_, t) => (
                                    <span className="text-xs font-medium text-gray-700">
                                      {t.payment_date ? dayjs(t.payment_date).format("DD MMM YYYY") : dayjs(t.created_at).format("DD MMM YYYY")}
                                    </span>
                                  ),
                                },
                                {
                                  title: "Type",
                                  dataIndex: "transaction_type",
                                  key: "transaction_type",
                                  width: 130,
                                  render: (type) => {
                                    switch (type) {
                                      case "EARNING":
                                        return <Tag color="blue" className="text-[11px] py-0 px-1.5 m-0 font-medium"><PlusCircleOutlined className="mr-1" /> Earning</Tag>;
                                      case "MIDWAY_PAYMENT":
                                        return <Tag color="cyan" className="text-[11px] py-0 px-1.5 m-0 font-medium"><ClockCircleOutlined className="mr-1" /> Midway</Tag>;
                                      case "FINAL_PAYOUT":
                                        return <Tag color="purple" className="text-[11px] py-0 px-1.5 m-0 font-medium"><CheckCircleOutlined className="mr-1" /> Final</Tag>;
                                      case "ADJUSTMENT":
                                        return <Tag color="orange" className="text-[11px] py-0 px-1.5 m-0 font-medium"><EditOutlined className="mr-1" /> Adjust</Tag>;
                                      default:
                                        return <Tag className="text-[11px] m-0">{type}</Tag>;
                                    }
                                  },
                                },
                                {
                                  title: "Reference / Notes",
                                  key: "details",
                                  render: (_, t) => (
                                    <div className="text-xs">
                                      {t.payment_mode ? <span className="text-gray-600 text-[11px] font-medium">{t.payment_mode} </span> : null}
                                      {t.notes ? <span className="text-gray-500 italic text-[11px] block">{t.notes}</span> : null}
                                      {!t.payment_mode && !t.notes && <span className="text-gray-400">—</span>}
                                    </div>
                                  ),
                                },
                                {
                                  title: "Amount",
                                  key: "amount",
                                  align: "right",
                                  width: 110,
                                  render: (_, t) => {
                                    const isCredit = t.entry_type === "CREDIT";
                                    return (
                                      <span className={`font-mono font-bold text-xs ${isCredit ? "text-emerald-600" : "text-rose-600"}`}>
                                        {isCredit ? "+" : "-"}₹{parseFloat(t.amount || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                                      </span>
                                    );
                                  },
                                },
                                {
                                  title: "Running Bal",
                                  dataIndex: "running_balance",
                                  key: "running_balance",
                                  align: "right",
                                  width: 110,
                                  render: (bal) => (
                                    <span className="font-mono font-bold text-xs text-gray-800">
                                      ₹{parseFloat(bal || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                                    </span>
                                  ),
                                },
                                {
                                  title: "Proof",
                                  key: "proof",
                                  width: 70,
                                  render: (_, t) =>
                                    t.has_proof ? (
                                      <Button
                                        size="small"
                                        type="link"
                                        icon={<DownloadOutlined />}
                                        href={t.proof_url}
                                        target="_blank"
                                        className="text-xs p-0 text-[#0071BC]"
                                      >
                                        Receipt
                                      </Button>
                                    ) : (
                                      <span className="text-gray-400 text-xs">—</span>
                                    ),
                                },
                              ]}
                            />
                          ) : (
                            <div className="text-xs text-gray-400 italic py-1">
                              No ledger transactions recorded yet for this payout.
                            </div>
                          )}
                        </div>

                        {/* Payment Disbursement Information */}
                        {(selectedPayout.status === "PAID" || selectedPayout.status === "APPROVED") ? (
                          <div className="bg-emerald-50/40 border border-emerald-200/80 rounded-xl p-4 space-y-3">
                            <div className="flex items-center justify-between">
                              <h4 className="text-xs font-bold text-emerald-900 uppercase tracking-wider m-0 flex items-center gap-1.5">
                                <CheckCircleOutlined className="text-emerald-600" />
                                Payment Disbursement Details
                              </h4>
                              <Tag color="green" className="m-0 font-semibold">PAID</Tag>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs bg-white p-3 rounded-lg border border-emerald-100">
                              <div>
                                <span className="text-gray-400 block text-[11px]">Payment Date</span>
                                <span className="font-semibold text-gray-800">
                                  {selectedPayout.paid_date ? dayjs(selectedPayout.paid_date).format("DD MMM YYYY") : "—"}
                                </span>
                              </div>
                              <div>
                                <span className="text-gray-400 block text-[11px]">Payment Mode</span>
                                <span className="font-semibold text-gray-800">
                                  {selectedPayout.payment_mode || "—"}
                                </span>
                              </div>
                              <div>
                                <span className="text-gray-400 block text-[11px]">Payment Receipt Proof</span>
                                {selectedPayout.proof_url ? (
                                  <a
                                    href={selectedPayout.proof_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-[#0071BC] font-semibold flex items-center gap-1 hover:underline mt-0.5"
                                  >
                                    <DownloadOutlined /> Download Receipt
                                  </a>
                                ) : (
                                  <span className="text-gray-400 italic">No receipt attached</span>
                                )}
                              </div>
                              {selectedPayout.payment_note && (
                                <div className="sm:col-span-3 pt-2 border-t border-gray-100">
                                  <span className="text-gray-400 block text-[11px]">Admin Remarks / Note</span>
                                  <span className="text-gray-700 italic">&ldquo;{selectedPayout.payment_note}&rdquo;</span>
                                </div>
                              )}
                            </div>
                          </div>
                        ) : null}

                        {/* Faculty Approval Status */}
                        {selectedPayout.status === "APPROVED" && (
                          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-xs text-emerald-900">
                            <span className="font-bold">Faculty Acknowledged & Approved</span>
                            <div className="text-[11px] text-emerald-700 mt-0.5">
                              Approved on {dayjs(selectedPayout.faculty_approved_at).format("DD MMM YYYY, hh:mm A")}
                              {selectedPayout.faculty_remarks && (
                                <span> • Remarks: &ldquo;{selectedPayout.faculty_remarks}&rdquo;</span>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Adjustments */}
                        {selectedPayout.adjustments && selectedPayout.adjustments.length > 0 && (
                          <div className="bg-amber-50/60 border border-amber-200 rounded-xl p-3 space-y-2">
                            <h5 className="text-xs font-bold text-amber-900 m-0">
                              Manual Audit Adjustments ({selectedPayout.adjustments.length})
                            </h5>
                            <div className="divide-y divide-amber-200/60 text-xs">
                              {selectedPayout.adjustments.map((adj, i) => (
                                <div key={i} className="py-1.5 flex justify-between items-center">
                                  <div>
                                    <span className="font-medium text-gray-800">{adj.reason}</span>
                                    {adj.session_title && (
                                      <span className="text-gray-600 text-[11px] ml-2">
                                        ({adj.session_title}{adj.session_time ? ` · ${adj.session_time}` : ""})
                                      </span>
                                    )}
                                    <span className="text-gray-400 text-[11px] ml-2">by {adj.adjusted_by_name || "Admin"}</span>
                                  </div>
                                  <span className="font-mono font-bold text-amber-800">
                                    ₹{adj.previous_amount} → ₹{adj.new_amount}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    ),
                  },
                ]}
              />
            </div>
          );
        })()}
      </Modal>

      {/* ========================================================================
          PAYOUT APPROVAL MODAL (Faculty Confirmation)
      ======================================================================== */}
      <Modal
        title={
          <div className="flex items-center gap-2 text-base font-bold text-emerald-700">
            <CheckCircleOutlined className="text-emerald-600" />
            Acknowledge & Approve Payout
          </div>
        }
        open={approvalModalVisible}
        onCancel={() => setApprovalModalVisible(false)}
        onOk={handleConfirmApproval}
        confirmLoading={approving}
        okText="Confirm & Approve"
        cancelText="Cancel"
        okButtonProps={{
          className: "bg-emerald-600 hover:bg-emerald-700 border-none font-semibold",
        }}
        width={480}
        centered
      >
        <div className="space-y-3 py-2 text-xs text-gray-700">
          <p className="m-0 leading-relaxed">
            Please confirm that you have reviewed the teaching sessions and payout amount for{" "}
            <strong>{selectedPayout?.month}</strong> (
            <span className="text-emerald-700 font-bold">
              ₹{selectedPayout?.amount}
            </span>
            ). Once approved, this payout record will be permanently finalized and settled.
          </p>

          <div>
            <label className="block font-semibold text-gray-800 mb-1">
              Remarks / Comments:
            </label>
            <TextArea
              rows={3}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="e.g. Verified with my teaching log. Thank you."
              maxLength={500}
              className="rounded-xl text-xs"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
