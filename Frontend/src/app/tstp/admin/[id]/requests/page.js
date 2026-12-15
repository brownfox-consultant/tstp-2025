"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Card,
  Table,
  Tag,
  Button,
  Modal,
  Input,
  InputNumber,
  Select,
  Tabs,
  notification,
  Empty,
  Space,
  Tooltip,
  message,
} from "antd";
import {
  PullRequestOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  SearchOutlined,
  UserOutlined,
  CalendarOutlined,
  ReloadOutlined,
  InfoCircleOutlined,
  WalletOutlined,
  DollarCircleOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import {
  getRequests,
  approveRequest,
  rejectRequest,
  getRefundRequests,
  decideRefundRequest,
} from "@/app/services/tutoringService";
import { ENABLE_REQUEST_MODULE } from "@/app/constants/featureFlags";

const { TextArea } = Input;

export default function AdminRequestsPage() {
  const [activeSection, setActiveSection] = useState("REFUNDS"); // "REFUNDS" | "SESSION_REQUESTS"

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

  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ current: 1, pageSize: 15, total: 0 });

  // Filters
  const [activeTab, setActiveTab] = useState("PENDING");
  const [typeFilter, setTypeFilter] = useState(undefined);
  const [search, setSearch] = useState("");

  // Modals state
  const [selectedReq, setSelectedReq] = useState(null);
  const [approveModalVisible, setApproveModalVisible] = useState(false);
  const [rejectModalVisible, setRejectModalVisible] = useState(false);
  const [creditsToApply, setCreditsToApply] = useState(null);
  const [adminNote, setAdminNote] = useState("");
  const [actionLoading, setActionLoading] = useState(false);

  const fetchRequests = useCallback(async (page = 1) => {
    setLoading(true);
    const params = {
      page,
      page_size: pagination.pageSize,
    };

    if (activeTab !== "ALL") {
      params.status = activeTab;
    }
    if (typeFilter) {
      params.type = typeFilter;
    }
    if (search.trim()) {
      params.search = search.trim();
    }

    try {
      const res = await getRequests(params);
      setRequests(res.data?.results || []);
      setPagination((prev) => ({
        ...prev,
        current: res.data?.current_page || page,
        total: res.data?.count || 0,
      }));
    } catch (err) {
      notification.error({
        message: "Failed to load requests",
        description: err?.response?.data?.detail || "Could not retrieve session requests.",
      });
    } finally {
      setLoading(false);
    }
  }, [activeTab, typeFilter, search, pagination.pageSize]);

  useEffect(() => {
    fetchRequests(1);
  }, [fetchRequests]);

  const handleOpenApprove = (record) => {
    setSelectedReq(record);
    setAdminNote("");
    if (record.request_type === "ONE_TO_ONE_ACCESS") {
      setCreditsToApply(3300);
    } else {
      setCreditsToApply(40);
    }
    setApproveModalVisible(true);
  };

  const handleOpenReject = (record) => {
    setSelectedReq(record);
    setAdminNote("");
    setRejectModalVisible(true);
  };

  const handleConfirmApprove = async () => {
    if (!selectedReq) return;
    setActionLoading(true);
    try {
      await approveRequest(selectedReq.id, {
        credits: creditsToApply,
        admin_note: adminNote,
      });
      notification.success({
        message: "Request Approved",
        description: `Successfully approved ${selectedReq.request_type_display} for ${selectedReq.student_name}.`,
      });
      setApproveModalVisible(false);
      fetchRequests(pagination.current);
    } catch (err) {
      notification.error({
        message: "Approval Failed",
        description: err?.response?.data?.detail || "Could not approve request.",
      });
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmReject = async () => {
    if (!selectedReq) return;
    setActionLoading(true);
    try {
      await rejectRequest(selectedReq.id, {
        admin_note: adminNote,
      });
      notification.success({
        message: "Request Rejected",
        description: `Request has been rejected.`,
      });
      setRejectModalVisible(false);
      fetchRequests(pagination.current);
    } catch (err) {
      notification.error({
        message: "Rejection Failed",
        description: err?.response?.data?.detail || "Could not reject request.",
      });
    } finally {
      setActionLoading(false);
    }
  };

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
          <div className="font-semibold text-gray-800">{r.student_name}</div>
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
          {r.session_title && (
            <div className="font-bold text-gray-900 text-xs">{r.session_title}</div>
          )}
          <div className={r.session_title ? "text-xs font-medium text-gray-700" : "font-semibold text-gray-800"}>
            {r.course_name} — {r.subject_name}
          </div>
          <div className="text-xs text-gray-500">
            {r.session_start_at ? dayjs(r.session_start_at).format("DD MMM YYYY, hh:mm A") : "—"}
            {r.session_end_at ? ` – ${dayjs(r.session_end_at).format("hh:mm A")}` : ""}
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

  const columns = [
    {
      title: "Student",
      key: "student",
      sorter: (a, b) => (a.student_name || "").localeCompare(b.student_name || ""),
      render: (_, r) => (
        <div>
          <div className="font-semibold text-gray-800">{r.student_name}</div>
          <div className="text-xs text-gray-400">{r.student_email}</div>
        </div>
      ),
    },
    {
      title: "Request Type",
      key: "type",
      sorter: (a, b) => (a.request_type_display || a.request_type || "").localeCompare(b.request_type_display || b.request_type || ""),
      render: (_, r) => (
        <Tag
          color={r.request_type === "ONE_TO_ONE_ACCESS" ? "purple" : "blue"}
          className="rounded-md font-semibold"
        >
          {r.request_type_display}
        </Tag>
      ),
    },
    {
      title: "Course & Subject",
      key: "course_subject",
      sorter: (a, b) => (a.course_name || "").localeCompare(b.course_name || ""),
      render: (_, r) => (
        <div>
          <div className="font-medium text-gray-800">{r.course_name}</div>
          <div className="text-xs text-gray-500">{r.subject_name}</div>
        </div>
      ),
    },
    {
      title: "Target / Session Info",
      key: "session_info",
      render: (_, r) => {
        if (r.request_type === "GROUP_JOIN" && r.session_id) {
          return (
            <div className="text-xs text-gray-600">
              {r.session_title && (
                <div className="font-bold text-gray-900">{r.session_title}</div>
              )}
              <div><span className="font-medium">Faculty:</span> {r.session_faculty_name}</div>
              <div>
                <span className="font-medium">Time:</span>{" "}
                {r.session_start_at ? dayjs(r.session_start_at).format("DD MMM YYYY, hh:mm A") : "—"}
                {r.session_end_at ? ` – ${dayjs(r.session_end_at).format("hh:mm A")}` : ""}
              </div>
              <Tag color="cyan" className="rounded text-[10px] mt-1">{r.session_mode}</Tag>
            </div>
          );
        }
        return <span className="text-xs text-gray-400">1 on 1 Course Access</span>;
      },
    },
    {
      title: "Student Note",
      dataIndex: "note",
      key: "note",
      render: (note) => (
        <span className="text-xs text-gray-600 italic">
          {note ? `"${note}"` : "—"}
        </span>
      ),
    },
    {
      title: "Status",
      key: "status",
      sorter: (a, b) => (a.status || "").localeCompare(b.status || ""),
      render: (_, r) => {
        let color = "default";
        if (r.status === "PENDING") color = "processing";
        if (r.status === "APPROVED") color = "success";
        if (r.status === "REJECTED") color = "error";
        if (r.status === "CANCELLED") color = "default";

        return (
          <div>
            <Tag color={color} className="rounded-md uppercase font-semibold">
              {r.status_display}
            </Tag>
            {r.credits_applied !== null && r.status === "APPROVED" && (
              <div className="text-[11px] text-gray-500 mt-1 font-medium">
                {r.request_type === "ONE_TO_ONE_ACCESS"
                  ? `+${r.credits_applied} credits granted`
                  : `-${r.credits_applied} credits charged`}
              </div>
            )}
            {r.admin_note && (
              <div className="text-[11px] text-gray-400 mt-0.5 max-w-xs truncate" title={r.admin_note}>
                Note: {r.admin_note}
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "Action",
      key: "action",
      align: "center",
      render: (_, r) => {
        if (r.status === "PENDING") {
          return (
            <div className="flex items-center justify-center gap-2">
              <Button
                type="primary"
                size="small"
                onClick={() => handleOpenApprove(r)}
                className="bg-[#F59403] hover:bg-[#e08500] border-none text-white rounded-lg text-xs font-medium"
              >
                Approve
              </Button>
              <Button
                danger
                size="small"
                onClick={() => handleOpenReject(r)}
                className="rounded-lg text-xs"
              >
                Reject
              </Button>
            </div>
          );
        }
        return <div className="text-center text-gray-400 text-xs">Decided</div>;
      },
    },
  ];

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-4">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
            {activeSection === "REFUNDS" ? (
              <>
                <WalletOutlined className="text-[#F59403]" /> Credit Refund Requests
              </>
            ) : (
              <>
                <PullRequestOutlined className="text-[#F59403]" /> Tutoring Requests
              </>
            )}
          </h1>
          <p className="text-sm text-gray-500">
            {activeSection === "REFUNDS"
              ? "Review and decide student session credit refund requests. Approved refunds are credited to the student and tracked for future tutor payout deductions."
              : "Review and decide 1 on 1 access requests and group session join requests from students."}
          </p>
        </div>
        <Button
          icon={<ReloadOutlined />}
          onClick={() => {
            if (activeSection === "REFUNDS") {
              fetchRefundRequests(refundPagination.current, refundStatusFilter, refundSearch);
            } else {
              fetchRequests(pagination.current);
            }
          }}
          className="rounded-xl border-gray-200"
        >
          Refresh
        </Button>
      </div>

      {/* Section Switch Tabs */}
      <div className="flex items-center gap-2 border-b border-gray-200 pb-2">
        <button
          type="button"
          onClick={() => setActiveSection("REFUNDS")}
          className={`px-4 py-2 rounded-xl text-sm font-semibold transition-all flex items-center gap-2 ${
            activeSection === "REFUNDS"
              ? "bg-amber-50 text-[#F59403] border border-amber-200 shadow-xs"
              : "text-gray-600 hover:text-gray-900 hover:bg-gray-100"
          }`}
        >
          <span>Credit Refund Requests</span>
          {refundPendingCount > 0 && (
            <span className="px-2 py-0.5 rounded-full text-xs bg-[#F59403] text-white font-bold">
              {refundPendingCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setActiveSection("SESSION_REQUESTS")}
          className={`px-4 py-2 rounded-xl text-sm font-semibold transition-all ${
            activeSection === "SESSION_REQUESTS"
              ? "bg-amber-50 text-[#F59403] border border-amber-200 shadow-xs"
              : "text-gray-600 hover:text-gray-900 hover:bg-gray-100"
          }`}
        >
          Session Access Requests
        </button>
      </div>

      {activeSection === "REFUNDS" ? (
        /* ================= CREDIT REFUND REQUESTS VIEW ================= */
        <div className="space-y-4">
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
            </div>
          </div>

          {/* Tutor Payouts Notice Banner */}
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
      ) : !ENABLE_REQUEST_MODULE ? (
        <Card className="rounded-2xl shadow-sm text-center py-12">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              <div>
                <p className="font-semibold text-gray-700 text-sm">Session Access Requests are Currently Disabled</p>
                <p className="text-xs text-gray-500 mt-1">
                  1 on 1 access requests and group session join requests are disabled in featureFlags.js.
                </p>
              </div>
            }
          />
        </Card>
      ) : (
        /* ================= SESSION REQUESTS VIEW ================= */
        <>
          {/* Tabs & Filters Card */}
          <Card className="rounded-2xl shadow-sm border border-gray-100">
            <Tabs
              activeKey={activeTab}
              onChange={(k) => setActiveTab(k)}
              items={[
                { key: "PENDING", label: "Pending" },
                { key: "APPROVED", label: "Approved" },
                { key: "REJECTED", label: "Rejected" },
                { key: "ALL", label: "All Requests" },
              ]}
            />

            <div className="flex flex-wrap items-center gap-4 mt-2">
              <Select
                placeholder="Filter by Request Type"
                value={typeFilter}
                onChange={(v) => setTypeFilter(v)}
                allowClear
                className="w-56 h-10"
                options={[
                  { label: "1 on 1 Access Requests", value: "ONE_TO_ONE_ACCESS" },
                  { label: "Group Session Join Requests", value: "GROUP_JOIN" },
                ]}
              />

              <Input
                placeholder="Search student or course..."
                prefix={<SearchOutlined className="text-gray-400" />}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onPressEnter={() => fetchRequests(1)}
                allowClear
                className="w-64 rounded-xl h-10"
              />

              <Button
                type="primary"
                onClick={() => fetchRequests(1)}
                className="bg-[#F59403] hover:bg-[#e08500] border-none text-white rounded-xl h-10 px-5 font-semibold"
              >
                Apply
              </Button>
            </div>
          </Card>

          {/* Requests Table (with Users Module Pagination & Styling) */}
          <Table
            columns={columns}
            dataSource={requests}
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
              onChange: (p) => fetchRequests(p),
              showTotal: (total, range) => {
                let inputValue = "";
                const maxPages = Math.ceil(total / pagination.pageSize) || 1;

                const handleGoToPage = () => {
                  const page = Number(inputValue);
                  if (page >= 1 && page <= maxPages) {
                    fetchRequests(page);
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
                  description={`No ${activeTab.toLowerCase()} requests found.`}
                  className="py-12"
                />
              ),
            }}
          />
        </>
      )}

      {/* Approve Modal */}
      <Modal
        open={approveModalVisible}
        title={
          <div className="flex items-center gap-2 text-lg font-bold text-gray-800">
            <CheckCircleOutlined className="text-green-500" />
            Approve {selectedReq?.request_type_display}
          </div>
        }
        onCancel={() => setApproveModalVisible(false)}
        onOk={handleConfirmApprove}
        confirmLoading={actionLoading}
        okText="Approve Request"
        okButtonProps={{ className: "bg-green-600 hover:bg-green-700" }}
        className="rounded-2xl"
      >
        {selectedReq && (
          <div className="space-y-4 py-2">
            <div className="p-3 bg-gray-50 rounded-xl space-y-1.5 text-xs text-gray-700">
              <div><span className="font-semibold text-gray-900">Student:</span> {selectedReq.student_name} ({selectedReq.student_email})</div>
              <div><span className="font-semibold text-gray-900">Course & Subject:</span> {selectedReq.course_name} - {selectedReq.subject_name}</div>
              {selectedReq.note && (
                <div><span className="font-semibold text-gray-900">Student Note:</span> {selectedReq.note}</div>
              )}
            </div>

            {selectedReq.request_type === "ONE_TO_ONE_ACCESS" ? (
              <div className="space-y-3">
                <div className="p-3 bg-blue-50 border border-blue-100 rounded-xl text-xs text-blue-800">
                  <InfoCircleOutlined className="mr-1" /> This enables 1 on 1 tutoring privileges for <strong>{selectedReq.course_name}</strong> and grants opening credits.
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Credits to Grant (Default 3300):
                  </label>
                  <InputNumber
                    min={0}
                    value={creditsToApply}
                    onChange={(v) => setCreditsToApply(v)}
                    className="w-full rounded-lg"
                  />
                  <div className="text-[11px] text-gray-400 mt-1">Set 0 to skip credit grant.</div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="p-3 bg-blue-50 border border-blue-100 rounded-xl text-xs text-blue-800">
                  <InfoCircleOutlined className="mr-1" /> Student will be enrolled into group session{" "}
                  <strong>
                    {selectedReq.session_title ||
                      (selectedReq.course_name
                        ? `${selectedReq.course_name}${selectedReq.subject_name ? ` — ${selectedReq.subject_name}` : ""}`
                        : "Group Session")}
                  </strong>
                  {selectedReq.session_start_at
                    ? ` on ${dayjs(selectedReq.session_start_at).format("DD MMM YYYY, hh:mm A")}`
                    : ""}
                  .
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Credits to Charge (Default 40):
                  </label>
                  <InputNumber
                    min={0}
                    value={creditsToApply}
                    onChange={(v) => setCreditsToApply(v)}
                    className="w-full rounded-lg"
                  />
                  <div className="text-[11px] text-gray-400 mt-1">40 credits will be deducted from the student's credit balance upon approval.</div>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Admin Note / Remarks:
              </label>
              <TextArea
                rows={3}
                placeholder="Add optional notes for the student..."
                value={adminNote}
                onChange={(e) => setAdminNote(e.target.value)}
                maxLength={500}
                className="rounded-lg"
              />
            </div>
          </div>
        )}
      </Modal>

      {/* Reject Modal */}
      <Modal
        open={rejectModalVisible}
        title={
          <div className="flex items-center gap-2 text-lg font-bold text-gray-800">
            <CloseCircleOutlined className="text-red-500" />
            Reject Request
          </div>
        }
        onCancel={() => setRejectModalVisible(false)}
        onOk={handleConfirmReject}
        confirmLoading={actionLoading}
        okText="Reject Request"
        okButtonProps={{ danger: true }}
        className="rounded-2xl"
      >
        <div className="space-y-3 py-2">
          <p className="text-xs text-gray-600">
            Are you sure you want to reject this request from <strong>{selectedReq?.student_name}</strong>?
          </p>
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">
              Reason / Admin Note:
            </label>
            <TextArea
              rows={3}
              placeholder="State the reason for rejecting this request..."
              value={adminNote}
              onChange={(e) => setAdminNote(e.target.value)}
              maxLength={500}
              className="rounded-lg"
            />
          </div>
        </div>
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
