"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  Empty,
  Input,
  Select,
  Spin,
  Table,
  Tag,
  Tooltip,
} from "antd";
import {
  ArrowLeftOutlined,
  BookOutlined,
  ClockCircleOutlined,
  EyeOutlined,
  HistoryOutlined,
  SearchOutlined,
  TeamOutlined,
  UserOutlined,
  WalletOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { getMyCredits } from "@/app/services/tutoringService";
import CreditUtilizationSection, { formatIndianMinutes } from "@/components/CreditUtilizationSection";

export default function CreditLedgerView({ subtitle = "View tutoring credit balance and credit ledger." }) {
  const router = useRouter();
  const [dashboardData, setDashboardData] = useState(null);
  const [childrenList, setChildrenList] = useState([]);
  const [selectedChildId, setSelectedChildId] = useState(null);
  const [childSearch, setChildSearch] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [historyType, setHistoryType] = useState("ALL");
  const [historyPagination, setHistoryPagination] = useState({
    current: 1,
    pageSize: 15,
    total: 0,
  });

  const loadStudentDashboard = useCallback(
    async (page = 1, searchStr = historySearch, typeStr = historyType, childId = selectedChildId) => {
      setHistoryLoading(true);
      try {
        const params = {
          page,
          page_size: historyPagination.pageSize || 15,
        };
        if (searchStr && searchStr.trim()) {
          params.search = searchStr.trim();
        }
        if (typeStr && typeStr !== "ALL") {
          params.type = typeStr;
        }
        if (childId) {
          params.student_id = childId;
        }
        const res = await getMyCredits(params);
        const data = res.data || null;
        setDashboardData(data);
        if (Array.isArray(data?.children)) {
          setChildrenList(data.children);
        }
        setHistoryPagination((prev) => ({
          ...prev,
          current: page,
          total: data?.count || 0,
        }));
      } catch (err) {
        console.error("Failed to load credit history:", err);
        setDashboardData(null);
      } finally {
        setHistoryLoading(false);
      }
    },
    [historySearch, historyType, historyPagination.pageSize, selectedChildId]
  );

  useEffect(() => {
    loadStudentDashboard(1, historySearch, historyType, selectedChildId);
  }, [loadStudentDashboard, historySearch, historyType, selectedChildId]);

  const handleHistorySearchChange = (e) => {
    setHistorySearch(e.target.value);
  };

  const handleHistoryTypeChange = (val) => {
    setHistoryType(val);
  };

  const handleViewChild = (childRecord) => {
    if (!childRecord?.id) return;
    setHistorySearch("");
    setHistoryType("ALL");
    setSelectedChildId(childRecord.id);
  };

  const handleBackToChildrenList = () => {
    setSelectedChildId(null);
    setHistorySearch("");
    setHistoryType("ALL");
  };

  const isMultiChildParentList = childrenList.length > 1 && !selectedChildId;

  const filteredChildren = useMemo(() => {
    const q = childSearch.trim().toLowerCase();
    if (!q) return childrenList;
    return childrenList.filter(
      (c) =>
        (c.name || "").toLowerCase().includes(q) ||
        (c.email || "").toLowerCase().includes(q) ||
        (c.phone_number || "").toLowerCase().includes(q) ||
        String(c.balance ?? "").includes(q)
    );
  }, [childrenList, childSearch]);

  const childColumns = [
    {
      title: "Student Name",
      dataIndex: "name",
      key: "name",
      sorter: (a, b) => (a.name || "").localeCompare(b.name || ""),
      render: (name, r) => (
        <div className="cursor-pointer group" onClick={() => handleViewChild(r)}>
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
      render: (email) => <span className="text-gray-700 font-medium">{email || "—"}</span>,
    },
    {
      title: "Phone Number",
      dataIndex: "phone_number",
      key: "phone_number",
      sorter: (a, b) => (a.phone_number || "").localeCompare(b.phone_number || ""),
      render: (phone) => <span className="text-gray-700 font-medium">{phone || "—"}</span>,
    },
    {
      title: "Courses",
      dataIndex: "courses",
      key: "courses",
      render: (courses) =>
        Array.isArray(courses) && courses.length > 0 ? (
          <span className="text-xs font-medium text-gray-700">{courses.join(", ")}</span>
        ) : (
          <span className="text-xs text-gray-400">—</span>
        ),
    },
    {
      title: "Credit Balance",
      dataIndex: "balance",
      key: "balance",
      sorter: (a, b) => (a.balance || 0) - (b.balance || 0),
      render: (bal) => (
        <span
          className={`font-bold ${bal >= 60 ? "text-emerald-600" : bal > 0 ? "text-[#F59403]" : "text-rose-600"
            }`}
        >
          {formatIndianMinutes(bal)}
        </span>
      ),
    },
    {
      title: "Actions",
      key: "actions",
      width: 110,
      align: "center",
      render: (_, r) => (
        <Tooltip title="View Credit Summary">
          <Button
            size="small"
            icon={<EyeOutlined />}
            onClick={() => handleViewChild(r)}
            className="rounded-lg text-gray-600 hover:text-[#F59403] hover:border-[#F59403]"
          />
        </Tooltip>
      ),
    },
  ];

  // Exact Columns from Admin Dashboard Credit History Table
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
          <div className="text-[13px] text-gray-400">{dayjs(dt).format("hh:mm A")}</div>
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
            <span className="font-medium">
              {timeStr || dayjs(r.session_details.start_at).format("DD MMM YYYY, hh:mm A")}
            </span>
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

        const sessTitle = (r.session_title || r.session_details?.title || "").trim();
        const showTitleLine =
          sessTitle && !(txt || "").toLowerCase().includes(sessTitle.toLowerCase());

        return (
          <div className="space-y-1">
            {showTitleLine && (
              <div className="text-xs font-bold text-gray-900">{sessTitle}</div>
            )}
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
              <div className="text-[14px] text-gray-400">
                By: {r.session_by_name || r.created_by_name}
              </div>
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
          className={`font-semibold text-xs px-2 py-0.5 rounded ${amt > 0 ? "text-emerald-700 bg-emerald-50" : "text-rose-700 bg-rose-50"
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

  const currentStudent = dashboardData?.student || {};
  const activeStudentId = selectedChildId || currentStudent.id || null;

  return (
    <div className="max-w-7xl mx-auto space-y-3">
      {/* Header with Back button matching Admin Student Credits */}
      <div className="flex items-center gap-2 justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-gray-800 flex items-center gap-2 m-0">
            <WalletOutlined className="text-[#F59403]" />
            {isMultiChildParentList ? "Student Credits" : "Student Credits"}
          </h1>
          {isMultiChildParentList && subtitle && (
            <p className="text-sm text-gray-500 mt-1 mb-0">{subtitle}</p>
          )}
        </div>
        {!isMultiChildParentList && (
          <div
            onClick={() => (childrenList.length > 1 ? handleBackToChildrenList() : router.back())}
            className="cursor-pointer bg-white px-3 py-1.5 rounded-lg shadow-sm border border-gray-200 hover:bg-gray-50 transition-colors flex items-center text-sm font-medium text-gray-700"
          >
            <ArrowLeftOutlined className="text-gray-600 text-sm me-2" />
            Back
          </div>
        )}
      </div>

      {isMultiChildParentList ? (
        <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-base font-bold text-gray-800">
              Linked Students ({childrenList.length})
            </div>
            <Input
              prefix={<SearchOutlined className="text-gray-400" />}
              placeholder="Search by student name, email, phone, credit balance..."
              value={childSearch}
              onChange={(e) => setChildSearch(e.target.value)}
              allowClear
              className="w-full sm:w-80 rounded-xl"
            />
          </div>

          <Table
            columns={childColumns}
            dataSource={filteredChildren}
            rowKey="id"
            loading={historyLoading}
            size="small"
            scroll={{ x: "max-content" }}
            pagination={filteredChildren.length > 15 ? { pageSize: 15, showSizeChanger: false } : false}
            locale={{
              emptyText: (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="No linked students found."
                />
              ),
            }}
          />
        </div>
      ) : historyLoading && !dashboardData ? (
        <div className="py-20 flex justify-center items-center">
          <Spin size="large" tip="Loading student credits dashboard..." />
        </div>
      ) : (
        <>
          {/* Student Profile & Current Credit Balance Banner Card */}
          <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-14 h-14 rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center text-2xl font-bold text-[#F59403] shadow-inner shrink-0">
                  {currentStudent.name ? (
                    currentStudent.name.charAt(0).toUpperCase()
                  ) : (
                    <UserOutlined />
                  )}
                </div>
                <div className="min-w-0">
                  <h2 className="text-xl font-bold text-gray-800 m-0 leading-tight truncate">
                    {currentStudent.name || "Student"}
                  </h2>
                </div>
              </div>

              {/* Right Prominent Credit Balance Box */}
              <div className="bg-gradient-to-br from-amber-50/60 to-orange-50/40 border border-amber-200/80 rounded-xl p-3.5 sm:px-5 flex items-center gap-3.5 min-w-[210px] shrink-0">
                <div className="w-11 h-11 rounded-xl bg-[#F59403] text-white flex items-center justify-center text-lg shadow-sm shrink-0">
                  <WalletOutlined />
                </div>
                <div>
                  <div className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                    Remaining
                  </div>
                  <div className="text-2xl font-extrabold text-[#F59403] leading-tight">
                    {formatIndianMinutes(dashboardData?.balance ?? dashboardData?.stats?.remaining_balance ?? 0)}
                  </div>
                </div>
              </div>
            </div>

            {(() => {
              const rawCourses = currentStudent.courses || currentStudent.enrolled_courses;
              const coursesList =
                Array.isArray(rawCourses) && rawCourses.length > 0
                  ? rawCourses
                  : typeof rawCourses === "string" && rawCourses.trim()
                    ? rawCourses.split(",").map((s) => s.trim())
                    : [currentStudent.grade || "SAT"];
              const sessionTypeLabel = currentStudent.session_type
                ? currentStudent.session_type.replace(/1:1/g, "1 on 1")
                : "1 on 1 Session";

              return (
                <div className="pt-4 border-t border-gray-100 grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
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

          {/* Credit Utilization & Previous Cycles */}
          <CreditUtilizationSection
            mode="me"
            studentId={activeStudentId}
            initialSummary={dashboardData?.summary || dashboardData?.stats}
          />

          {/* Credit History Table Section */}
          <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <HistoryOutlined className="text-[#F59403] text-lg" />
                <h3 className="text-base font-bold text-gray-800 m-0">Credit History</h3>
              </div>

              <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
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
              </div>
            </div>

            <Table
              dataSource={dashboardData?.results || []}
              columns={dashboardHistoryColumns}
              rowKey="id"
              loading={historyLoading}
              size="small"
              scroll={{ x: "max-content" }}
              rowClassName="hover:bg-gray-100 transition-colors"
              className="tablestyles mt-4 [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-1 [&_.ant-table-thead>tr>th]:!py-1.5"
              pagination={{
                current: historyPagination.current || 1,
                total: historyPagination.total,
                pageSize: historyPagination.pageSize,
                showSizeChanger: false,
                position: ["bottomRight"],
                onChange: (p) => loadStudentDashboard(p, historySearch, historyType, selectedChildId),
                showTotal: (total, range) => {
                  let inputValue = "";
                  const maxPages = Math.ceil(total / historyPagination.pageSize) || 1;

                  const handleGoToPage = () => {
                    const page = Number(inputValue);
                    if (page >= 1 && page <= maxPages) {
                      loadStudentDashboard(page, historySearch, historyType, selectedChildId);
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
  );
}
