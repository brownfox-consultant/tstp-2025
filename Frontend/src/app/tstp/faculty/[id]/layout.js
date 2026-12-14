"use client";

import { Layout, theme as ThemeAntd, Tooltip, notification, Button, Badge } from "antd";
import React, { Suspense } from "react";
import { useState, useEffect, useCallback } from "react";
import { useParams, usePathname, useRouter } from "next/navigation";
import dayjs from "dayjs";
import { logoutService } from "../../../services/authService";
import { getFacultyPayouts } from "@/app/services/payoutService";
import { useGlobalContext } from "@/context/store";
import logo from "../../../../../public/logo_with_tagline.png";
import justlogo from "../../../../../public/tstp-just-logo.png";
import Loading from "./loading";
import { useMediaQuery } from "react-responsive";
import Image from "next/image";
import LogoutIcon from "@/components/icons/logout-icon";
import UserProfileIcon from "@/components/icons/user-profile-icon";
import OrangeSideBarIcon from "../../../../../public/icons/orangesidebar.svg";
import { LinkOutlined } from "@ant-design/icons";

import {
  DashboardOutlined,
  UserOutlined,
  QuestionOutlined,
  FileUnknownOutlined,
  FontSizeOutlined,
  FilePptOutlined,
  SwapOutlined,
  SyncOutlined,
  MenuUnfoldOutlined,
  CloseOutlined,
  BarChartOutlined,
  CalendarOutlined,
  ScheduleOutlined,
  DollarCircleOutlined,
  ClockCircleOutlined,
  TeamOutlined,
  RightOutlined,
  TrophyOutlined,
} from "@ant-design/icons";

const { Content } = Layout;

const facultyItemsTop = [
  {
    key: "dashboard",
    icon: <DashboardOutlined />,
    label: "Dashboard",
  },
  {
    key: "calendar",
    icon: <CalendarOutlined />,
    label: "Calendar",
  },
  {
    key: "sessions",
    icon: <ScheduleOutlined />,
    label: "Sessions",
  },
  {
    key: "payouts",
    icon: <DollarCircleOutlined />,
    label: "Payouts",
  },
  // {
  //   key: "leaderboard",
  //   icon: <TrophyOutlined />,
  //   label: "Leaderboard Gamification",
  // },
];

const facultyAvailabilityGroup = {
  groupKey: "availability",
  icon: <ClockCircleOutlined />,
  label: "Availability",
  children: [
    {
      key: "availability",
      icon: <ClockCircleOutlined />,
      label: "My Availability",
    },
    {
      key: "student-availability",
      icon: <TeamOutlined />,
      label: "Student Availability",
    },
  ],
};

const facultyItemsBottom = [
  {
    key: "students",
    icon: <UserOutlined />,
    label: "Students",
  },
  {
    key: "report",
    icon: <BarChartOutlined />,
    label: "Students Report",
  },
  {
    key: "questions",
    icon: <QuestionOutlined />,
    label: "Questions",
  },
  {
    key: "suggestions",
    icon: <FileUnknownOutlined />,
    label: "Suggestions",
  },
  {
    key: "tests",
    icon: <FontSizeOutlined />,
    label: "Full Length Tests",
  },
  {
    key: "mentoring",
    icon: <LinkOutlined />,
    label: "Mentoring",
    external: true,
    url: "https://cadence-scheduler.vercel.app/",
  },
  {
    key: "practice",
    icon: <FilePptOutlined />,
    label: "Self-Customised Practice",
  },
  {
    key: "doubts",
    icon: <SwapOutlined />,
    label: "Doubts",
  },
  {
    key: "feedbacks",
    icon: <SyncOutlined />,
    label: "Feedbacks",
  },
];

// ─── SubMenu Group Component ───────────────────────────────────────────────
function SubMenuGroup({ group, tab, collapsed, isMobile, onItemClick }) {
  const isGroupActive = group.children.some((c) => c.key === tab || (c.aliasKeys && c.aliasKeys.includes(tab)));
  const [open, setOpen] = useState(isGroupActive);

  // Auto-expand if a child is active on mount / tab change
  useEffect(() => {
    if (isGroupActive) setOpen(true);
  }, [isGroupActive]);

  const toggleOpen = (e) => {
    e.stopPropagation();
    setOpen((prev) => !prev);
  };

  // Collapsed mode: show only icon with tooltip
  if (collapsed && !isMobile) {
    return (
      <Tooltip title={group.label} placement="right" mouseEnterDelay={0.1}>
        <div
          className={`
            flex items-center justify-center h-9 mb-0.5 rounded-lg cursor-pointer
            transition-all duration-200 ease-in-out
            ${isGroupActive ? "bg-primary-light-color text-primary-color" : "text-gray-700 hover:bg-gray-100"}
          `}
          onClick={toggleOpen}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleOpen(e); } }}
        >
          <span className="flex items-center justify-center w-10 h-9 text-lg">
            {group.icon}
          </span>
        </div>
      </Tooltip>
    );
  }

  return (
    <div className="mb-0.5">
      {/* Group Header */}
      <div
        onClick={toggleOpen}
        className={`
          flex items-center h-9 rounded-lg cursor-pointer
          transition-all duration-200 ease-in-out select-none
          ${
            !open && isGroupActive
              ? "bg-primary-light-color text-primary-color font-semibold"
              : isGroupActive
              ? "text-primary-color font-semibold hover:bg-orange-50/50"
              : "text-gray-700 hover:bg-gray-100 font-medium"
          }
        `}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleOpen(e); } }}
      >
        <span className="flex items-center justify-center flex-shrink-0 w-10 h-9 text-lg">
          {group.icon}
        </span>
        <span className="flex-1 text-sm whitespace-nowrap overflow-hidden opacity-100 transition-all duration-300">
          {group.label}
        </span>
        {/* Chevron */}
        <span
          className="mr-3 text-xs text-gray-400 transition-transform duration-200 flex items-center"
          style={{ transform: open ? "rotate(90deg)" : "rotate(0deg)" }}
        >
          <RightOutlined style={{ fontSize: 11 }} />
        </span>
      </div>

      {/* Children — accordion expand/collapse */}
      <div
        style={{
          maxHeight: open ? `${group.children.length * 48}px` : "0px",
          overflow: "hidden",
          transition: "max-height 0.25s ease-in-out",
        }}
        className="ml-5 pl-2.5 my-0.5 border-l border-gray-200 space-y-0.5"
      >
        {group.children.map((item) => {
          const isActive = tab === item.key || (item.aliasKeys && item.aliasKeys.includes(tab));
          return (
            <div
              key={item.key}
              onClick={() => onItemClick(item)}
              className={`
                flex items-center h-8 px-2.5 rounded-lg cursor-pointer
                transition-all duration-150 ease-in-out
                ${isActive
                  ? "bg-primary-light-color text-primary-color font-semibold"
                  : "text-gray-600 hover:text-gray-900 hover:bg-gray-100/70"}
              `}
              role="menuitem"
              tabIndex={0}
              aria-current={isActive ? "page" : undefined}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onItemClick(item);
                }
              }}
            >
              <span className="flex items-center justify-center flex-shrink-0 w-6 h-6 text-sm mr-2">
                {item.icon}
              </span>
              <span className="flex-1 text-xs font-medium whitespace-nowrap overflow-hidden">
                {item.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// TEMP [BACKDOOR_SESSION_GATE 2026-12-09] START - Backdoor-only sidebar & route filter constants
const FACULTY_SESSION_TOP_KEYS = new Set(["calendar", "sessions", "payouts"]);
const FACULTY_SESSION_RESTRICTED_TABS = new Set([
  ...FACULTY_SESSION_TOP_KEYS,
  "availability",
  "student-availability",
]);
// TEMP [BACKDOOR_SESSION_GATE 2026-12-09] END

function DashboardLayout({ children }) {
  const pathname = usePathname();
  const tab = pathname.split("/")[4];
  // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] START - Session modules access context
  const {
    canAccessSessionModules,
    setCanAccessSessionModules,
    sessionAccessResolved,
    setSessionAccessResolved,
  } = useGlobalContext();
  // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] END

  const isMobile = useMediaQuery({
    query: "(max-width: 992px)",
  });

  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [logoutLoading, setLogoutLoading] = useState(false);
  const router = useRouter();
  const [csrfToken, setCsrfToken] = useState(undefined);
  const [pendingApprovalCount, setPendingApprovalCount] = useState(0);
  
  // Ref to track if logout is in progress to prevent duplicate logout calls
  const isLoggingOut = React.useRef(false);

  const { id } = useParams();

  const {
    token: { colorBgContainer, borderRadius },
  } = ThemeAntd.useToken();

  const handleLogout = useCallback(async () => {
    // Prevent duplicate logout calls
    if (isLoggingOut.current) return;
    isLoggingOut.current = true;
    
    setLogoutLoading(true);
    try {
      await logoutService(csrfToken);
    } catch (err) {
      console.error("Logout error:", err);
    } finally {
      // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] - Reset session access context on logout
      setCanAccessSessionModules(false);
      setSessionAccessResolved(false);
      window.localStorage.clear();
      if (typeof window !== "undefined" && window.sessionStorage) {
        window.sessionStorage.clear();
      }
      router.replace("/tstp");
    }
  }, [csrfToken, router, setCanAccessSessionModules, setSessionAccessResolved]);

  const handleProfileClick = useCallback(() => {
    const newPath = pathname.split("/");
    router.push(`${newPath.slice(0, 4).join("/")}`);
  }, [pathname, router]);

  const handleToggle = useCallback(() => {
    if (isMobile) {
      setMobileMenuOpen(!mobileMenuOpen);
    } else {
      setCollapsed(!collapsed);
    }
  }, [isMobile, mobileMenuOpen, collapsed]);

 const handleMenuClick = useCallback((item) => {
  if (item.external) {
    window.open(item.url, "_blank", "noopener,noreferrer");

    if (isMobile) {
      setMobileMenuOpen(false);
    }
    return;
  }

  router.push(`/tstp/faculty/${id}/${item.key}`);

  if (isMobile) {
    setMobileMenuOpen(false);
  }
}, [router, id, isMobile]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      // Skip if already logging out
      if (isLoggingOut.current) return;
      
      const storedName = window.localStorage.getItem("name");
      if (storedName == null) {
        handleLogout();
        return;
      }
      if (window.localStorage.getItem("csrfToken")) {
        setCsrfToken(window.localStorage.getItem("csrfToken"));
        setEmail(window.localStorage.getItem("email"));
        setName(window.localStorage.getItem("name"));

        // Fetch faculty payouts to update approval badge and show login notification once if action required
        // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] - Gate faculty payouts API & notifications
        if (canAccessSessionModules) {
          const sessionKey = `payout_alert_notified_faculty_${id}`;
          const alreadyNotified = window.sessionStorage?.getItem(sessionKey);
          getFacultyPayouts()
            .then((res) => {
              const payouts = Array.isArray(res.data) ? res.data : [];
              const isAfterSixth = dayjs().date() >= 6;
              const now = dayjs();
              const prevMonthStr = now.subtract(1, "month").format("YYYY-MM");

              // 1. Payouts in PAID status awaiting faculty review and approval
              const awaitingApproval = payouts.filter((p) => p.status === "PAID");
              setPendingApprovalCount(awaitingApproval.length);

              // 2. Previous month payouts unpaid after the 6th
              const unpaidPrevMonth = payouts.filter(
                (p) =>
                  p.month === prevMonthStr &&
                  (p.status === "READY" || p.status === "PARTIALLY_PAID") &&
                  parseFloat(p.remaining_amount !== undefined ? p.remaining_amount : p.amount) > 0
              );

              if (!alreadyNotified) {
                if (awaitingApproval.length > 0) {
                  window.sessionStorage?.setItem(sessionKey, "true");
                  notification.info({
                    key: "faculty_payout_approval_alert",
                    message: (
                      <span className="font-semibold text-emerald-900">
                        Payment Processed — Your Review & Approval Required
                      </span>
                    ),
                    description: (
                      <div className="space-y-2 mt-1">
                        <p className="text-xs text-gray-700 m-0 leading-relaxed">
                          Admin has disbursed compensation for your payout cycle ({awaitingApproval[0]?.month}). Please review the breakdown and confirm approval.
                        </p>
                        <div className="pt-1">
                          <Button
                            type="primary"
                            size="small"
                            className="text-xs font-semibold bg-[#f59403] hover:bg-[#e08500] border-none rounded-md"
                            onClick={() => {
                              notification.destroy("faculty_payout_approval_alert");
                              router.push(`/tstp/faculty/${id}/payouts`);
                            }}
                          >
                            Review & Approve Payout
                          </Button>
                        </div>
                      </div>
                    ),
                    placement: "topRight",
                    duration: 8,
                  });
                } else if (isAfterSixth && unpaidPrevMonth.length > 0) {
                  window.sessionStorage?.setItem(sessionKey, "true");
                  notification.warning({
                    key: "faculty_unpaid_payout_alert",
                    message: (
                      <span className="font-semibold text-orange-900">
                        Action Required: Unpaid Payout from Previous Month
                      </span>
                    ),
                    description: (
                      <div className="space-y-2 mt-1">
                        <p className="text-xs text-gray-700 m-0 leading-relaxed">
                          Your teaching compensation payout for {prevMonthStr} is still marked as Ready to Pay.
                        </p>
                        <div className="pt-1">
                          <Button
                            type="primary"
                            size="small"
                            className="text-xs font-semibold bg-[#f59403] hover:bg-[#e08500] border-none rounded-md"
                            onClick={() => {
                              notification.destroy("faculty_unpaid_payout_alert");
                              router.push(`/tstp/faculty/${id}/payouts`);
                            }}
                          >
                            View Payouts
                          </Button>
                        </div>
                      </div>
                    ),
                    placement: "topRight",
                    duration: 8,
                  });
                }
              }
            })
            .catch(() => {});
        }
      } else {
        router.replace("/tstp");
      }
    }
  }, [handleLogout, router, id, canAccessSessionModules]);

  // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] START - Redirect restricted direct URLs & filter sidebar items
  useEffect(() => {
    if (
      sessionAccessResolved &&
      !canAccessSessionModules &&
      tab &&
      FACULTY_SESSION_RESTRICTED_TABS.has(tab)
    ) {
      router.replace(`/tstp/faculty/${id}/dashboard`);
    }
  }, [sessionAccessResolved, canAccessSessionModules, tab, id, router]);

  const visibleFacultyItemsTop = canAccessSessionModules
    ? facultyItemsTop
    : facultyItemsTop.filter((item) => !FACULTY_SESSION_TOP_KEYS.has(item.key));
  // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] END

  // Sidebar widths
  const sidebarWidth = collapsed ? 67 : 240;

  return (
    <Layout className="min-h-screen">
      {isMobile && mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 z-40 transition-opacity duration-300"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={`
          fixed top-0 left-0 h-screen bg-white border-r border-gray-200 z-50
          flex flex-col transition-all duration-300 ease-in-out
          ${isMobile ? (mobileMenuOpen ? 'translate-x-0' : '-translate-x-full') : ''}
        `}
        style={{ width: isMobile ? 240 : sidebarWidth }}
      >
        {!isMobile && (
          <button
            onClick={handleToggle}
            className={`
              absolute top-5 z-50
              w-8 h-8 rounded-full bg-white border border-gray-200
              flex items-center justify-center cursor-pointer
              shadow-md hover:shadow-lg hover:bg-gray-50
              transition-all duration-300 ease-in-out
              focus:outline-none focus:ring-2 focus:ring-primary-color focus:ring-opacity-50
            `}
            style={{ 
              right: -16,
            }}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            <Image
              src={OrangeSideBarIcon}
              alt="Toggle Sidebar"
              width={16}
              height={16}
              className={`transition-transform duration-300 ${collapsed ? 'rotate-180' : ''}`}
            />
          </button>
        )}

        {/* Close Button for Mobile */}
        {isMobile && mobileMenuOpen && (
          <button
            onClick={() => setMobileMenuOpen(false)}
            className="
              absolute top-4 right-4 z-50
              w-8 h-8 rounded-full bg-gray-100
              flex items-center justify-center cursor-pointer
              hover:bg-gray-200 transition-colors duration-200
              focus:outline-none focus:ring-2 focus:ring-primary-color focus:ring-opacity-50
            "
            aria-label="Close menu"
          >
            <CloseOutlined className="text-gray-600 text-sm" />
          </button>
        )}

        {/* Logo Section */}
        <div className={`
          flex items-center h-16 px-4
          transition-all duration-300 ease-in-out
        `}>
          {collapsed && !isMobile ? (
            <Image
              alt="TSTP Logo"
              src={justlogo}
              className="transition-opacity duration-200"
              priority
              style={{ width: 40, height: 'auto' }}
            />
          ) : (
            <Image
              alt="TSTP Logo"
              src={logo}
              className="transition-opacity duration-200"
              priority
              style={{ width: 200, height: 'auto' }}
            />
          )}
        </div>

        {/* Menu Section */}
        <nav className="flex-1 overflow-y-auto overflow-x-hidden px-2 py-1">
          {/* TEMP [BACKDOOR_SESSION_GATE 2026-12-09] - Use visibleFacultyItemsTop */}
          {visibleFacultyItemsTop.map((item) => {
            const isActive = tab === item.key;
            const menuItemContent = (
              <div
                key={item.key}
                onClick={() => handleMenuClick(item)}
                className={`
                  flex items-center h-9 mb-0.5 rounded-lg cursor-pointer
                  transition-all duration-200 ease-in-out
                  ${isActive 
                    ? 'bg-primary-light-color text-primary-color' 
                    : 'text-gray-700 hover:bg-gray-100'
                  }
                `}
                role="menuitem"
                tabIndex={0}
                aria-current={isActive ? 'page' : undefined}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleMenuClick(item);
                  }
                }}
              >
                <span className={`
                  flex items-center justify-center flex-shrink-0
                  w-10 h-9 text-lg
                `}>
                  {item.icon}
                </span>
       
                <span className={`
                  flex-1 text-sm font-medium whitespace-nowrap overflow-hidden
                  transition-all duration-300 ease-in-out flex items-center justify-between pr-2
                  ${collapsed && !isMobile 
                    ? 'w-0 opacity-0 ml-0' 
                    : 'opacity-100'
                  }
                `}>
                  <span>{item.label}</span>
                  {item.key === "payouts" && pendingApprovalCount > 0 && (
                    <Badge count={pendingApprovalCount} size="small" style={{ backgroundColor: "#10b981" }} />
                  )}
                </span>
              </div>
            );

            if (collapsed && !isMobile) {
              return (
                <Tooltip
                  key={item.key}
                  title={
                    item.key === "payouts" && pendingApprovalCount > 0
                      ? `${item.label} (${pendingApprovalCount} to approve)`
                      : item.label
                  }
                  placement="right"
                  mouseEnterDelay={0.1}
                >
                  {menuItemContent}
                </Tooltip>
              );
            }

            return menuItemContent;
          })}

          {/* Availability Category Group */}
          {/* TEMP [BACKDOOR_SESSION_GATE 2026-12-09] - Show Availability group only when allowed */}
          {canAccessSessionModules && (
            <SubMenuGroup
              key={facultyAvailabilityGroup.groupKey}
              group={facultyAvailabilityGroup}
              tab={tab}
              collapsed={collapsed}
              isMobile={isMobile}
              onItemClick={handleMenuClick}
            />
          )}

          {facultyItemsBottom.map((item) => {
            const isActive = tab === item.key;
            const menuItemContent = (
              <div
                key={item.key}
                onClick={() => handleMenuClick(item)}
                className={`
                  flex items-center h-9 mb-0.5 rounded-lg cursor-pointer
                  transition-all duration-200 ease-in-out
                  ${isActive 
                    ? 'bg-primary-light-color text-primary-color' 
                    : 'text-gray-700 hover:bg-gray-100'
                  }
                `}
                role="menuitem"
                tabIndex={0}
                aria-current={isActive ? 'page' : undefined}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleMenuClick(item);
                  }
                }}
              >
                <span className={`
                  flex items-center justify-center flex-shrink-0
                  w-10 h-9 text-lg
                `}>
                  {item.icon}
                </span>
       
                <span className={`
                  flex-1 text-sm font-medium whitespace-nowrap overflow-hidden
                  transition-all duration-300 ease-in-out flex items-center justify-between pr-2
                  ${collapsed && !isMobile 
                    ? 'w-0 opacity-0 ml-0' 
                    : 'opacity-100'
                  }
                `}>
                  <span>{item.label}</span>
                  {item.key === "payouts" && pendingApprovalCount > 0 && (
                    <Badge count={pendingApprovalCount} size="small" style={{ backgroundColor: "#10b981" }} />
                  )}
                </span>
              </div>
            );

            if (collapsed && !isMobile) {
              return (
                <Tooltip
                  key={item.key}
                  title={
                    item.key === "payouts" && pendingApprovalCount > 0
                      ? `${item.label} (${pendingApprovalCount} to approve)`
                      : item.label
                  }
                  placement="right"
                  mouseEnterDelay={0.1}
                >
                  {menuItemContent}
                </Tooltip>
              );
            }

            return menuItemContent;
          })}
        </nav>

        <div className="mt-auto border-t border-gray-200 p-2">
          {/* When collapsed: Show Profile and Logout icons stacked */}
          {collapsed && !isMobile ? (
            <div className="flex flex-col items-center gap-2">
              {/* Profile Icon */}
              <Tooltip title="View Profile" placement="right" mouseEnterDelay={0.1}>
                <div
                  onClick={handleProfileClick}
                  className="
                    flex items-center justify-center rounded-lg cursor-pointer
                    hover:bg-gray-100 transition-colors duration-200
                  "
                  role="button"
                  tabIndex={0}
                  aria-label="View Profile"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleProfileClick();
                    }
                  }}
                >
                  <UserProfileIcon />
                </div>
              </Tooltip>

              {/* Logout Icon */}
              <Tooltip title="Logout" placement="right" mouseEnterDelay={0.1}>
                <div
                  onClick={handleLogout}
                  className="
                    flex items-center justify-center rounded-lg cursor-pointer
                    hover:bg-red-50 transition-colors duration-200
                  "
                  role="button"
                  tabIndex={0}
                  aria-label="Logout"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleLogout();
                    }
                  }}
                >
                  <LogoutIcon />
                </div>
              </Tooltip>
            </div>
          ) : (
            /* When expanded: Show full profile with logout */
            <div
              onClick={handleProfileClick}
              className="
                flex items-center rounded-lg cursor-pointer p-2
                hover:bg-gray-100 transition-colors duration-200 gap-3
              "
              role="button"
              tabIndex={0}
              aria-label="View profile"
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleProfileClick();
                }
              }}
            >
              {/* Avatar */}
              <div className="flex-shrink-0">
                <UserProfileIcon />
              </div>
              
              <div className="flex-1 min-w-0 overflow-hidden">
                <div className="text-sm font-medium text-gray-900 truncate">
                  {name}
                </div>
                <div className="text-xs text-gray-500 truncate">
                  {email}
                </div>
              </div>
              
              <div
                onClick={(e) => {
                  e.stopPropagation();
                  handleLogout();
                }}
                className="
                  flex items-center justify-center flex-shrink-0
                  w-8 h-8 rounded-md cursor-pointer
                  hover:bg-gray-200 transition-all duration-200
                "
                role="button"
                tabIndex={0}
                aria-label="Logout"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    handleLogout();
                  }
                }}
              >
                <LogoutIcon />
              </div>
            </div>
          )}
        </div>
      </aside>

      {isMobile && !mobileMenuOpen && (
        <button
          onClick={handleToggle}
          className="fixed top-4 left-0 z-50 w-6 h-10 rounded-full bg-white border border-gray-200 shadow-md flex items-center justify-center"
          aria-label="Open menu"
        >
          <MenuUnfoldOutlined className="text-primary-color" />
        </button>
      )}

      <Layout
        className="transition-all duration-300 ease-in-out"
        style={{
          marginLeft: isMobile ? 0 : sidebarWidth,
          minHeight: '100vh',
        }}
      >
        <Content
          style={{
            padding: 24,
            minHeight: "calc(100vh - 48px)",
            background: "#f5f5f5",
            borderRadius: borderRadius,
            overflowY: "auto",
          }}
        >
          <Suspense fallback={<Loading />}>{children}</Suspense>
        </Content>
      </Layout>
    </Layout>
  );
}

export default DashboardLayout;
