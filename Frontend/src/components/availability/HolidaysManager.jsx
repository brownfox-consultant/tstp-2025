"use client";

import React, { useState, useEffect } from "react";
import {
  Table,
  Button,
  Modal,
  DatePicker,
  Input,
  Popconfirm,
  message,
  Typography,
} from "antd";
import { PlusOutlined, DeleteOutlined, SearchOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { getHolidays, createHoliday, deleteHoliday } from "@/app/services/availabilityService";

const { Text } = Typography;

export default function HolidaysManager() {
  const [loading, setLoading] = useState(true);
  const [holidays, setHolidays] = useState([]);
  const [search, setSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [holidayDate, setHolidayDate] = useState(null);
  const [holidayName, setHolidayName] = useState("");

  const fetchHolidays = async () => {
    setLoading(true);
    try {
      const res = await getHolidays();
      setHolidays(res.data || []);
    } catch (err) {
      console.error("Failed to load holidays:", err);
      message.error("Failed to load holidays.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchHolidays();
  }, []);

  const handleOpenModal = () => {
    setHolidayDate(null);
    setHolidayName("");
    setModalOpen(true);
  };

  const handleSubmit = async () => {
    if (!holidayDate) {
      message.error("Please select a date.");
      return;
    }
    if (!holidayName.trim()) {
      message.error("Please enter a holiday name.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await createHoliday({
        date: holidayDate.format("YYYY-MM-DD"),
        name: holidayName.trim(),
      });
      const count = res?.data?.cancelled_sessions_count || 0;
      if (count > 0) {
        message.success(
          `Institute holiday added. ${count} conflicting session${count > 1 ? "s were" : " was"} automatically cancelled and students were refunded.`
        );
      } else {
        message.success("Institute holiday added successfully.");
      }
      setModalOpen(false);
      fetchHolidays();
    } catch (err) {
      console.error("Add holiday error:", err);
      const detail = err?.response?.data?.detail || "Failed to add holiday.";
      message.error(typeof detail === "string" ? detail : JSON.stringify(detail));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id) => {
    try {
      await deleteHoliday(id);
      message.success("Holiday removed successfully.");
      fetchHolidays();
    } catch (err) {
      console.error("Delete holiday error:", err);
      const detail = err?.response?.data?.detail || "Failed to delete holiday.";
      message.error(typeof detail === "string" ? detail : JSON.stringify(detail));
    }
  };

  const columns = [
    {
      title: "Date",
      dataIndex: "date",
      key: "date",
      sorter: (a, b) => dayjs(a.date).unix() - dayjs(b.date).unix(),
      render: (d) => <span>{dayjs(d).format("D MMMM YYYY")}</span>,
    },
    {
      title: "Holiday Name",
      dataIndex: "name",
      key: "name",
      sorter: (a, b) => (a.name || "").localeCompare(b.name || ""),
      render: (name) => <Text strong>{name}</Text>,
    },
    {
      title: "Added By",
      dataIndex: "created_by_name",
      key: "created_by_name",
      sorter: (a, b) => (a.created_by_name || "").localeCompare(b.created_by_name || ""),
      render: (name) => <span>{name || "Administrator"}</span>,
    },
    {
      title: "Action",
      key: "action",
      width: 80,
      align: "center",
      render: (_, record) => (
        <Popconfirm
          title="Delete Holiday"
          description="Are you sure you want to delete this holiday?"
          onConfirm={() => handleDelete(record.id)}
          okText="Yes"
          cancelText="No"
          okButtonProps={{ danger: true }}
        >
          <Button
            type="text"
            danger
            icon={<DeleteOutlined style={{ fontSize: 16 }} />}
            size="small"
          />
        </Popconfirm>
      ),
    },
  ];

  const displayedHolidays = search.trim()
    ? holidays.filter(
        (h) =>
          (h.name || "").toLowerCase().includes(search.toLowerCase()) ||
          dayjs(h.date).format("D MMMM YYYY").toLowerCase().includes(search.toLowerCase())
      )
    : holidays;

  return (
    <div style={{ maxWidth: 840 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
          marginBottom: 16,
        }}
      >
        <Input
          placeholder="Search holiday by name or date..."
          prefix={<SearchOutlined className="text-gray-400" />}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setCurrentPage(1);
          }}
          allowClear
          style={{ width: 280, borderRadius: 8 }}
        />

        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={handleOpenModal}
          style={{
            background: "#f59403",
            borderColor: "#f59403",
            borderRadius: 6,
            fontWeight: 500,
          }}
        >
          Add Holiday
        </Button>
      </div>

      <Table
        dataSource={displayedHolidays}
        columns={columns}
        rowKey="id"
        loading={loading}
        rowClassName={(record, index) => (index % 2 === 0 ? "bg-even-color" : "bg-odd-color")}
        pagination={{
          current: currentPage,
          pageSize: 10,
          total: displayedHolidays.length,
          onChange: (p) => setCurrentPage(p),
          showSizeChanger: false,
          position: ["bottomRight"],
          showTotal: (totalCount, range) => {
            let inputValue = "";
            const maxPages = Math.ceil(totalCount / 10) || 1;

            const handleGoToPage = () => {
              const p = Number(inputValue);
              if (p >= 1 && p <= maxPages) {
                setCurrentPage(p);
              }
            };

            return (
              <div className="flex items-center gap-2 text-xs">
                <span>
                  Showing {range[0]}–{range[1]} of {totalCount}
                </span>
                <span>| Go to page:</span>
                <Input
                  type="number"
                  min={1}
                  max={maxPages}
                  size="small"
                  style={{ width: 65 }}
                  onChange={(e) => (inputValue = e.target.value)}
                  onPressEnter={handleGoToPage}
                />
                <Button
                  type="primary"
                  size="small"
                  onClick={handleGoToPage}
                  className="bg-[#F59403] hover:bg-[#e08500] border-none text-white text-xs px-2"
                >
                  Go
                </Button>
              </div>
            );
          },
        }}
        bordered={false}
        style={{
          background: "#fff",
          borderRadius: 8,
          border: "1px solid #f0f0f0",
        }}
      />

      <Modal
        title="Add Institute Holiday"
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        onOk={handleSubmit}
        confirmLoading={submitting}
        okText="Add Holiday"
        okButtonProps={{ style: { background: "#f59403", borderColor: "#f59403" } }}
        destroyOnClose
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 16, paddingTop: 10 }}>
          <div>
            <Text strong style={{ display: "block", marginBottom: 6 }}>
              Holiday Date
            </Text>
            <DatePicker
              value={holidayDate}
              onChange={(d) => setHolidayDate(d)}
              style={{ width: "100%" }}
            />
          </div>
          <div>
            <Text strong style={{ display: "block", marginBottom: 6 }}>
              Holiday Name
            </Text>
            <Input
              placeholder="e.g. Diwali, Independence Day, Christmas"
              value={holidayName}
              onChange={(e) => setHolidayName(e.target.value)}
              maxLength={100}
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
