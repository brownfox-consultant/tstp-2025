"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  Card,
  Table,
  Button,
  Input,
  Modal,
  Form,
  Select,
  InputNumber,
  Tag,
  message,
  Empty,
  Spin,
  Tooltip,
  Tabs,
  Badge,
  Alert,
  Drawer,
  DatePicker,
  Upload,
  Divider,
  Statistic,
  Row,
  Col,
  Collapse,
  Segmented,
  Dropdown,
} from "antd";
import {
  DollarCircleOutlined,
  SearchOutlined,
  EyeOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  ExclamationCircleOutlined,
  UploadOutlined,
  DownloadOutlined,
  RollbackOutlined,
  EditOutlined,
  InfoCircleOutlined,
  FilePdfOutlined,
  FileImageOutlined,
  WarningOutlined,
  UserOutlined,
  CalendarOutlined,
  CheckOutlined,
  HistoryOutlined,
  PlusCircleOutlined,
  ArrowUpOutlined,
  ArrowDownOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { useParams } from "next/navigation";
import {
  getAdminPayouts,
  getAdminPayoutDetail,
  markPayoutPaid,
  recordMidwayPayout,
  undoPayoutPayment,
  getFacultyRates,
  updateFacultyRate,
  adjustPayout,
  getAdminPayoutLedger,
  getPayoutTransactions,
} from "@/app/services/payoutService";
import PayoutOverviewTab from "@/components/PayoutOverviewTab";
import PayoutAnalyticsTab from "@/components/PayoutAnalyticsTab";
import PayoutFilterBar from "@/components/PayoutFilterBar";
import usePayoutModuleControls from "@/hooks/usePayoutModuleControls";

const { TextArea } = Input;

// ==============================================================================
// Year and Month-wise Collapsible Payouts Component
// ==============================================================================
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
      const w = typeof col.width === "number" ? col.width : 160;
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
                {monthRecords.length} Faculty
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
              columns={columns}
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
// Main Admin Faculty Payouts Page
// ==============================================================================
export default function AdminFacultyPayoutsPage() {
  const params = useParams();

  const controls = usePayoutModuleControls({ role: "ADMIN", defaultTab: "overview" });
  const {
    activeTab,
    setActiveTab,
    overviewFacultyId,
    setOverviewFacultyId,
    overviewMonthLimit,
    setOverviewMonthLimit,
    payableSearch,
    setPayableSearch,
    debouncedPayableSearch,
    paidSearch,
    setPaidSearch,
    debouncedPaidSearch,
    allSearch,
    setAllSearch,
    allStatusFilter,
    setAllStatusFilter,
    ledgerSearch,
    setLedgerSearch,
    debouncedLedgerSearch,
    ledgerFacultyFilter,
    setLedgerFacultyFilter,
    ledgerTypeFilter,
    setLedgerTypeFilter,
    ledgerDateRange,
    setLedgerDateRange,
    ratesSearch,
    setRatesSearch,
    analyticsSearch,
    setAnalyticsSearch,
    analyticsReportType,
    setAnalyticsReportType,
    exporting,
    handleExportAnalytics,
    handleReset: handleControlReset,
  } = controls;

  // Summary Metadata
  const [metaData, setMetaData] = useState({
    pending_count: 0,
    total_payable_amount: "0.00",
    total_paid_amount: "0.00",
  });

  // ----------------------------------------------------------------------------
  // TAB 1: PAYABLE STATE
  // ----------------------------------------------------------------------------
  const [payableData, setPayableData] = useState([]);
  const [payableLoading, setPayableLoading] = useState(false);
  const [payablePagination, setPayablePagination] = useState({ current: 1, pageSize: 15 });

  // ----------------------------------------------------------------------------
  // TAB 2: PAID (COMPLETED) STATE
  // ----------------------------------------------------------------------------
  const [paidData, setPaidData] = useState([]);
  const [paidLoading, setPaidLoading] = useState(false);

  // ----------------------------------------------------------------------------
  // TAB 3: ALL PAYOUTS STATE
  // ----------------------------------------------------------------------------
  const [allData, setAllData] = useState([]);
  const [allLoading, setAllLoading] = useState(false);

  // ----------------------------------------------------------------------------
  // TAB 4: FACULTY RATES STATE
  // ----------------------------------------------------------------------------
  const [facultyRates, setFacultyRates] = useState([]);
  const [ratesLoading, setRatesLoading] = useState(false);
  const [ratesPagination, setRatesPagination] = useState({ current: 1, pageSize: 15 });
  const [rateModalVisible, setRateModalVisible] = useState(false);
  const [selectedFacultyForRate, setSelectedFacultyForRate] = useState(null);
  const [rateSubmitting, setRateSubmitting] = useState(false);
  const [rateForm] = Form.useForm();

  // ----------------------------------------------------------------------------
  // COMMON MODAL STATES
  // ----------------------------------------------------------------------------
  const [breakdownModalVisible, setBreakdownModalVisible] = useState(false);
  const drawerVisible = breakdownModalVisible;
  const setDrawerVisible = setBreakdownModalVisible;
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedPayout, setSelectedPayout] = useState(null);

  const [payModalVisible, setPayModalVisible] = useState(false);
  const [payoutToPay, setPayoutToPay] = useState(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payDate, setPayDate] = useState(dayjs());
  const [payMode, setPayMode] = useState("BANK_TRANSFER");
  const [payReference, setPayReference] = useState("");
  const [payNote, setPayNote] = useState("");
  const [paySubmitting, setPaySubmitting] = useState(false);
  const [proofFileList, setProofFileList] = useState([]);

  // Midway Payout Modal state
  const [midwayModalVisible, setMidwayModalVisible] = useState(false);
  const [midwayPayoutTarget, setMidwayPayoutTarget] = useState(null);
  const [midwayAmount, setMidwayAmount] = useState(0);
  const [midwayDate, setMidwayDate] = useState(dayjs());
  const [midwayMode, setMidwayMode] = useState("BANK_TRANSFER");
  const [midwayReference, setMidwayReference] = useState("");
  const [midwayNote, setMidwayNote] = useState("");
  const [midwayFileList, setMidwayFileList] = useState([]);
  const [midwaySubmitting, setMidwaySubmitting] = useState(false);

  // Transaction Ledger state
  const [ledgerData, setLedgerData] = useState([]);
  const [ledgerSummary, setLedgerSummary] = useState({
    total_earned: "0.00",
    total_paid: "0.00",
    total_midway: "0.00",
    total_final: "0.00",
    pending_balance: "0.00",
  });
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerPagination, setLedgerPagination] = useState({ current: 1, pageSize: 15, total: 0 });

  // Payout Amount Adjust Modal state
  const [adjustModalVisible, setAdjustModalVisible] = useState(false);
  const [adjustingPayout, setAdjustingPayout] = useState(false);
  const [adjustNewAmount, setAdjustNewAmount] = useState(0);
  const [adjustReason, setAdjustReason] = useState("");

  // ============================================================================
  // DATA FETCHING HANDLERS
  // ============================================================================

  // Fetch Payable Payouts (All READY payouts eligible for payment)
  const fetchPayablePayouts = useCallback(async () => {
    setPayableLoading(true);
    try {
      const res = await getAdminPayouts({
        tab: "payable",
        month: "all",
        search: debouncedPayableSearch.trim(),
      });
      setPayableData(res.data?.results || []);
      setMetaData((prev) => ({
        ...prev,
        pending_count: res.data?.pending_count || 0,
        total_payable_amount: res.data?.total_payable_amount || "0.00",
      }));
    } catch (err) {
      console.error("Error fetching payable payouts:", err);
      message.error(err.response?.data?.error || "Failed to load payable payouts.");
    } finally {
      setPayableLoading(false);
    }
  }, [debouncedPayableSearch]);

  // Fetch Paid Payouts across all months
  const fetchPaidPayouts = useCallback(async () => {
    setPaidLoading(true);
    try {
      const res = await getAdminPayouts({
        tab: "paid",
        month: "all",
        search: debouncedPaidSearch.trim(),
      });
      setPaidData(res.data?.results || []);
      setMetaData((prev) => ({
        ...prev,
        total_paid_amount: res.data?.total_paid_amount || "0.00",
      }));
    } catch (err) {
      console.error("Error fetching paid payouts:", err);
      message.error("Failed to load completed paid payouts.");
    } finally {
      setPaidLoading(false);
    }
  }, [debouncedPaidSearch]);

  // Fetch All Payouts across all months
  const fetchAllPayouts = useCallback(async () => {
    setAllLoading(true);
    try {
      const res = await getAdminPayouts({
        tab: "all",
        month: "all",
      });
      setAllData(res.data?.results || []);
    } catch (err) {
      console.error("Error fetching all payouts:", err);
      message.error("Failed to load all payouts.");
    } finally {
      setAllLoading(false);
    }
  }, []);

  // Fetch Faculty Rates
  const fetchRates = useCallback(async () => {
    setRatesLoading(true);
    try {
      const res = await getFacultyRates();
      setFacultyRates(res.data || []);
    } catch (err) {
      console.error("Error fetching rates:", err);
      message.error("Failed to load faculty rates.");
    } finally {
      setRatesLoading(false);
    }
  }, []);

  // Fetch Transaction Ledger
  const fetchLedger = useCallback(async () => {
    setLedgerLoading(true);
    try {
      const params = {
        page: ledgerPagination.current,
        page_size: ledgerPagination.pageSize,
      };
      if (ledgerFacultyFilter && ledgerFacultyFilter !== "ALL") {
        params.faculty_id = ledgerFacultyFilter;
      }
      if (ledgerTypeFilter && ledgerTypeFilter !== "ALL") {
        params.transaction_type = ledgerTypeFilter;
      }
      if (debouncedLedgerSearch && debouncedLedgerSearch.trim()) {
        params.search = debouncedLedgerSearch.trim();
      }
      if (ledgerDateRange && ledgerDateRange[0] && ledgerDateRange[1]) {
        params.start_date = ledgerDateRange[0].format("YYYY-MM-DD");
        params.end_date = ledgerDateRange[1].format("YYYY-MM-DD");
      }
      const res = await getAdminPayoutLedger(params);
      setLedgerData(res.data?.results || []);
      if (res.data?.summary) {
        setLedgerSummary(res.data.summary);
      }
      setLedgerPagination((prev) => ({ ...prev, total: res.data?.count || 0 }));
    } catch (err) {
      console.error("Error fetching ledger:", err);
      message.error("Failed to load transaction ledger.");
    } finally {
      setLedgerLoading(false);
    }
  }, [ledgerPagination.current, ledgerPagination.pageSize, ledgerFacultyFilter, ledgerTypeFilter, debouncedLedgerSearch, ledgerDateRange]);

  const handleReset = useCallback(() => {
    handleControlReset();
    if (activeTab === "payable") {
      setPayablePagination((p) => ({ ...p, current: 1 }));
    } else if (activeTab === "ledger") {
      setLedgerPagination((p) => ({ ...p, current: 1 }));
    } else if (activeTab === "rates") {
      setRatesPagination((p) => ({ ...p, current: 1 }));
    }
  }, [handleControlReset, activeTab]);

  // Trigger load depending on active tab
  useEffect(() => {
    if (activeTab === "overview") {
      fetchAllPayouts();
      if (facultyRates.length === 0) {
        fetchRates();
      }
    } else if (activeTab === "payable") {
      fetchPayablePayouts();
    } else if (activeTab === "paid") {
      fetchPaidPayouts();
    } else if (activeTab === "all") {
      fetchAllPayouts();
    } else if (activeTab === "rates") {
      fetchRates();
    } else if (activeTab === "ledger") {
      fetchLedger();
      if (facultyRates.length === 0) {
        fetchRates();
      }
    } else if (activeTab === "analytics") {
      fetchAllPayouts();
      fetchLedger();
      fetchRates();
    }
  }, [activeTab, fetchPayablePayouts, fetchPaidPayouts, fetchAllPayouts, fetchRates, fetchLedger, facultyRates.length]);

  const handleTabChange = (key) => {
    setActiveTab(key);
  };

  // Midway Payout Handlers
  const handleOpenMidwayModal = (payoutRecord = null) => {
    const totalMin = parseInt(payoutRecord?.total_minutes, 10) || 0;
    if (totalMin <= 0) {
      message.error("Cannot disburse midway payout: there are no completed sessions for this payout period.");
      return;
    }
    const maxPending = payoutRecord
      ? parseFloat(payoutRecord.remaining_amount !== undefined ? payoutRecord.remaining_amount : payoutRecord.amount) || 0
      : 0;
    if (maxPending <= 0) {
      message.error("Cannot disburse midway payout: eligible pending balance is ₹0.00.");
      return;
    }
    setMidwayPayoutTarget(payoutRecord);
    setMidwayAmount(maxPending);
    setMidwayDate(dayjs());
    setMidwayMode("BANK_TRANSFER");
    setMidwayReference("");
    setMidwayNote("");
    setMidwayFileList([]);
    setMidwayModalVisible(true);
  };

  const handleConfirmMidwayPayout = async () => {
    if (!midwayPayoutTarget) {
      message.error("Please select a target payout record.");
      return;
    }
    const maxPending = parseFloat(
      midwayPayoutTarget.remaining_amount !== undefined ? midwayPayoutTarget.remaining_amount : midwayPayoutTarget.amount
    ) || 0;

    const numAmount = typeof midwayAmount === "number"
      ? midwayAmount
      : parseFloat(String(midwayAmount).replace(/[^0-9.]/g, "")) || 0;

    if (!numAmount || numAmount <= 0) {
      message.error("Please enter a valid midway payment amount greater than zero.");
      return;
    }
    if (numAmount > maxPending) {
      message.error(`Midway payment of ₹${numAmount} cannot exceed pending balance of ₹${maxPending}.`);
      return;
    }

    setMidwaySubmitting(true);
    try {
      const formData = new FormData();
      formData.append("amount", numAmount.toFixed(2));
      if (midwayDate) {
        formData.append("paid_date", midwayDate.format("YYYY-MM-DD"));
      }
      formData.append("payment_reference", midwayReference.trim());
      formData.append("payment_mode", midwayMode);
      formData.append("payment_note", midwayNote.trim());
      if (midwayFileList.length > 0 && midwayFileList[0].originFileObj) {
        formData.append("proof_file", midwayFileList[0].originFileObj);
      }

      const res = await recordMidwayPayout(midwayPayoutTarget.id, formData);
      message.success(res.data?.message || `Midway payment of ₹${numAmount} recorded successfully.`);
      setMidwayModalVisible(false);

      // Refresh data
      fetchAllPayouts();
      fetchPayablePayouts();
      fetchPaidPayouts();
      fetchLedger();
      if (breakdownModalVisible && selectedPayout?.id === midwayPayoutTarget.id) {
        handleOpenDetail(midwayPayoutTarget);
      }
    } catch (err) {
      console.error("Midway pay error:", err);
      message.error(err.response?.data?.error || "Failed to disburse midway payout.");
    } finally {
      setMidwaySubmitting(false);
    }
  };

  // ============================================================================
  // DETAIL DRAWER & PAYMENT HANDLERS
  // ============================================================================

  const handleOpenDetail = async (record) => {
    const payoutId = typeof record === "object" ? record.id : record;
    setDetailLoading(true);
    setDrawerVisible(true);
    try {
      const res = await getAdminPayoutDetail(payoutId);
      setSelectedPayout(res.data);
    } catch (err) {
      message.error("Failed to load payout breakdown.");
      setDrawerVisible(false);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleOpenPayoutAdjust = (payoutRecord) => {
    setAdjustReason("");
    setAdjustNewAmount(parseFloat(payoutRecord.amount) || 0);
    setAdjustModalVisible(true);
  };

  const handleConfirmPayoutAdjust = async () => {
    if (!selectedPayout) return;
    const cleanAdjustAmount = typeof adjustNewAmount === "number"
      ? adjustNewAmount
      : parseFloat(String(adjustNewAmount).replace(/[^0-9.]/g, "")) || 0;

    if (cleanAdjustAmount === null || cleanAdjustAmount === undefined || cleanAdjustAmount < 0) {
      message.error("Please enter a valid non-negative amount.");
      return;
    }
    if (!adjustReason || !adjustReason.trim()) {
      message.error("Adjustment reason is mandatory.");
      return;
    }

    setAdjustingPayout(true);
    try {
      const res = await adjustPayout(selectedPayout.id, {
        adjustment_type: "AMOUNT",
        new_amount: cleanAdjustAmount,
        reason: adjustReason.trim(),
      });
      message.success("Payout amount adjusted successfully.");
      setAdjustModalVisible(false);
      if (res.data?.payout) {
        const updated = res.data.payout;
        setSelectedPayout(updated);
        if (payoutToPay && payoutToPay.id === updated.id) {
          setPayoutToPay(updated);
          const newMax = parseFloat(
            updated.remaining_amount !== undefined ? updated.remaining_amount : updated.amount
          ) || 0;
          setPayAmount(newMax);
        }
        if (midwayPayoutTarget && midwayPayoutTarget.id === updated.id) {
          setMidwayPayoutTarget(updated);
          const newMax = parseFloat(
            updated.remaining_amount !== undefined ? updated.remaining_amount : updated.amount
          ) || 0;
          setMidwayAmount(newMax);
        }
      } else {
        if (selectedPayout?.id) handleOpenDetail(selectedPayout.id);
      }
      // Refresh lists
      fetchPayablePayouts();
      fetchPaidPayouts();
      fetchAllPayouts();
    } catch (err) {
      message.error(err.response?.data?.error || "Failed to adjust payout amount.");
    } finally {
      setAdjustingPayout(false);
    }
  };

  const handleOpenPayModal = (record) => {
    const totalMin = parseInt(record?.total_minutes, 10) || 0;
    if (totalMin <= 0) {
      message.error("Cannot mark payout as paid: there are no completed sessions for this payout period.");
      return;
    }
    const maxPending = record
      ? parseFloat(record.remaining_amount !== undefined ? record.remaining_amount : record.amount) || 0
      : 0;
    if (maxPending <= 0) {
      message.error("No eligible pending balance to mark as paid.");
      return;
    }
    setPayoutToPay(record);
    setPayAmount(maxPending);
    setPayDate(dayjs());
    setPayMode("BANK_TRANSFER");
    setPayReference("");
    setPayNote("");
    setProofFileList([]);
    setPayModalVisible(true);
  };

  const handlePaySubmit = async () => {
    if (!payoutToPay) return;
    const maxPending = parseFloat(
      payoutToPay.remaining_amount !== undefined ? payoutToPay.remaining_amount : payoutToPay.amount
    ) || 0;

    const amountToPay = maxPending;
    if (amountToPay <= 0) {
      message.error("No eligible pending balance to mark as paid.");
      return;
    }

    setPaySubmitting(true);
    try {
      const formData = new FormData();
      formData.append("amount", amountToPay);
      if (payDate) {
        formData.append("paid_date", payDate.format("YYYY-MM-DD"));
      }
      formData.append("payment_reference", payReference.trim());
      formData.append("payment_mode", payMode);
      formData.append("payment_note", payNote.trim());
      formData.append("expected_amount", maxPending);

      if (proofFileList.length > 0 && proofFileList[0].originFileObj) {
        formData.append("proof_file", proofFileList[0].originFileObj);
      }

      const res = await markPayoutPaid(payoutToPay.id, formData);
      message.success(res.data?.message || `Payout payment of ₹${amountToPay} recorded successfully!`);
      setPayModalVisible(false);

      // Refresh relevant tabs
      fetchPayablePayouts();
      fetchPaidPayouts();
      fetchAllPayouts();
      fetchLedger();

      if (breakdownModalVisible && selectedPayout?.id === payoutToPay.id) {
        handleOpenDetail(payoutToPay);
      }
    } catch (err) {
      console.error("Payment error:", err);
      if (err.response?.status === 409) {
        message.error(
          err.response?.data?.detail?.[0] ||
            "Payout amount changed. Please review updated figures."
        );
        setPayModalVisible(false);
        fetchPayablePayouts();
      } else {
        message.error(err.response?.data?.error || "Failed to process payment.");
      }
    } finally {
      setPaySubmitting(false);
    }
  };

  const handleUndoPayment = (record) => {
    Modal.confirm({
      title: "Undo Payout Payment?",
      icon: <ExclamationCircleOutlined style={{ color: "#faad14" }} />,
      content: `Are you sure you want to revert the payment for ${record.faculty_name} (${record.month})? Status will reset to Ready to Pay.`,
      okText: "Yes, Revert Payment",
      okType: "danger",
      cancelText: "Cancel",
      onOk: async () => {
        try {
          await undoPayoutPayment(record.id);
          message.success("Payment reverted successfully. Status reset to Ready.");
          fetchPayablePayouts();
          fetchPaidPayouts();
          fetchAllPayouts();
          fetchLedger();
          if (breakdownModalVisible && selectedPayout?.id === record.id) {
            handleOpenDetail(record);
          }
        } catch (err) {
          message.error(err.response?.data?.error || "Failed to revert payment.");
        }
      },
    });
  };

  // Edit Rate Modal Handlers
  const handleEditRate = (record) => {
    setSelectedFacultyForRate(record);
    rateForm.resetFields();
    rateForm.setFieldsValue({
      hourly_rate: record.hourly_rate ? parseFloat(record.hourly_rate) : 0,
      effective_from: record.effective_from ? dayjs(record.effective_from) : null,
    });
    setRateModalVisible(true);
  };

  const handleRateSubmit = async (values) => {
    if (!selectedFacultyForRate) return;
    setRateSubmitting(true);
    try {
      await updateFacultyRate({
        faculty: selectedFacultyForRate.faculty,
        hourly_rate: values.hourly_rate,
        effective_from: values.effective_from
          ? values.effective_from.format("YYYY-MM-DD")
          : null,
      });
      message.success(`Hourly rate updated for ${selectedFacultyForRate.faculty_name}`);
      setRateModalVisible(false);
      fetchRates();
      fetchPayablePayouts();
    } catch (err) {
      message.error(err.response?.data?.error || "Failed to update hourly rate.");
    } finally {
      setRateSubmitting(false);
    }
  };

  // ============================================================================
  // STATUS TAG FORMATTER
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
          <Tooltip title="Month concluded • Completed sessions calculated • Unlocked and ready for admin payment">
            <Tag color="orange" className="font-semibold px-2 py-0.5 text-xs whitespace-nowrap">
              <ExclamationCircleOutlined className="mr-1" /> Ready to Pay
            </Tag>
          </Tooltip>
        );
      case "PARTIALLY_PAID":
        return (
          <Tooltip title="Midway payment(s) disbursed • Balance pending">
            <Tag color="cyan" className="font-semibold px-2 py-0.5 text-xs whitespace-nowrap">
              <ClockCircleOutlined className="mr-1" /> Partially Paid
            </Tag>
          </Tooltip>
        );
      case "PAID":
        return (
          <Tooltip title="Payment recorded by Admin with proof • Awaiting faculty review & approval">
            <Tag color="purple" className="font-semibold px-2 py-0.5 text-xs whitespace-nowrap">
              <CheckCircleOutlined className="mr-1" /> Paid
            </Tag>
          </Tooltip>
        );
      case "APPROVED":
        return (
          <Tooltip title="Faculty reviewed and approved • Payout is permanently finalized & frozen">
            <Tag color="green" className="font-semibold px-1.5 py-0.5 text-[11px] whitespace-nowrap">
              <CheckCircleOutlined className="mr-1" /> Approved & Finalized
            </Tag>
          </Tooltip>
        );
      default:
        return <Tag className="text-xs whitespace-nowrap">{status}</Tag>;
    }
  };

  // Pagination config generator matching Sessions & Credits modules
  const createPaginationConfig = (pagState, setPagState) => ({
    current: pagState.current || 1,
    pageSize: pagState.pageSize || 15,
    showSizeChanger: false,
    position: ["bottomRight"],
    onChange: (p) => setPagState((prev) => ({ ...prev, current: p })),
    showTotal: (total, range) => {
      let inputValue = "";
      const maxPages = Math.ceil(total / (pagState.pageSize || 15)) || 1;

      const handleGoToPage = () => {
        const page = Number(inputValue);
        if (page >= 1 && page <= maxPages) {
          setPagState((prev) => ({ ...prev, current: page }));
        }
      };

      return (
        <div className="flex items-center gap-2">
          <span>
            Showing {range[0]}–{range[1]} of {total}
          </span>
          <span>| Go to page:</span>
          <Input
            type="number"
            min={1}
            max={maxPages}
            size="small"
            style={{ width: 70 }}
            onChange={(e) => (inputValue = e.target.value)}
            onPressEnter={handleGoToPage}
          />
          <Button
            type="primary"
            size="small"
            style={{ backgroundColor: "#f59403", borderColor: "#f59403" }}
            onClick={handleGoToPage}
          >
            Go
          </Button>
        </div>
      );
    },
  });

  // ============================================================================
  // TABLE COLUMNS DEFINITIONS
  // ============================================================================

  const formatRate = (val) => {
    const num = parseFloat(val || 0);
    if (isNaN(num)) return "0";
    return num % 1 === 0
      ? num.toLocaleString("en-IN")
      : num.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  };

  // 1. Columns for Payable Tab
  const payableColumns = [
    {
      title: "Faculty",
      key: "faculty",
      width: 200,
      render: (_, r) => (
        <div className="truncate">
          <div className="font-semibold text-gray-900 leading-tight truncate">{r.faculty_name || "N/A"}</div>
          <div className="text-xs text-gray-500 truncate">{r.faculty_email}</div>
        </div>
      ),
    },
    {
      title: "Month",
      dataIndex: "month",
      key: "month",
      width: 100,
      render: (m) => <span className="font-bold text-gray-800 whitespace-nowrap">{m}</span>,
    },
    {
      title: "Completed Mins",
      dataIndex: "total_minutes",
      key: "total_minutes",
      width: 130,
      align: "right",
      render: (mins) => <span className="whitespace-nowrap font-medium text-gray-700">{mins}m</span>,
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
      title: "Amount",
      dataIndex: "amount",
      key: "amount",
      width: 210,
      align: "right",
      render: (amt, r) => {
        const hasMidway = parseFloat(r.total_paid_amount || 0) > 0;
        const remaining = r.remaining_amount !== undefined ? r.remaining_amount : amt;
        const displayVal = parseFloat(remaining || 0).toLocaleString("en-IN", {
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
            {hasMidway && (
              <div className="text-xs font-semibold text-gray-700 mt-0.5">
                Total: <span className="font-bold text-gray-900">₹{totalVal}</span>{" "}
                <span className="text-cyan-800 font-bold">(Paid: ₹{paidVal})</span>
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
      width: 110,
      align: "center",
      render: (_, r) => {
        const rem = parseFloat(r.remaining_amount !== undefined ? r.remaining_amount : r.amount) || 0;
        const totalMin = parseInt(r.total_minutes, 10) || 0;
        const currentMonth = dayjs().format("YYYY-MM");
        const isFutureOrCurrent = r.month >= currentMonth;
        const canSettleFinal = (r.status === "READY" || (r.status === "PARTIALLY_PAID" && !isFutureOrCurrent)) && rem > 0 && totalMin > 0;
        const canMidway = rem > 0 && totalMin > 0 && r.status !== "PAID" && r.status !== "APPROVED";

        return (
          <div className="flex items-center justify-center gap-1 flex-nowrap">
            <Tooltip title="View Breakdown" placement="top">
              <Button
                size="small"
                icon={<EyeOutlined />}
                onClick={() => handleOpenDetail(r)}
                className="w-7.5 h-7.5 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center p-0 text-gray-700 hover:text-gray-900 border border-gray-300 hover:border-gray-400 bg-white hover:bg-gray-50 shadow-2xs"
              />
            </Tooltip>
            {canMidway && (
              <Tooltip title="Midway Payout" placement="top">
                <Button
                  size="small"
                  icon={<DollarCircleOutlined />}
                  className="w-7.5 h-7.5 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center p-0 text-cyan-800 bg-cyan-50 hover:bg-cyan-100 border border-cyan-300 shadow-2xs"
                  onClick={() => handleOpenMidwayModal(r)}
                />
              </Tooltip>
            )}
            {canSettleFinal && (
              <Tooltip
                title={r.status === "PARTIALLY_PAID" ? "Settle Final Balance" : "Mark as Paid"}
                placement="top"
              >
                <Button
                  type="primary"
                  size="small"
                  style={{ backgroundColor: "#f59403", borderColor: "#f59403" }}
                  icon={<CheckCircleOutlined />}
                  onClick={() => handleOpenPayModal(r)}
                  className="w-7.5 h-7.5 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center p-0 text-white shadow-2xs"
                />
              </Tooltip>
            )}
          </div>
        );
      },
    },
  ];

  // 2. Columns for Paid (Completed) Tab
  const paidColumns = [
    {
      title: "Faculty",
      key: "faculty",
      width: 200,
      render: (_, r) => (
        <div className="truncate">
          <div className="font-semibold text-gray-900 leading-tight truncate">{r.faculty_name || "N/A"}</div>
          <div className="text-xs text-gray-500 truncate">{r.faculty_email}</div>
        </div>
      ),
    },
    {
      title: "Month",
      dataIndex: "month",
      key: "month",
      width: 100,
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
              <div className="text-[11px] text-gray-500">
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
      width: 120,
      align: "center",
      render: (d) =>
        d ? (
          <span className="whitespace-nowrap text-gray-800 font-medium text-xs">
            {dayjs(d).format("DD MMM YYYY")}
          </span>
        ) : (
          "—"
        ),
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
      width: 90,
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
            <Tooltip title="Revert Payment (Undo)" placement="top">
              <Button
                size="small"
                danger
                icon={<RollbackOutlined />}
                onClick={() => handleUndoPayment(r)}
                className="w-7.5 h-7.5 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center p-0 text-rose-600 border border-rose-300 bg-rose-50 hover:bg-rose-100 shadow-2xs"
              />
            </Tooltip>
          )}
        </div>
      ),
    },
  ];

  // 3. Columns for All Payouts Tab
  const allColumns = [
    {
      title: "Faculty",
      key: "faculty",
      width: 200,
      render: (_, r) => (
        <div className="truncate">
          <div className="font-semibold text-gray-900 leading-tight truncate">{r.faculty_name || "N/A"}</div>
          <div className="text-xs text-gray-500 truncate">{r.faculty_email}</div>
        </div>
      ),
    },
    {
      title: "Month",
      dataIndex: "month",
      key: "month",
      width: 100,
      render: (m) => <span className="font-bold text-gray-800 whitespace-nowrap">{m}</span>,
    },
    {
      title: "Completed Mins",
      dataIndex: "total_minutes",
      key: "total_minutes",
      width: 130,
      align: "right",
      render: (mins) => <span className="whitespace-nowrap font-medium text-gray-700">{mins}m</span>,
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
            <span className="text-base font-bold text-emerald-600">
              ₹{displayVal}
            </span>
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
      width: 110,
      align: "center",
      render: (_, r) => {
        const rem = parseFloat(r.remaining_amount !== undefined ? r.remaining_amount : r.amount) || 0;
        const totalMin = parseInt(r.total_minutes, 10) || 0;
        const currentMonth = dayjs().format("YYYY-MM");
        const isFutureOrCurrent = r.month >= currentMonth;
        const canSettleFinal = (r.status === "READY" || (r.status === "PARTIALLY_PAID" && !isFutureOrCurrent)) && rem > 0 && totalMin > 0;
        const canMidway = rem > 0 && totalMin > 0 && r.status !== "PAID" && r.status !== "APPROVED";

        return (
          <div className="flex items-center justify-center gap-1 flex-nowrap">
            <Tooltip title="View Breakdown" placement="top">
              <Button
                size="small"
                icon={<EyeOutlined />}
                onClick={() => handleOpenDetail(r)}
                className="w-7.5 h-7.5 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center p-0 text-gray-700 hover:text-gray-900 border border-gray-300 hover:border-gray-400 bg-white hover:bg-gray-50 shadow-2xs"
              />
            </Tooltip>
            {canMidway && (
              <Tooltip title="Midway Payout" placement="top">
                <Button
                  size="small"
                  icon={<DollarCircleOutlined />}
                  className="w-7.5 h-7.5 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center p-0 text-cyan-800 bg-cyan-50 hover:bg-cyan-100 border border-cyan-300 shadow-2xs"
                  onClick={() => handleOpenMidwayModal(r)}
                />
              </Tooltip>
            )}
            {canSettleFinal && (
              <Tooltip
                title={r.status === "PARTIALLY_PAID" ? "Settle Final Balance" : "Mark as Paid"}
                placement="top"
              >
                <Button
                  type="primary"
                  size="small"
                  style={{ backgroundColor: "#f59403", borderColor: "#f59403" }}
                  icon={<CheckCircleOutlined />}
                  onClick={() => handleOpenPayModal(r)}
                  className="w-7.5 h-7.5 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center p-0 text-white shadow-2xs"
                />
              </Tooltip>
            )}
            {r.status === "PAID" && (
              <Tooltip title="Revert Payment (Undo)" placement="top">
                <Button
                  size="small"
                  danger
                  icon={<RollbackOutlined />}
                  onClick={() => handleUndoPayment(r)}
                  className="w-7.5 h-7.5 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center p-0 text-rose-600 border border-rose-300 bg-rose-50 hover:bg-rose-100 shadow-2xs"
                />
              </Tooltip>
            )}
          </div>
        );
      },
    },
  ];

  // 4. Columns for Faculty Rates Tab
  const rateColumns = [
    {
      title: "Faculty Name",
      dataIndex: "faculty_name",
      key: "faculty_name",
      sorter: (a, b) => (a.faculty_name || "").localeCompare(b.faculty_name || ""),
      render: (name, r) => (
        <div>
          <div className="font-semibold text-gray-900 leading-tight">{name || "N/A"}</div>
          <div className="text-xs text-gray-500 truncate max-w-[200px]">{r.faculty_email}</div>
        </div>
      ),
    },
    {
      title: "Hourly Rate",
      dataIndex: "hourly_rate",
      key: "hourly_rate",
      width: 160,
      align: "right",
      sorter: (a, b) => parseFloat(a.hourly_rate || 0) - parseFloat(b.hourly_rate || 0),
      render: (rate) => {
        const numRate = parseFloat(rate || 0);
        const perMin = numRate / 60;
        return (
          <span className="font-bold text-gray-900 text-sm whitespace-nowrap">
            ₹{formatRate(numRate)}/hr{" "}
            <span className="text-xs text-gray-400 font-normal">
              (₹{formatRate(perMin)}/min)
            </span>
          </span>
        );
      },
    },
    {
      title: "Effective From",
      dataIndex: "effective_from",
      key: "effective_from",
      width: 140,
      sorter: (a, b) => (a.effective_from || "").localeCompare(b.effective_from || ""),
      render: (date) => (date ? <span className="whitespace-nowrap">{dayjs(date).format("DD MMM YYYY")}</span> : "Immediate"),
    },
    {
      title: "Last Updated By",
      key: "updated_by",
      width: 180,
      sorter: (a, b) =>
        (a.updated_by_name || "").localeCompare(b.updated_by_name || ""),
      render: (_, r) => (
        <div>
          <div className="text-xs text-gray-700">{r.updated_by_name || "System"}</div>
          <div className="text-[11px] text-gray-400">
            {r.updated_at ? dayjs(r.updated_at).format("DD MMM YYYY, HH:mm") : "—"}
          </div>
        </div>
      ),
    },
    {
      title: "Actions",
      key: "actions",
      width: 70,
      align: "center",
      render: (_, r) => (
        <div className="flex items-center justify-center">
          <Tooltip title="Edit Faculty Rate" placement="top">
            <Button
              size="small"
              icon={<EditOutlined />}
              onClick={() => handleEditRate(r)}
              className="w-8 h-8 rounded-lg flex items-center justify-center p-0 text-gray-700 hover:text-gray-900 border-gray-200 hover:border-gray-400"
            />
          </Tooltip>
        </div>
      ),
    },
  ];

  // 5. Columns for Transaction History Tab (Exact columns: Date, Faculty, Payment Details, Type, Amount, Balance, Month)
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
            <div className="font-semibold text-gray-800 text-sm">
              {d ? dayjs(d).format("DD MMM YYYY") : "—"}
            </div>
            {r.created_at && (
              <div className="text-xs text-gray-400">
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
      sorter: (a, b) => (a.faculty_name || "").localeCompare(b.faculty_name || ""),
      render: (_, r) => (
        <div className="truncate">
          <div className="font-semibold text-gray-900 text-sm truncate">{r.faculty_name || "N/A"}</div>
          <div className="text-xs text-gray-500 truncate">{r.faculty_email}</div>
        </div>
      ),
    },
    {
      title: "Payment Details",
      key: "details",
      width: 220,
      render: (_, r) => (
        <div className="text-sm space-y-0.5 max-w-[210px]">
          {r.payment_mode ? (
            <div className="text-sm text-gray-600">
              Mode: <span className="text-gray-800 font-medium">{r.payment_mode_display || r.payment_mode}</span>
            </div>
          ) : null}
          {r.notes ? (
            <div className="text-xs text-gray-500 italic max-w-xs truncate" title={r.notes}>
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
              className={`font-semibold text-sm px-2.5 py-0.5 rounded inline-block font-mono ${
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
          <span className="font-bold text-sm text-gray-800 font-mono">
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
        <span className="font-semibold text-sm text-gray-700 bg-gray-100 px-2.5 py-0.5 rounded">
          {m || "—"}
        </span>
      ),
    },
  ];

  // ============================================================================
  // CLIENT FILTERING FOR TABLES
  // ============================================================================

  // Filtered Paid Data
  const displayedPaidData = useMemo(() => {
    return paidData.filter((item) => {
      if (paidSearch.trim()) {
        const q = paidSearch.trim().toLowerCase();
        const name = (item.faculty_name || "").toLowerCase();
        const email = (item.faculty_email || "").toLowerCase();
        const month = (item.month || "").toLowerCase();
        const amt = String(item.amount || "");
        const ref = (item.payment_reference || "").toLowerCase();
        if (
          !name.includes(q) &&
          !email.includes(q) &&
          !month.includes(q) &&
          !amt.includes(q) &&
          !ref.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [paidData, paidSearch]);

  // Filtered All Data (includes all status categories)
  const displayedAllData = useMemo(() => {
    return allData.filter((item) => {
      if (allStatusFilter !== "ALL" && item.status !== allStatusFilter) return false;
      if (allSearch.trim()) {
        const q = allSearch.trim().toLowerCase();
        const name = (item.faculty_name || "").toLowerCase();
        const email = (item.faculty_email || "").toLowerCase();
        const month = (item.month || "").toLowerCase();
        const amt = String(item.amount || "");
        if (
          !name.includes(q) &&
          !email.includes(q) &&
          !month.includes(q) &&
          !amt.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [allData, allStatusFilter, allSearch]);

  // Total for All Payouts Tab
  const totalAllAmount = useMemo(() => {
    const total = displayedAllData.reduce(
      (sum, r) => sum + parseFloat(r.amount || 0),
      0
    );
    return total.toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }, [displayedAllData]);

  // Total for Payable Tab (Calculates remaining payable amount from payableData, or falls back to metaData)
  const totalPayableAmount = useMemo(() => {
    if (!payableData || payableData.length === 0) {
      return parseFloat(metaData.total_payable_amount || 0).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
    }
    const total = payableData.reduce((sum, r) => {
      const rem = parseFloat(r.remaining_amount !== undefined ? r.remaining_amount : r.amount) || 0;
      return sum + rem;
    }, 0);
    return total.toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }, [payableData, metaData.total_payable_amount]);

  // Total for Paid Tab (Calculates completed paid sum from displayedPaidData, or falls back to metaData)
  const totalPaidAmount = useMemo(() => {
    if (!displayedPaidData || displayedPaidData.length === 0) {
      return parseFloat(metaData.total_paid_amount || 0).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
    }
    const total = displayedPaidData.reduce(
      (sum, r) => sum + parseFloat(r.amount || 0),
      0
    );
    return total.toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }, [displayedPaidData, metaData.total_paid_amount]);

  // Filtered Rates Data
  const displayedRatesData = useMemo(() => {
    return facultyRates.filter((item) => {
      if (ratesSearch.trim()) {
        const q = ratesSearch.trim().toLowerCase();
        const name = (item.faculty_name || "").toLowerCase();
        const email = (item.faculty_email || "").toLowerCase();
        if (!name.includes(q) && !email.includes(q)) return false;
      }
      return true;
    });
  }, [facultyRates, ratesSearch]);

  // Eligible Payouts for Midway Disbursement
  const eligiblePayouts = useMemo(() => {
    const map = new Map();
    [...payableData, ...allData].forEach((p) => {
      const rem = parseFloat(p.remaining_amount !== undefined ? p.remaining_amount : p.amount) || 0;
      if (rem > 0 && p.status !== "PAID" && p.status !== "APPROVED" && !map.has(p.id)) {
        map.set(p.id, p);
      }
    });
    return Array.from(map.values());
  }, [payableData, allData]);

  // Combined Faculty Options for Admin Filter Dropdowns (Overview & Ledger)
  const facultyFilterOptions = useMemo(() => {
    const map = new Map();
    (facultyRates || []).forEach((f) => {
      if (f.faculty && !map.has(String(f.faculty))) {
        map.set(String(f.faculty), {
          value: f.faculty,
          label: f.faculty_name || f.faculty_email || `Faculty #${f.faculty}`,
        });
      }
    });
    (allData || []).forEach((p) => {
      if (p.faculty && !map.has(String(p.faculty))) {
        map.set(String(p.faculty), {
          value: p.faculty,
          label: p.faculty_name || p.faculty_email || `Faculty #${p.faculty}`,
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [facultyRates, allData]);

  // ============================================================================
  // TAB ITEMS DEFINITION
  // ============================================================================
  const tabItems = [
    // --------------------------------------------------------------------------
    // TAB 0: OVERVIEW
    // --------------------------------------------------------------------------
    {
      key: "overview",
      label: <span className="font-semibold px-1">Overview</span>,
      children: (
        <PayoutOverviewTab
          allPayouts={allData}
          loading={allLoading}
          onInspectPayout={handleOpenDetail}
          selectedFacultyId={overviewFacultyId}
          monthLimit={overviewMonthLimit}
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
            count={metaData.pending_count}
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
          {/* Compact Total Strip */}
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
              columns={payableColumns}
              dataSource={payableData}
              rowKey="id"
              loading={payableLoading}
              size="small"
              tableLayout="fixed"
              scroll={{ x: 1250 }}
              showSorterTooltip={false}
              rowClassName="hover:bg-gray-50/80 transition-colors"
              className="tablestyles [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-1.5 [&_.ant-table-thead>tr>th]:!py-2 [&_.ant-table-thead>tr>th]:!whitespace-nowrap [&_.ant-table]:!border-0 [&_.ant-table-container]:!rounded-none"
              pagination={createPaginationConfig(payablePagination, setPayablePagination)}
              locale={{
                emptyText: (
                  <Empty
                    description="No payable payouts found."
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
          {/* Compact Total Strip */}
          <div className="flex items-center justify-end gap-2">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-gray-50 border border-gray-200/80 rounded-lg text-xs text-gray-600">
              <span>Total:</span>
              <strong className="text-sm font-bold text-emerald-600">
                ₹{totalPaidAmount}
              </strong>
            </div>
          </div>

          {/* Year and Month-wise Collapse */}
          {paidLoading ? (
            <div className="flex items-center justify-center p-12">
              <Spin size="large" />
            </div>
          ) : (
            <YearMonthPayoutCollapse
              data={displayedPaidData}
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
          {/* Compact Total Strip */}
          <div className="flex items-center justify-end gap-2">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-gray-50 border border-gray-200/80 rounded-lg text-xs text-gray-600 shrink-0">
              <span>Total:</span>
              <strong className="text-sm font-bold text-emerald-600">
                ₹{totalAllAmount}
              </strong>
            </div>
          </div>

          {/* Year and Month-wise Collapse */}
          {allLoading ? (
            <div className="flex items-center justify-center p-12">
              <Spin size="large" />
            </div>
          ) : (
            <YearMonthPayoutCollapse
              data={displayedAllData}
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
          {/* Summary KPI Cards */}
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

          {/* Transaction History Table */}

          {/* Ledger Table */}
          <div className="w-full overflow-x-auto rounded-xl border border-gray-200/80 bg-white shadow-2xs">
            <Table
              columns={ledgerColumns}
              dataSource={ledgerData}
              rowKey="id"
              loading={ledgerLoading}
              scroll={{ x: 950 }}
              rowClassName="hover:bg-gray-50/80 transition-colors"
              className="tablestyles [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-3 [&_.ant-table-tbody>tr>td]:!text-sm [&_.ant-table-thead>tr>th]:!py-2.5 [&_.ant-table]:!border-0 [&_.ant-table-container]:!rounded-none"
              pagination={createPaginationConfig(ledgerPagination, setLedgerPagination)}
              locale={{
                emptyText: (
                  <Empty
                    description="No transaction history found matching filters."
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
    // TAB 5: FACULTY RATES
    // --------------------------------------------------------------------------
    {
      key: "rates",
      label: <span className="font-semibold px-1">Faculty Rates</span>,
      children: (
        <div className="space-y-3">
          {/* Compact Total Strip */}
          <div className="flex items-center justify-end gap-2">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-gray-50 border border-gray-200/80 rounded-lg text-xs text-gray-600">
              <span>Total:</span>
              <strong className="text-sm font-bold text-gray-800">
                {displayedRatesData.length}
              </strong>
            </div>
          </div>

          <Table
            columns={rateColumns}
            dataSource={displayedRatesData}
            rowKey="faculty"
            loading={ratesLoading}
            size="small"
            rowClassName="hover:bg-gray-100 transition-colors"
            className="tablestyles mt-2 [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-1 [&_.ant-table-thead>tr>th]:!py-1.5 [&_.ant-table-thead>tr>th]:!whitespace-nowrap"
            pagination={createPaginationConfig(ratesPagination, setRatesPagination)}
            locale={{
              emptyText: (
                <Empty
                  description="No faculty rate records found."
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                />
              ),
            }}
          />
        </div>
      ),
    },
    {
      key: "analytics",
      label: <span className="font-semibold px-1">Analytics</span>,
      children: (
        <PayoutAnalyticsTab
          allPayouts={allData}
          ledgerData={ledgerData}
          facultyRates={facultyRates}
          loading={allLoading || ledgerLoading || ratesLoading}
          search={analyticsSearch}
          reportType={analyticsReportType}
          onReportTypeChange={setAnalyticsReportType}
          onRefresh={() => {
            fetchAllPayouts();
            fetchLedger();
            fetchRates();
          }}
        />
      ),
    },
  ];

  // ============================================================================
  // RENDER MAIN VIEW
  // ============================================================================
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
        role="ADMIN"
        facultyOptions={facultyFilterOptions}
        overviewFacultyId={overviewFacultyId}
        onOverviewFacultyChange={setOverviewFacultyId}
        overviewMonthLimit={overviewMonthLimit}
        onOverviewMonthLimitChange={setOverviewMonthLimit}
        payableSearch={payableSearch}
        onPayableSearchChange={(val) => {
          setPayableSearch(val);
          setPayablePagination((p) => ({ ...p, current: 1 }));
        }}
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
        ledgerFacultyFilter={ledgerFacultyFilter}
        onLedgerFacultyChange={(val) => {
          setLedgerFacultyFilter(val);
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
        ratesSearch={ratesSearch}
        onRatesSearchChange={(val) => {
          setRatesSearch(val);
          setRatesPagination((p) => ({ ...p, current: 1 }));
        }}
        analyticsSearch={analyticsSearch}
        onAnalyticsSearchChange={setAnalyticsSearch}
        onExport={handleExportAnalytics}
        exporting={exporting}
        onReset={handleReset}
      />

      {/* Main Tabs Container */}
      <Card className="rounded-2xl shadow-sm border border-gray-100 p-0">
        <Tabs
          activeKey={activeTab}
          onChange={handleTabChange}
          items={tabItems}
          size="middle"
          className="px-4 py-2 [&_.ant-tabs-tab]:!pt-0"
        />
      </Card>

      {/* ========================================================================
          PAYOUT BREAKDOWN MODAL (Centered, Clean & Spacious Component)
      ======================================================================== */}
      <Modal
        title={
          selectedPayout ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pr-6 pb-2.5 border-b border-gray-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-orange-100/80 border border-orange-200 flex items-center justify-center text-[#f59403] font-bold text-base shadow-2xs">
                  {selectedPayout.faculty_name?.charAt(0)?.toUpperCase() || "F"}
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-base font-bold text-gray-900">
                      {selectedPayout.faculty_name}
                    </span>
                    <Tag className="rounded-md font-medium text-xs border-gray-200 text-gray-700 bg-gray-50 flex items-center gap-1 m-0">
                      <CalendarOutlined className="text-[#f59403]" />
                      {dayjs(selectedPayout.month).isValid()
                        ? dayjs(selectedPayout.month).format("MMMM YYYY")
                        : selectedPayout.month}
                    </Tag>
                  </div>
                  <div className="text-xs text-gray-400 mt-0.5">
                    {selectedPayout.faculty_email || "Faculty Payout Calculation Breakdown"}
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

              {/* TABS FOR BREAKDOWN DETAILS */}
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
                                      {t.payment_reference ? <span className="font-mono text-gray-800 font-semibold">{t.payment_reference} </span> : null}
                                      {t.payment_mode ? <span className="text-gray-500 text-[11px]">({t.payment_mode}) </span> : null}
                                      {t.notes ? <span className="text-gray-500 italic text-[11px] block">{t.notes}</span> : null}
                                      {!t.payment_reference && !t.payment_mode && !t.notes && <span className="text-gray-400">—</span>}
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
                                <span className="text-gray-500 block text-[11px]">Payment Date</span>
                                <span className="font-semibold text-gray-800">{selectedPayout.paid_date || "N/A"}</span>
                              </div>
                              <div>
                                <span className="text-gray-500 block text-[11px]">UTR / Reference</span>
                                <span className="font-mono font-semibold text-gray-800">{selectedPayout.payment_reference || "N/A"}</span>
                              </div>
                              <div>
                                <span className="text-gray-500 block text-[11px]">Admin Note</span>
                                <span className="text-gray-700 italic">{selectedPayout.payment_note || "None"}</span>
                              </div>
                            </div>

                            {selectedPayout.has_proof && (
                              <div className="pt-1">
                                <Button
                                  type="primary"
                                  size="small"
                                  icon={<DownloadOutlined />}
                                  href={selectedPayout.proof_url}
                                  target="_blank"
                                  style={{ backgroundColor: "#0071BC", borderColor: "#0071BC" }}
                                  className="rounded-lg text-xs"
                                >
                                  Download Payment Proof Receipt
                                </Button>
                              </div>
                            )}

                            {selectedPayout.faculty_approved_at && (
                              <div className="pt-2 border-t border-emerald-200/60 text-xs text-emerald-800 flex items-start gap-2">
                                <CheckCircleOutlined className="text-emerald-600 mt-0.5" />
                                <div>
                                  <div><strong>Faculty Approved on:</strong> {dayjs(selectedPayout.faculty_approved_at).format("DD MMM YYYY, HH:mm")}</div>
                                  {selectedPayout.faculty_remarks && (
                                    <div className="italic text-gray-600 mt-0.5">&ldquo;{selectedPayout.faculty_remarks}&rdquo;</div>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="p-3 bg-gray-50 rounded-xl border border-gray-200 text-xs text-gray-500 flex items-center gap-2">
                            <InfoCircleOutlined className="text-gray-400" />
                            This payout has not been marked as paid yet.
                          </div>
                        )}

                        {/* Adjustments Audit Trail */}
                        <div className="bg-amber-50/40 p-4 rounded-xl border border-amber-200/70 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <h4 className="text-xs font-bold text-amber-900 uppercase tracking-wider m-0 flex items-center gap-1.5">
                              <ClockCircleOutlined className="text-amber-600" />
                              Adjustment History ({selectedPayout.adjustments?.length || 0})
                            </h4>
                            <span className="text-[11px] text-amber-700">Audit Trail</span>
                          </div>
                          {selectedPayout.adjustments && selectedPayout.adjustments.length > 0 ? (
                            <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                              {selectedPayout.adjustments.map((adj) => (
                                <div
                                  key={adj.id}
                                  className="p-3 bg-white border border-amber-200/80 rounded-lg text-xs space-y-1.5 shadow-2xs"
                                >
                                  <div className="flex items-center justify-between font-semibold">
                                    <div className="text-gray-800">
                                      {adj.adjustment_type === "AMOUNT"
                                        ? "Payout Amount Override"
                                        : adj.adjustment_type === "TOTAL_MINUTES"
                                        ? "Total Completed Minutes"
                                        : "Session Minutes"}
                                      {adj.session_title && (
                                        <span className="text-gray-600 font-medium ml-1">
                                          ({adj.session_title}{adj.session_time ? ` · ${adj.session_time}` : ""})
                                        </span>
                                      )}
                                    </div>
                                    <span className="text-gray-400 text-[10px]">
                                      {dayjs(adj.created_at).format("DD MMM YYYY, hh:mm A")}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2 text-xs">
                                    {adj.previous_amount !== null && adj.updated_amount !== null && (
                                      <span className="font-mono text-amber-800">
                                        ₹{adj.previous_amount} → <strong className="text-emerald-700">₹{adj.updated_amount}</strong>
                                      </span>
                                    )}
                                    {adj.previous_minutes !== null && adj.updated_minutes !== null && (
                                      <span className="font-mono text-amber-800">
                                        {adj.previous_minutes}m → <strong className="text-emerald-700">{adj.updated_minutes}m</strong>
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-gray-600 italic">"{adj.reason}"</div>
                                  <div className="text-[10px] text-gray-400">By: {adj.adjusted_by_name || "Admin"}</div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="text-xs text-gray-400 italic py-1">
                              No manual adjustments have been made to this payout record.
                            </div>
                          )}
                        </div>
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
          MARK PAID MODAL
      ======================================================================== */}
      <Modal
        title={
          <div className="flex items-center gap-2">
            <CheckCircleOutlined className="text-[#f59403] text-lg" />
            <span>
              {payoutToPay && parseFloat(payoutToPay.total_paid_amount || 0) > 0
                ? "Settle Final Payout"
                : "Mark Payout as Paid"}
            </span>
          </div>
        }
        open={payModalVisible}
        onCancel={() => setPayModalVisible(false)}
        footer={null}
        destroyOnClose
        centered
        width={520}
      >
        {payoutToPay && (() => {
          const maxPending = parseFloat(
            payoutToPay.remaining_amount !== undefined
              ? payoutToPay.remaining_amount
              : payoutToPay.amount
          ) || 0;

          return (
            <div className="space-y-4 my-2">
              {/* Target Payout Summary Card */}
              <div className="bg-gradient-to-r from-orange-50/70 to-amber-50/50 border border-orange-200/90 rounded-xl p-3.5 space-y-2 text-xs">
                <div className="flex justify-between items-center">
                  <span className="text-gray-500 font-medium">Faculty Member</span>
                  <span className="font-bold text-gray-900">{payoutToPay.faculty_name}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-gray-500 font-medium">Payout Cycle / Month</span>
                  <span className="font-bold text-gray-900">{payoutToPay.month}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-gray-500 font-medium">Payable Minutes</span>
                  <span className="font-semibold text-gray-900">{payoutToPay.payable_minutes}m</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-gray-500 font-medium">Total Month Earnings</span>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-gray-800">
                      ₹{parseFloat(payoutToPay.amount || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </span>
                    {payoutToPay.status !== "APPROVED" && payoutToPay.status !== "PARTIALLY_PAID" && !(parseFloat(payoutToPay.total_paid_amount || 0) > 0) && (
                      <Button
                        type="link"
                        size="small"
                        icon={<EditOutlined />}
                        onClick={() => handleOpenPayoutAdjust(payoutToPay)}
                        className="p-0 h-auto text-xs text-[#0071BC] hover:text-[#005a96] font-semibold flex items-center gap-1"
                      >
                        Edit Amount
                      </Button>
                    )}
                  </div>
                </div>
                {parseFloat(payoutToPay.total_paid_amount || 0) > 0 && (
                  <div className="flex justify-between items-center text-cyan-800">
                    <span className="font-medium">Already Paid (Midway)</span>
                    <span className="font-semibold">
                      -₹{parseFloat(payoutToPay.total_paid_amount || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                )}
                <div className="flex justify-between items-center pt-1.5 border-t border-orange-200">
                  <span className="text-sm font-bold text-gray-800">
                    {parseFloat(payoutToPay.total_paid_amount || 0) > 0
                      ? "Eligible Final Balance"
                      : "Total Payable Balance"}
                  </span>
                  <span className="text-base font-black text-emerald-600">
                    ₹{maxPending.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              {/* Payment Date & Mode */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    Payment Date <span className="text-red-500">*</span>
                  </label>
                  <DatePicker
                    value={payDate}
                    onChange={(d) => setPayDate(d)}
                    className="w-full rounded-xl"
                    format="YYYY-MM-DD"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    Payment Mode <span className="text-red-500">*</span>
                  </label>
                  <Select
                    value={payMode}
                    onChange={(v) => setPayMode(v)}
                    className="w-full rounded-xl"
                    options={[
                      { label: "Bank Transfer (NEFT/IMPS)", value: "BANK_TRANSFER" },
                      { label: "UPI", value: "UPI" },
                      { label: "Cash", value: "CASH" },
                      { label: "Cheque", value: "CHEQUE" },
                      { label: "Other", value: "OTHER" },
                    ]}
                  />
                </div>
              </div>

              {/* Admin Note */}
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  Remarks / Admin Note
                </label>
                <TextArea
                  rows={2}
                  placeholder="Optional remarks regarding this payment settlement..."
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                  className="rounded-xl"
                />
              </div>

              {/* Receipt Upload */}
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  Upload Payment Proof Receipt
                </label>
                <Upload
                  beforeUpload={() => false}
                  fileList={proofFileList}
                  onChange={({ fileList }) => setProofFileList(fileList.slice(-1))}
                  maxCount={1}
                  accept=".jpg,.jpeg,.png,.pdf"
                >
                  <Button icon={<UploadOutlined />} className="rounded-xl">
                    Select Receipt File
                  </Button>
                </Upload>
                <span className="text-[11px] text-gray-400 block mt-1">
                  Max size: 10MB. Allowed: PNG, JPG, PDF.
                </span>
              </div>

              {/* Action Buttons */}
              <div className="flex justify-end gap-2.5 pt-3 border-t border-gray-100">
                <Button
                  onClick={() => setPayModalVisible(false)}
                  className="rounded-xl"
                >
                  Cancel
                </Button>
                <Button
                  type="primary"
                  loading={paySubmitting}
                  onClick={handlePaySubmit}
                  style={{ backgroundColor: "#f59403", borderColor: "#f59403" }}
                  className="rounded-xl font-semibold px-5"
                >
                  Confirm Payment
                </Button>
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* ========================================================================
          MIDWAY PAYOUT MODAL
      ======================================================================== */}
      <Modal
        title={
          <div className="flex items-center gap-2">
            <DollarCircleOutlined className="text-[#f59403] text-lg" />
            <span>Initiate Midway Payout</span>
          </div>
        }
        open={midwayModalVisible}
        onCancel={() => setMidwayModalVisible(false)}
        footer={null}
        destroyOnClose
        centered
        width={520}
      >
        <div className="space-y-4 my-2">
          {/* Target selection if not pre-selected */}
          {!midwayPayoutTarget && (
            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                Select Eligible Payout <span className="text-red-500">*</span>
              </label>
              <Select
                placeholder="Choose faculty and payout cycle..."
                className="w-full rounded-xl"
                onChange={(payoutId) => {
                  const target = eligiblePayouts.find((p) => p.id === payoutId);
                  if (target) {
                    setMidwayPayoutTarget(target);
                    const maxP = parseFloat(target.remaining_amount !== undefined ? target.remaining_amount : target.amount) || 0;
                    setMidwayAmount(maxP);
                  }
                }}
                options={eligiblePayouts.map((p) => {
                  const pending = parseFloat(p.remaining_amount !== undefined ? p.remaining_amount : p.amount) || 0;
                  return {
                    label: `${p.faculty_name} (${p.month}) — Pending: ₹${pending}`,
                    value: p.id,
                  };
                })}
              />
              {eligiblePayouts.length === 0 && (
                <p className="text-xs text-gray-400 mt-1">
                  No eligible payout records found with a pending balance.
                </p>
              )}
            </div>
          )}

          {midwayPayoutTarget && (() => {
            const maxPending = parseFloat(
              midwayPayoutTarget.remaining_amount !== undefined
                ? midwayPayoutTarget.remaining_amount
                : midwayPayoutTarget.amount
            ) || 0;

            return (
              <div className="space-y-4">
                {/* Target Payout Summary Card */}
                <div className="bg-gradient-to-r from-cyan-50/70 to-blue-50/50 border border-cyan-200/90 rounded-xl p-3.5 space-y-2 text-xs">
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500 font-medium">Faculty Member</span>
                    <span className="font-bold text-gray-900">{midwayPayoutTarget.faculty_name}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500 font-medium">Payout Cycle / Month</span>
                    <span className="font-bold text-gray-900">{midwayPayoutTarget.month}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500 font-medium">Total Month Earnings</span>
                    <span className="font-semibold text-gray-800">
                      ₹{parseFloat(midwayPayoutTarget.amount || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                  {parseFloat(midwayPayoutTarget.total_paid_amount || 0) > 0 && (
                    <div className="flex justify-between items-center text-cyan-800">
                      <span className="font-medium">Already Paid (Midway)</span>
                      <span className="font-semibold">-₹{midwayPayoutTarget.total_paid_amount}</span>
                    </div>
                  )}
                  <div className="flex justify-between items-center pt-1.5 border-t border-cyan-200">
                    <span className="text-sm font-bold text-gray-800">Eligible Pending Balance</span>
                    <span className="text-base font-black text-cyan-700">₹{maxPending}</span>
                  </div>
                </div>

                {/* Midway Amount Input */}
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    Midway Payment Amount (₹) <span className="text-red-500">*</span>
                  </label>
                  <InputNumber
                    min={1}
                    max={maxPending}
                    prefix="₹"
                    precision={2}
                    value={midwayAmount}
                    parser={(value) => (value ? value.replace(/₹\s?|(,*)/g, "") : "")}
                    onChange={(v) => {
                      if (v === null || v === undefined) {
                        setMidwayAmount(0);
                      } else {
                        const parsed = typeof v === "number" ? v : parseFloat(String(v).replace(/[^0-9.]/g, "")) || 0;
                        setMidwayAmount(parsed);
                      }
                    }}
                    className="w-full rounded-xl"
                    placeholder="Enter amount to disburse"
                  />
                  <p className="text-[11px] text-gray-400 mt-1">
                    Midway disbursement cannot exceed the faculty's eligible pending balance of ₹{maxPending}.
                  </p>
                </div>

                {/* Payment Date & Mode */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">
                      Payment Date <span className="text-red-500">*</span>
                    </label>
                    <DatePicker
                      value={midwayDate}
                      onChange={(d) => setMidwayDate(d)}
                      className="w-full rounded-xl"
                      format="YYYY-MM-DD"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">
                      Payment Mode <span className="text-red-500">*</span>
                    </label>
                    <Select
                      value={midwayMode}
                      onChange={(v) => setMidwayMode(v)}
                      className="w-full rounded-xl"
                      options={[
                        { label: "Bank Transfer (NEFT/IMPS)", value: "BANK_TRANSFER" },
                        { label: "UPI", value: "UPI" },
                        { label: "Cash", value: "CASH" },
                        { label: "Cheque", value: "CHEQUE" },
                        { label: "Other", value: "OTHER" },
                      ]}
                    />
                  </div>
                </div>

                {/* Admin Note */}
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    Remarks / Admin Note
                  </label>
                  <TextArea
                    rows={2}
                    placeholder="Optional remarks regarding this midway disbursement..."
                    value={midwayNote}
                    onChange={(e) => setMidwayNote(e.target.value)}
                    className="rounded-xl"
                  />
                </div>

                {/* Receipt Upload */}
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    Upload Payment Proof Receipt
                  </label>
                  <Upload
                    beforeUpload={() => false}
                    fileList={midwayFileList}
                    onChange={({ fileList }) => setMidwayFileList(fileList.slice(-1))}
                    maxCount={1}
                    accept=".jpg,.jpeg,.png,.pdf"
                  >
                    <Button icon={<UploadOutlined />} className="rounded-xl">
                      Select Receipt File
                    </Button>
                  </Upload>
                  <span className="text-[11px] text-gray-400 block mt-1">
                    Max size: 10MB. Allowed: PNG, JPG, PDF.
                  </span>
                </div>

                {/* Action Buttons */}
                <div className="flex justify-end gap-2.5 pt-3 border-t border-gray-100">
                  <Button
                    onClick={() => setMidwayModalVisible(false)}
                    className="rounded-xl"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="primary"
                    loading={midwaySubmitting}
                    onClick={handleConfirmMidwayPayout}
                    style={{ backgroundColor: "#f59403", borderColor: "#f59403" }}
                    className="rounded-xl font-semibold px-5"
                  >
                    Disburse Midway Payment
                  </Button>
                </div>
              </div>
            );
          })()}
        </div>
      </Modal>

      {/* ========================================================================
          EDIT FACULTY RATE MODAL
      ======================================================================== */}
      <Modal
        title={
          <div className="flex items-center gap-2">
            <EditOutlined className="text-primary-color" />
            <span>Configure Faculty Hourly Rate</span>
          </div>
        }
        open={rateModalVisible}
        onCancel={() => setRateModalVisible(false)}
        footer={null}
        destroyOnClose
      >
        {selectedFacultyForRate && (
          <Form
            form={rateForm}
            layout="vertical"
            onFinish={handleRateSubmit}
            className="mt-4"
          >
            <div className="bg-gray-50 p-3 rounded-lg border border-gray-200 mb-4 text-xs">
              <div className="font-bold text-gray-800">
                {selectedFacultyForRate.faculty_name}
              </div>
              <div className="text-gray-500">{selectedFacultyForRate.faculty_email}</div>
            </div>

            <Form.Item
              name="hourly_rate"
              label="Hourly Rate (₹)"
              rules={[
                { required: true, message: "Please specify hourly rate" },
                {
                  validator: (_, val) =>
                    val >= 0
                      ? Promise.resolve()
                      : Promise.reject("Rate cannot be negative"),
                },
              ]}
            >
              <InputNumber
                prefix="₹"
                min={0}
                precision={2}
                step={50}
                className="w-full rounded-xl"
                placeholder="e.g. 600.00"
              />
            </Form.Item>

            <Form.Item
              name="effective_from"
              label="Effective From Date"
              extra="If left empty, the rate applies immediately."
            >
              <DatePicker className="w-full rounded-xl" format="YYYY-MM-DD" />
            </Form.Item>

            <Alert
              type="info"
              showIcon
              message={
                <span className="text-xs text-gray-600 leading-normal">
                  Per-minute pay is automatically calculated as{" "}
                  <strong>Hourly Rate ÷ 60</strong>. Any rate change updates future and ongoing payouts; past frozen payouts remain locked with their historical rate snapshot.
                </span>
              }
              className="mb-4 rounded-xl"
            />

            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100">
              <Button onClick={() => setRateModalVisible(false)} className="rounded-xl">
                Cancel
              </Button>
              <Button
                type="primary"
                htmlType="submit"
                loading={rateSubmitting}
                style={{ backgroundColor: "#f59403", borderColor: "#f59403" }}
                className="rounded-xl font-semibold"
              >
                Save Hourly Rate
              </Button>
            </div>
          </Form>
        )}
      </Modal>

      {/* ========================================================================
          PAYOUT ADJUST MODAL (AMOUNT ONLY)
      ======================================================================== */}
      <Modal
        title={
          <div className="flex items-center gap-2">
            <EditOutlined className="text-[#f7941d] text-lg" />
            <span>Adjust Payout Amount</span>
          </div>
        }
        open={adjustModalVisible}
        onCancel={() => setAdjustModalVisible(false)}
        footer={null}
        destroyOnClose
        centered
        zIndex={1050}
        width={480}
      >
        {selectedPayout && (
          <div className="space-y-4 my-2">
            <div className="bg-orange-50/70 border border-orange-200 rounded-xl p-3.5 space-y-1.5 text-xs text-orange-950">
              <div className="flex justify-between items-center">
                <span className="text-gray-600 font-semibold">Faculty</span>
                <span className="font-bold text-gray-900">{selectedPayout.faculty_name}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-600 font-semibold">Month</span>
                <span className="font-bold text-gray-900">{selectedPayout.month}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-600 font-semibold">Rate Snapshot</span>
                <span className="font-semibold text-gray-800">
                  ₹{formatRate(selectedPayout.hourly_rate_snapshot)}/hr (₹{formatRate(selectedPayout.per_minute_rate_snapshot)}/min)
                </span>
              </div>
              <div className="flex justify-between items-center pt-1 border-t border-orange-200">
                <span className="text-gray-600 font-semibold">Current Completed / Deductions</span>
                <span>{selectedPayout.total_minutes}m completed − {selectedPayout.deduction_minutes}m deductions = <strong>{selectedPayout.payable_minutes}m payable</strong></span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-gray-700 font-bold">Current Amount</span>
                <span className="font-black text-emerald-600 text-sm">₹{selectedPayout.amount}</span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                New Payout Amount (₹) <span className="text-red-500">*</span>
              </label>
              <InputNumber
                min={0}
                prefix="₹"
                precision={2}
                value={adjustNewAmount}
                onChange={(v) => setAdjustNewAmount(v)}
                className="w-full rounded-xl"
                placeholder="Enter adjusted amount"
              />
              <p className="text-[11px] text-gray-400 mt-1">
                Directly sets the final payable amount for this payout record.
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 mb-1">
                Reason for Adjustment <span className="text-red-500">*</span>
              </label>
              <TextArea
                rows={2}
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="Reason for adjustment (mandatory for audit trail)..."
                className="rounded-xl"
              />
            </div>

            <div className="flex justify-end gap-2.5 pt-3 border-t border-gray-100">
              <Button onClick={() => setAdjustModalVisible(false)} className="rounded-xl">
                Cancel
              </Button>
              <Button
                type="primary"
                loading={adjustingPayout}
                onClick={handleConfirmPayoutAdjust}
                className="bg-[#f59403] hover:bg-[#e08500] border-none text-white font-medium rounded-xl px-5"
              >
                Save Amount
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
