"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Card,
  Table,
  Button,
  Input,
  Modal,
  Form,
  Radio,
  Select,
  InputNumber,
  Tag,
  Progress,
  message,
  notification,
  Empty,
  Spin,
  Tooltip,
  Tabs,
  Badge,
} from "antd";
import {
  WalletOutlined,
  SearchOutlined,
  HistoryOutlined,
  EditOutlined,
  PlusCircleOutlined,
  MinusCircleOutlined,
  ArrowLeftOutlined,
  ClockCircleOutlined,
  CheckCircleOutlined,
  DatabaseOutlined,
  PieChartOutlined,
  UserOutlined,
  PlusOutlined,
  EyeOutlined,
  UploadOutlined,
  DownloadOutlined,
  ExclamationCircleOutlined,
  CloseCircleOutlined,
  DollarCircleOutlined,
  RollbackOutlined,
  BookOutlined,
  TeamOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import {
  getStudentsCredits,
  getStudentLedger,
  adjustCredits,
  exportStudentLedger,
  exportBulkStudentLedger,
  getRefundRequests,
  decideRefundRequest,
} from "@/app/services/tutoringService";

const MAX_CREDIT_AMOUNT = 60000;

export default function AdminCreditsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // Helper to get student ID from URL synchronously on initial load / refresh
  const getUrlStudentId = () => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      const id = sp.get("student_id") || sp.get("studentId");
      if (id) return id;
    }
    return searchParams?.get("student_id") || searchParams?.get("studentId") || null;
  };

  const initialStudentId = getUrlStudentId();

  // Navigation mode: 'LIST' (all students) or 'DASHBOARD' (single student reference layout)
  const [viewMode, setViewMode] = useState(() => (initialStudentId ? "DASHBOARD" : "LIST"));

  // Students list state
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [pagination, setPagination] = useState({ current: 1, pageSize: 15, total: 0 });

  // Selected student & Dashboard data
  const [activeStudent, setActiveStudent] = useState(() => (initialStudentId ? { id: initialStudentId } : null));
  const [dashboardData, setDashboardData] = useState(null);
  const [dashboardLoading, setDashboardLoading] = useState(() => Boolean(initialStudentId));
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [historyType, setHistoryType] = useState("ALL");
  const [historyPagination, setHistoryPagination] = useState({ current: 1, pageSize: 15, total: 0 });
  const [exporting, setExporting] = useState(false);
  const [exportingStudentId, setExportingStudentId] = useState(null);
  const [selectedStudentIds, setSelectedStudentIds] = useState([]);
  const [bulkExporting, setBulkExporting] = useState(false);

  // All 1:1 Students list for dropdown selection
  const [allStudentsList, setAllStudentsList] = useState([]);
  const [loadingAllStudents, setLoadingAllStudents] = useState(false);

  // Add Credits Modal (Purchases / Allocations / Deductions)
  const [addModalVisible, setAddModalVisible] = useState(false);
  const [addForm] = Form.useForm();
  const [addSubmitting, setAddSubmitting] = useState(false);
  const [isPreselectedStudent, setIsPreselectedStudent] = useState(false);
  const [addModalOperation, setAddModalOperation] = useState("ADD"); // "ADD" | "DEDUCT"

  // Adjust Modal (Set Exact Balance only)
  const [adjustModalVisible, setAdjustModalVisible] = useState(false);
  const [adjustTargetStudent, setAdjustTargetStudent] = useState(null);
  const [isPreselectedAdjustStudent, setIsPreselectedAdjustStudent] = useState(false);
  const [adjustForm] = Form.useForm();
  const [adjustSubmitting, setAdjustSubmitting] = useState(false);

  // Transaction Confirmation Modal State
  const [confirmModalVisible, setConfirmModalVisible] = useState(false);
  const [pendingTransaction, setPendingTransaction] = useState(null);
  const [submittingTransaction, setSubmittingTransaction] = useState(false);

  // Credits Page Top Tab: "BALANCES" | "REFUNDS"
  const [creditsSubTab, setCreditsSubTab] = useState(() => (searchParams?.get("tab")?.toUpperCase() === "REFUNDS" ? "REFUNDS" : "BALANCES"));

  // Refund Requests State
  const [refundRequests, setRefundRequests] = useState([]);
  const [loadingRefunds, setLoadingRefunds] = useState(false);
  const [refundStatusFilter, setRefundStatusFilter] = useState("PENDING");
  const [refundSearch, setRefundSearch] = useState("");
  const [refundPagination, setRefundPagination] = useState({ current: 1, pageSize: 15, total: 0 });
  const [refundPendingCount, setRefundPendingCount] = useState(0);

  // Refund Decision Modal State
  const [decisionModalVisible, setDecisionModalVisible] = useState(false);
  const [selectedRefundReq, setSelectedRefundReq] = useState(null);
  const [decisionType, setDecisionType] = useState("APPROVE"); // "APPROVE" | "REJECT"
  const [decisionRemarks, setDecisionRemarks] = useState("");
  const [submittingDecision, setSubmittingDecision] = useState(false);

  // Fetch Refund Requests List
  const fetchRefundRequests = useCallback(
    async (page = 1, status = refundStatusFilter, searchQuery = refundSearch) => {
      setLoadingRefunds(true);
      try {
        const params = {
          page,
          page_size: refundPagination.pageSize,
        };
        if (status && status !== "ALL") {
          params.status = status;
        }
        if (searchQuery.trim()) {
          params.search = searchQuery.trim();
        }
        const res = await getRefundRequests(params);
        setRefundRequests(res.data?.results || []);
        setRefundPagination((prev) => ({
          ...prev,
          current: res.data?.current_page || page,
          total: res.data?.count || 0,
        }));
        if (res.data?.pending_count !== undefined) {
          setRefundPendingCount(res.data.pending_count);
        }
      } catch (err) {
        console.error("Failed to load refund requests:", err);
      } finally {
        setLoadingRefunds(false);
      }
    },
    [refundStatusFilter, refundSearch, refundPagination.pageSize]
  );

  const openDecisionModal = (req, type) => {
    setSelectedRefundReq(req);
    setDecisionType(type);
    setDecisionRemarks("");
    setDecisionModalVisible(true);
  };

  const handleConfirmDecision = async () => {
    if (!selectedRefundReq) return;
    setSubmittingDecision(true);
    try {
      await decideRefundRequest(selectedRefundReq.id, {
        decision: decisionType,
        admin_remarks: decisionRemarks.trim(),
      });
      message.success(
        decisionType === "APPROVE"
          ? `Refund request #${selectedRefundReq.id} approved! ${selectedRefundReq.refund_credits} credits refunded to student.`
          : `Refund request #${selectedRefundReq.id} rejected.`
      );
      setDecisionModalVisible(false);
      setSelectedRefundReq(null);
      setDecisionRemarks("");
      fetchRefundRequests(refundPagination.current, refundStatusFilter, refundSearch);
      fetchStudents(pagination.current);
    } catch (err) {
      notification.error({
        message: "Action Failed",
        description:
          err?.response?.data?.detail ||
          err?.response?.data?.error ||
          "Failed to process credit refund decision.",
      });
    } finally {
      setSubmittingDecision(false);
    }
  };

  useEffect(() => {
    fetchRefundRequests(1, "PENDING", "");
  }, [fetchRefundRequests]);

  // Fetch Students List
  const fetchStudents = useCallback(async (page = 1, searchQuery = search) => {
    setLoading(true);
    try {
      const res = await getStudentsCredits(searchQuery, page, pagination.pageSize);
      setStudents(res.data?.results || []);
      setPagination((prev) => ({
        ...prev,
        current: res.data?.current_page || page,
        total: res.data?.count || 0,
      }));
    } catch (err) {
      notification.error({
        message: "Failed to load credits list",
        description: err?.response?.data?.detail || "Could not retrieve student credit balances.",
      });
    } finally {
      setLoading(false);
    }
  }, [search, pagination.pageSize]);

  const fetchAllStudentsForDropdown = useCallback(async () => {
    setLoadingAllStudents(true);
    try {
      const res = await getStudentsCredits("", 1, 500);
      setAllStudentsList(res.data?.results || []);
    } catch (err) {
      console.error("Could not fetch all students for credits dropdown:", err);
    } finally {
      setLoadingAllStudents(false);
    }
  }, []);

  useEffect(() => {
    fetchAllStudentsForDropdown();
  }, [fetchAllStudentsForDropdown]);


  const handleSearchChange = (e) => {
    const val = e.target.value;
    setSearch(val);
    fetchStudents(1, val);
  };

  // Fetch Single Student Dashboard & Ledger without full page reload
  const loadStudentDashboard = useCallback(
    async (student, page = 1, sQuery = historySearch, tFilter = historyType, isInitial = false) => {
      if (!student?.id) return;
      if (isInitial) {
        setDashboardLoading(true);
      } else {
        setHistoryLoading(true);
      }
      try {
        const res = await getStudentLedger(student.id, page, historyPagination.pageSize, sQuery, tFilter);
        setDashboardData(res.data);
        const effectiveBalance =
          res.data?.student?.balance !== undefined
            ? res.data.student.balance
            : res.data?.balance !== undefined
            ? res.data.balance
            : student?.balance;
        const studentInfo = {
          ...student,
          ...(res.data?.student || {}),
          balance: effectiveBalance,
        };
        setActiveStudent(studentInfo);
        setHistoryPagination((prev) => ({
          ...prev,
          current: res.data?.current_page || page,
          total: res.data?.count || 0,
        }));
      } catch (err) {
        notification.error({
          message: "Failed to load student credits",
          description: err?.response?.data?.detail || "Could not retrieve student credit history.",
        });
      } finally {
        if (isInitial) {
          setDashboardLoading(false);
        } else {
          setHistoryLoading(false);
        }
      }
    },
    [historySearch, historyType, historyPagination.pageSize]
  );

  const openStudentDashboard = (student) => {
    setActiveStudent(student);
    setViewMode("DASHBOARD");
    setHistorySearch("");
    setHistoryType("ALL");
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("student_id", student.id);
      window.history.pushState({}, "", url.toString());
    }
    loadStudentDashboard(student, 1, "", "ALL", true);
  };

  const backToStudentsList = () => {
    setViewMode("LIST");
    setActiveStudent(null);
    setDashboardData(null);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("student_id");
      url.searchParams.delete("studentId");
      window.history.pushState({}, "", url.toString());
    }
    fetchStudents(1);
  };

  // Keep view in sync with URL searchParams (e.g. after browser refresh or direct link)
  useEffect(() => {
    const studentIdParam =
      searchParams?.get("student_id") ||
      searchParams?.get("studentId") ||
      (typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("student_id") ||
          new URLSearchParams(window.location.search).get("studentId")
        : null);

    if (studentIdParam) {
      setViewMode("DASHBOARD");
      const matched = students.find((s) => String(s.id) === String(studentIdParam));
      const target = matched || { id: studentIdParam };
      setActiveStudent(target);
      loadStudentDashboard(target, 1, historySearch, historyType, true);
    } else {
      setViewMode("LIST");
      setActiveStudent(null);
      setDashboardData(null);
      fetchStudents(1);
    }

    const tabParam = searchParams?.get("tab");
    if (tabParam?.toUpperCase() === "REFUNDS") {
      setCreditsSubTab("REFUNDS");
    } else if (tabParam?.toUpperCase() === "BALANCES") {
      setCreditsSubTab("BALANCES");
    }
  }, [searchParams]);

  // Support browser Back / Forward buttons
  useEffect(() => {
    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      const sId = params.get("student_id") || params.get("studentId");
      if (sId) {
        setViewMode("DASHBOARD");
        const matched = students.find((s) => String(s.id) === String(sId));
        const target = matched || { id: sId };
        setActiveStudent(target);
        loadStudentDashboard(target, 1, historySearch, historyType, true);
      } else {
        setViewMode("LIST");
        setActiveStudent(null);
        setDashboardData(null);
        fetchStudents(1);
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [students, historySearch, historyType, loadStudentDashboard, fetchStudents]);

  // Filter & Search Handlers for Dashboard Credit History (no full page reload)
  const handleHistorySearchChange = (e) => {
    const val = e.target.value;
    setHistorySearch(val);
    if (activeStudent) {
      loadStudentDashboard(activeStudent, 1, val, historyType, false);
    }
  };

  const handleHistoryTypeChange = (val) => {
    setHistoryType(val);
    if (activeStudent) {
      loadStudentDashboard(activeStudent, 1, historySearch, val, false);
    }
  };

  // Export Complete Credit History Ledger for a specific student
  const handleExportStudentLedger = async (student) => {
    if (!student?.id) return;
    setExportingStudentId(student.id);
    try {
      const res = await exportStudentLedger(student.id, {
        all: "true",
      });

      const studentName = (student.name || `student_${student.id}`)
        .replace(/[^a-zA-Z0-9_-]/g, "_");
      const filename = `credit_ledger_${studentName}_${dayjs().format("YYYYMMDD_HHmmss")}.csv`;

      const blob = new Blob([res.data], { type: "text/csv;charset=utf-8;" });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", filename);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);

      notification.success({
        message: "Ledger Exported",
        description: `Complete credit history for ${student.name || `Student #${student.id}`} downloaded successfully.`,
      });
    } catch (err) {
      console.error("Export failed:", err);
      notification.error({
        message: "Export Failed",
        description: err?.response?.data?.detail || "Could not export credit ledger records.",
      });
    } finally {
      setExportingStudentId(null);
    }
  };

  // Bulk Export Credit Ledgers (All students or Selected students, each in a separate tab .xlsx)
  const handleBulkExport = async () => {
    setBulkExporting(true);
    try {
      const isSelectedOnly = selectedStudentIds.length > 0;
      const res = await exportBulkStudentLedger({
        student_ids: isSelectedOnly ? selectedStudentIds : undefined,
        search: !isSelectedOnly && search ? search : undefined,
      });

      const timestamp = dayjs().format("YYYYMMDD_HHmmss");
      const filename = isSelectedOnly
        ? `credit_ledgers_selected_${selectedStudentIds.length}_students_${timestamp}.xlsx`
        : `credit_ledgers_all_students_${timestamp}.xlsx`;

      const blob = new Blob([res.data], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", filename);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);

      notification.success({
        message: "Export Complete",
        description: isSelectedOnly
          ? `Exported complete credit ledgers for ${selectedStudentIds.length} selected student(s) successfully.`
          : "Exported all students' complete credit ledgers successfully.",
      });
    } catch (err) {
      console.error("Bulk export failed:", err);
      notification.error({
        message: "Export Failed",
        description: err?.response?.data?.detail || "Could not export credit ledgers.",
      });
    } finally {
      setBulkExporting(false);
    }
  };

  // Export Complete Credit History Ledger (Admin dashboard, current student)
  const handleExportLedger = async () => {
    const target = currentStudent?.id ? currentStudent : activeStudent;
    if (!target?.id) return;
    setExporting(true);
    try {
      await handleExportStudentLedger(target);
    } finally {
      setExporting(false);
    }
  };

  const getStudentCurrentBalance = (student) => {
    if (!student) return 0;
    if (dashboardData && String(dashboardData.student?.id) === String(student.id) && dashboardData.balance !== undefined && dashboardData.balance !== null) {
      return Number(dashboardData.balance) || 0;
    }
    if (student.balance !== undefined && student.balance !== null) {
      return Number(student.balance) || 0;
    }
    const matchedInAll = allStudentsList.find((s) => String(s.id) === String(student.id));
    if (matchedInAll && matchedInAll.balance !== undefined && matchedInAll.balance !== null) {
      return Number(matchedInAll.balance) || 0;
    }
    const matched = students.find((s) => String(s.id) === String(student?.id));
    if (matched && matched.balance !== undefined && matched.balance !== null) {
      return Number(matched.balance) || 0;
    }
    return 0;
  };

  // Add Credits Modal Handlers (Purchases / Allocations / Deductions)
  const openAddCreditsModal = (student = null) => {
    fetchAllStudentsForDropdown();
    const target = student || (viewMode === "DASHBOARD" ? currentStudent || activeStudent : null);
    if (target?.id) {
      setIsPreselectedStudent(true);
      const currentBal = getStudentCurrentBalance(target);
      const studentObj = {
        ...target,
        balance: currentBal,
      };
      setAdjustTargetStudent(studentObj);
      setAddModalOperation("ADD");
      addForm.resetFields();
      addForm.setFieldsValue({
        student_id: studentObj.id,
        operation_type: "ADD",
        amount: undefined,
        allocation_type: "PURCHASE",
        reason: "Package allocation / credit purchase",
      });
    } else {
      setIsPreselectedStudent(false);
      setAdjustTargetStudent(null);
      setAddModalOperation("ADD");
      addForm.resetFields();
      addForm.setFieldsValue({
        student_id: undefined,
        operation_type: "ADD",
        amount: undefined,
        allocation_type: "PURCHASE",
        reason: "Package allocation / credit purchase",
      });
    }
    setAddModalVisible(true);
  };

  const handleSelectStudentForAdd = (studentId) => {
    const listToSearch = allStudentsList.length > 0 ? allStudentsList : students;
    const found = listToSearch.find((s) => s.id === studentId);
    if (found) {
      const currentBal = found.balance !== undefined ? Number(found.balance) : 0;
      setAdjustTargetStudent({
        ...found,
        balance: currentBal,
      });
      addForm.setFieldsValue({ student_id: found.id });
    }
  };

  const handleAddCreditsSubmit = (values) => {
    const listToSearch = allStudentsList.length > 0 ? allStudentsList : students;
    const student =
      (adjustTargetStudent && adjustTargetStudent.id === values.student_id ? adjustTargetStudent : null) ||
      listToSearch.find((s) => s.id === values.student_id) ||
      adjustTargetStudent;

    if (!student || !student.id) {
      message.error("Please select a student from the dropdown.");
      return;
    }

    const currentBal = getStudentCurrentBalance(student);
    const enteredAmt = Math.abs(values.amount);
    const isDeduct = isPreselectedStudent && values.operation_type === "DEDUCT";

    if (enteredAmt > MAX_CREDIT_AMOUNT) {
      Modal.warning({
        title: "Credit Limit Exceeded",
        content: `Cannot ${isDeduct ? "deduct" : "add"} more than ${MAX_CREDIT_AMOUNT.toLocaleString()} minutes at once. Please enter ${MAX_CREDIT_AMOUNT.toLocaleString()} or less.`,
        okText: "OK",
        centered: true,
        okButtonProps: {
          style: { background: "#F59403", borderColor: "#F59403" },
        },
      });
      return;
    }

    // If individual student modal with DEDUCT selected:

    if (isDeduct) {
      if (currentBal - enteredAmt < 0) {
        message.error(`Insufficient credit balance. Current balance is ${currentBal} min, cannot deduct ${enteredAmt} min.`);
        return;
      }

      const resultingBal = currentBal - enteredAmt;
      const payload = {
        student_id: student.id,
        amount: -enteredAmt,
        entry_type: "ADMIN_ADJUSTMENT",
        reason: values.reason?.trim() || "Credit cancellation / deduction",
      };

      setPendingTransaction({
        actionType: "Deduct Credits",
        tagColor: "volcano",
        deltaLabel: "Deduct",
        studentName: student.name || `Student #${student.id}`,
        studentEmail: student.email || "No email",
        currentBalance: currentBal,
        enteredAmount: enteredAmt,
        displayAmount: `-${enteredAmt} min`,
        amountColor: "text-rose-600",
        resultingBalance: resultingBal,
        reason: payload.reason,
        payload,
        sourceModal: "ADD",
      });
      setConfirmModalVisible(true);
      return;
    }

    // Otherwise it is ADD operation:
    const resultingBal = currentBal + enteredAmt;
    const isPurchase = values.allocation_type === "PURCHASE";

    const payload = {
      student_id: student.id,
      amount: enteredAmt,
      entry_type: values.allocation_type || "PURCHASE",
      reason: values.reason?.trim() || (isPurchase ? "Credit purchase / allocation" : "Bonus credit allocation"),
    };

    setPendingTransaction({
      actionType: isPurchase ? "Add Credits (Purchase)" : "Add Credits (Bonus)",
      tagColor: isPurchase ? "orange" : "green",
      deltaLabel: "Add",
      studentName: student.name || `Student #${student.id}`,
      studentEmail: student.email || "No email",
      currentBalance: currentBal,
      enteredAmount: enteredAmt,
      displayAmount: `+${enteredAmt} min`,
      amountColor: "text-emerald-600",
      resultingBalance: resultingBal,
      reason: payload.reason,
      payload,
      sourceModal: "ADD",
    });
    setConfirmModalVisible(true);
  };

  // Adjust Credits Handlers (Set Exact Balance only)
  const openAdjustModal = (student = null) => {
    fetchAllStudentsForDropdown();
    const target = student || (viewMode === "DASHBOARD" ? currentStudent || activeStudent : null);
    if (target?.id) {
      setIsPreselectedAdjustStudent(true);
      const currentBal = getStudentCurrentBalance(target);
      const studentObj = {
        ...target,
        balance: currentBal,
      };
      setAdjustTargetStudent(studentObj);
      adjustForm.resetFields();
      adjustForm.setFieldsValue({
        student_id: studentObj.id,
        set_balance_to: currentBal,
        reason: "",
      });
    } else {
      setIsPreselectedAdjustStudent(false);
      setAdjustTargetStudent(null);
      adjustForm.resetFields();
      adjustForm.setFieldsValue({
        student_id: undefined,
        set_balance_to: 0,
        reason: "",
      });
    }
    setAdjustModalVisible(true);
  };

  const handleAdjustSubmit = (values) => {
    const listToSearch = allStudentsList.length > 0 ? allStudentsList : students;
    const student =
      (adjustTargetStudent && adjustTargetStudent.id === values.student_id ? adjustTargetStudent : null) ||
      listToSearch.find((s) => s.id === values.student_id) ||
      adjustTargetStudent;

    if (!student || !student.id) {
      message.error("Please select a student.");
      return;
    }

    const currentBal = getStudentCurrentBalance(student);
    const targetBal = Number(values.set_balance_to);

    if (targetBal > MAX_CREDIT_AMOUNT) {
      Modal.warning({
        title: "Credit Limit Exceeded",
        content: `Cannot set balance greater than ${MAX_CREDIT_AMOUNT.toLocaleString()} minutes. Please enter ${MAX_CREDIT_AMOUNT.toLocaleString()} or less.`,
        okText: "OK",
        centered: true,
        okButtonProps: {
          style: { background: "#F59403", borderColor: "#F59403" },
        },
      });
      return;
    }

    const payload = {
      student_id: student.id,
      set_balance_to: targetBal,
      reason: values.reason?.trim(),
      entry_type: "ADMIN_ADJUSTMENT",
    };

    setPendingTransaction({
      actionType: "Set Exact Balance",
      tagColor: "blue",
      deltaLabel: "Set Balance To",
      studentName: student.name || `Student #${student.id}`,
      studentEmail: student.email || "No email",
      currentBalance: currentBal,
      enteredAmount: targetBal,
      displayAmount: `${targetBal} min`,
      amountColor: "text-[#F59403]",
      resultingBalance: targetBal,
      reason: payload.reason,
      payload,
      sourceModal: "ADJUST",
    });
    setConfirmModalVisible(true);
  };

  const handleExecuteConfirmedTransaction = async () => {
    if (!pendingTransaction?.payload) return;
    setSubmittingTransaction(true);

    try {
      const res = await adjustCredits(pendingTransaction.payload);
      const studentName = pendingTransaction.studentName;
      const newBal = res.data?.balance;

      message.success(
        `Credits updated for ${studentName}. New balance: ${newBal} min.`
      );

      const sourceModal = pendingTransaction.sourceModal;
      const studentId = pendingTransaction.payload.student_id;

      setConfirmModalVisible(false);
      setPendingTransaction(null);
      if (sourceModal === "ADD") {
        setAddModalVisible(false);
      } else {
        setAdjustModalVisible(false);
      }

      // Refresh student dashboard if currently viewing this student
      if (viewMode === "DASHBOARD" && activeStudent?.id === studentId) {
        loadStudentDashboard(
          { ...activeStudent, balance: newBal },
          historyPagination.current,
          historySearch,
          historyType,
          false
        );
      }

      // Refresh students table and dropdown data
      fetchStudents(pagination.current);
      fetchAllStudentsForDropdown();
    } catch (err) {
      notification.error({
        message: "Transaction Failed",
        description:
          err?.response?.data?.detail ||
          err?.response?.data?.error ||
          "Failed to process credit transaction.",
      });
    } finally {
      setSubmittingTransaction(false);
    }
  };

  const handleCancelConfirmation = () => {
    setConfirmModalVisible(false);
    setPendingTransaction(null);
  };

  // Columns for All Students List View (with sorting and theme buttons)
  const studentColumns = [
    {
      title: "Student Name",
      dataIndex: "name",
      key: "name",
      sorter: (a, b) => (a.name || "").localeCompare(b.name || ""),
      render: (name, r) => (
        <div
          className="cursor-pointer group"
          onClick={() => openStudentDashboard(r)}
        >
          <div className="font-semibold text-gray-800 group-hover:text-[#F59403] transition-colors">
            {name || "—"}
          </div>
        </div>
      ),
    },
    {
      title: "Email",
      dataIndex: "email",
      key: "email",
      sorter: (a, b) => (a.email || "").localeCompare(b.email || ""),
      render: (email) => <span className="text-gray-700 font-medium">{email}</span>,
    },
    {
      title: "Phone Number",
      dataIndex: "phone_number",
      key: "phone_number",
      sorter: (a, b) => (a.phone_number || "").localeCompare(b.phone_number || ""),
      render: (phone) => <span className="text-gray-700 font-medium">{phone || "—"}</span>,
    },
    {
      title: "Credit Balance",
      dataIndex: "balance",
      key: "balance",
      sorter: (a, b) => (a.balance || 0) - (b.balance || 0),
      filterDropdown: ({ setSelectedKeys, selectedKeys, confirm, clearFilters }) => (
        <div style={{ padding: 8 }} onKeyDown={(e) => e.stopPropagation()}>
          <Input
            placeholder="Search balance (e.g. 60)"
            value={selectedKeys[0]}
            onChange={(e) => setSelectedKeys(e.target.value ? [e.target.value] : [])}
            onPressEnter={() => confirm()}
            style={{ width: 188, marginBottom: 8, display: "block" }}
          />
          <div className="flex justify-between gap-2">
            <Button
              type="primary"
              onClick={() => confirm()}
              icon={<SearchOutlined />}
              size="small"
              className="bg-[#F59403] hover:bg-[#e08500] border-none text-white text-xs"
            >
              Search
            </Button>
            <Button
              onClick={() => {
                clearFilters && clearFilters();
                confirm();
              }}
              size="small"
              className="text-xs"
            >
              Reset
            </Button>
          </div>
        </div>
      ),
      filterIcon: (filtered) => (
        <SearchOutlined style={{ color: filtered ? "#F59403" : undefined }} />
      ),
      onFilter: (value, record) => {
        if (record.balance === undefined || record.balance === null) return false;
        return record.balance.toString().includes(value.toString());
      },
      render: (bal) => (
        <span
          className={`font-bold text-base ${
            bal >= 60 ? "text-emerald-600" : bal > 0 ? "text-[#F59403]" : "text-rose-600"
          }`}
        >
          {bal} Credits
        </span>
      ),
    },
    {
      title: "Action",
      key: "actions",
      align: "center",
      width: 140,
      render: (_, r) => (
        <div className="flex items-center justify-center gap-1.5 whitespace-nowrap">
          <Tooltip title="View Credit Details">
            <Button
              size="small"
              icon={<EyeOutlined />}
              onClick={() => openStudentDashboard(r)}
              className="rounded-lg text-gray-600 hover:text-[#F59403] hover:border-[#F59403]"
            />
          </Tooltip>
          <Tooltip title="Add Credits">
            <Button
              size="small"
              icon={<PlusOutlined />}
              onClick={() => openAddCreditsModal(r)}
              className="rounded-lg text-gray-600 hover:text-[#F59403] hover:border-[#F59403]"
            />
          </Tooltip>
          <Tooltip title="Adjust Balance">
            <Button
              size="small"
              icon={<EditOutlined />}
              onClick={() => openAdjustModal(r)}
              className="rounded-lg text-gray-600 hover:text-[#F59403] hover:border-[#F59403]"
            />
          </Tooltip>
          <Tooltip title="Export Credit Ledger">
            <Button
              size="small"
              icon={<DownloadOutlined />}
              loading={exportingStudentId === r.id}
              onClick={() => handleExportStudentLedger(r)}
              className="rounded-lg text-gray-600 hover:text-[#F59403] hover:border-[#F59403]"
            />
          </Tooltip>
        </div>
      ),
    },
  ];

  // Columns for Credit Refund Requests Table
  const refundColumns = [
    {
      title: "Date",
      key: "id_date",
      width: 170,
      render: (_, r) => (
        <div>
          <div className="font-bold text-gray-800">#{r.id}</div>
          <div className="text-[15px] text-gray-800">
            {dayjs(r.created_at).format("DD MMM YYYY, hh:mm A")}
          </div>
        </div>
      ),
    },
    {
      title: "Student",
      key: "student",
      render: (_, r) => (
        <div>
          <div
            className="font-semibold text-gray-800 hover:text-[#F59403] cursor-pointer transition-colors"
            onClick={() => openStudentDashboard({ id: r.student_id, name: r.student_name, email: r.student_email })}
          >
            {r.student_name}
          </div>
          <div className="text-xs text-gray-500">{r.student_email}</div>
        </div>
      ),
    },
    {
      title: "Faculty",
      key: "faculty",
      render: (_, r) => (
        <div>
          <div className="font-semibold text-gray-800">{r.faculty_name}</div>
          <div className="text-xs text-gray-500">{r.faculty_email}</div>
          <div className="mt-1">
            <Tooltip title="Linked to Faculty to support future tutor payout deduction">
              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-blue-700 bg-blue-50 border border-blue-200/80 px-1.5 py-0.5 rounded-md">
                <DollarCircleOutlined /> Payout Tracked
              </span>
            </Tooltip>
          </div>
        </div>
      ),
    },
    {
      title: "Session Details",
      key: "session",
      render: (_, r) => (
        <div>
          <div className="font-semibold text-gray-800">
            {r.course_name} — {r.subject_name}
          </div>
          <div className="text-xs text-gray-500">
            {dayjs(r.session_start_at).format("DD MMM YYYY, hh:mm A")}
          </div>
          <div className="flex items-center gap-1.5 mt-1">
            <Tag color={r.session_type === "GROUP" ? "purple" : "blue"} className="text-[11px] rounded-md m-0">
              {r.session_type === "GROUP" ? "Group Session" : "1 on 1"}
            </Tag>
            <span className="text-xs text-gray-500 font-medium">({r.session_duration_minutes}m duration)</span>
          </div>
        </div>
      ),
    },
    {
      title: "Refund Credits",
      key: "refund_amount",
      align: "center",
      render: (_, r) => (
        <div className="text-center">
          <div className="text-base font-extrabold text-[#F59403]">+{r.refund_credits} Credits</div>
          <div className="text-xs text-gray-500 font-medium">({r.requested_minutes} min)</div>
        </div>
      ),
    },
    {
      title: "Student Reason",
      key: "reason",
      width: 220,
      render: (_, r) => (
        <div className="text-xs text-gray-700 max-w-xs break-words">
          {r.reason}
        </div>
      ),
    },
    {
      title: "Status",
      key: "status",
      align: "center",
      render: (st, r) => {
        const color =
          r.status === "APPROVED"
            ? "success"
            : r.status === "PENDING"
            ? "orange"
            : "error";
        return (
          <div className="space-y-1">
            <Tag color={color} className="font-semibold rounded-md uppercase text-xs">
              {r.status}
            </Tag>
            {r.admin_remarks && (
              <div className="text-[11px] text-gray-600 max-w-xs text-center italic bg-gray-50 p-1 rounded">
                "{r.admin_remarks}"
              </div>
            )}
            {r.decided_by_name && (
              <div className="text-[10px] text-gray-400">
                by {r.decided_by_name}
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "Action",
      key: "actions",
      align: "center",
      width: 150,
      render: (_, r) => (
        <div className="flex items-center justify-center gap-1.5 whitespace-nowrap">
          {r.status === "PENDING" ? (
            <>
              <Button
                size="small"
                type="primary"
                icon={<CheckCircleOutlined />}
                onClick={() => openDecisionModal(r, "APPROVE")}
                className="bg-emerald-600 hover:bg-emerald-700 text-white border-none rounded-lg text-xs"
              >
                Approve
              </Button>
              <Button
                size="small"
                danger
                icon={<CloseCircleOutlined />}
                onClick={() => openDecisionModal(r, "REJECT")}
                className="rounded-lg text-xs"
              >
                Reject
              </Button>
            </>
          ) : (
            <Tag color="default" className="text-xs text-gray-500 rounded-md">
              Decided
            </Tag>
          )}
        </div>
      ),
    },
  ];

  // Columns for Dashboard Credit History Table (with sorting)
  const dashboardHistoryColumns = [
    {
      title: "Date",
      dataIndex: "created_at",
      key: "created_at",
      width: 140,
      sorter: (a, b) => new Date(a.created_at) - new Date(b.created_at),
      render: (dt) => (
        <div className="text-xs">
          <div className="font-medium text-gray-800">{dayjs(dt).format("DD MMM YYYY")}</div>
          <div className="text-[11px] text-gray-400">{dayjs(dt).format("hh:mm A")}</div>
        </div>
      ),
    },
    {
      title: "Session Time",
      dataIndex: "session_time",
      key: "session_time",
      width: 200,
      sorter: (a, b) => (a.session_time || "").localeCompare(b.session_time || ""),
      render: (timeStr, r) => {
        if (!timeStr && !r.session_details?.start_at) {
          return <span className="text-xs text-gray-400">—</span>;
        }
        return (
          <div className="flex items-center gap-1.5 text-xs text-amber-900 bg-amber-50/70 border border-amber-200/60 rounded-md px-2 py-1">
            <ClockCircleOutlined className="text-[#F59403] text-[11px]" />
            <span className="font-medium">{timeStr || dayjs(r.session_details.start_at).format("DD MMM YYYY, hh:mm A")}</span>
          </div>
        );
      },
    },
    {
      title: "Description",
      dataIndex: "reason",
      key: "reason",
      sorter: (a, b) => (a.reason || "").localeCompare(b.reason || ""),
      render: (txt, r) => {
        const isDurationAdj =
          r.is_session_adjustment ||
          r.adjustment_status ||
          (txt &&
            (txt.toLowerCase().includes("duration refund") ||
              txt.toLowerCase().includes("duration adjustment") ||
              txt.toLowerCase().includes("attended duration") ||
              txt.toLowerCase().includes("session duration")));

        return (
          <div className="space-y-1">
            <div className="text-xs font-medium text-gray-800">{txt || "—"}</div>
            {isDurationAdj ? (
              <div className="text-xs bg-amber-50 border border-amber-200 text-amber-800 rounded px-2 py-0.5 inline-block font-medium">
                <ClockCircleOutlined className="mr-1 text-amber-600" />
                {r.adjustment_status || "Session Duration Adjusted"}
              </div>
            ) : r.cancellation_reason ? (
              <div className="text-xs bg-rose-50 border border-rose-200 text-rose-700 rounded px-2 py-0.5 inline-block">
                <span className="font-semibold">Cancellation:</span> {r.cancellation_reason}
              </div>
            ) : null}
            {(r.session_by_name || r.created_by_name) && (
              <div className="text-[11px] text-gray-400">By: {r.session_by_name || r.created_by_name}</div>
            )}
          </div>
        );
      },
    },
    {
      title: "Type",
      dataIndex: "entry_type",
      key: "entry_type",
      width: 110,
      sorter: (a, b) => (a.entry_type || "").localeCompare(b.entry_type || ""),
      render: (type, r) => {
        let tagColor = "blue";
        let label = r.entry_type_display || type;
        if (type === "PURCHASE" || type === "OPENING") {
          tagColor = "green";
          label = "Added";
        } else if (type === "SESSION_CHARGE") {
          tagColor = "orange";
          label = "Used";
        } else if (type === "REFUND") {
          tagColor = "cyan";
          label = "Refund";
        } else if (type === "ADMIN_ADJUSTMENT") {
          tagColor = "purple";
          label = "Adjustment";
        }
        return (
          <Tag color={tagColor} className="font-semibold text-xs rounded-full px-2.5 py-0.5 border-0">
            {label}
          </Tag>
        );
      },
    },
    {
      title: "Change",
      dataIndex: "amount",
      key: "change",
      width: 100,
      sorter: (a, b) => (a.amount || 0) - (b.amount || 0),
      render: (amt) => (
        <span
          className={`font-semibold text-xs px-2 py-0.5 rounded ${
            amt > 0 ? "text-emerald-700 bg-emerald-50" : "text-rose-700 bg-rose-50"
          }`}
        >
          {amt > 0 ? `+${amt} min` : `${amt} min`}
        </span>
      ),
    },
    {
      title: "Balance",
      dataIndex: "running_balance",
      key: "running_balance",
      width: 100,
      sorter: (a, b) => (a.running_balance || 0) - (b.running_balance || 0),
      render: (bal) => (
        <span className="font-bold text-xs text-gray-800">
          {bal !== null && bal !== undefined ? `${bal} min` : "—"}
        </span>
      ),
    },
  ];

  // Helper values for dashboard metrics
  const stats = dashboardData?.stats || {
    total_allocated: 0,
    total_consumed: 0,
    remaining_balance: dashboardData?.balance || 0,
    utilization_rate: 0,
  };
  const currentStudent = dashboardData?.student || activeStudent || {};
  const remainingPercent = Math.max(0, 100 - (stats.utilization_rate || 0));

  // Ant Design Table row selection configuration (adds checkbox column before Student Name)
  const rowSelection = {
    selectedRowKeys: selectedStudentIds,
    onChange: (keys) => {
      setSelectedStudentIds(keys);
    },
    preserveSelectedRowKeys: true,
  };

  return (
    <div className="max-w-7xl mx-auto ">
      {viewMode === "LIST" ? (
        /* ================= ALL STUDENTS LIST VIEW ================= */
        <div className="space-y-2">
          {/* Header */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
                <WalletOutlined className="text-[#F59403]" /> Student Credits Management
              </h1>
              <p className="text-sm text-gray-500">
                View 1 on 1 student credit balances, monitor ledger activity, and inspect credit utilization.
              </p>
            </div>

            {creditsSubTab === "BALANCES" && (
              <div className="flex flex-wrap items-center gap-3">
                <div className="w-full sm:w-80">
                  <Input
                    prefix={<SearchOutlined className="text-gray-400" />}
                    placeholder="Search by student name, email, phone, credit balance..."
                    value={search}
                    onChange={handleSearchChange}
                    allowClear
                    className="rounded-xl h-10 border-gray-200 shadow-sm"
                  />
                </div>

                {/* Add Credits Button in List View */}
                <Button
                  type="primary"
                  icon={<PlusOutlined />}
                  onClick={() => openAddCreditsModal()}
                  className="h-10 px-5 rounded-xl font-semibold bg-[#F59403] hover:bg-[#e08500] text-white border-none shadow-sm transition-colors flex items-center"
                >
                  Add Credits
                </Button>

                {/* Common Export Button styled similarly to Users Table */}
                <Button
                  size="large"
                  icon={<UploadOutlined />}
                  onClick={handleBulkExport}
                  loading={bulkExporting}
                  className="h-10 px-4 rounded-lg font-medium border-gray-300 hover:border-gray-400"
                  title={
                    selectedStudentIds.length > 0
                      ? `Export complete credit ledgers for ${selectedStudentIds.length} selected student(s)`
                      : "Export complete credit ledgers for all students"
                  }
                >
                  {selectedStudentIds.length > 0
                    ? `Export (${selectedStudentIds.length})`
                    : "Export"}
                </Button>
              </div>
            )}
          </div>

          {/* Top Menu Tabs (consistent with Faculty Availability top menu) */}
          <Tabs
            activeKey={creditsSubTab}
            onChange={(key) => {
              setCreditsSubTab(key);
              if (key === "REFUNDS") {
                fetchRefundRequests(1, refundStatusFilter, refundSearch);
              }
            }}
            size="middle"
            className="[&_.ant-tabs-tab]:!py-1.5"
            tabBarStyle={{
              marginBottom: 4,
              borderBottom: "1px solid #f0f0f0",
            }}
            items={[
              {
                key: "BALANCES",
                label: (
                  <span>
                    <WalletOutlined style={{ marginRight: 6 }} />
                    Student Balances
                  </span>
                ),
              },
              {
                key: "REFUNDS",
                label: (
                  <span style={{ display: "inline-flex", alignItems: "center" }}>
                    <RollbackOutlined style={{ marginRight: 6 }} />
                    <span>Credit Refund Requests</span>
                    {refundPendingCount > 0 && (
                      <Badge
                        count={refundPendingCount}
                        overflowCount={99}
                        style={{
                          backgroundColor: "#F59403",
                          marginLeft: 8,
                          boxShadow: "none",
                          fontWeight: 700,
                          fontSize: 11,
                        }}
                      />
                    )}
                  </span>
                ),
              },
            ]}
          />

          {creditsSubTab === "BALANCES" ? (
            <>
              {/* Selected Students Banner */}
              {selectedStudentIds.length > 0 && (
                <div className="flex items-center justify-between bg-amber-50/80 border border-amber-200/80 rounded-xl px-4 py-2 text-xs text-amber-900 shadow-sm">
                  <div className="flex items-center gap-2">
                    <CheckCircleOutlined className="text-[#F59403]" />
                    <span>
                      <strong>{selectedStudentIds.length}</strong> student{selectedStudentIds.length > 1 ? "s" : ""} selected for export.
                    </span>
                  </div>
                  <Button
                    type="link"
                    size="small"
                    onClick={() => setSelectedStudentIds([])}
                    className="text-xs text-amber-700 hover:text-amber-900 p-0 h-auto font-medium"
                  >
                    Clear selection
                  </Button>
                </div>
              )}

              {/* Main Table (with Checkbox Selection & Users Module Pagination & Styling) */}
              <Table
                rowSelection={rowSelection}
                dataSource={students}
                columns={studentColumns}
                rowKey="id"
                loading={loading}
                size="small"
                rowClassName="hover:bg-gray-100 transition-colors"
                className="tablestyles mt-4 [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-1 [&_.ant-table-thead>tr>th]:!py-1.5"
                pagination={{
                  current: pagination.current || 1,
                  total: pagination.total,
                  pageSize: pagination.pageSize,
                  showSizeChanger: false,
                  position: ["bottomRight"],
                  onChange: (p) => fetchStudents(p),
                  showTotal: (total, range) => {
                    let inputValue = "";
                    const maxPages = Math.ceil(total / pagination.pageSize) || 1;

                    const handleGoToPage = () => {
                      const page = Number(inputValue);
                      if (page >= 1 && page <= maxPages) {
                        fetchStudents(page);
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
                        <Button type="primary" size="small" onClick={handleGoToPage}>
                          Go
                        </Button>
                      </div>
                    );
                  },
                }}
                locale={{
                  emptyText: (
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="No students found."
                    />
                  ),
                }}
              />
            </>
          ) : (
            /* ================= REFUND REQUESTS SECTION ================= */
            <div className="space-y-4">
              {/* Filter Bar with Status Tabs & Search */}
              <div className="bg-white rounded-lg border border-gray-100 p-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-center gap-2 flex-wrap">
                  {[
                    { key: "PENDING", label: `Pending Review${refundPendingCount > 0 ? ` (${refundPendingCount})` : ""}` },
                    { key: "APPROVED", label: "Approved" },
                    { key: "REJECTED", label: "Rejected" },
                    { key: "ALL", label: "All Requests" },
                  ].map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => {
                        setRefundStatusFilter(tab.key);
                        fetchRefundRequests(1, tab.key, refundSearch);
                      }}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                        refundStatusFilter === tab.key
                          ? "bg-[#F59403] text-white shadow-xs"
                          : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-3">
                  <div className="w-full sm:w-72">
                    <Input
                      prefix={<SearchOutlined className="text-gray-400" />}
                      placeholder="Search student, faculty..."
                      value={refundSearch}
                      onChange={(e) => {
                        const val = e.target.value;
                        setRefundSearch(val);
                        fetchRefundRequests(1, refundStatusFilter, val);
                      }}
                      allowClear
                      className="rounded-xl h-9 border-gray-200 shadow-xs"
                    />
                  </div>
                  <Button
                    icon={<HistoryOutlined />}
                    onClick={() => fetchRefundRequests(refundPagination.current, refundStatusFilter, refundSearch)}
                    loading={loadingRefunds}
                    className="rounded-xl h-9 text-xs font-medium"
                  >
                    Refresh
                  </Button>
                </div>
              </div>

              {/* Tutor Payout Deduction Notice Banner */}
              <div className="p-3.5 bg-blue-50/70 border border-blue-200/80 rounded-xl text-xs text-blue-900 flex items-start gap-2.5">
                <DollarCircleOutlined className="text-blue-600 text-sm mt-0.5 shrink-0" />
                <div className="space-y-0.5">
                  <span className="font-semibold text-blue-950">Tutor Payouts Integration Notice:</span>
                  <p className="text-blue-800 m-0">
                    Approved student refunds automatically return credits to the student and record transaction adjustments. The refund records track the respective faculty so approved amounts can be deducted from future tutor payouts.
                  </p>
                </div>
              </div>

              {/* Refund Requests Table */}
              <Table
                dataSource={refundRequests}
                columns={refundColumns}
                rowKey="id"
                loading={loadingRefunds}
                size="small"
                rowClassName="hover:bg-gray-50 transition-colors"
                className="tablestyles mt-2 [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-2 [&_.ant-table-thead>tr>th]:!py-2"
                pagination={{
                  current: refundPagination.current || 1,
                  total: refundPagination.total,
                  pageSize: refundPagination.pageSize,
                  showSizeChanger: false,
                  position: ["bottomRight"],
                  onChange: (p) => fetchRefundRequests(p, refundStatusFilter, refundSearch),
                  showTotal: (total, range) => `Showing ${range[0]}–${range[1]} of ${total} refund requests`,
                }}
                locale={{
                  emptyText: (
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="No credit refund requests found."
                    />
                  ),
                }}
              />
            </div>
          )}
        </div>
      ) : (
        /* ================= STUDENT CREDITS DASHBOARD (Reference UI Layout) ================= */
        <div className="space-y-2">
          {/* Header with Back button like existing modules */}
          <div className="flex items-center gap-2 mb-4 justify-between">
            <div className="text-xl font-bold text-gray-800">
              Student Credits
            </div>
            <div
              onClick={backToStudentsList}
              className="cursor-pointer bg-white px-3 py-1.5 rounded-lg shadow-sm border border-gray-200 hover:bg-gray-50 transition-colors flex items-center text-sm font-medium text-gray-700"
            >
              <ArrowLeftOutlined className="text-gray-600 text-sm me-2" />
              Back
            </div>
          </div>

          {dashboardLoading ? (
            <div className="py-20 flex justify-center items-center">
              <Spin size="large" tip="Loading student credits dashboard..." />
            </div>
          ) : (
            <>
              {/* Student Profile & Current Credit Balance Banner Card */}
              <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm space-y-5">
                {/* Top Row: Student Avatar + Name/Email on left, Remaining Balance Card on right */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="w-14 h-14 rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center text-2xl font-bold text-[#F59403] shadow-inner shrink-0">
                      {currentStudent.name ? currentStudent.name.charAt(0).toUpperCase() : <UserOutlined />}
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-xl font-bold text-gray-800 m-0 leading-tight truncate">
                        {currentStudent.name || "Student"}
                      </h2>
                    </div>
                  </div>

                  {/* Right Prominent Credit Balance Box */}
                  <div className="bg-gradient-to-br from-amber-50/60 to-orange-50/40 border border-amber-200/80 rounded-2xl p-3.5 sm:px-5 flex items-center gap-3.5 min-w-[210px] shrink-0">
                    <div className="w-11 h-11 rounded-xl bg-[#F59403] text-white flex items-center justify-center text-lg shadow-sm shrink-0">
                      <WalletOutlined />
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                        Remaining
                      </div>
                      <div className="text-2xl font-extrabold text-[#F59403] leading-tight">
                        {dashboardData?.balance ?? currentStudent.balance ?? 0} min
                      </div>
                    </div>
                  </div>
                </div>

                {/* Bottom Row: Full-width aligned Courses & Session Type details (zero badges) */}
                {(() => {
                  const coursesList = Array.isArray(currentStudent.courses) && currentStudent.courses.length > 0
                    ? currentStudent.courses
                    : typeof currentStudent.courses === "string" && currentStudent.courses.trim()
                    ? currentStudent.courses.split(",").map((s) => s.trim())
                    : [currentStudent.grade || "SAT"];
                  const sessionTypeLabel = currentStudent.session_type
                    ? currentStudent.session_type.replace(/1:1/g, "1 on 1")
                    : "1 on 1 Session";

                  return (
                    <div className="pt-4 border-t border-gray-100 grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
                      {/* Enrolled Courses (spans 8 cols on desktop) */}
                      <div className="md:col-span-8 flex items-start gap-3">
                        <div className="w-8 h-8 rounded-lg bg-amber-50 border border-amber-100 text-[#F59403] flex items-center justify-center text-sm shrink-0 mt-0.5">
                          <BookOutlined />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-bold uppercase tracking-wider text-gray-900 mb-1.5">
                            Enrolled Courses ({coursesList.length})
                          </div>
                          <div
                            className={
                              coursesList.length >= 3
                                ? "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-1.5 text-[13px] font-medium text-gray-800"
                                : "flex flex-wrap items-center gap-x-6 gap-y-1.5 text-[13px] font-medium text-gray-800"
                            }
                          >
                            {coursesList.map((c, i) => (
                              <div key={i} className="flex items-center gap-2 min-w-0">
                                <span className="w-1.5 h-1.5 rounded-full bg-[#F59403] shrink-0" />
                                <span className="truncate">{c}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Session Type (spans 4 cols on desktop with subtle vertical divider) */}
                      <div className="md:col-span-4 md:border-l md:border-gray-100 md:pl-6 flex items-start gap-3">
                        <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center text-sm shrink-0 mt-0.5">
                          <TeamOutlined />
                        </div>
                        <div>
                          <div className="text-xs font-bold uppercase tracking-wider text-gray-900 mb-1.5">
                            Session Type
                          </div>
                          <div className="text-sm font-medium text-gray-800">
                            {sessionTypeLabel}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Credit Utilization Progress Bar Card */}
              <div className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm sm:text-base font-semibold">
                  <span className="text-gray-800">Credit Utilization</span>
                  <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap text-xs sm:text-sm font-normal">
                    <span className="text-gray-600">
                      <span className="text-gray-500">Consumed:</span>{" "}
                      <strong className="text-gray-800 font-semibold">{stats.total_consumed} min</strong>
                    </span>
                    <span className="text-gray-300 font-light">/</span>
                    <span className="text-gray-600">
                      <span className="text-gray-500">Total:</span>{" "}
                      <strong className="text-gray-800 font-semibold">{stats.total_allocated} min</strong>
                    </span>
                    <span className="text-gray-300">•</span>
                    <span className="text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-md text-xs font-semibold">
                      Remaining: {stats.remaining_balance ?? ((stats.total_allocated || 0) - (stats.total_consumed || 0))} min
                    </span>
                  </div>
                </div>
                <Progress
                  percent={stats.utilization_rate}
                  strokeColor="#F59403"
                  trailColor="#F1F5F9"
                  showInfo={false}
                  strokeWidth={12}
                  className="m-0"
                />
                <div className="flex items-center justify-between text-xs sm:text-sm font-medium text-gray-500 pt-1">
                  <span>{stats.utilization_rate}% used</span>
                  <span>{remainingPercent}% remaining</span>
                </div>
              </div>

              {/* Action Buttons with Theme Color */}
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="primary"
                  icon={<PlusOutlined />}
                  onClick={() => openAddCreditsModal(currentStudent || activeStudent)}
                  className="rounded-xl h-10 px-5 font-semibold bg-[#F59403] hover:bg-[#e08500] text-white border-none shadow-sm transition-colors"
                >
                  Add Credits
                </Button>
                <Button
                  icon={<EditOutlined />}
                  onClick={() => openAdjustModal(currentStudent || activeStudent)}
                  className="rounded-xl h-10 px-5 font-medium border-gray-300 text-gray-700 hover:text-[#F59403] hover:border-[#F59403]"
                >
                  Adjust Balance
                </Button>
              </div>

              {/* Credit History Table Section (Filter integrated into Search box) */}
              <div className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-2">
                    <HistoryOutlined className="text-[#F59403] text-lg" />
                    <h3 className="text-base font-bold text-gray-800 m-0">Credit History</h3>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
                    {/* Combined Search & Filter Box: no dropdown wrapping below */}
                    <div className="flex items-center border border-gray-200 rounded-xl overflow-hidden bg-white shadow-sm focus-within:border-[#F59403] h-10 flex-1 sm:flex-initial">
                      <div className="flex items-center flex-1 px-3">
                        <SearchOutlined className="text-gray-400 mr-2 text-xs" />
                        <input
                          type="text"
                          placeholder="Search transaction..."
                          value={historySearch}
                          onChange={handleHistorySearchChange}
                          className="w-40 sm:w-52 text-xs outline-none border-none bg-transparent text-gray-700 placeholder-gray-400"
                        />
                      </div>
                      <div className="h-5 w-[1px] bg-gray-200" />
                      <Select
                        value={historyType}
                        onChange={handleHistoryTypeChange}
                        bordered={false}
                        className="w-40 sm:w-44 text-xs font-medium"
                        dropdownMatchSelectWidth={false}
                        options={[
                          { label: "All Transactions", value: "ALL" },
                          { label: "Added (Purchases/Bonus)", value: "PURCHASE" },
                          { label: "Used (Session Charges)", value: "SESSION_CHARGE" },
                          { label: "Refund / Compensations", value: "REFUND" },
                          { label: "Admin Adjustments", value: "ADMIN_ADJUSTMENT" },
                        ]}
                      />
                    </div>

                    {/* Export Button (Admin Only) */}
                    <Button
                      size="large"
                      icon={<UploadOutlined />}
                      onClick={handleExportLedger}
                      loading={exporting}
                      className="h-10 px-4 rounded-lg"
                    >
                      Export
                    </Button>
                  </div>
                </div>

                <Table
                  dataSource={dashboardData?.results || []}
                  columns={dashboardHistoryColumns}
                  rowKey="id"
                  loading={historyLoading}
                  size="small"
                  rowClassName="hover:bg-gray-100 transition-colors"
                  className="tablestyles mt-4 [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-1 [&_.ant-table-thead>tr>th]:!py-1.5"
                  pagination={{
                    current: historyPagination.current || 1,
                    total: historyPagination.total,
                    pageSize: historyPagination.pageSize,
                    showSizeChanger: false,
                    position: ["bottomRight"],
                    onChange: (p) => loadStudentDashboard(activeStudent, p, historySearch, historyType, false),
                    showTotal: (total, range) => {
                      let inputValue = "";
                      const maxPages = Math.ceil(total / historyPagination.pageSize) || 1;

                      const handleGoToPage = () => {
                        const page = Number(inputValue);
                        if (page >= 1 && page <= maxPages) {
                          loadStudentDashboard(activeStudent, page, historySearch, historyType, false);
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
                          <Button type="primary" size="small" onClick={handleGoToPage}>
                            Go
                          </Button>
                        </div>
                      );
                    },
                  }}
                  locale={{
                    emptyText: (
                      <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description="No credit transactions found."
                      />
                    ),
                  }}
                />
              </div>
            </>
          )}
        </div>
      )}

      {/* ================= ADD CREDITS MODAL (Purchase / Allocation) ================= */}
      <Modal
        title={
          <div className="text-base font-bold text-gray-800 flex items-center gap-2">
            {isPreselectedStudent && addModalOperation === "DEDUCT" ? (
              <>
                <MinusCircleOutlined className="text-rose-500" /> Deduct Student Credits
              </>
            ) : (
              <>
                <PlusCircleOutlined className="text-[#F59403]" /> Add Student Credits
              </>
            )}
          </div>
        }
        open={addModalVisible}
        onCancel={() => setAddModalVisible(false)}
        footer={null}
        destroyOnClose
        centered
        width={500}
        className="rounded-2xl"
      >
        <Form
          form={addForm}
          layout="vertical"
          onFinish={handleAddCreditsSubmit}
          className="mt-4"
        >
          {/* Student Selection / Dropdown */}
          {isPreselectedStudent && adjustTargetStudent ? (
            <div className="bg-amber-50/80 border border-amber-200/60 rounded-xl p-3.5 mb-4 text-xs text-amber-900 flex justify-between items-center">
              <div>
                <div className="text-[11px] text-gray-400 font-semibold uppercase tracking-wider mb-0.5">Selected Student</div>
                <div className="font-bold text-gray-800 text-sm">{adjustTargetStudent.name || `Student #${adjustTargetStudent.id}`}</div>
                <div className="text-gray-500 text-xs">{adjustTargetStudent.email || "No email"}</div>
              </div>
              <div className="text-right">
                <div className="text-[11px] text-gray-500 font-medium">Current Balance</div>
                <div className="text-base font-extrabold text-[#F59403]">
                  {getStudentCurrentBalance(adjustTargetStudent)} min
                </div>
              </div>
              {/* Hidden field so Form.useForm validation passes */}
              <Form.Item name="student_id" hidden initialValue={adjustTargetStudent.id}>
                <Input type="hidden" />
              </Form.Item>
            </div>
          ) : (
            <>
              <Form.Item
                name="student_id"
                label={<span className="font-semibold text-gray-700 text-xs">Select Student</span>}
                rules={[{ required: true, message: "Please select a student" }]}
              >
                <Select
                  placeholder="Search or select student..."
                  showSearch
                  loading={loadingAllStudents}
                  value={adjustTargetStudent?.id}
                  onChange={handleSelectStudentForAdd}
                  filterOption={(input, option) =>
                    (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                  }
                  className="w-full"
                  options={(allStudentsList.length > 0 ? allStudentsList : students).map((s) => ({
                    value: s.id,
                    label: `${s.name || `Student #${s.id}`} (${s.email || "No email"}) [Current: ${s.balance ?? 0} min]`,
                  }))}
                />
              </Form.Item>

              {adjustTargetStudent && (
                <div className="bg-amber-50/80 border border-amber-200/60 rounded-xl p-3.5 mb-4 text-xs text-amber-900 flex justify-between items-center">
                  <div>
                    <div className="font-semibold">{adjustTargetStudent.name}</div>
                    <div className="text-gray-500">{adjustTargetStudent.email}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-gray-500 font-medium">Current Balance</div>
                    <div className="text-sm font-bold text-[#F59403]">
                      {getStudentCurrentBalance(adjustTargetStudent)} min
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {/* If individual student modal, allow choosing Add or Deduct */}
          {isPreselectedStudent && (
            <Form.Item
              name="operation_type"
              label={<span className="font-semibold text-gray-700 text-xs">Operation</span>}
              rules={[{ required: true }]}
              initialValue="ADD"
            >
              <Radio.Group
                buttonStyle="solid"
                className="w-full grid grid-cols-2 text-center"
                value={addModalOperation}
                onChange={(e) => {
                  setAddModalOperation(e.target.value);
                  const currentReason = addForm.getFieldValue("reason");
                  if (e.target.value === "DEDUCT") {
                    if (
                      !currentReason ||
                      currentReason === "Package allocation / credit purchase" ||
                      currentReason === "Bonus credit allocation"
                    ) {
                      addForm.setFieldsValue({ reason: "Credit deduction / adjustment" });
                    }
                  } else {
                    const alloc = addForm.getFieldValue("allocation_type") || "PURCHASE";
                    addForm.setFieldsValue({
                      reason:
                        alloc === "PURCHASE"
                          ? "Package allocation / credit purchase"
                          : "Bonus credit allocation",
                    });
                  }
                }}
              >
                <Radio.Button value="ADD">
                  <PlusCircleOutlined className="text-emerald-500 mr-1" /> Add Credits
                </Radio.Button>
                <Radio.Button value="DEDUCT">
                  <MinusCircleOutlined className="text-rose-500 mr-1" /> Deduct Credits
                </Radio.Button>
              </Radio.Group>
            </Form.Item>
          )}

          {/* Allocation Type (Only if Operation is ADD) */}
          {(!isPreselectedStudent || addModalOperation === "ADD") && (
            <Form.Item
              name="allocation_type"
              label={<span className="font-semibold text-gray-700 text-xs">Allocation Type</span>}
              rules={[{ required: true }]}
              initialValue="PURCHASE"
            >
              <Radio.Group
                buttonStyle="solid"
                className="w-full grid grid-cols-2 text-center"
                onChange={(e) => {
                  const currentReason = addForm.getFieldValue("reason");
                  if (
                    e.target.value === "ADMIN_ADJUSTMENT" &&
                    (!currentReason || currentReason === "Package allocation / credit purchase")
                  ) {
                    addForm.setFieldsValue({ reason: "Bonus credit allocation" });
                  } else if (
                    e.target.value === "PURCHASE" &&
                    (!currentReason || currentReason === "Bonus credit allocation")
                  ) {
                    addForm.setFieldsValue({ reason: "Package allocation / credit purchase" });
                  }
                }}
              >
                <Radio.Button value="PURCHASE">Credit Purchase</Radio.Button>
                <Radio.Button value="ADMIN_ADJUSTMENT">Bonus</Radio.Button>
              </Radio.Group>
            </Form.Item>
          )}

          {/* Amount Field */}
          {isPreselectedStudent && addModalOperation === "DEDUCT" ? (
            <Form.Item
              name="amount"
              label={
                <div className="flex justify-between items-center w-full">
                  <span className="font-semibold text-gray-700 text-xs">Credits to Deduct (Minutes)</span>
                  {adjustTargetStudent && (
                    <span className="text-[11px] text-gray-400 font-normal">
                      Max: {getStudentCurrentBalance(adjustTargetStudent)} min
                    </span>
                  )}
                </div>
              }
              rules={[
                { required: true, message: "Please enter credit amount to deduct" },
                { type: "number", min: 1, message: "Must be at least 1 credit minute" },
                () => ({
                  validator(_, value) {
                    const currentBal = adjustTargetStudent
                      ? getStudentCurrentBalance(adjustTargetStudent)
                      : 0;
                    if (value && value <= MAX_CREDIT_AMOUNT && value > currentBal) {
                      return Promise.reject(
                        new Error(`Cannot deduct more than current balance (${currentBal} min)`)
                      );
                    }
                    return Promise.resolve();
                  },
                }),
              ]}
            >
              <InputNumber
                min={1}
                size="large"
                style={{ width: "100%" }}
                className="!w-full rounded-xl [&_.ant-input-number-input-wrap]:!w-full [&_input]:!w-full"
                placeholder="e.g. 10"
              />
            </Form.Item>
          ) : (
            <Form.Item
              name="amount"
              label={<span className="font-semibold text-gray-700 text-xs">Credits to Add (Minutes)</span>}
              rules={[
                { required: true, message: "Please enter credit amount" },
                { type: "number", min: 1, message: "Must be at least 1 credit minute" },
              ]}
            >
              <InputNumber
                min={1}
                size="large"
                style={{ width: "100%" }}
                className="!w-full rounded-xl [&_.ant-input-number-input-wrap]:!w-full [&_input]:!w-full"
                placeholder="e.g. 10"
              />
            </Form.Item>
          )}

          <Form.Item
            name="reason"
            label={<span className="font-semibold text-gray-700 text-xs">Description / Reason</span>}
            rules={[
              { required: true, message: "Please enter a transaction note" },
              { whitespace: true, message: "Cannot be empty" },
            ]}
          >
            <Input.TextArea
              rows={2}
              placeholder={
                isPreselectedStudent && addModalOperation === "DEDUCT"
                  ? "e.g. Credit cancellation / administrative deduction"
                  : "e.g. Package allocation / credit purchase"
              }
              className="rounded-lg"
            />
          </Form.Item>

          <div className="flex justify-end gap-3 pt-2">
            <Button onClick={() => setAddModalVisible(false)} className="rounded-lg">
              Cancel
            </Button>
            <Button
              type="primary"
              htmlType="submit"
              className={
                isPreselectedStudent && addModalOperation === "DEDUCT"
                  ? "bg-rose-500 hover:bg-rose-600 text-white border-none font-semibold rounded-lg"
                  : "bg-[#F59403] hover:bg-[#e08500] text-white border-none font-semibold rounded-lg"
              }
            >
              {isPreselectedStudent && addModalOperation === "DEDUCT"
                ? "Deduct Credits"
                : "Add Credits"}
            </Button>
          </div>
        </Form>
      </Modal>

      {/* ================= ADJUST CREDITS MODAL (Set Exact Balance Only) ================= */}
      <Modal
        title={
          <div className="text-base font-bold text-gray-800 flex items-center gap-2">
            <EditOutlined className="text-[#F59403]" /> Set Exact Balance
          </div>
        }
        open={adjustModalVisible}
        onCancel={() => setAdjustModalVisible(false)}
        footer={null}
        destroyOnClose
        centered
        width={500}
        className="rounded-2xl"
      >
        <Form
          form={adjustForm}
          layout="vertical"
          onFinish={handleAdjustSubmit}
          className="mt-4"
        >
          {/* Student Dropdown / Selection */}
          {isPreselectedAdjustStudent && adjustTargetStudent ? (
            <div className="bg-amber-50/80 border border-amber-200/60 rounded-xl p-3.5 mb-4 text-xs text-amber-900 flex justify-between items-center">
              <div>
                <div className="text-[11px] text-gray-400 font-semibold uppercase tracking-wider mb-0.5">Selected Student</div>
                <div className="font-bold text-gray-800 text-sm">{adjustTargetStudent.name || `Student #${adjustTargetStudent.id}`}</div>
                <div className="text-gray-500 text-xs">{adjustTargetStudent.email || "No email"}</div>
              </div>
              <div className="text-right">
                <div className="text-[11px] text-gray-500 font-medium">Current Balance</div>
                <div className="text-base font-extrabold text-[#F59403]">
                  {getStudentCurrentBalance(adjustTargetStudent)} min
                </div>
              </div>
              {/* Hidden field so Form.useForm validation passes */}
              <Form.Item name="student_id" hidden initialValue={adjustTargetStudent.id}>
                <Input type="hidden" />
              </Form.Item>
            </div>
          ) : (
            <>
              <Form.Item
                name="student_id"
                label={<span className="font-semibold text-gray-700 text-xs">Select Student</span>}
                rules={[{ required: true, message: "Please select a student" }]}
              >
                <Select
                  placeholder="Search or select student..."
                  showSearch
                  loading={loadingAllStudents}
                  value={adjustTargetStudent?.id}
                  onChange={handleSelectStudentForAdd}
                  filterOption={(input, option) =>
                    (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                  }
                  className="w-full"
                  options={(allStudentsList.length > 0 ? allStudentsList : students).map((s) => ({
                    value: s.id,
                    label: `${s.name || `Student #${s.id}`} (${s.email || "No email"}) [Current: ${s.balance ?? 0} min]`,
                  }))}
                />
              </Form.Item>

              {adjustTargetStudent && (
                <div className="bg-amber-50/80 border border-amber-200/60 rounded-xl p-3 mb-4 text-xs text-amber-900 flex justify-between items-center">
                  <div>
                    <span className="font-semibold">{adjustTargetStudent.name}</span> ({adjustTargetStudent.email})
                  </div>
                  <div className="text-sm font-bold text-[#F59403]">
                    Balance: {getStudentCurrentBalance(adjustTargetStudent)} min
                  </div>
                </div>
              )}
            </>
          )}

          {/* Set Exact Balance Field Only */}
          <Form.Item
            name="set_balance_to"
            label={<span className="font-semibold text-gray-700 text-xs">Set Final Credit Balance (Minutes)</span>}
            rules={[
              { required: true, message: "Enter target balance" },
              { type: "number", min: 0, message: "Must be >= 0" },
            ]}
          >
            <InputNumber
              min={0}
              size="large"
              style={{ width: "100%" }}
              className="!w-full rounded-xl [&_.ant-input-number-input-wrap]:!w-full [&_input]:!w-full"
              placeholder="e.g. 300"
            />
          </Form.Item>

          {/* Mandatory Reason */}
          <Form.Item
            name="reason"
            label={<span className="font-semibold text-gray-700 text-xs">Reason (Mandatory)</span>}
            rules={[
              { required: true, message: "A reason is mandatory for setting balance" },
              { whitespace: true, message: "Reason cannot be blank" },
            ]}
          >
            <Input.TextArea
              rows={2}
              placeholder="e.g. Compensation for rescheduled test, Administrative correction"
              className="rounded-lg"
            />
          </Form.Item>

          <div className="flex justify-end gap-3 pt-2">
            <Button onClick={() => setAdjustModalVisible(false)} className="rounded-lg">
              Cancel
            </Button>
            <Button
              type="primary"
              htmlType="submit"
              className="bg-[#F59403] hover:bg-[#e08500] text-white border-none font-semibold rounded-lg"
            >
              Set Exact Balance
            </Button>
          </div>
        </Form>
      </Modal>

      {/* ================= TRANSACTION CONFIRMATION MODAL ================= */}
      <Modal
        title={
          <span className="text-base font-semibold text-gray-800 flex items-center gap-2">
            <ExclamationCircleOutlined className="text-[#F59403]" /> Confirm Credit Transaction
          </span>
        }
        open={confirmModalVisible}
        onCancel={handleCancelConfirmation}
        footer={null}
        destroyOnClose
        centered
        width={440}
      >
        {pendingTransaction && (
          <div className="space-y-4 pt-2">
            <p className="text-xs text-gray-500 m-0">
              Please review the details below before confirming.
            </p>

            <div className="border border-gray-200 rounded-xl divide-y divide-gray-100 bg-white text-xs">
              <div className="flex items-center justify-between px-3.5 py-2.5 gap-3">
                <span className="text-gray-500 font-medium">Transaction Type</span>
                <Tag color={pendingTransaction.tagColor} className="m-0 font-semibold text-xs rounded">
                  {pendingTransaction.actionType}
                </Tag>
              </div>

              <div className="flex items-center justify-between px-3.5 py-2.5 gap-3">
                <span className="text-gray-500 font-medium">Student</span>
                <div className="text-right min-w-0">
                  <div className="font-semibold text-gray-800 truncate">{pendingTransaction.studentName}</div>
                  <div className="text-[11px] text-gray-400 truncate">{pendingTransaction.studentEmail}</div>
                </div>
              </div>

              <div className="flex items-center justify-between px-3.5 py-2.5 gap-3 bg-gray-50/70">
                <span className="text-gray-600 font-medium">{pendingTransaction.deltaLabel}</span>
                <span className={`text-sm font-bold whitespace-nowrap ${pendingTransaction.amountColor}`}>
                  {pendingTransaction.displayAmount}
                </span>
              </div>

              <div className="flex items-center justify-between px-3.5 py-2.5 gap-3">
                <span className="text-gray-500 font-medium">Current Balance</span>
                <span className="font-semibold text-gray-700 whitespace-nowrap">
                  {pendingTransaction.currentBalance} min
                </span>
              </div>

              <div className="flex items-center justify-between px-3.5 py-2.5 gap-3">
                <span className="text-gray-500 font-medium">New Balance</span>
                <span className="font-bold text-[#F59403] whitespace-nowrap">
                  {pendingTransaction.resultingBalance} min
                </span>
              </div>

              <div className="flex items-start justify-between px-3.5 py-2.5 gap-3">
                <span className="text-gray-500 font-medium shrink-0">Reason</span>
                <span className="text-gray-700 text-right break-words max-w-[260px]">
                  {pendingTransaction.reason || "Credit Adjustment"}
                </span>
              </div>
            </div>

            <div className="flex justify-end gap-2.5 pt-1">
              <Button
                onClick={handleCancelConfirmation}
                disabled={submittingTransaction}
                className="rounded-lg"
              >
                Cancel
              </Button>
              <Button
                type="primary"
                loading={submittingTransaction}
                onClick={handleExecuteConfirmedTransaction}
                className="bg-[#F59403] hover:bg-[#e08500] text-white border-none font-semibold rounded-lg"
              >
                Confirm
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* ================= CREDIT REFUND DECISION MODAL ================= */}
      <Modal
        title={
          <div
            className={`text-base font-bold flex items-center gap-2 ${
              decisionType === "APPROVE" ? "text-emerald-600" : "text-rose-600"
            }`}
          >
            {decisionType === "APPROVE" ? (
              <>
                <CheckCircleOutlined /> Approve Credit Refund Request
              </>
            ) : (
              <>
                <CloseCircleOutlined /> Reject Credit Refund Request
              </>
            )}
          </div>
        }
        open={decisionModalVisible}
        onCancel={() => !submittingDecision && setDecisionModalVisible(false)}
        footer={null}
        destroyOnClose
        centered
        className="rounded-2xl"
      >
        {selectedRefundReq && (
          <div className="space-y-4 my-2 text-xs">
            <div
              className={`p-4 rounded-xl border space-y-2 ${
                decisionType === "APPROVE"
                  ? "bg-emerald-50/60 border-emerald-200 text-emerald-950"
                  : "bg-rose-50/60 border-rose-200 text-rose-950"
              }`}
            >
              <div className="flex items-center justify-between font-bold text-sm">
                <span>Request #{selectedRefundReq.id}</span>
                <span className="text-base font-extrabold text-[#F59403]">
                  +{selectedRefundReq.refund_credits} Credits
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-gray-600 pt-1">
                <div>
                  <span className="text-gray-500">Student:</span>{" "}
                  <strong>{selectedRefundReq.student_name}</strong>
                </div>
                <div>
                  <span className="text-gray-500">Faculty:</span>{" "}
                  <strong>{selectedRefundReq.faculty_name}</strong>
                </div>
                <div>
                  <span className="text-gray-500">Session:</span>{" "}
                  <strong>
                    {selectedRefundReq.session_title ||
                      (selectedRefundReq.course_name
                        ? `${selectedRefundReq.course_name}${selectedRefundReq.subject_name ? ` — ${selectedRefundReq.subject_name}` : ""}`
                        : "Tutoring Session")}
                    {selectedRefundReq.session_start_at
                      ? ` · ${dayjs(selectedRefundReq.session_start_at).format("DD MMM YYYY, hh:mm A")}`
                      : ""}{" "}
                    ({selectedRefundReq.session_duration_minutes}m)
                  </strong>
                </div>
                <div>
                  <span className="text-gray-500">Wasted Minutes:</span>{" "}
                  <strong>{selectedRefundReq.requested_minutes} mins</strong>
                </div>
              </div>
            </div>

            <div className="bg-gray-50 p-3 rounded-xl border border-gray-200 space-y-1">
              <span className="font-semibold text-gray-700 block">Student's Explanation:</span>
              <p className="text-gray-600 m-0 italic">"{selectedRefundReq.reason}"</p>
            </div>

            {decisionType === "APPROVE" && (
              <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl space-y-1 text-blue-900">
                <div className="font-semibold flex items-center gap-1.5 text-blue-950">
                  <DollarCircleOutlined className="text-blue-600" />
                  Credit Ledger & Tutor Payout Impact
                </div>
                <div>
                  Approving this request will immediately credit{" "}
                  <strong>+{selectedRefundReq.refund_credits} credits</strong> to{" "}
                  <strong>{selectedRefundReq.student_name}</strong>'s balance.
                </div>
                <div className="text-[11px] text-blue-800">
                  This transaction is linked to Faculty <strong>{selectedRefundReq.faculty_name}</strong> and can be deducted from future tutor payouts.
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Admin Remarks
                {decisionType === "REJECT" ? (
                  <> <span className="text-red-500">* (Reason for rejection)</span></>
                ) : null}
                :
              </label>
              <Input.TextArea
                rows={3}
                value={decisionRemarks}
                onChange={(e) => setDecisionRemarks(e.target.value)}
                placeholder={
                  decisionType === "APPROVE"
                    ? "Add any remarks or notes for the student / records..."
                    : "Specify reason for rejecting this refund request..."
                }
                maxLength={500}
                showCount
                className="rounded-xl text-xs"
              />
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <Button
                onClick={() => setDecisionModalVisible(false)}
                disabled={submittingDecision}
                className="rounded-xl"
              >
                Cancel
              </Button>
              <Button
                type="primary"
                danger={decisionType === "REJECT"}
                loading={submittingDecision}
                onClick={handleConfirmDecision}
                className={
                  decisionType === "APPROVE"
                    ? "bg-emerald-600 hover:bg-emerald-700 text-white border-none rounded-xl font-semibold px-5"
                    : "rounded-xl font-semibold px-5"
                }
              >
                {decisionType === "APPROVE" ? "Confirm & Refund Credits" : "Confirm Rejection"}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
