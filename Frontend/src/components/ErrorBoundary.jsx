"use client";

import React from "react";
import { reportError } from "@/utils/errorReporter";

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);

    this.state = {
      hasError: false,
      error: null,
    };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      error,
    };
  }

  componentDidCatch(error, info) {
    reportError(error, {
      componentStack: info?.componentStack,
    });
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  handleReload = () => {
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            padding: "48px 24px",
            maxWidth: "600px",
            margin: "40px auto",
            textAlign: "center",
            backgroundColor: "#fff",
            borderRadius: "16px",
            border: "1px solid #fee2e2",
            boxShadow: "0 4px 12px rgba(0,0,0,0.05)",
            fontFamily: "system-ui, -apple-system, sans-serif",
          }}
        >
          <div
            style={{
              width: "56px",
              height: "56px",
              margin: "0 auto 16px",
              backgroundColor: "#fef2f2",
              borderRadius: "50%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "28px",
            }}
          >
            ⚠️
          </div>
          <h2 style={{ fontSize: "20px", fontWeight: "700", color: "#1f2937", margin: "0 0 8px 0" }}>
            Something went wrong
          </h2>
          <p style={{ fontSize: "14px", color: "#6b7280", margin: "0 0 24px 0", lineHeight: "1.5" }}>
            An unexpected error occurred while rendering this view. You can reload the page or try again.
          </p>
          {this.state.error?.message && (
            <div
              style={{
                textAlign: "left",
                backgroundColor: "#f9fafb",
                border: "1px solid #e5e7eb",
                padding: "12px 16px",
                borderRadius: "8px",
                fontSize: "12px",
                color: "#b91c1c",
                fontFamily: "monospace",
                marginBottom: "20px",
                maxHeight: "120px",
                overflowY: "auto",
              }}
            >
              {this.state.error.message}
            </div>
          )}
          <div style={{ display: "flex", justifyContent: "center", gap: "12px" }}>
            <button
              type="button"
              onClick={this.handleReload}
              style={{
                padding: "8px 20px",
                backgroundColor: "#0071BC",
                color: "#fff",
                border: "none",
                borderRadius: "8px",
                fontSize: "13px",
                fontWeight: "600",
                cursor: "pointer",
              }}
            >
              Reload Page
            </button>
            <button
              type="button"
              onClick={this.handleReset}
              style={{
                padding: "8px 20px",
                backgroundColor: "#f3f4f6",
                color: "#374151",
                border: "1px solid #d1d5db",
                borderRadius: "8px",
                fontSize: "13px",
                fontWeight: "600",
                cursor: "pointer",
              }}
            >
              Try Again
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;