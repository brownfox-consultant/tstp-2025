"use client";

import React from "react";

function renderInlineMarkdown(text) {
  const parts = String(text || "").split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-gray-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={idx} className="italic text-gray-800">
          {part.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

/**
 * Shared AI Summary markdown formatter used by Session Recordings and Session Details.
 */
export default function FormattedSummary({ text }) {
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  return (
    <div className="space-y-1.5 text-xs sm:text-[13px] text-gray-700 leading-relaxed">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) return <div key={idx} className="h-1" />;
        if (line.startsWith("### ") || line.startsWith("## ") || line.startsWith("# ")) {
          const heading = line.replace(/^#{1,3}\s+/, "");
          return (
            <div key={idx} className="text-sm font-bold text-gray-900 pt-2 first:pt-0">
              {renderInlineMarkdown(heading)}
            </div>
          );
        }
        if (line.startsWith("- ") || line.startsWith("* ")) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="w-1.5 h-1.5 rounded-full bg-[#F59403] shrink-0 mt-1.5" />
              <div>{renderInlineMarkdown(line.slice(2))}</div>
            </div>
          );
        }
        return (
          <p key={idx} className="m-0">
            {renderInlineMarkdown(line)}
          </p>
        );
      })}
    </div>
  );
}
