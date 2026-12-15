from decimal import Decimal
from django.utils import timezone
from django.http import HttpResponse
from django.utils import timezone
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.utils import get_column_letter
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import (
    FacultyPayout,
    FacultyPayoutLine,
    FacultyPayoutRate,
    FacultyPayoutTransaction,
)


def _is_admin_user(user):
    if not user or not user.is_authenticated:
        return False
    if getattr(user, "is_superuser", False):
        return True
    role = getattr(user, "role", None)
    return bool(role and getattr(role, "name", "").lower() == "admin")


def _style_worksheet(ws, headers, rows):
    header_fill = PatternFill(start_color="1F2937", end_color="1F2937", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF", size=11)
    header_align = Alignment(horizontal="left", vertical="center")

    ws.append(headers)
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = header_align

    for row in rows:
        ws.append(list(row))

    for col_idx in range(1, len(headers) + 1):
        max_len = len(str(headers[col_idx - 1]))
        for r_idx in range(2, len(rows) + 2):
            val = ws.cell(row=r_idx, column=col_idx).value
            if val is not None:
                max_len = max(max_len, len(str(val)))
        ws.column_dimensions[get_column_letter(col_idx)].width = min(max_len + 4, 45)


class AdminPayoutExportView(APIView):
    """
    GET /api/payouts/admin/export/?report_type=summary|sessions|transactions|deductions|rates
    Admin-only Excel (.xlsx) export for Faculty Payouts.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not _is_admin_user(request.user):
            return Response(
                {"detail": "Only administrators can export faculty payout reports."},
                status=status.HTTP_403_FORBIDDEN,
            )

        report_type = (request.query_params.get("report_type") or "summary").strip().lower()
        month = (request.query_params.get("month") or "").strip()
        faculty_id = request.query_params.get("faculty_id")
        payout_status = (request.query_params.get("status") or "").strip().upper()

        wb = Workbook()
        ws = wb.active

        if report_type == "summary":
            ws.title = "Monthly Payout Summary"
            qs = FacultyPayout.objects.select_related("faculty", "paid_by").all()
            if month:
                qs = qs.filter(month=month)
            if faculty_id:
                qs = qs.filter(faculty_id=faculty_id)
            if payout_status:
                qs = qs.filter(status=payout_status)
            qs = qs.order_by("-month", "faculty__name", "faculty__email")

            headers = [
                "Month",
                "Faculty Name",
                "Faculty Email",
                "Status",
                "Hourly Rate",
                "Total Minutes",
                "Deduction Minutes",
                "Payable Minutes",
                "Net Payable",
                "Paid Amount",
                "Remaining Balance",
                "Paid At",
            ]
            rows = []
            for p in qs:
                net_amt = float(getattr(p, "net_amount", 0) or 0)
                paid_amt = float(getattr(p, "paid_amount", 0) or 0)
                rem_amt = max(0.0, round(net_amt - paid_amt, 2))
                rows.append([
                    p.month,
                    p.faculty.name or p.faculty.email,
                    p.faculty.email,
                    p.get_status_display(),
                    float(p.hourly_rate_snapshot or 0),
                    p.total_minutes,
                    p.deduction_minutes,
                    p.payable_minutes,
                    net_amt,
                    paid_amt,
                    rem_amt,
                    p.paid_at.strftime("%Y-%m-%d %H:%M") if getattr(p, "paid_at", None) else "",
                ])
            _style_worksheet(ws, headers, rows)

        elif report_type == "sessions":
            ws.title = "Session Breakdown"
            qs = FacultyPayoutLine.objects.select_related(
                "payout__faculty",
                "session",
            ).filter(line_type=FacultyPayoutLine.SESSION)
            if month:
                qs = qs.filter(payout__month=month)
            if faculty_id:
                qs = qs.filter(payout__faculty_id=faculty_id)
            qs = qs.order_by("-payout__month", "-session_date", "payout__faculty__name")

            headers = [
                "Payout Month",
                "Faculty Name",
                "Session Name",
                "Course & Subject",
                "Session Type",
                "Session Date",
                "Session Time",
                "Completed Minutes",
                "Hourly Rate",
                "Session Amount",
            ]
            tz = timezone.get_current_timezone()
            rows = []
            for line in qs:
                fac = line.payout.faculty
                rate = line.payout.hourly_rate_snapshot or Decimal("0.00")
                line_amt = round(float(rate) / 60.0 * float(line.minutes or 0), 2)
                session_name = (
                    (getattr(line.session, "title", "") or "").strip()
                    if line.session
                    else ""
                ) or line.course_subject_name or "Tutoring Session"
                session_time_str = "—"
                if line.session and getattr(line.session, "start_at", None):
                    ls = timezone.localtime(line.session.start_at, tz)
                    if getattr(line.session, "end_at", None):
                        le = timezone.localtime(line.session.end_at, tz)
                        session_time_str = f"{ls.strftime('%I:%M %p')} - {le.strftime('%I:%M %p')}"
                    else:
                        session_time_str = ls.strftime("%I:%M %p")
                rows.append([
                    line.payout.month,
                    fac.name or fac.email,
                    session_name,
                    line.course_subject_name or "",
                    line.session_type or "",
                    line.session_date.strftime("%Y-%m-%d") if line.session_date else "",
                    session_time_str,
                    line.minutes,
                    float(rate),
                    line_amt,
                ])
            _style_worksheet(ws, headers, rows)

        elif report_type == "transactions":
            ws.title = "Payment History"
            qs = FacultyPayoutTransaction.objects.select_related(
                "faculty",
                "payout",
                "created_by",
            ).filter(
                transaction_type__in=[
                    FacultyPayoutTransaction.TRANSACTION_MIDWAY,
                    FacultyPayoutTransaction.TRANSACTION_FINAL,
                    FacultyPayoutTransaction.TRANSACTION_ADJUSTMENT,
                ]
            )
            if month:
                qs = qs.filter(payout__month=month)
            if faculty_id:
                qs = qs.filter(faculty_id=faculty_id)
            qs = qs.order_by("-created_at")

            headers = [
                "Payout Month",
                "Faculty Name",
                "Transaction Type",
                "Amount",
                "Payment Mode",
                "Reference / Note",
                "Recorded By",
                "Date",
            ]
            rows = []
            for t in qs:
                rows.append([
                    t.payout.month if t.payout else "",
                    t.faculty.name or t.faculty.email,
                    t.get_transaction_type_display(),
                    float(getattr(t, "amount", 0) or 0),
                    getattr(t, "payment_mode", "") or "",
                    getattr(t, "payment_note", "") or getattr(t, "notes", "") or "",
                    (t.created_by.name or t.created_by.email) if t.created_by else "",
                    t.created_at.strftime("%Y-%m-%d %H:%M") if t.created_at else "",
                ])
            _style_worksheet(ws, headers, rows)

        elif report_type == "deductions":
            ws.title = "Refund Deductions"
            qs = FacultyPayoutLine.objects.select_related(
                "payout__faculty",
                "session",
            ).filter(
                line_type__in=[
                    FacultyPayoutLine.REFUND_DEDUCTION,
                    FacultyPayoutLine.CARRYOVER_DEDUCTION,
                ]
            )
            if month:
                qs = qs.filter(payout__month=month)
            if faculty_id:
                qs = qs.filter(payout__faculty_id=faculty_id)
            qs = qs.order_by("-payout__month", "-session_date")

            headers = [
                "Payout Month",
                "Faculty Name",
                "Deduction Type",
                "Session Name",
                "Course & Subject",
                "Session Date",
                "Session Time",
                "Deducted Minutes",
                "Hourly Rate",
                "Deducted Amount",
            ]
            tz = timezone.get_current_timezone()
            rows = []
            for line in qs:
                fac = line.payout.faculty
                rate = line.payout.hourly_rate_snapshot or Decimal("0.00")
                ded_amt = round(float(rate) / 60.0 * float(line.minutes or 0), 2)
                session_name = (
                    (getattr(line.session, "title", "") or "").strip()
                    if line.session
                    else ""
                ) or line.course_subject_name or "Tutoring Session"
                session_time_str = "—"
                if line.session and getattr(line.session, "start_at", None):
                    ls = timezone.localtime(line.session.start_at, tz)
                    if getattr(line.session, "end_at", None):
                        le = timezone.localtime(line.session.end_at, tz)
                        session_time_str = f"{ls.strftime('%I:%M %p')} - {le.strftime('%I:%M %p')}"
                    else:
                        session_time_str = ls.strftime("%I:%M %p")
                rows.append([
                    line.payout.month,
                    fac.name or fac.email,
                    line.get_line_type_display(),
                    session_name,
                    line.course_subject_name or "",
                    line.session_date.strftime("%Y-%m-%d") if line.session_date else "",
                    session_time_str,
                    line.minutes,
                    float(rate),
                    ded_amt,
                ])
            _style_worksheet(ws, headers, rows)

        elif report_type == "rates":
            ws.title = "Hourly Rates"
            qs = FacultyPayoutRate.objects.select_related("faculty", "updated_by").all()
            if faculty_id:
                qs = qs.filter(faculty_id=faculty_id)
            qs = qs.order_by("faculty__name", "faculty__email")

            headers = [
                "Faculty Name",
                "Faculty Email",
                "Hourly Rate",
                "Effective From",
                "Last Updated By",
                "Last Updated At",
            ]
            rows = []
            for r in qs:
                rows.append([
                    r.faculty.name or r.faculty.email,
                    r.faculty.email,
                    float(r.hourly_rate or 0),
                    r.effective_from.strftime("%Y-%m-%d") if r.effective_from else "",
                    (r.updated_by.name or r.updated_by.email) if r.updated_by else "",
                    r.updated_at.strftime("%Y-%m-%d %H:%M") if r.updated_at else "",
                ])
            _style_worksheet(ws, headers, rows)

        else:
            return Response(
                {"detail": f"Invalid report_type '{report_type}'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        today_str = timezone.localdate().strftime("%Y-%m-%d")
        filename = f"faculty_payout_{report_type}_{today_str}.xlsx"
        response = HttpResponse(
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        )
        response["Content-Disposition"] = f'attachment; filename="{filename}"'
        wb.save(response)
        return response
