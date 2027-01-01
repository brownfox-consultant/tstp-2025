"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Button,
  Empty,
  Form,
  Input,
  Modal,
  Space,
  Table,
  Tag,
  Tooltip,
  Upload,
  message,
} from "antd";
import {
  DownloadOutlined,
  EditOutlined,
  ExportOutlined,
  FileExcelOutlined,
  FileImageOutlined,
  FilePdfOutlined,
  FilePptOutlined,
  FileTextOutlined,
  FileWordOutlined,
  InboxOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import {
  getHelpDocumentDownloadUrl,
  getHelpDocumentOpenUrl,
  getHelpDocuments,
  updateHelpDocument,
  uploadHelpDocument,
} from "@/app/services/helpDocumentService";

const ACCEPTED_EXTENSIONS = [
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
  ".txt",
  ".csv",
  ".md",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
];

const MAX_FILE_SIZE_MB = 25;

function formatFileSize(bytes) {
  const size = Number(bytes || 0);
  if (!size) return "—";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
}

function getFileMeta(filename = "") {
  const ext = filename.includes(".")
    ? filename.split(".").pop().toLowerCase()
    : "";
  if (ext === "pdf") {
    return { label: "PDF", color: "red", icon: <FilePdfOutlined className="text-red-500 text-lg" /> };
  }
  if (ext === "doc" || ext === "docx") {
    return { label: "DOC", color: "blue", icon: <FileWordOutlined className="text-blue-600 text-lg" /> };
  }
  if (ext === "xls" || ext === "xlsx" || ext === "csv") {
    return { label: ext.toUpperCase(), color: "green", icon: <FileExcelOutlined className="text-emerald-600 text-lg" /> };
  }
  if (ext === "ppt" || ext === "pptx") {
    return { label: "PPT", color: "orange", icon: <FilePptOutlined className="text-orange-500 text-lg" /> };
  }
  if (["png", "jpg", "jpeg", "webp"].includes(ext)) {
    return { label: ext.toUpperCase(), color: "purple", icon: <FileImageOutlined className="text-purple-600 text-lg" /> };
  }
  return { label: ext ? ext.toUpperCase() : "FILE", color: "default", icon: <FileTextOutlined className="text-slate-600 text-lg" /> };
}

export default function AdminHelpDocumentsPage() {
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchText, setSearchText] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [form] = Form.useForm();

  const fetchDocuments = useCallback(async (search = "") => {
    setLoading(true);
    try {
      const params = search.trim() ? { search: search.trim() } : {};
      const res = await getHelpDocuments(params);
      const data = Array.isArray(res?.data) ? res.data : res?.data?.results || [];
      data.sort((a, b) =>
        (a.title || "").localeCompare(b.title || "", undefined, {
          numeric: true,
          sensitivity: "base",
        })
      );
      setDocuments(data);
    } catch (err) {
      message.error(
        err?.response?.data?.detail || "Failed to load help documents."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchDocuments(searchText);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchText, fetchDocuments]);

  const openUploadModal = () => {
    setEditingDoc(null);
    setSelectedFile(null);
    form.resetFields();
    setModalOpen(true);
  };

  const openEditModal = (doc) => {
    setEditingDoc(doc);
    setSelectedFile(null);
    form.setFieldsValue({
      title: doc.title,
      description: doc.description || "",
    });
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setEditingDoc(null);
    setSelectedFile(null);
    form.resetFields();
  };

  const handleBeforeUpload = (file) => {
    const lowerName = (file.name || "").toLowerCase();
    const ext = lowerName.includes(".") ? `.${lowerName.split(".").pop()}` : "";
    if (!ACCEPTED_EXTENSIONS.includes(ext)) {
      message.error(
        `Unsupported file type. Allowed: ${ACCEPTED_EXTENSIONS.join(", ")}`
      );
      return Upload.LIST_IGNORE;
    }
    if (file.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
      message.error(`File size must not exceed ${MAX_FILE_SIZE_MB} MB.`);
      return Upload.LIST_IGNORE;
    }
    setSelectedFile(file);
    const currentTitle = form.getFieldValue("title");
    if (!currentTitle || !currentTitle.trim()) {
      const baseTitle = file.name.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ");
      form.setFieldsValue({ title: baseTitle });
    }
    return false;
  };

  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();
      if (!editingDoc && !selectedFile) {
        message.error("Please select a document to upload.");
        return;
      }

      const formData = new FormData();
      formData.append("title", values.title.trim());
      formData.append("description", (values.description || "").trim());
      if (!editingDoc && selectedFile) {
        formData.append("file", selectedFile);
      }

      setSubmitting(true);
      if (editingDoc) {
        await updateHelpDocument(editingDoc.id, formData);
        message.success("Help document updated successfully.");
      } else {
        await uploadHelpDocument(formData);
        message.success("Help document uploaded successfully.");
      }
      closeModal();
      fetchDocuments(searchText);
    } catch (err) {
      if (err?.errorFields) return;
      const errData = err?.response?.data;
      const msg =
        errData?.detail ||
        (Array.isArray(errData?.file) ? errData.file[0] : null) ||
        (Array.isArray(errData?.title) ? errData.title[0] : null) ||
        "Failed to save help document.";
      message.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenInNewTab = (doc) => {
    const url = doc.open_url || getHelpDocumentOpenUrl(doc.id);
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleDownload = (doc) => {
    const url = doc.download_url || getHelpDocumentDownloadUrl(doc.id);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", doc.original_filename || doc.title || "document");
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const columns = useMemo(
    () => [
      {
        title: "Document",
        dataIndex: "title",
        key: "title",
        sorter: (a, b) =>
          (a.title || "").localeCompare(b.title || "", undefined, {
            numeric: true,
            sensitivity: "base",
          }),
        render: (_, record) => {
          const meta = getFileMeta(record.original_filename);
          return (
            <div className="flex items-start gap-3 min-w-[220px]">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-50 border border-slate-200">
                {meta.icon}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-gray-900 break-words">
                    {record.title}
                  </span>
                  <Tag color={meta.color} className="m-0 text-[11px] font-semibold">
                    {meta.label}
                  </Tag>
                </div>
                {record.description ? (
                  <Tooltip title={record.description} placement="topLeft">
                    <p className="m-0 mt-0.5 text-xs text-gray-500 truncate max-w-[380px]">
                      {record.description}
                    </p>
                  </Tooltip>
                ) : null}
              </div>
            </div>
          );
        },
      },
      {
        title: "Size",
        dataIndex: "file_size",
        key: "file_size",
        width: 115,
        sorter: (a, b) => Number(a.file_size || 0) - Number(b.file_size || 0),
        render: (val) => (
          <span className="text-sm text-gray-700 tabular-nums whitespace-nowrap">
            {formatFileSize(val)}
          </span>
        ),
      },
      {
        title: "Uploaded By",
        dataIndex: "uploaded_by_name",
        key: "uploaded_by_name",
        width: 155,
        sorter: (a, b) => (a.uploaded_by_name || "").localeCompare(b.uploaded_by_name || ""),
        render: (val) => (
          <span className="text-sm text-gray-700 whitespace-nowrap">{val || "Admin"}</span>
        ),
      },
      {
        title: "Uploaded On",
        dataIndex: "created_at",
        key: "created_at",
        width: 195,
        sorter: (a, b) => dayjs(a.created_at || 0).valueOf() - dayjs(b.created_at || 0).valueOf(),
        render: (val) => (
          <span className="text-sm text-gray-700 whitespace-nowrap">
            {val ? dayjs(val).format("MMM D, YYYY h:mm A") : "—"}
          </span>
        ),
      },
      {
        title: "Actions",
        key: "actions",
        width: 120,
        align: "center",
        render: (_, record) => (
          <Space size={6}>
            <Tooltip title="Open in new tab">
              <Button
                size="small"
                type="default"
                icon={<ExportOutlined />}
                onClick={() => handleOpenInNewTab(record)}
              >
              </Button>
            </Tooltip>
            <Tooltip title="Download document">
              <Button
                size="small"
                type="default"
                icon={<DownloadOutlined />}
                onClick={() => handleDownload(record)}
              >
                </Button>
            </Tooltip>
            <Tooltip title="Edit details">
              <Button
                size="small"
                icon={<EditOutlined />}
                onClick={() => openEditModal(record)}
              />
            </Tooltip>
          </Space>
        ),
      },
    ],
    []
  );

  return (
    <div className="p-4 sm:p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-gray-200 shadow-xs">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-gray-900 m-0">
            Help Documents
          </h1>
          <p className="text-sm text-gray-500 m-0 mt-1">
            Upload internal guides and support documents. Open any file in a new tab or download it anytime.
          </p>
        </div>

        <Button
          type="primary"
          size="large"
          icon={<PlusOutlined />}
          onClick={openUploadModal}
          className="bg-[#f59403] hover:bg-[#d97706] border-0 font-semibold shrink-0"
        >
          Upload Document
        </Button>
      </div>

      {/* Table Card */}
      <div className="bg-white rounded-2xl border border-gray-200 shadow-xs p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <Input
            allowClear
            prefix={<SearchOutlined className="text-gray-400" />}
            placeholder="Search by title or description..."
            value={searchText}
            onChange={(e) => {
              setSearchText(e.target.value);
              setCurrentPage(1);
            }}
            className="sm:max-w-sm"
          />
        </div>

        <Table
          rowKey="id"
          rowClassName={(_, index) =>
            index % 2 === 0 ? "bg-even-color" : "bg-odd-color"
          }
          footer={() => {
            const totalPages = Math.max(1, Math.ceil(documents.length / 15));
            return (
              <div className="flex justify-end mr-5">
                Page {currentPage} of {totalPages} (Total: {documents.length} records)
              </div>
            );
          }}
          columns={columns}
          dataSource={documents}
          loading={loading}
          tableLayout="fixed"
          pagination={{
            showSizeChanger: false,
            onShowSizeChange: false,
            pageSize: 15,
            current: currentPage,
            onChange: (page) => setCurrentPage(page),
            total: documents.length,
          }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  searchText
                    ? "No help documents match your search."
                    : "No help documents uploaded yet."
                }
              />
            ),
          }}
        />
      </div>

      {/* Upload / Edit Modal */}
      <Modal
        open={modalOpen}
        title={editingDoc ? "Edit Help Document" : "Upload Help Document"}
        onCancel={closeModal}
        onOk={handleSubmit}
        okText={editingDoc ? "Save Changes" : "Upload"}
        confirmLoading={submitting}
        destroyOnClose
        okButtonProps={{
          className: "bg-[#f59403] hover:bg-[#d97706] border-0",
        }}
      >
        <Form form={form} layout="vertical" className="mt-3">
          <Form.Item
            name="title"
            label="Document Title"
            rules={[{ required: true, message: "Please enter a document title." }]}
          >
            <Input
              placeholder="e.g., Admin Onboarding Guide"
              maxLength={255}
            />
          </Form.Item>

          <Form.Item name="description" label="Description">
            <Input.TextArea
              rows={3}
              placeholder="Short summary of what this document covers..."
            />
          </Form.Item>

          {!editingDoc ? (
            <Form.Item label="Document File" required>
              <Upload.Dragger
                multiple={false}
                maxCount={1}
                beforeUpload={handleBeforeUpload}
                onRemove={() => setSelectedFile(null)}
                fileList={
                  selectedFile
                    ? [
                        {
                          uid: selectedFile.uid || "-1",
                          name: selectedFile.name,
                          status: "done",
                          size: selectedFile.size,
                        },
                      ]
                    : []
                }
                accept={ACCEPTED_EXTENSIONS.join(",")}
              >
                <p className="ant-upload-drag-icon">
                  <InboxOutlined className="text-[#f59403]" />
                </p>
                <p className="ant-upload-text text-sm font-medium text-gray-800">
                  Click or drag a file here to upload
                </p>
                <p className="ant-upload-hint text-xs text-gray-500">
                  Supports PDF, Word, Excel, PowerPoint, TXT, CSV, MD, and images (max {MAX_FILE_SIZE_MB} MB)
                </p>
              </Upload.Dragger>
            </Form.Item>
          ) : (
            <div className="text-xs text-gray-500 -mt-1 mb-1">
              File:{" "}
              <strong className="text-gray-700">
                {editingDoc.original_filename}
              </strong>{" "}
              ({formatFileSize(editingDoc.file_size)})
            </div>
          )}
        </Form>
      </Modal>
    </div>
  );
}
