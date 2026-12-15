import csv
import re
from collections import defaultdict
from datetime import datetime, time, timedelta
from django.db.models import Sum, Value, IntegerField, Q, OuterRef, Subquery, Case, When, F
from django.db.models.functions import Coalesce
from django.http import HttpResponse
from django.utils import timezone
from openpyxl import Workbook
from openpyxl.styles import Font, Alignment, PatternFill, Border, Side
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from course_manager.models import CourseEnrollment, CourseSubjects, FacultyCourseSubject
from sTest.utils import CustomPageNumberPagination
from user_manager.models import User, StudentMetadata
from .models import CreditLedger, Session, SessionParticipant, SessionRequest, SessionRefundRequest, SessionMinutesAdjustment
from .serializers import (
    format_credit_ledger_description,
    CreditLedgerSerializer,
    AdjustCreditsSerializer,
    StudentCreditSummarySerializer,
    SessionSerializer,
    BookSessionSerializer,
    CancelSessionSerializer,
    CreateGroupSessionSerializer,
    AddParticipantSerializer,
    SessionRequestSerializer,
    CreateSessionRequestSerializer,
    ApproveRequestSerializer,
    RejectRequestSerializer,
    SessionParticipantSerializer,
    RescheduleSessionSerializer,
    SessionRefundRequestSerializer,
    CreateRefundRequestSerializer,
    DecideRefundRequestSerializer,
    SessionMinutesAdjustmentSerializer,
)
from .services import (
    TutoringServiceException,
    get_balance,
    adjust,
    book_one_to_one,
    cancel_session,
    create_group_session,
    add_participant,
    remove_participant,
    create_request,
    approve_request,
    reject_request,
    cancel_request,
    get_faculty_slots,
    find_available_faculty,
    get_session_conflicts,
    NOT_ONE_TO_ONE,
    mark_session_completed,
    reschedule_session,
    calculate_session_refund_credits,
    create_session_refund_request,
    decide_session_refund_request,
)
from .credit_summary import (
    PERIOD_CURRENT_CYCLE,
    VALID_PERIODS,
    get_student_credit_summary,
    get_previous_credit_cycles,
)




def is_admin_user(user):
    return getattr(user, 'is_superuser', False) or (getattr(user, 'role', None) and user.role.name == 'admin')


def is_student_user(user):
    return getattr(user, 'role', None) and user.role.name == 'student'


def is_faculty_user(user):
    return getattr(user, 'role', None) and user.role.name == 'faculty'


def is_parent_user(user):
    return getattr(user, 'role', None) and user.role.name == 'parent'


def is_one_to_one_student(user):
    if not is_student_user(user):
        return False
    return CourseEnrollment.objects.filter(student=user, is_one_to_one=True).exists()


def service_error_response(e, default_status=status.HTTP_400_BAD_REQUEST):
    if isinstance(e, TutoringServiceException):
        data = {
            "error_code": e.code,
            "detail": e.message,
            "error": e.message,
        }
        if hasattr(e, 'extra_data') and isinstance(e.extra_data, dict):
            data.update(e.extra_data)
        return Response(data, status=default_status)
    return Response({
        "error_code": "SERVER_ERROR",
        "detail": str(e),
        "error": str(e),
    }, status=default_status)


def _get_parent_children(parent_user):
    children_ids = list(
        StudentMetadata.objects.filter(
            Q(father=parent_user) | Q(mother=parent_user)
        ).values_list('student_id', flat=True)
    )
    if not children_ids:
        return []
    return list(User.objects.filter(id__in=children_ids, is_active=True).order_by('name', 'id'))


def _build_children_credit_list(children_users):
    if not children_users:
        return []
    cids = [c.id for c in children_users]
    bal_rows = (
        CreditLedger.objects.filter(student_id__in=cids)
        .values('student_id')
        .annotate(total=Sum('amount'))
    )
    bal_map = {r['student_id']: (r['total'] or 0) for r in bal_rows}

    courses_map = defaultdict(list)
    session_type_flags = defaultdict(lambda: {'one_to_one': False, 'group': False})
    for enr in CourseEnrollment.objects.filter(student_id__in=cids).select_related('course'):
        if enr.course and enr.course.name and enr.course.name not in courses_map[enr.student_id]:
            courses_map[enr.student_id].append(enr.course.name)
        if getattr(enr, 'is_one_to_one', False):
            session_type_flags[enr.student_id]['one_to_one'] = True
        if getattr(enr, 'is_group', False):
            session_type_flags[enr.student_id]['group'] = True

    meta_map = {
        m.student_id: m
        for m in StudentMetadata.objects.filter(student_id__in=cids)
    }

    result = []
    for c in children_users:
        meta = meta_map.get(c.id)
        is_1to1 = (getattr(meta, 'is_one_to_one', False) if meta else False) or session_type_flags[c.id]['one_to_one']
        is_grp = (getattr(meta, 'is_group', False) if meta else False) or session_type_flags[c.id]['group']
        if is_1to1 and is_grp:
            st_label = "1 on 1 & Group Session"
        elif is_grp and not is_1to1:
            st_label = "Group Session"
        else:
            st_label = "1 on 1 Session"
        result.append({
            'id': c.id,
            'name': c.name or c.email,
            'email': c.email or '',
            'phone_number': c.phone_number or '',
            'balance': bal_map.get(c.id, 0),
            'courses': courses_map.get(c.id, []),
            'session_type': st_label,
        })
    return result


def _can_view_student_credits(user, target_student):
    if is_admin_user(user) or is_faculty_user(user):
        return True
    if is_student_user(user) and user.id == target_student.id:
        return is_one_to_one_student(user) or CreditLedger.objects.filter(student=user).exists()
    if is_parent_user(user):
        return StudentMetadata.objects.filter(
            student=target_student
        ).filter(Q(father=user) | Q(mother=user)).exists()
    return False


class StudentMyCreditsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        children_payload = []
        if is_parent_user(request.user):
            target_students = _get_parent_children(request.user)
            children_payload = _build_children_credit_list(target_students)
            requested_sid = request.query_params.get('student_id')
            if requested_sid is not None and str(requested_sid).strip() != '':
                try:
                    sid_int = int(requested_sid)
                except (ValueError, TypeError):
                    return Response({"detail": "Invalid student_id."}, status=status.HTTP_400_BAD_REQUEST)
                primary_student = next((s for s in target_students if s.id == sid_int), None)
                if not primary_student:
                    return Response(
                        {"error_code": "FORBIDDEN", "detail": "You do not have access to this student's credits."},
                        status=status.HTTP_403_FORBIDDEN,
                    )
            else:
                primary_student = target_students[0] if len(target_students) == 1 else None
        else:
            if not is_one_to_one_student(request.user):
                res = Response({
                    "error_code": NOT_ONE_TO_ONE,
                    "detail": "Credits apply to 1 on 1 students only.",
                    "error": "Credits apply to 1 on 1 students only."
                }, status=status.HTTP_403_FORBIDDEN)
                res.set_cookie('student_is_1to1', 'false', path='/', samesite='Lax')
                return res
            primary_student = request.user

        if primary_student:
            all_entries = list(CreditLedger.objects.filter(student=primary_student).order_by('created_at', 'id'))
            balance = get_balance(primary_student)
            stats_summary = get_student_credit_summary(
                primary_student,
                period=PERIOD_CURRENT_CYCLE,
                preloaded_entries=all_entries,
            )
            base_qs = CreditLedger.objects.filter(student=primary_student)
        else:
            all_entries = []
            balance = sum(c['balance'] for c in children_payload)
            stats_summary = {
                'opening': 0,
                'added': 0,
                'adjustments': 0,
                'used': 0,
                'refunded': 0,
                'total': 0,
                'net_used': 0,
                'consumed': 0,
                'remaining': balance,
                'used_pct': 0.0,
                'remaining_pct': 0.0,
                'period': PERIOD_CURRENT_CYCLE,
                'effective_period': PERIOD_CURRENT_CYCLE,
                'period_label': 'All children',
                'start_date': None,
                'previous_cycles_count': 0,
                'total_allocated': 0,
                'total_consumed': 0,
                'remaining_balance': balance,
                'utilization_rate': 0.0,
            }
            base_qs = CreditLedger.objects.none()

        cum_bal = 0
        balance_map = {}
        for e in all_entries:
            cum_bal += e.amount
            balance_map[e.id] = cum_bal

        queryset = base_qs.select_related(
            'created_by',
            'session',
            'session__course_subject__course',
            'session__course_subject__subject',
            'session__faculty'
        ).order_by('-created_at', '-id')

        search = request.query_params.get('search', '').strip()
        if search:
            queryset = queryset.filter(
                Q(reason__icontains=search) |
                Q(session__course_subject__course__name__icontains=search) |
                Q(session__course_subject__subject__name__icontains=search) |
                Q(session__faculty__name__icontains=search) |
                Q(entry_type__icontains=search)
            )

        entry_type_filter = request.query_params.get('type', '').strip()
        if entry_type_filter and entry_type_filter.upper() != 'ALL':
            queryset = queryset.filter(entry_type=entry_type_filter)

        paginator = CustomPageNumberPagination()
        page = paginator.paginate_queryset(queryset, request)
        for entry in page:
            entry.running_balance = balance_map.get(entry.id, 0)
        serializer = CreditLedgerSerializer(page, many=True)

        enrolled_courses = []
        session_type_label = "1 on 1 Session"
        if primary_student:
            enrolled_courses = list(
                CourseEnrollment.objects.filter(student=primary_student)
                .select_related('course')
                .values_list('course__name', flat=True)
                .distinct()
            )
            meta = StudentMetadata.objects.filter(student=primary_student).first()
            if meta:
                if getattr(meta, 'is_one_to_one', False) and getattr(meta, 'is_group', False):
                    session_type_label = "1 on 1 & Group Session"
                elif getattr(meta, 'is_group', False):
                    session_type_label = "Group Session"

        paginated_res = paginator.get_paginated_response(serializer.data)
        paginated_res.data['balance'] = balance
        paginated_res.data['stats'] = stats_summary
        paginated_res.data['summary'] = stats_summary
        if is_parent_user(request.user):
            paginated_res.data['children'] = children_payload
        paginated_res.data['student'] = {
            'id': primary_student.id if primary_student else None,
            'name': (primary_student.name or primary_student.email) if primary_student else "Student",
            'email': primary_student.email if primary_student else "",
            'enrolled_courses': enrolled_courses,
            'session_type': session_type_label,
        }
        if not is_parent_user(request.user):
            paginated_res.set_cookie('student_is_1to1', 'true', path='/', samesite='Lax')
            paginated_res.set_cookie('student_credit_balance', str(balance), path='/', samesite='Lax')
        return paginated_res


class AdminStudentsCreditsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not is_admin_user(request.user):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only administrators can view student credit balances."
            }, status=status.HTTP_403_FORBIDDEN)

        # Compute exact balance via subquery so multiple CourseEnrollment rows never multiply Sum
        balance_subquery = CreditLedger.objects.filter(
            student_id=OuterRef('pk')
        ).values('student_id').annotate(
            total=Sum('amount')
        ).values('total')[:1]

        # 1:1 students with their computed balances
        queryset = User.objects.filter(
            role__name='student',
            course_enrollments__is_one_to_one=True
        ).distinct().annotate(
            balance=Coalesce(Subquery(balance_subquery, output_field=IntegerField()), Value(0), output_field=IntegerField())
        ).order_by('name')

        search = request.query_params.get('search', '').strip()
        if search:
            search_filter = (
                Q(name__icontains=search) |
                Q(email__icontains=search) |
                Q(phone_number__icontains=search)
            )
            try:
                search_filter |= Q(balance=int(search))
            except ValueError:
                pass
            queryset = queryset.filter(search_filter)

        balance_param = request.query_params.get('balance', '').strip()
        if balance_param:
            try:
                queryset = queryset.filter(balance=int(balance_param))
            except ValueError:
                pass

        export_format = request.query_params.get('export', '').strip().lower()
        if export_format in ('excel', 'xlsx', 'csv'):
            return AdminStudentsCreditsBulkExportView()._export(request)

        paginator = CustomPageNumberPagination()
        page = paginator.paginate_queryset(queryset, request)
        serializer = StudentCreditSummarySerializer(page, many=True)
        return paginator.get_paginated_response(serializer.data)


class AdminStudentsCreditsBulkExportView(APIView):
    """
    Exports complete credit ledgers for selected 1:1 students or all 1:1 students.
    Generates a multi-tab Excel workbook (.xlsx) where each student's ledger
    details are kept in a separate tab, matching the individual ledger export format.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return self._export(request)

    def post(self, request):
        return self._export(request)

    def _export(self, request):
        if not is_admin_user(request.user):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only administrators can export credit ledgers."
            }, status=status.HTTP_403_FORBIDDEN)

        # 1. Parse student_ids (from GET query params or POST JSON body)
        student_ids_raw = request.query_params.get('student_ids')
        if not student_ids_raw and request.method == 'POST' and isinstance(request.data, dict):
            student_ids_raw = request.data.get('student_ids')

        target_student_ids = []
        if student_ids_raw:
            if isinstance(student_ids_raw, str):
                for sid in student_ids_raw.split(','):
                    sid = sid.strip()
                    if sid.isdigit():
                        target_student_ids.append(int(sid))
            elif isinstance(student_ids_raw, (list, tuple, set)):
                for sid in student_ids_raw:
                    try:
                        target_student_ids.append(int(sid))
                    except (ValueError, TypeError):
                        pass

        # 2. Query target 1:1 students with subquery balance so search by balance stays accurate
        balance_subquery = CreditLedger.objects.filter(
            student_id=OuterRef('pk')
        ).values('student_id').annotate(
            total=Sum('amount')
        ).values('total')[:1]

        base_qs = User.objects.filter(
            role__name='student',
            course_enrollments__is_one_to_one=True
        ).distinct().annotate(
            balance=Coalesce(Subquery(balance_subquery, output_field=IntegerField()), Value(0), output_field=IntegerField())
        )

        if target_student_ids:
            students = list(base_qs.filter(id__in=target_student_ids).order_by('name'))
        else:
            search = (request.query_params.get('search') or '').strip()
            if search:
                search_filter = (
                    Q(name__icontains=search) |
                    Q(email__icontains=search) |
                    Q(phone_number__icontains=search)
                )
                try:
                    search_filter |= Q(balance=int(search))
                except ValueError:
                    pass
                base_qs = base_qs.filter(search_filter)
            students = list(base_qs.order_by('name'))

        # 3. Fetch all ledger records for these students in a single query (no pagination)
        student_id_list = [s.id for s in students]
        all_ledger_records = list(CreditLedger.objects.filter(
            student_id__in=student_id_list
        ).select_related(
            'created_by',
            'session',
            'session__course_subject__course',
            'session__course_subject__subject',
            'session__faculty',
        ).order_by('student_id', 'created_at', 'id'))

        ledger_by_student = defaultdict(list)
        for entry in all_ledger_records:
            ledger_by_student[entry.student_id].append(entry)

        # 4. Create Excel workbook with a separate tab for each student
        wb = Workbook()
        wb.remove(wb.active)  # Remove default blank sheet

        used_sheet_names = set()

        def make_safe_sheet_name(name, uid):
            # Clean prohibited characters in Excel sheet names: \ / ? * [ ] :
            cleaned = re.sub(r'[\\/*?:\[\]]', '_', name or '').strip()
            if not cleaned:
                cleaned = f"Student_{uid}"
            base = cleaned[:25]
            candidate = cleaned[:31]
            counter = 1
            while candidate.lower() in used_sheet_names:
                candidate = f"{base}_{counter}"[:31]
                counter += 1
            used_sheet_names.add(candidate.lower())
            return candidate

        bold_font = Font(bold=True)
        header_font = Font(bold=True, color="111827")
        header_fill = PatternFill(start_color="F3F4F6", end_color="F3F4F6", fill_type="solid")
        thin_border = Border(
            left=Side(style='thin', color='E5E7EB'),
            right=Side(style='thin', color='E5E7EB'),
            top=Side(style='thin', color='E5E7EB'),
            bottom=Side(style='thin', color='E5E7EB')
        )

        type_display_map = {
            CreditLedger.PURCHASE: 'Added (Purchase/Grant)',
            CreditLedger.OPENING: 'Added (Opening Grant)',
            CreditLedger.SESSION_CHARGE: 'Used (Session Charge)',
            CreditLedger.REFUND: 'Refund / Compensation',
            CreditLedger.ADMIN_ADJUSTMENT: 'Admin Adjustment',
        }

        tz = timezone.get_current_timezone()

        for s in students:
            sheet_title = make_safe_sheet_name(s.name, s.id)
            ws = wb.create_sheet(title=sheet_title)

            # Metadata header matching individual export exactly
            ws.append(['Student Name:', s.name or "—"])
            ws.append(['Email ID:', s.email or "—"])
            ws.append([])

            # Table column headers matching individual export exactly
            ws.append([
                'Transaction Date & Time',
                'Session Time',
                'Description',
                'Cancellation Reason',
                'Transaction Type',
                'Session By Name',
                'Credit Change (min)',
                'Balance After Transaction (min)',
            ])

            ws['A1'].font = bold_font
            ws['A2'].font = bold_font

            # Style table headers (row 4)
            for col_idx in range(1, 9):
                cell = ws.cell(row=4, column=col_idx)
                cell.font = header_font
                cell.fill = header_fill
                cell.border = thin_border
                cell.alignment = Alignment(
                    horizontal="center" if col_idx in (7, 8) else "left",
                    vertical="center"
                )

            # Running balance calculation for all student records
            student_entries = ledger_by_student.get(s.id, [])
            cum_bal = 0
            balance_map = {}
            for e in student_entries:
                cum_bal += e.amount
                balance_map[e.id] = cum_bal

            # Sort reverse-chronological (newest first, identical to individual export)
            display_entries = sorted(student_entries, key=lambda x: (x.created_at, x.id), reverse=True)

            if not display_entries:
                ws.append(["No credit ledger transactions found for this student.", "—", "—", "—", "—", "—", "—", "0"])
            else:
                for item in display_entries:
                    local_created = timezone.localtime(item.created_at, tz)
                    created_str = local_created.strftime('%d %b %Y, %I:%M %p')

                    # Session time formatting
                    session_time_str = "—"
                    if item.session and item.session.start_at:
                        s_start = timezone.localtime(item.session.start_at, tz)
                        if item.session.end_at:
                            s_end = timezone.localtime(item.session.end_at, tz)
                            session_time_str = f"{s_start.strftime('%d %b %Y')}, {s_start.strftime('%I:%M %p')} - {s_end.strftime('%I:%M %p')}"
                        else:
                            session_time_str = s_start.strftime('%d %b %Y, %I:%M %p')

                    # Cancellation reason
                    cancel_reason = "—"
                    if item.session and getattr(item.session, 'cancel_reason', None):
                        cancel_reason = item.session.cancel_reason
                    elif item.entry_type == CreditLedger.REFUND and item.reason:
                        if ": " in item.reason:
                            cancel_reason = item.reason.split(": ", 1)[1].strip()
                        else:
                            cancel_reason = item.reason

                    # Type display
                    t_label = type_display_map.get(item.entry_type, item.get_entry_type_display() or item.entry_type)

                    # Session By Name
                    if item.session and item.session.faculty:
                        session_by = item.session.faculty.name or item.session.faculty.email or "Faculty"
                    elif item.created_by:
                        session_by = item.created_by.name if item.created_by.name else (item.created_by.email if item.created_by.email else "Admin")
                    else:
                        session_by = "System"

                    # Change amount
                    change_str = f"+{item.amount}" if item.amount > 0 else str(item.amount)

                    # Running balance after transaction
                    bal_after = balance_map.get(item.id, 0)

                    ws.append([
                        created_str,
                        session_time_str,
                        format_credit_ledger_description(item, include_title=True) or "—",
                        cancel_reason,
                        t_label,
                        session_by,
                        change_str,
                        bal_after,
                    ])

            # Auto-set column dimensions
            column_widths = {
                'A': 24,
                'B': 30,
                'C': 35,
                'D': 25,
                'E': 26,
                'F': 24,
                'G': 20,
                'H': 26,
            }
            for col_letter, width in column_widths.items():
                ws.column_dimensions[col_letter].width = width

        if len(wb.sheetnames) == 0:
            ws = wb.create_sheet(title="Credit Ledgers")
            ws.append(["No students found for export."])

        response = HttpResponse(
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        )
        timestamp_str = timezone.now().strftime('%Y%m%d_%H%M%S')
        if target_student_ids:
            filename = f"credit_ledgers_selected_{len(students)}_students_{timestamp_str}.xlsx"
        else:
            filename = f"credit_ledgers_all_students_{timestamp_str}.xlsx"
        response['Content-Disposition'] = f'attachment; filename="{filename}"'

        wb.save(response)
        return response


class AdminStudentLedgerView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, student_id):
        if not is_admin_user(request.user) and not is_faculty_user(request.user):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only administrators and faculty can view credit ledgers."
            }, status=status.HTTP_403_FORBIDDEN)

        try:
            student = User.objects.get(id=student_id)
        except User.DoesNotExist:
            return Response({"detail": "Student not found."}, status=status.HTTP_404_NOT_FOUND)

        balance = get_balance(student)

        # Base ledger entries for student in chronological order for accurate running balance
        all_entries = list(CreditLedger.objects.filter(student=student).order_by('created_at', 'id'))

        stats_summary = get_student_credit_summary(
            student,
            period=PERIOD_CURRENT_CYCLE,
            preloaded_entries=all_entries,
        )

        # Calculate exact cumulative running balance map
        cum_bal = 0
        balance_map = {}
        for e in all_entries:
            cum_bal += e.amount
            balance_map[e.id] = cum_bal

        queryset = CreditLedger.objects.filter(student=student).select_related(
            'created_by',
            'session',
            'session__course_subject__course',
            'session__course_subject__subject',
            'session__faculty'
        ).order_by('-created_at', '-id')

        # Filter: search
        search = request.query_params.get('search', '').strip()
        if search:
            queryset = queryset.filter(
                Q(reason__icontains=search) |
                Q(session__course_subject__course__name__icontains=search) |
                Q(session__course_subject__subject__name__icontains=search) |
                Q(session__faculty__name__icontains=search) |
                Q(entry_type__icontains=search)
            )

        # Filter: type
        entry_type_filter = request.query_params.get('type', '').strip()
        if entry_type_filter and entry_type_filter.upper() != 'ALL':
            queryset = queryset.filter(entry_type=entry_type_filter)

        # Check export parameter (Admin only)
        export_format = request.query_params.get('export', '').strip().lower()
        if export_format in ('true', '1', 'csv', 'excel', 'json'):
            if not is_admin_user(request.user):
                return Response({
                    "error_code": "FORBIDDEN",
                    "detail": "Only administrators can export credit ledgers."
                }, status=status.HTTP_403_FORBIDDEN)

            export_all = request.query_params.get('all', '').strip().lower() in ('true', '1')
            if export_all:
                export_qs = CreditLedger.objects.filter(student=student).select_related(
                    'created_by',
                    'session',
                    'session__course_subject__course',
                    'session__course_subject__subject',
                    'session__faculty'
                ).order_by('-created_at', '-id')
            else:
                export_qs = queryset

            if export_format == 'json':
                for item in export_qs:
                    item.running_balance = balance_map.get(item.id, 0)
                serializer = CreditLedgerSerializer(export_qs, many=True)
                return Response({"results": serializer.data, "count": len(serializer.data)}, status=status.HTTP_200_OK)

            if export_format in ('excel', 'xlsx'):
                # Single student Excel export with student's sheet
                wb = Workbook()
                wb.remove(wb.active)
                safe_title = re.sub(r'[\\/*?:\[\]]', '_', student.name or f"Student_{student.id}").strip()[:31]
                ws = wb.create_sheet(title=safe_title or "Credit Ledger")

                ws.append(['Student Name:', student.name or "—"])
                ws.append(['Email ID:', student.email or "—"])
                ws.append([])

                ws.append([
                    'Transaction Date & Time',
                    'Session Time',
                    'Description',
                    'Cancellation Reason',
                    'Transaction Type',
                    'Session By Name',
                    'Credit Change (min)',
                    'Balance After Transaction (min)',
                ])

                bold_font = Font(bold=True)
                header_font = Font(bold=True, color="111827")
                header_fill = PatternFill(start_color="F3F4F6", end_color="F3F4F6", fill_type="solid")
                thin_border = Border(
                    left=Side(style='thin', color='E5E7EB'),
                    right=Side(style='thin', color='E5E7EB'),
                    top=Side(style='thin', color='E5E7EB'),
                    bottom=Side(style='thin', color='E5E7EB')
                )

                ws['A1'].font = bold_font
                ws['A2'].font = bold_font

                for col_idx in range(1, 9):
                    cell = ws.cell(row=4, column=col_idx)
                    cell.font = header_font
                    cell.fill = header_fill
                    cell.border = thin_border
                    cell.alignment = Alignment(
                        horizontal="center" if col_idx in (7, 8) else "left",
                        vertical="center"
                    )

                type_display_map = {
                    CreditLedger.PURCHASE: 'Added (Purchase/Grant)',
                    CreditLedger.OPENING: 'Added (Opening Grant)',
                    CreditLedger.SESSION_CHARGE: 'Used (Session Charge)',
                    CreditLedger.REFUND: 'Refund / Compensation',
                    CreditLedger.ADMIN_ADJUSTMENT: 'Admin Adjustment',
                }

                tz = timezone.get_current_timezone()

                for item in export_qs:
                    local_created = timezone.localtime(item.created_at, tz)
                    created_str = local_created.strftime('%d %b %Y, %I:%M %p')

                    session_time_str = "—"
                    if item.session and item.session.start_at:
                        s_start = timezone.localtime(item.session.start_at, tz)
                        if item.session.end_at:
                            s_end = timezone.localtime(item.session.end_at, tz)
                            session_time_str = f"{s_start.strftime('%d %b %Y')}, {s_start.strftime('%I:%M %p')} - {s_end.strftime('%I:%M %p')}"
                        else:
                            session_time_str = s_start.strftime('%d %b %Y, %I:%M %p')

                    cancel_reason = "—"
                    if item.session and getattr(item.session, 'cancel_reason', None):
                        cancel_reason = item.session.cancel_reason
                    elif item.entry_type == CreditLedger.REFUND and item.reason:
                        if ": " in item.reason:
                            cancel_reason = item.reason.split(": ", 1)[1].strip()
                        else:
                            cancel_reason = item.reason

                    t_label = type_display_map.get(item.entry_type, item.get_entry_type_display() or item.entry_type)

                    if item.session and item.session.faculty:
                        session_by = item.session.faculty.name or item.session.faculty.email or "Faculty"
                    elif item.created_by:
                        session_by = item.created_by.name if item.created_by.name else (item.created_by.email if item.created_by.email else "Admin")
                    else:
                        session_by = "System"

                    change_str = f"+{item.amount}" if item.amount > 0 else str(item.amount)
                    bal_after = balance_map.get(item.id, 0)

                    ws.append([
                        created_str,
                        session_time_str,
                        format_credit_ledger_description(item, include_title=True) or "—",
                        cancel_reason,
                        t_label,
                        session_by,
                        change_str,
                        bal_after,
                    ])

                column_widths = {
                    'A': 24, 'B': 30, 'C': 35, 'D': 25, 'E': 26, 'F': 24, 'G': 20, 'H': 26
                }
                for col_letter, width in column_widths.items():
                    ws.column_dimensions[col_letter].width = width

                response = HttpResponse(
                    content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                )
                safe_student_name = re.sub(r'[^a-zA-Z0-9_-]', '_', student.name or f"student_{student.id}")
                timestamp_str = timezone.now().strftime('%Y%m%d_%H%M%S')
                response['Content-Disposition'] = f'attachment; filename="credit_ledger_{safe_student_name}_{timestamp_str}.xlsx"'
                wb.save(response)
                return response

            # CSV Export
            response = HttpResponse(content_type='text/csv; charset=utf-8')
            response.write('\ufeff'.encode('utf8'))  # UTF-8 BOM for Microsoft Excel compatibility
            safe_student_name = re.sub(r'[^a-zA-Z0-9_-]', '_', student.name or f"student_{student.id}")
            timestamp_str = timezone.now().strftime('%Y%m%d_%H%M%S')
            response['Content-Disposition'] = f'attachment; filename="credit_ledger_{safe_student_name}_{timestamp_str}.csv"'

            writer = csv.writer(response)
            # Display Student Name and Email ID once at the top
            writer.writerow(['Student Name:', student.name or "—"])
            writer.writerow(['Email ID:', student.email or "—"])
            writer.writerow([])

            # Ledger history table header (Session By Name shifted immediately after Transaction Type)
            writer.writerow([
                'Transaction Date & Time',
                'Session Time',
                'Description',
                'Cancellation Reason',
                'Transaction Type',
                'Session By Name',
                'Credit Change (min)',
                'Balance After Transaction (min)',
            ])

            type_display_map = {
                CreditLedger.PURCHASE: 'Added (Purchase/Grant)',
                CreditLedger.OPENING: 'Added (Opening Grant)',
                CreditLedger.SESSION_CHARGE: 'Used (Session Charge)',
                CreditLedger.REFUND: 'Refund / Compensation',
                CreditLedger.ADMIN_ADJUSTMENT: 'Admin Adjustment',
            }

            tz = timezone.get_current_timezone()

            for item in export_qs:
                local_created = timezone.localtime(item.created_at, tz)
                created_str = local_created.strftime('%d %b %Y, %I:%M %p')

                # Session time formatting
                session_time_str = "—"
                if item.session and item.session.start_at:
                    s_start = timezone.localtime(item.session.start_at, tz)
                    if item.session.end_at:
                        s_end = timezone.localtime(item.session.end_at, tz)
                        session_time_str = f"{s_start.strftime('%d %b %Y')}, {s_start.strftime('%I:%M %p')} - {s_end.strftime('%I:%M %p')}"
                    else:
                        session_time_str = s_start.strftime('%d %b %Y, %I:%M %p')

                # Cancellation reason
                cancel_reason = "—"
                if item.session and getattr(item.session, 'cancel_reason', None):
                    cancel_reason = item.session.cancel_reason
                elif item.entry_type == CreditLedger.REFUND and item.reason:
                    if ": " in item.reason:
                        cancel_reason = item.reason.split(": ", 1)[1].strip()
                    else:
                        cancel_reason = item.reason

                # Type display
                t_label = type_display_map.get(item.entry_type, item.get_entry_type_display() or item.entry_type)

                # Change amount
                change_str = f"+{item.amount}" if item.amount > 0 else str(item.amount)

                # Balance
                bal_after = balance_map.get(item.id, 0)

                # Session By Name (Session Faculty name for sessions; Creator for adjustments/grants)
                if item.session and item.session.faculty:
                    session_by = item.session.faculty.name or item.session.faculty.email or "Faculty"
                elif item.created_by:
                    session_by = item.created_by.name if item.created_by.name else (item.created_by.email if item.created_by.email else "Admin")
                else:
                    session_by = "System"

                writer.writerow([
                    created_str,
                    session_time_str,
                    format_credit_ledger_description(item, include_title=True) or "—",
                    cancel_reason,
                    t_label,
                    session_by,
                    change_str,
                    bal_after,
                ])

            return response

        paginator = CustomPageNumberPagination()
        page = paginator.paginate_queryset(queryset, request)

        # Attach computed running_balance to each item on current page
        for item in page:
            item.running_balance = balance_map.get(item.id, 0)

        serializer = CreditLedgerSerializer(page, many=True)
        paginated_res = paginator.get_paginated_response(serializer.data)

        # Student metadata and courses
        try:
            enrollments = CourseEnrollment.objects.filter(student=student).select_related('course')
            enrolled_courses = [e.course.name for e in enrollments if e.course]
            types = set()
            for e in enrollments:
                if getattr(e, 'is_one_to_one', False):
                    types.add('1 on 1')
                if getattr(e, 'is_group', False):
                    types.add('Group')
            session_type = ' & '.join(sorted(types)) + ' Session' if types else '1 on 1 Session'
        except Exception:
            enrolled_courses = []
            session_type = '1 on 1 Session'

        grade = getattr(student, 'grade', '') or ''
        joined_at = ''
        if getattr(student, 'created_at', None):
            joined_at = student.created_at.strftime('%d %b %Y')
        elif getattr(student, 'date_joined', None):
            joined_at = student.date_joined.strftime('%d %b %Y')

        paginated_res.data['balance'] = balance
        paginated_res.data['stats'] = stats_summary
        paginated_res.data['summary'] = stats_summary
        paginated_res.data['student'] = {
            'id': student.id,
            'student_id': f"STU-{student.id:04d}",
            'name': student.name,
            'email': student.email,
            'phone_number': student.phone_number or '',
            'joined_at': joined_at,
            'grade': grade,
            'courses': enrolled_courses,
            'session_type': session_type,
            'balance': balance,
            'is_active': getattr(student, 'is_active', True),
        }
        return paginated_res


class StudentCreditSummaryView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, student_id):
        try:
            student = User.objects.get(id=student_id)
        except User.DoesNotExist:
            return Response({"detail": "Student not found."}, status=status.HTTP_404_NOT_FOUND)

        if not _can_view_student_credits(request.user, student):
            return Response(
                {"error_code": "FORBIDDEN", "detail": "You do not have permission to view this credit summary."},
                status=status.HTTP_403_FORBIDDEN,
            )

        period = (request.query_params.get('period') or PERIOD_CURRENT_CYCLE).strip().upper()
        if period not in VALID_PERIODS:
            return Response(
                {"error_code": "INVALID_PERIOD", "detail": f"Invalid period '{period}'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        summary = get_student_credit_summary(student, period=period)
        summary['student_id'] = student.id
        summary['student_name'] = student.name or student.email
        return Response(summary, status=status.HTTP_200_OK)


class StudentCreditCyclesView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, student_id):
        try:
            student = User.objects.get(id=student_id)
        except User.DoesNotExist:
            return Response({"detail": "Student not found."}, status=status.HTTP_404_NOT_FOUND)

        if not _can_view_student_credits(request.user, student):
            return Response(
                {"error_code": "FORBIDDEN", "detail": "You do not have permission to view these credit cycles."},
                status=status.HTTP_403_FORBIDDEN,
            )

        cycles = get_previous_credit_cycles(student)
        paginator = CustomPageNumberPagination()
        page = paginator.paginate_queryset(cycles, request)
        return paginator.get_paginated_response(page)


class MyCreditSummaryView(APIView):
    permission_classes = [IsAuthenticated]

    def _resolve_target_student(self, request):
        if is_parent_user(request.user):
            children = _get_parent_children(request.user)
            if not children:
                return None, None
            requested_sid = request.query_params.get('student_id')
            if requested_sid is not None and str(requested_sid).strip() != '':
                try:
                    sid_int = int(requested_sid)
                except (ValueError, TypeError):
                    return None, Response({"detail": "Invalid student_id."}, status=status.HTTP_400_BAD_REQUEST)
                target = next((c for c in children if c.id == sid_int), None)
                if not target:
                    return None, Response(
                        {"error_code": "FORBIDDEN", "detail": "You do not have access to this student's credits."},
                        status=status.HTTP_403_FORBIDDEN,
                    )
                return target, None
            return children[0], None

        if not (is_one_to_one_student(request.user) or CreditLedger.objects.filter(student=request.user).exists()):
            return None, Response(
                {"error_code": NOT_ONE_TO_ONE, "detail": "Credits apply to 1 on 1 students only."},
                status=status.HTTP_403_FORBIDDEN,
            )
        return request.user, None

    def get(self, request):
        target, err_res = self._resolve_target_student(request)
        if err_res is not None:
            return err_res

        period = (request.query_params.get('period') or PERIOD_CURRENT_CYCLE).strip().upper()
        if period not in VALID_PERIODS:
            return Response(
                {"error_code": "INVALID_PERIOD", "detail": f"Invalid period '{period}'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if target is None:
            return Response({
                'opening': 0,
                'added': 0,
                'adjustments': 0,
                'used': 0,
                'refunded': 0,
                'total': 0,
                'net_used': 0,
                'consumed': 0,
                'remaining': 0,
                'used_pct': 0.0,
                'remaining_pct': 0.0,
                'period': period,
                'effective_period': period,
                'period_label': 'All time',
                'start_date': None,
                'previous_cycles_count': 0,
                'total_allocated': 0,
                'total_consumed': 0,
                'remaining_balance': 0,
                'utilization_rate': 0.0,
            }, status=status.HTTP_200_OK)

        summary = get_student_credit_summary(target, period=period)
        summary['student_id'] = target.id
        summary['student_name'] = target.name or target.email
        return Response(summary, status=status.HTTP_200_OK)


class MyCreditCyclesView(MyCreditSummaryView):
    def get(self, request):
        target, err_res = self._resolve_target_student(request)
        if err_res is not None:
            return err_res

        cycles = get_previous_credit_cycles(target) if target else []
        paginator = CustomPageNumberPagination()
        page = paginator.paginate_queryset(cycles, request)
        return paginator.get_paginated_response(page)


class AdminAdjustCreditsView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        if not is_admin_user(request.user):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only administrators can adjust credits."
            }, status=status.HTTP_403_FORBIDDEN)

        serializer = AdjustCreditsSerializer(data=request.data)
        if not serializer.is_valid():
            return Response({
                "error_code": "VALIDATION_ERROR",
                "detail": serializer.errors
            }, status=status.HTTP_400_BAD_REQUEST)

        data = serializer.validated_data
        try:
            student = User.objects.get(id=data['student_id'])
        except User.DoesNotExist:
            return Response({"detail": "Student not found."}, status=status.HTTP_404_NOT_FOUND)

        try:
            new_balance = adjust(
                admin=request.user,
                student=student,
                amount=data.get('amount'),
                set_balance_to=data.get('set_balance_to'),
                reason=data['reason'],
                entry_type=data.get('entry_type')
            )
            return Response({
                "student_id": student.id,
                "balance": new_balance,
                "message": "Credits adjusted successfully."
            }, status=status.HTTP_200_OK)
        except Exception as e:
            return service_error_response(e)


class StudentBookableOptionsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if is_admin_user(request.user):
            course_subjects = CourseSubjects.objects.all().select_related('course', 'subject')
        elif is_faculty_user(request.user):
            mapped_cs_ids = FacultyCourseSubject.objects.filter(
                faculty=request.user,
                faculty__is_active=True
            ).values_list('course_subject_id', flat=True)
            course_subjects = CourseSubjects.objects.filter(
                id__in=mapped_cs_ids
            ).select_related('course', 'subject')
        elif is_one_to_one_student(request.user):
            enrolled_courses = CourseEnrollment.objects.filter(
                student=request.user,
                is_one_to_one=True
            ).select_related('course')
            course_ids = [e.course_id for e in enrolled_courses]
            course_subjects = CourseSubjects.objects.filter(
                course_id__in=course_ids
            ).select_related('course', 'subject')
        else:
            return Response({
                "error_code": NOT_ONE_TO_ONE,
                "detail": "Only 1 on 1 students, faculty, or administrators can access booking options."
            }, status=status.HTTP_403_FORBIDDEN)


        # Active faculty mappings
        mappings = FacultyCourseSubject.objects.filter(
            course_subject__in=course_subjects,
            faculty__is_active=True
        ).select_related('faculty')
        if is_faculty_user(request.user):
            mappings = mappings.filter(faculty=request.user)

        # Group faculty by course_subject_id
        faculty_map = {}
        for m in mappings:
            faculty_map.setdefault(m.course_subject_id, []).append({
                'id': m.faculty.id,
                'name': m.faculty.name or m.faculty.email,
                'email': m.faculty.email,
            })

        # Assemble course -> subjects tree
        tree = {}
        for cs in course_subjects:
            c_id = cs.course_id
            if c_id not in tree:
                tree[c_id] = {
                    'course_id': c_id,
                    'course_name': cs.course.name,
                    'subjects': []
                }
            tree[c_id]['subjects'].append({
                'course_subject_id': cs.id,
                'subject_id': cs.subject_id,
                'subject_name': cs.subject.name,
                'faculties': faculty_map.get(cs.id, [])
            })

        return Response(list(tree.values()), status=status.HTTP_200_OK)


class SessionListCreateView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user

        # Auto-complete expired offline sessions before listing
        try:
            from tutoring.services import auto_complete_expired_offline_sessions
            auto_complete_expired_offline_sessions()
        except Exception as auto_err:
            logger.debug(f"Error auto-completing expired offline sessions: {auto_err}")

        queryset = Session.objects.select_related(
            'course_subject__course',
            'course_subject__subject',
            'topic',
            'subtopic',
            'faculty',
            'created_by',
            'cancelled_by'
        ).prefetch_related('participants__student', 'credit_entries')

        children_ids = []
        if is_admin_user(user):
            # Admin sees all
            pass
        elif is_faculty_user(user):
            queryset = queryset.filter(faculty=user)
        elif is_student_user(user):
            queryset = queryset.filter(participants__student=user)
        elif is_parent_user(user):
            children_ids = list(StudentMetadata.objects.filter(
                Q(father=user) | Q(mother=user)
            ).values_list('student_id', flat=True))
            queryset = queryset.filter(participants__student_id__in=children_ids)
        else:
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "You do not have permission to view tutoring sessions."
            }, status=status.HTTP_403_FORBIDDEN)

        # Filters
        status_param = request.query_params.get('status')
        if status_param:
            st = status_param.upper()
            if st == 'MISSED':
                queryset = queryset.filter(status=Session.SCHEDULED, end_at__lt=timezone.now())
            elif st == 'SCHEDULED':
                queryset = queryset.filter(status=Session.SCHEDULED, end_at__gte=timezone.now())
            else:
                queryset = queryset.filter(status=st)

        type_param = request.query_params.get('session_type') or request.query_params.get('type')
        if type_param:
            t = type_param.upper()
            if t in ['1:1', '1 ON 1', '1_ON_1', 'ONE_TO_ONE', 'ONE-TO-ONE']:
                queryset = queryset.filter(session_type=Session.ONE_TO_ONE)
            elif t in ['GROUP', 'GRP']:
                queryset = queryset.filter(session_type=Session.GROUP)
            else:
                queryset = queryset.filter(session_type=t)

        mode_param = request.query_params.get('mode')
        if mode_param:
            queryset = queryset.filter(mode=mode_param.upper())

        course_param = request.query_params.get('course_id')
        if course_param:
            try:
                queryset = queryset.filter(course_subject__course_id=int(course_param))
            except (ValueError, TypeError):
                pass

        course_subject_param = request.query_params.get('course_subject_id') or request.query_params.get('course_subject')
        if course_subject_param:
            try:
                queryset = queryset.filter(course_subject_id=int(course_subject_param))
            except (ValueError, TypeError):
                pass

        topic_param = request.query_params.get('topic_id')
        if topic_param:
            try:
                queryset = queryset.filter(topic_id=int(topic_param))
            except (ValueError, TypeError):
                pass

        subtopic_param = request.query_params.get('subtopic_id')
        if subtopic_param:
            try:
                queryset = queryset.filter(subtopic_id=int(subtopic_param))
            except (ValueError, TypeError):
                pass

        faculty_param = request.query_params.get('faculty')
        if faculty_param and (is_admin_user(user) or is_student_user(user) or is_parent_user(user)):
            try:
                queryset = queryset.filter(faculty_id=int(faculty_param))
            except (ValueError, TypeError):
                pass

        student_param = request.query_params.get('student')
        if student_param and (is_admin_user(user) or is_faculty_user(user)):
            try:
                queryset = queryset.filter(participants__student_id=int(student_param)).distinct()
            except (ValueError, TypeError):
                pass

        start_date = request.query_params.get('start_date')
        if start_date:
            queryset = queryset.filter(start_at__date__gte=start_date)

        end_date = request.query_params.get('end_date')
        if end_date:
            queryset = queryset.filter(start_at__date__lte=end_date)

        search_param = request.query_params.get('search')
        if search_param:
            search_clean = search_param.strip()
            queryset = queryset.filter(
                Q(title__icontains=search_clean) |
                Q(topic__name__icontains=search_clean) |
                Q(subtopic__name__icontains=search_clean) |
                Q(course_subject__course__name__icontains=search_clean) |
                Q(course_subject__subject__name__icontains=search_clean) |
                Q(faculty__name__icontains=search_clean) |
                Q(faculty__email__icontains=search_clean) |
                Q(participants__student__name__icontains=search_clean) |
                Q(participants__student__email__icontains=search_clean)
            )

        tab = request.query_params.get('tab')
        now = timezone.now()
        if tab == 'upcoming':
            queryset = queryset.filter(status=Session.SCHEDULED, start_at__gte=now)
            if is_student_user(user):
                queryset = queryset.filter(participants__student=user, participants__status=SessionParticipant.BOOKED)
            elif is_parent_user(user):
                queryset = queryset.filter(participants__student_id__in=children_ids, participants__status=SessionParticipant.BOOKED)
            elif student_param and is_admin_user(user):
                queryset = queryset.filter(participants__student_id=student_param, participants__status=SessionParticipant.BOOKED)
            queryset = queryset.order_by('start_at')
        elif tab == 'past':
            queryset = queryset.filter(
                Q(status=Session.COMPLETED) | (Q(status=Session.SCHEDULED) & Q(start_at__lt=now))
            )
            if is_student_user(user):
                queryset = queryset.filter(participants__student=user, participants__status=SessionParticipant.BOOKED)
            elif is_parent_user(user):
                queryset = queryset.filter(participants__student_id__in=children_ids, participants__status=SessionParticipant.BOOKED)
            elif student_param and is_admin_user(user):
                queryset = queryset.filter(participants__student_id=student_param, participants__status=SessionParticipant.BOOKED)
            queryset = queryset.order_by('-start_at')
        elif tab == 'cancelled':
            if is_student_user(user):
                queryset = queryset.filter(
                    Q(status=Session.CANCELLED, participants__student=user) |
                    Q(participants__student=user, participants__status=SessionParticipant.CANCELLED)
                )
            elif is_parent_user(user):
                queryset = queryset.filter(
                    Q(status=Session.CANCELLED, participants__student_id__in=children_ids) |
                    Q(participants__student_id__in=children_ids, participants__status=SessionParticipant.CANCELLED)
                )
            elif student_param and is_admin_user(user):
                queryset = queryset.filter(
                    Q(status=Session.CANCELLED, participants__student_id=student_param) |
                    Q(participants__student_id=student_param, participants__status=SessionParticipant.CANCELLED)
                )
            else:
                queryset = queryset.filter(status=Session.CANCELLED)
            queryset = queryset.order_by('-cancelled_at', '-updated_at')
        else:
            if is_student_user(user):
                if status_param == 'CANCELLED':
                    queryset = queryset.filter(
                        Q(status=Session.CANCELLED, participants__student=user) |
                        Q(participants__student=user, participants__status=SessionParticipant.CANCELLED)
                    )
                elif status_param:
                    queryset = queryset.filter(participants__student=user, participants__status=SessionParticipant.BOOKED)
                else:
                    queryset = queryset.filter(
                        Q(participants__student=user, participants__status=SessionParticipant.BOOKED) |
                        Q(participants__student=user, status=Session.CANCELLED)
                    )
            elif is_parent_user(user):
                if status_param == 'CANCELLED':
                    queryset = queryset.filter(
                        Q(status=Session.CANCELLED, participants__student_id__in=children_ids) |
                        Q(participants__student_id__in=children_ids, participants__status=SessionParticipant.CANCELLED)
                    )
                elif status_param:
                    queryset = queryset.filter(participants__student_id__in=children_ids, participants__status=SessionParticipant.BOOKED)
                else:
                    queryset = queryset.filter(
                        Q(participants__student_id__in=children_ids, participants__status=SessionParticipant.BOOKED) |
                        Q(participants__student_id__in=children_ids, status=Session.CANCELLED)
                    )
            elif student_param and is_admin_user(user):
                if status_param == 'CANCELLED':
                    queryset = queryset.filter(
                        Q(status=Session.CANCELLED, participants__student_id=student_param) |
                        Q(participants__student_id=student_param, participants__status=SessionParticipant.CANCELLED)
                    )
                elif status_param:
                    queryset = queryset.filter(participants__student_id=student_param, participants__status=SessionParticipant.BOOKED)
                else:
                    queryset = queryset.filter(
                        Q(participants__student_id=student_param, participants__status=SessionParticipant.BOOKED) |
                        Q(participants__student_id=student_param, status=Session.CANCELLED)
                    )
            local_tz = timezone.get_current_timezone()
            local_now = timezone.localtime(now, local_tz)
            today_start = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
            tomorrow_start = today_start + timedelta(days=1)
            queryset = queryset.annotate(
                _sort_bucket=Case(
                    When(start_at__gte=today_start, start_at__lt=tomorrow_start, then=Value(0)),
                    When(start_at__gte=tomorrow_start, then=Value(1)),
                    default=Value(2),
                    output_field=IntegerField(),
                ),
                _asc_start=Case(
                    When(start_at__gte=today_start, then=F('start_at')),
                    default=None,
                ),
            ).order_by('_sort_bucket', '_asc_start', '-start_at', '-id')

        queryset = queryset.distinct()

        # Global counts across all filtered sessions for sub-tab badges (All / Single / Recurring)
        count_qs = queryset.order_by()
        all_count = count_qs.values('id').distinct().count()
        single_count = count_qs.filter(series_link__isnull=True).values('id').distinct().count()
        recurring_group_count = (
            count_qs.filter(series_link__isnull=False)
            .values('series_link__series_id')
            .distinct()
            .count()
        )
        tab_counts = {
            'all': all_count,
            'single': single_count,
            'recurring': recurring_group_count,
        }

        series_view = (request.query_params.get('series_view') or 'ALL').strip().upper()
        paginator = CustomPageNumberPagination()

        if series_view == 'SINGLE':
            single_qs = queryset.filter(series_link__isnull=True)
            page = paginator.paginate_queryset(single_qs, request)
            serializer = SessionSerializer(page, many=True, context={'request': request})
            resp = paginator.get_paginated_response(serializer.data)
            resp.data['tab_counts'] = tab_counts
            return resp

        if series_view == 'RECURRING':
            rec_qs = queryset.filter(series_link__isnull=False)
            seen_series_ids = []
            seen_set = set()
            for s in (
                rec_qs.select_related(None)
                .prefetch_related(None)
                .select_related('series_link')
            ):
                link = getattr(s, 'series_link', None)
                sid = link.series_id if link else None
                if sid and sid not in seen_set:
                    seen_set.add(sid)
                    seen_series_ids.append(sid)

            page_series_ids = paginator.paginate_queryset(seen_series_ids, request)
            page_sessions = list(rec_qs.filter(series_link__series_id__in=page_series_ids)) if page_series_ids else []
            serializer = SessionSerializer(page_sessions, many=True, context={'request': request})
            resp = paginator.get_paginated_response(serializer.data)
            resp.data['tab_counts'] = tab_counts
            return resp

        page = paginator.paginate_queryset(queryset, request)
        serializer = SessionSerializer(page, many=True, context={'request': request})
        resp = paginator.get_paginated_response(serializer.data)
        resp.data['tab_counts'] = tab_counts
        return resp

    def post(self, request):
        user = request.user
        is_admin = is_admin_user(user)
        is_faculty = is_faculty_user(user)
        is_1to1_student = is_one_to_one_student(user)

        if not is_admin and not is_faculty and not is_1to1_student:
            return Response({
                "error_code": NOT_ONE_TO_ONE,
                "detail": "Only students with 1 on 1 privileges, faculty, or administrators can schedule 1 on 1 sessions."
            }, status=status.HTTP_403_FORBIDDEN)

        if is_faculty:
            if request.data.get('override_availability'):
                return Response({
                    "error_code": "ADMIN_ONLY_OPTION",
                    "detail": "Overriding availability is not allowed.",
                    "error": "Overriding availability is not allowed."
                }, status=status.HTTP_403_FORBIDDEN)
            supplied_faculty_id = request.data.get('faculty_id')
            if supplied_faculty_id is not None and str(supplied_faculty_id) != str(user.id):
                return Response({
                    "error_code": "FACULTY_MISMATCH",
                    "detail": "Faculty cannot schedule sessions for another faculty.",
                    "error": "Faculty cannot schedule sessions for another faculty."
                }, status=status.HTTP_403_FORBIDDEN)

        serializer = BookSessionSerializer(data=request.data)
        if not serializer.is_valid():
            return Response({
                "error_code": "VALIDATION_ERROR",
                "detail": serializer.errors
            }, status=status.HTTP_400_BAD_REQUEST)

        data = serializer.validated_data

        if is_admin or is_faculty:
            target_student_id = data.get('student_id')
            if not target_student_id:
                return Response({
                    "error_code": "VALIDATION_ERROR",
                    "detail": {"student_id": ["Student field is mandatory for 1 on 1 session scheduling."]}
                }, status=status.HTTP_400_BAD_REQUEST)
            try:
                target_student = User.objects.get(id=target_student_id)
            except User.DoesNotExist:
                return Response({"detail": "Student not found."}, status=status.HTTP_404_NOT_FOUND)
        else:
            target_student = user

        faculty_id = user.id if is_faculty else data['faculty_id']
        duration_minutes = data.get('duration_minutes', 60)
        try:
            session = book_one_to_one(
                student=target_student,
                course_subject_id=data['course_subject_id'],
                faculty_id=faculty_id,
                start_at=data['start_at'],
                mode=data['mode'],
                location=data.get('location', ''),
                duration_minutes=duration_minutes,
                booked_by=user,
                title=data.get('title', ''),
                topic_id=data.get('topic_id'),
                subtopic_id=data.get('subtopic_id'),
            )
            out_serializer = SessionSerializer(session, context={'request': request})
            return Response(out_serializer.data, status=status.HTTP_201_CREATED)
        except Exception as e:
            return service_error_response(e)


class StudentSessionRemindersView(APIView):
    """
    Returns upcoming scheduled sessions for the authenticated student
    that fall strictly within the reminder window:
    - Starting between 1 hour and 24 hours (1 day) from now.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if not is_student_user(user):
            return Response([], status=status.HTTP_200_OK)

        now = timezone.now()
        # 1 day before (24 hours) until 1 hour before start_at
        min_start = now + timedelta(hours=1)
        max_start = now + timedelta(hours=24)

        queryset = Session.objects.filter(
            participants__student=user,
            participants__status=SessionParticipant.BOOKED,
            status=Session.SCHEDULED,
            start_at__gte=min_start,
            start_at__lte=max_start
        ).select_related(
            'course_subject__course',
            'course_subject__subject',
            'faculty',
            'created_by'
        ).prefetch_related(
            'participants__student'
        ).order_by('start_at')

        serializer = SessionSerializer(queryset, many=True, context={'request': request})
        return Response(serializer.data, status=status.HTTP_200_OK)


class SessionDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get_object(self, session_id, user):
        try:
            session = Session.objects.select_related(
                'course_subject__course',
                'course_subject__subject',
                'faculty',
                'created_by',
                'cancelled_by'
            ).prefetch_related('participants__student', 'credit_entries').get(id=session_id)
        except Session.DoesNotExist:
            return None

        # Check visibility
        if is_admin_user(user):
            return session
        if is_faculty_user(user) and session.faculty_id == user.id:
            return session
        if is_student_user(user) and any(p.student_id == user.id for p in session.participants.all()):
            return session
        if is_parent_user(user):
            children_ids = set(StudentMetadata.objects.filter(
                Q(father=user) | Q(mother=user)
            ).values_list('student_id', flat=True))
            if any(p.student_id in children_ids for p in session.participants.all()):
                return session

        return None

    def get(self, request, session_id):
        session = self.get_object(session_id, request.user)
        if not session:
            return Response({"detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        now = timezone.now()
        # 1. Offline Session Auto-Completion when scheduled end time is reached
        if session.mode == Session.OFFLINE and session.status == Session.SCHEDULED and now >= session.end_at:
            try:
                from tutoring.services import mark_session_completed
                mark_session_completed(session)
                session.refresh_from_db()
            except Exception as off_err:
                logger.error(f"Error auto-completing offline session #{session.id}: {off_err}")

        # 2. Online Session Auto-Completion: Check Zoom confirmation
        elif session.mode == Session.ONLINE and session.status in [Session.SCHEDULED, Session.LIVE] and now >= session.start_at:
            try:
                from tutoring.zoom_service import check_and_complete_online_session_from_zoom
                completed, updated_session, _ = check_and_complete_online_session_from_zoom(session)
                if completed and updated_session:
                    session = updated_session
            except Exception as z_err:
                logger.debug(f"Error checking Zoom meeting end for session #{session.id}: {z_err}")

        serializer = SessionSerializer(session, context={'request': request, 'include_credit_breakdown': True})
        return Response(serializer.data, status=status.HTTP_200_OK)


class SessionCancelView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, session_id):
        try:
            session = Session.objects.get(id=session_id)
        except Session.DoesNotExist:
            return Response({"detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        if not is_admin_user(request.user) and not is_faculty_user(request.user):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Session cancellation is only permitted for Faculty and Administrators."
            }, status=status.HTTP_403_FORBIDDEN)

        if is_faculty_user(request.user) and session.faculty_id != request.user.id:
            return Response({"detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        serializer = CancelSessionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        reason = serializer.validated_data.get('reason', '').strip()

        # Requirement 7: Cancellation reason is mandatory for student 1:1 cancellations
        is_student = is_student_user(request.user) or (
            not is_admin_user(request.user) and not is_faculty_user(request.user)
        )
        if is_student and session.session_type == Session.ONE_TO_ONE:
            if not reason:
                return Response({
                    "error_code": "CANCELLATION_REASON_REQUIRED",
                    "detail": "A cancellation reason is mandatory when cancelling a 1 on 1 session.",
                    "reason": ["A cancellation reason is required."]
                }, status=status.HTTP_400_BAD_REQUEST)

        scope = (request.data.get('scope') or 'THIS').upper()
        try:
            if scope == 'THIS_AND_FUTURE':
                from .series_service import cancel_series_scope
                res = cancel_series_scope(actor=request.user, session=session, scope=scope, reason=reason)
                cancelled_session = res['session']
                return Response({
                    "session_id": cancelled_session.id,
                    "status": cancelled_session.status,
                    "affected_count": res['affected_count'],
                    "series_cancelled": res['series_cancelled'],
                    "message": f"Cancelled {res['affected_count']} session(s) in the series."
                }, status=status.HTTP_200_OK)

            cancelled_session, refund_applied = cancel_session(
                actor=request.user,
                session=session,
                reason=reason
            )
            return Response({
                "session_id": cancelled_session.id,
                "status": cancelled_session.status,
                "refund_applied": refund_applied,
                "message": "Session cancelled successfully." + (" Full refund applied." if refund_applied else " No refund applied.")
            }, status=status.HTTP_200_OK)
        except Exception as e:
            return service_error_response(e)


class SessionCompleteView(APIView):
    """
    POST /api/tutoring/sessions/{id}/complete/
    Marks a session as COMPLETED (admin or assigned faculty only).
    Used for offline sessions and manual completion fallback.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request, session_id):
        user = request.user
        try:
            session = Session.objects.get(id=session_id)
        except Session.DoesNotExist:
            return Response({"detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        is_admin = is_admin_user(user)
        is_session_faculty = is_faculty_user(user) and session.faculty_id == user.id

        if not (is_admin or is_session_faculty):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only an administrator or the assigned faculty can mark this session as completed."
            }, status=status.HTTP_403_FORBIDDEN)

        try:
            completed_session = mark_session_completed(session, actor=user, allow_early=True)
            return Response({
                "session_id": completed_session.id,
                "status": completed_session.status,
                "message": "Session marked as completed successfully."
            }, status=status.HTTP_200_OK)
        except Exception as e:
            return service_error_response(e)


class GroupSessionCreateView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        is_admin = is_admin_user(request.user)
        is_faculty = is_faculty_user(request.user)

        if not is_admin and not is_faculty:
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only administrators and faculty can create group sessions."
            }, status=status.HTTP_403_FORBIDDEN)

        if is_faculty:
            if request.data.get('override_availability'):
                return Response({
                    "error_code": "ADMIN_ONLY_OPTION",
                    "detail": "Overriding availability is not allowed.",
                    "error": "Overriding availability is not allowed."
                }, status=status.HTTP_403_FORBIDDEN)
            supplied_faculty_id = request.data.get('faculty_id')
            if supplied_faculty_id is not None and str(supplied_faculty_id) != str(request.user.id):
                return Response({
                    "error_code": "FACULTY_MISMATCH",
                    "detail": "Faculty cannot create group sessions for another faculty.",
                    "error": "Faculty cannot create group sessions for another faculty."
                }, status=status.HTTP_403_FORBIDDEN)

        serializer = CreateGroupSessionSerializer(data=request.data)
        if not serializer.is_valid():
            return Response({
                "error_code": "VALIDATION_ERROR",
                "detail": serializer.errors
            }, status=status.HTTP_400_BAD_REQUEST)

        data = serializer.validated_data
        faculty_id = request.user.id if is_faculty else data['faculty_id']

        try:
            session = create_group_session(
                admin=request.user,
                course_subject_id=data['course_subject_id'],
                faculty_id=faculty_id,
                start_at=data['start_at'],
                duration_minutes=data['duration_minutes'],
                mode=data['mode'],
                location=data.get('location', ''),
                student_ids=data.get('student_ids', []),
                one_to_one_student_ids=data.get('one_to_one_student_ids', []),
                group_student_ids=data.get('group_student_ids', []),
                override_availability=bool(request.data.get('override_availability', False) or request.data.get('override_student_availability', False)),
                creator=request.user,
                title=data.get('title', ''),
                topic_id=data.get('topic_id'),
                subtopic_id=data.get('subtopic_id'),
            )
            out = SessionSerializer(session, context={'request': request})
            return Response(out.data, status=status.HTTP_201_CREATED)
        except Exception as e:
            return service_error_response(e)


class AvailableGroupSessionsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if is_parent_user(request.user):
            children_ids = list(
                StudentMetadata.objects.filter(
                    Q(father=request.user) | Q(mother=request.user)
                ).values_list('student_id', flat=True)
            )
            children_users = User.objects.filter(id__in=children_ids)
            balance = sum(get_balance(c) for c in children_users)
            queryset = CreditLedger.objects.filter(student_id__in=children_ids).select_related('created_by')
            paginator = CustomPageNumberPagination()
            page = paginator.paginate_queryset(queryset, request)
            serializer = CreditLedgerSerializer(page, many=True)
            paginated_res = paginator.get_paginated_response(serializer.data)
            paginated_res.data['balance'] = balance
            return paginated_res

        if not is_one_to_one_student(request.user):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only 1 on 1 students can view available group sessions."
            }, status=status.HTTP_403_FORBIDDEN)

        course_subject_id = request.query_params.get('course_subject_id')
        faculty_id = request.query_params.get('faculty_id')
        course_id = request.query_params.get('course_id')
        start_at_param = request.query_params.get('start_at')
        from_date = request.query_params.get('from')
        to_date = request.query_params.get('to')

        # Enrolled courses for this student
        enrolled_course_ids = list(CourseEnrollment.objects.filter(
            student=request.user
        ).values_list('course_id', flat=True))

        queryset = Session.objects.filter(
            session_type=Session.GROUP,
            status=Session.SCHEDULED,
            end_at__gt=timezone.now() - timedelta(minutes=15)
        ).select_related(
            'course_subject__course',
            'course_subject__subject',
            'faculty'
        ).prefetch_related('participants')

        # If faculty_id is specified (e.g. from faculty busy flow), prioritize that faculty
        if faculty_id:
            fac_sessions = queryset.filter(faculty_id=faculty_id)
            if fac_sessions.exists():
                queryset = fac_sessions

        # If course_id is specified
        if course_id:
            c_sessions = queryset.filter(course_subject__course_id=course_id)
            if c_sessions.exists():
                queryset = c_sessions
        elif enrolled_course_ids:
            enr_sessions = queryset.filter(course_subject__course_id__in=enrolled_course_ids)
            if enr_sessions.exists():
                queryset = enr_sessions

        if course_subject_id:
            # First check for group sessions on this exact subject
            subject_sessions = queryset.filter(course_subject_id=course_subject_id)
            if subject_sessions.exists():
                queryset = subject_sessions
            else:
                # Fallback: check for group sessions in the same course
                try:
                    cs = CourseSubjects.objects.get(id=course_subject_id)
                    course_sessions = queryset.filter(course_subject__course_id=cs.course_id)
                    if course_sessions.exists():
                        queryset = course_sessions
                except CourseSubjects.DoesNotExist:
                    pass

        if start_at_param:
            try:
                dt_start = datetime.fromisoformat(start_at_param.replace("Z", "+00:00"))
                # Match sessions on the same date or overlapping
                time_matched = queryset.filter(
                    start_at__date=dt_start.date()
                )
                if time_matched.exists():
                    queryset = time_matched
            except Exception:
                pass

        if from_date:
            try:
                dt_from = datetime.fromisoformat(from_date)
                queryset = queryset.filter(start_at__gte=dt_from)
            except ValueError:
                pass

        if to_date:
            try:
                dt_to = datetime.fromisoformat(to_date)
                queryset = queryset.filter(start_at__lte=dt_to)
            except ValueError:
                pass

        # Exclude sessions where the student is already booked
        queryset = queryset.exclude(
            participants__student=request.user,
            participants__status=SessionParticipant.BOOKED
        ).order_by('start_at')

        # Check pending requests for this student
        pending_session_ids = set(SessionRequest.objects.filter(
            student=request.user,
            request_type=SessionRequest.GROUP_JOIN,
            status=SessionRequest.PENDING
        ).values_list('session_id', flat=True))

        serializer = SessionSerializer(queryset, many=True, context={'request': request})
        data = serializer.data
        for item in data:
            item['has_pending_request'] = item['id'] in pending_session_ids
        return Response(data, status=status.HTTP_200_OK)


class StudentRequestableSubjectsView(APIView):
    """
    Returns the course subjects available for a student to request 1:1 tutoring privileges.
    Filters to the student's enrolled courses where they do not already have 1:1 access,
    or all active courses if enrollments are not yet configured.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not is_student_user(request.user):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only students can view requestable course subjects."
            }, status=status.HTTP_403_FORBIDDEN)

        # Enrolled courses for this student where is_one_to_one is False
        group_enrollments = CourseEnrollment.objects.filter(
            student=request.user,
            is_one_to_one=False
        ).select_related('course')

        course_ids = [e.course_id for e in group_enrollments]
        if course_ids:
            course_subjects = CourseSubjects.objects.filter(
                course_id__in=course_ids
            ).select_related('course', 'subject').order_by('course__name', 'subject__name')
        else:
            course_subjects = CourseSubjects.objects.all().select_related(
                'course', 'subject'
            ).order_by('course__name', 'subject__name')

        results = [
            {
                "id": cs.id,
                "course_subject_id": cs.id,
                "course_id": cs.course_id,
                "course_name": cs.course.name,
                "subject_id": cs.subject_id,
                "subject_name": cs.subject.name,
                "label": f"{cs.course.name} - {cs.subject.name}",
                "value": cs.id,
            }
            for cs in course_subjects
        ]
        return Response(results, status=status.HTTP_200_OK)


class SessionParticipantsView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, session_id):
        is_admin = is_admin_user(request.user)
        is_faculty = is_faculty_user(request.user)

        if not is_admin and not is_faculty:
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only administrators and faculty can manage session participants."
            }, status=status.HTTP_403_FORBIDDEN)

        try:
            session = Session.objects.get(id=session_id)
        except Session.DoesNotExist:
            return Response({"detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        if is_faculty:
            if session.faculty_id != request.user.id:
                return Response({"detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)
            if request.data.get('credits') is not None:
                return Response({
                    "error_code": "ADMIN_ONLY_OPTION",
                    "detail": "Custom credit charges are an admin-only option.",
                    "error": "Custom credit charges are an admin-only option."
                }, status=status.HTTP_403_FORBIDDEN)

        serializer = AddParticipantSerializer(data=request.data)
        if not serializer.is_valid():
            return Response({
                "error_code": "VALIDATION_ERROR",
                "detail": serializer.errors
            }, status=status.HTTP_400_BAD_REQUEST)

        student_id = serializer.validated_data['student_id']
        credits = serializer.validated_data.get('credits') if is_admin else None

        try:
            student = User.objects.get(id=student_id)
        except User.DoesNotExist:
            return Response({"detail": "Student not found."}, status=status.HTTP_404_NOT_FOUND)

        scope = (request.data.get('scope') or 'THIS').upper()
        try:
            if scope == 'THIS_AND_FUTURE':
                from .series_service import add_participant_series_scope
                res = add_participant_series_scope(actor=request.user, session=session, student=student, scope=scope, credits=credits)
                out_data = SessionParticipantSerializer(res['participant']).data if res['participant'] else {}
                out_data['affected_count'] = res['affected_count']
                return Response(out_data, status=status.HTTP_201_CREATED)

            participant = add_participant(
                admin=request.user,
                session=session,
                student=student,
                credits=credits
            )
            out = SessionParticipantSerializer(participant)
            return Response(out.data, status=status.HTTP_201_CREATED)
        except Exception as e:
            return service_error_response(e)


class SessionParticipantDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, session_id, student_id):
        is_admin = is_admin_user(request.user)
        is_faculty = is_faculty_user(request.user)

        if not is_admin and not is_faculty:
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only administrators and faculty can remove session participants."
            }, status=status.HTTP_403_FORBIDDEN)

        try:
            session = Session.objects.get(id=session_id)
        except Session.DoesNotExist:
            return Response({"detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        if is_faculty and session.faculty_id != request.user.id:
            return Response({"detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        try:
            student = User.objects.get(id=student_id)
        except User.DoesNotExist:
            return Response({"detail": "Student not found."}, status=status.HTTP_404_NOT_FOUND)

        scope = (request.data.get('scope') or request.query_params.get('scope') or 'THIS').upper()
        try:
            if scope == 'THIS_AND_FUTURE':
                from .series_service import remove_participant_series_scope
                res = remove_participant_series_scope(actor=request.user, session=session, student=student, scope=scope)
                return Response({"detail": f"Participant removed from {res['affected_count']} session(s).", "affected_count": res['affected_count']}, status=status.HTTP_200_OK)

            remove_participant(admin=request.user, session=session, student=student)
            return Response({"detail": "Participant removed successfully."}, status=status.HTTP_200_OK)
        except Exception as e:
            return service_error_response(e)


class EligibleStudentsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not is_admin_user(request.user):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only administrators can view eligible students."
            }, status=status.HTTP_403_FORBIDDEN)

        session_id = request.query_params.get('session_id')
        course_id = request.query_params.get('course_id')
        course_subject_id = request.query_params.get('course_subject_id')

        target_course = None
        session = None

        if session_id and str(session_id).strip().isdigit():
            try:
                session = Session.objects.select_related('course_subject__course').get(id=int(session_id))
                if session.course_subject and session.course_subject.course:
                    target_course = session.course_subject.course
            except (ValueError, TypeError, Session.DoesNotExist):
                return Response({"detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)
        elif course_subject_id and str(course_subject_id).strip().isdigit():
            try:
                cs = CourseSubjects.objects.select_related('course').get(id=int(course_subject_id))
                target_course = cs.course
            except (ValueError, TypeError, CourseSubjects.DoesNotExist):
                return Response({"detail": "Course subject not found."}, status=status.HTTP_404_NOT_FOUND)
        elif course_id and str(course_id).strip().isdigit():
            from course_manager.models import Course
            try:
                target_course = Course.objects.get(id=int(course_id))
            except (ValueError, TypeError, Course.DoesNotExist):
                return Response({"detail": "Course not found."}, status=status.HTTP_404_NOT_FOUND)
        else:
            return Response({"detail": "A valid numeric session_id, course_id, or course_subject_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        if not target_course:
            return Response({"detail": "Course not found for this session."}, status=status.HTTP_404_NOT_FOUND)

        q = request.query_params.get('q', '').strip()

        enrollments = CourseEnrollment.objects.filter(
            course=target_course,
            student__is_active=True,
            student__role__name='student'
        ).select_related('student')

        student_type = request.query_params.get('student_type')
        if student_type == 'group':
            enrollments = enrollments.filter(is_group=True)
        elif student_type in ['one_to_one', '1:1', '1 on 1', '1_on_1', 'one-to-one']:
            enrollments = enrollments.filter(is_one_to_one=True)

        if q:
            enrollments = enrollments.filter(
                Q(student__name__icontains=q) |
                Q(student__email__icontains=q) |
                Q(student__phone_number__icontains=q)
            )

        existing_participants = {}
        if session:
            existing_participants = {
                p.student_id: p.status
                for p in SessionParticipant.objects.filter(session_id=session.id)
            }

        student_ids = [e.student_id for e in enrollments]
        balances = {
            row['student_id']: row['total'] or 0
            for row in CreditLedger.objects.filter(student_id__in=student_ids).values('student_id').annotate(total=Sum('amount'))
        }

        duration_param = request.query_params.get('duration_minutes') or request.query_params.get('duration')
        if duration_param and str(duration_param).strip().isdigit():
            duration_minutes = int(duration_param)
        elif session and session.start_at and session.end_at:
            duration_minutes = int((session.end_at - session.start_at).total_seconds() / 60)
        else:
            duration_minutes = 60
        from .services import calculate_group_session_credits_for_1to1
        scaled_cost = calculate_group_session_credits_for_1to1(duration_minutes)

        results = []
        for e in enrollments:
            s = e.student
            is_1to1 = bool(e.is_one_to_one)
            is_grp = bool(e.is_group)

            if is_1to1 and is_grp:
                flag = "Both"
            elif is_1to1:
                flag = "1 on 1"
            elif is_grp:
                flag = "Group"
            else:
                flag = "Enrolled"

            bal = balances.get(s.id, 0) if is_1to1 else None
            def_charge = scaled_cost if is_1to1 else 0

            part_status = existing_participants.get(s.id)

            results.append({
                "id": s.id,
                "name": s.name or s.email,
                "email": s.email,
                "enrollment_type": flag,
                "is_one_to_one": is_1to1,
                "is_group": is_grp,
                "balance": bal,
                "default_charge": def_charge,
                "is_booked": (part_status == SessionParticipant.BOOKED),
                "is_cancelled": (part_status == SessionParticipant.CANCELLED),
            })

        if session:
            enrolled_student_ids = set(student_ids)
            unenrolled_students = User.objects.filter(
                role__name='student',
                is_active=True
            ).exclude(id__in=enrolled_student_ids)
            if q:
                unenrolled_students = unenrolled_students.filter(
                    Q(name__icontains=q) |
                    Q(email__icontains=q) |
                    Q(phone_number__icontains=q)
                )
            for s in unenrolled_students:
                part_status = existing_participants.get(s.id)
                results.append({
                    "id": s.id,
                    "name": s.name or s.email,
                    "email": s.email,
                    "enrollment_type": "Enrolled",
                    "is_one_to_one": False,
                    "is_group": False,
                    "balance": None,
                    "default_charge": 0,
                    "is_booked": (part_status == SessionParticipant.BOOKED),
                    "is_cancelled": (part_status == SessionParticipant.CANCELLED),
                })

        return Response(results, status=status.HTTP_200_OK)


class SessionRequestListCreateView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        queryset = SessionRequest.objects.select_related(
            'student',
            'course_subject__course',
            'course_subject__subject',
            'session__faculty',
            'decided_by'
        )

        if is_admin_user(user):
            pass
        elif is_student_user(user):
            queryset = queryset.filter(student=user)
        else:
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "You do not have permission to view session requests."
            }, status=status.HTTP_403_FORBIDDEN)

        status_filter = request.query_params.get('status')
        if status_filter:
            queryset = queryset.filter(status=status_filter.upper())

        req_type = request.query_params.get('type') or request.query_params.get('request_type')
        if req_type:
            queryset = queryset.filter(request_type=req_type.upper())

        search = request.query_params.get('search', '').strip()
        if search:
            queryset = queryset.filter(
                Q(student__name__icontains=search) |
                Q(student__email__icontains=search) |
                Q(course_subject__course__name__icontains=search) |
                Q(course_subject__subject__name__icontains=search)
            )

        queryset = queryset.order_by('-created_at')

        paginator = CustomPageNumberPagination()
        page = paginator.paginate_queryset(queryset, request)
        serializer = SessionRequestSerializer(page, many=True)
        return paginator.get_paginated_response(serializer.data)

    def post(self, request):
        if not is_student_user(request.user):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only students can submit session requests."
            }, status=status.HTTP_403_FORBIDDEN)

        serializer = CreateSessionRequestSerializer(data=request.data)
        if not serializer.is_valid():
            return Response({
                "error_code": "VALIDATION_ERROR",
                "detail": serializer.errors
            }, status=status.HTTP_400_BAD_REQUEST)

        data = serializer.validated_data
        try:
            req = create_request(
                student=request.user,
                request_type=data['request_type'],
                course_subject_id=data.get('course_subject_id'),
                session_id=data.get('session_id'),
                note=data.get('note', '')
            )
            out = SessionRequestSerializer(req)
            return Response(out.data, status=status.HTTP_201_CREATED)
        except Exception as e:
            return service_error_response(e)


class PendingRequestCountView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not is_admin_user(request.user):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only administrators can view request counts."
            }, status=status.HTTP_403_FORBIDDEN)

        count = SessionRequest.objects.filter(status=SessionRequest.PENDING).count()
        return Response({"pending_count": count}, status=status.HTTP_200_OK)


class RequestApproveView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, request_id):
        if not is_admin_user(request.user):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only administrators can approve requests."
            }, status=status.HTTP_403_FORBIDDEN)

        try:
            req = SessionRequest.objects.get(id=request_id)
        except SessionRequest.DoesNotExist:
            return Response({"detail": "Request not found."}, status=status.HTTP_404_NOT_FOUND)

        serializer = ApproveRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        try:
            approved_req = approve_request(
                admin=request.user,
                request=req,
                credits=serializer.validated_data.get('credits'),
                admin_note=serializer.validated_data.get('admin_note', '')
            )
            out = SessionRequestSerializer(approved_req)
            return Response(out.data, status=status.HTTP_200_OK)
        except Exception as e:
            return service_error_response(e)


class RequestRejectView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, request_id):
        if not is_admin_user(request.user):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only administrators can reject requests."
            }, status=status.HTTP_403_FORBIDDEN)

        try:
            req = SessionRequest.objects.get(id=request_id)
        except SessionRequest.DoesNotExist:
            return Response({"detail": "Request not found."}, status=status.HTTP_404_NOT_FOUND)

        serializer = RejectRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        try:
            rejected_req = reject_request(
                admin=request.user,
                request=req,
                admin_note=serializer.validated_data.get('admin_note', '')
            )
            out = SessionRequestSerializer(rejected_req)
            return Response(out.data, status=status.HTTP_200_OK)
        except Exception as e:
            return service_error_response(e)


class RequestCancelView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, request_id):
        if not is_student_user(request.user):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only students can cancel requests."
            }, status=status.HTTP_403_FORBIDDEN)

        try:
            req = SessionRequest.objects.get(id=request_id)
        except SessionRequest.DoesNotExist:
            return Response({"detail": "Request not found."}, status=status.HTTP_404_NOT_FOUND)

        try:
            cancelled_req = cancel_request(student=request.user, request=req)
            out = SessionRequestSerializer(cancelled_req)
            return Response(out.data, status=status.HTTP_200_OK)
        except Exception as e:
            return service_error_response(e)


class FacultySlotsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        faculty_id = request.query_params.get('faculty_id')
        if is_faculty_user(request.user):
            if faculty_id and str(faculty_id) != str(request.user.id):
                return Response({
                    "error_code": "FACULTY_MISMATCH",
                    "detail": "Faculty can only fetch their own slots.",
                    "error": "Faculty can only fetch their own slots."
                }, status=status.HTTP_403_FORBIDDEN)
            faculty_id = request.user.id

        date_str = request.query_params.get('date')
        duration = request.query_params.get('duration', '15')
        course_subject_id = request.query_params.get('course_subject_id')
        session_type = request.query_params.get('session_type')
        exclude_session_id = request.query_params.get('exclude_session_id')
        mode = request.query_params.get('mode')
        exclude_group_conflicts_param = request.query_params.get('exclude_group_conflicts')
        exclude_group_conflicts = None
        if exclude_group_conflicts_param is not None:
            exclude_group_conflicts = exclude_group_conflicts_param.lower() in ('true', '1', 'yes')
        elif is_admin_user(request.user) or is_faculty_user(request.user):
            # For admin and faculty, do not filter out occupied group sessions by default so they can see who is occupying each slot
            exclude_group_conflicts = False

        if not faculty_id:
            return Response({
                "error_code": "FACULTY_ID_REQUIRED",
                "detail": "faculty_id is required."
            }, status=status.HTTP_400_BAD_REQUEST)
        if not date_str:
            return Response({
                "error_code": "DATE_REQUIRED",
                "detail": "date (YYYY-MM-DD) is required."
            }, status=status.HTTP_400_BAD_REQUEST)

        try:
            date_obj = datetime.strptime(date_str, '%Y-%m-%d').date()
        except ValueError:
            return Response({
                "error_code": "INVALID_DATE_FORMAT",
                "detail": "Date must be in YYYY-MM-DD format."
            }, status=status.HTTP_400_BAD_REQUEST)

        try:
            duration_int = int(duration)
        except ValueError:
            duration_int = 15

        student_ids_param = request.query_params.get("student_ids") or request.query_params.get("student_id")
        student_ids_list = None
        if student_ids_param:
            student_ids_list = [
                int(s.strip()) for s in str(student_ids_param).split(",") if s.strip().isdigit()
            ]

        result = get_faculty_slots(
            faculty_id=int(faculty_id),
            date_obj=date_obj,
            duration_minutes=duration_int,
            course_subject_id=course_subject_id,
            session_type=session_type,
            exclude_group_conflicts=exclude_group_conflicts,
            exclude_session_id=exclude_session_id,
            mode=mode,
            student_ids=student_ids_list,
        )
        if not is_admin_user(request.user) and not is_faculty_user(request.user):
            # For Student login:
            # Show only genuinely available faculty slots.
            # If student_ids are passed, student availability is visually displayed on the slot.
            result["slots"] = [s for s in result.get("slots", []) if s.get("status") == "AVAILABLE"]

        if result.get("on_leave") and not is_admin_user(request.user) and not is_faculty_user(request.user):
            result["message"] = "No slots available at this time."
        return Response(result, status=status.HTTP_200_OK)


class FindAvailableFacultyView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not is_admin_user(request.user):
            return Response({
                "error_code": "UNAUTHORIZED_ACTION",
                "detail": "Only administrators can search available faculty."
            }, status=status.HTTP_403_FORBIDDEN)

        date_str = request.query_params.get('date')
        start_time_str = request.query_params.get('start_time')
        end_time_str = request.query_params.get('end_time')
        course_id = request.query_params.get('course_id')
        subject_id = request.query_params.get('subject_id')
        course_subject_id = request.query_params.get('course_subject_id')
        duration_str = request.query_params.get('duration') or request.query_params.get('duration_minutes')

        if not date_str or not start_time_str or not end_time_str:
            return Response({
                "error_code": "REQUIRED_FIELDS_MISSING",
                "detail": "date, start_time, and end_time are required."
            }, status=status.HTTP_400_BAD_REQUEST)

        try:
            duration_minutes = int(duration_str) if duration_str else 15
        except ValueError:
            duration_minutes = 15

        tz = timezone.get_current_timezone()
        try:
            date_obj = datetime.strptime(date_str, '%Y-%m-%d').date()
            st_parts = [int(p) for p in start_time_str.split(':')[:2]]
            et_parts = [int(p) for p in end_time_str.split(':')[:2]]
            start_t = time(st_parts[0], st_parts[1])
            end_t = time(et_parts[0], et_parts[1])

            start_at = timezone.make_aware(datetime.combine(date_obj, start_t), tz)
            end_at = timezone.make_aware(datetime.combine(date_obj, end_t), tz)
        except Exception as e:
            return Response({
                "error_code": "INVALID_DATETIME",
                "detail": f"Failed to parse datetime: {str(e)}"
            }, status=status.HTTP_400_BAD_REQUEST)

        if end_at <= start_at:
            return Response({
                "error_code": "INVALID_RANGE",
                "detail": "end_time must be after start_time."
            }, status=status.HTTP_400_BAD_REQUEST)

        results = find_available_faculty(
            start_at=start_at,
            end_at=end_at,
            course_id=course_id,
            subject_id=subject_id,
            course_subject_id=course_subject_id,
            duration_minutes=duration_minutes
        )
        return Response(results, status=status.HTTP_200_OK)


class SessionConflictsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if not is_admin_user(user) and not is_faculty_user(user):
            return Response({
                "error_code": "UNAUTHORIZED_ACTION",
                "detail": "Only faculty and administrators can view session conflicts."
            }, status=status.HTTP_403_FORBIDDEN)

        faculty_id = request.query_params.get('faculty_id')
        if is_faculty_user(user) and not is_admin_user(user):
            target_faculty_id = user.id
        else:
            target_faculty_id = int(faculty_id) if faculty_id else None

        conflicts = get_session_conflicts(user=user, faculty_id=target_faculty_id)
        return Response(conflicts, status=status.HTTP_200_OK)


class TutoringCalendarView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        role_name = getattr(user.role, 'name', '') if getattr(user, 'role', None) else ''

        if role_name in ['mentor', 'content_developer'] or (
            not is_admin_user(user) and not is_faculty_user(user) and not is_student_user(user) and not is_parent_user(user)
        ):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "You do not have permission to access the tutoring calendar."
            }, status=status.HTTP_403_FORBIDDEN)

        from_str = request.query_params.get('from')
        to_str = request.query_params.get('to')

        if not from_str or not to_str:
            return Response({
                "error_code": "DATE_RANGE_REQUIRED",
                "detail": "'from' and 'to' date parameters (YYYY-MM-DD) are required."
            }, status=status.HTTP_400_BAD_REQUEST)

        tz = timezone.get_current_timezone()

        try:
            from_date = datetime.strptime(from_str, '%Y-%m-%d').date()
            to_date = datetime.strptime(to_str, '%Y-%m-%d').date()
        except ValueError:
            return Response({
                "error_code": "INVALID_DATE_FORMAT",
                "detail": "Dates must be in YYYY-MM-DD format."
            }, status=status.HTTP_400_BAD_REQUEST)

        if to_date < from_date:
            return Response({
                "error_code": "INVALID_DATE_RANGE",
                "detail": "'to' date cannot be before 'from' date."
            }, status=status.HTTP_400_BAD_REQUEST)

        if (to_date - from_date).days > 62:
            return Response({
                "error_code": "DATE_RANGE_EXCEEDED",
                "detail": "Requested date range cannot exceed 62 days."
            }, status=status.HTTP_400_BAD_REQUEST)

        from_dt = timezone.make_aware(datetime.combine(from_date, time.min), tz)
        to_dt = timezone.make_aware(datetime.combine(to_date, time.max), tz)

        # 1. Sessions queryset with same role scoping as SessionListCreateView
        queryset = Session.objects.select_related(
            'course_subject__course',
            'course_subject__subject',
            'topic',
            'subtopic',
            'faculty',
            'created_by',
            'cancelled_by'
        ).prefetch_related('participants__student', 'credit_entries')

        children_ids = []
        if is_admin_user(user):
            pass
        elif is_faculty_user(user):
            queryset = queryset.filter(faculty=user)
        elif is_student_user(user):
            queryset = queryset.filter(participants__student=user)
        elif is_parent_user(user):
            children_ids = list(StudentMetadata.objects.filter(
                Q(father=user) | Q(mother=user)
            ).values_list('student_id', flat=True))
            queryset = queryset.filter(participants__student_id__in=children_ids)

        # Date range filtering on sessions
        queryset = queryset.filter(start_at__lt=to_dt, end_at__gt=from_dt)

        # Cancelled filter
        include_cancelled = request.query_params.get('include_cancelled', 'false').lower() in ['true', '1']
        if not include_cancelled:
            queryset = queryset.exclude(status=Session.CANCELLED)

        # Admin & Faculty filters
        faculty_param = request.query_params.get('faculty_id')
        if faculty_param and is_admin_user(user):
            try:
                queryset = queryset.filter(faculty_id=int(faculty_param))
            except ValueError:
                pass

        student_param = request.query_params.get('student_id')
        if student_param:
            try:
                s_id = int(student_param)
                if is_admin_user(user):
                    queryset = queryset.filter(participants__student_id=s_id)
                elif is_parent_user(user):
                    if s_id in children_ids:
                        queryset = queryset.filter(participants__student_id=s_id)
                    else:
                        return Response({
                            "error_code": "UNAUTHORIZED_CHILD",
                            "detail": "You can only view calendar for your linked children."
                        }, status=status.HTTP_403_FORBIDDEN)
            except ValueError:
                pass

        course_param = request.query_params.get('course_id') or request.query_params.get('course')
        if course_param:
            try:
                queryset = queryset.filter(course_subject__course_id=int(course_param))
            except (ValueError, TypeError):
                pass

        subject_param = request.query_params.get('subject_id') or request.query_params.get('subject')
        if subject_param:
            try:
                queryset = queryset.filter(course_subject__subject_id=int(subject_param))
            except (ValueError, TypeError):
                pass

        cs_param = request.query_params.get('course_subject_id')
        if cs_param:
            try:
                queryset = queryset.filter(course_subject_id=int(cs_param))
            except ValueError:
                pass

        type_param = request.query_params.get('session_type')
        if type_param:
            queryset = queryset.filter(session_type=type_param.upper())

        mode_param = request.query_params.get('mode')
        if mode_param and is_admin_user(user):
            queryset = queryset.filter(mode=mode_param.upper())

        status_param = request.query_params.get('status')
        if status_param:
            st = status_param.upper()
            if st == 'MISSED':
                queryset = queryset.filter(status=Session.SCHEDULED, end_at__lt=timezone.now())
            elif st == 'SCHEDULED':
                queryset = queryset.filter(status=Session.SCHEDULED, end_at__gte=timezone.now())
            else:
                queryset = queryset.filter(status=st)

        queryset = queryset.order_by('start_at').distinct()
        sessions_data = SessionSerializer(queryset, many=True, context={'request': request}).data

        # 2. Leaves and Holidays
        from availability.models import FacultyLeave, InstituteHoliday
        from availability.serializers import FacultyLeaveSerializer, InstituteHolidaySerializer
        from availability.services import get_windows_bulk

        holidays_qs = InstituteHoliday.objects.filter(date__gte=from_date, date__lte=to_date).order_by('date')
        holidays_data = InstituteHolidaySerializer(holidays_qs, many=True).data

        leaves_data = []
        if is_admin_user(user):
            leaves_qs = FacultyLeave.objects.select_related('faculty', 'created_by').filter(
                start_at__lt=to_dt, end_at__gt=from_dt
            )
            if faculty_param:
                try:
                    leaves_qs = leaves_qs.filter(faculty_id=int(faculty_param))
                except ValueError:
                    pass
            leaves_data = FacultyLeaveSerializer(leaves_qs.order_by('start_at'), many=True).data
        elif is_faculty_user(user):
            leaves_qs = FacultyLeave.objects.select_related('faculty', 'created_by').filter(
                faculty=user, start_at__lt=to_dt, end_at__gt=from_dt
            ).order_by('start_at')
            leaves_data = FacultyLeaveSerializer(leaves_qs, many=True).data

        # 3. Working Windows (only for faculty or when admin filters by faculty)
        working_windows_data = []
        target_faculty_ids = []
        if is_faculty_user(user):
            target_faculty_ids = [user.id]
        elif is_admin_user(user) and faculty_param:
            try:
                target_faculty_ids = [int(faculty_param)]
            except ValueError:
                pass

        if target_faculty_ids:
            windows_map = get_windows_bulk(target_faculty_ids, from_dt, to_dt)
            for f_id, windows in windows_map.items():
                for win_start, win_end in windows:
                    working_windows_data.append({
                        "faculty_id": f_id,
                        "start_at": win_start.isoformat(),
                        "end_at": win_end.isoformat(),
                    })

        return Response({
            "timezone": str(tz),
            "sessions": sessions_data,
            "leaves": leaves_data,
            "holidays": holidays_data,
            "working_windows": working_windows_data,
        }, status=status.HTTP_200_OK)


class SchedulableStudentsView(APIView):
    """
    GET /api/tutoring/schedulable-students/?course_subject_id=&session_type=ONE_TO_ONE|GROUP&q=
    Faculty-only read endpoint. Returns paginated students enrolled in the course of
    the selected course-subject, restricted to this faculty's mapped course-subjects.
    Includes exact credit balance for 1:1 students without N+1 queries.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        is_faculty = is_faculty_user(request.user)
        is_admin = is_admin_user(request.user)
        if not is_faculty and not is_admin:
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only faculty can access schedulable students.",
                "error": "Only faculty can access schedulable students."
            }, status=status.HTTP_403_FORBIDDEN)

        course_subject_id = request.query_params.get('course_subject_id')
        if not course_subject_id:
            return Response({
                "error_code": "PARAM_REQUIRED",
                "detail": "course_subject_id is required.",
                "error": "course_subject_id is required."
            }, status=status.HTTP_400_BAD_REQUEST)

        try:
            course_subject_id = int(course_subject_id)
            cs = CourseSubjects.objects.select_related('course').get(id=course_subject_id)
        except (ValueError, CourseSubjects.DoesNotExist):
            return Response({
                "error_code": "NOT_FOUND",
                "detail": "Course subject not found.",
                "error": "Course subject not found."
            }, status=status.HTTP_404_NOT_FOUND)

        if not is_admin:
            # Faculty must be actively mapped to this course-subject
            is_mapped = FacultyCourseSubject.objects.filter(
                faculty=request.user,
                course_subject=cs,
                faculty__is_active=True
            ).exists()
            if not is_mapped:
                return Response({
                    "error_code": "FACULTY_NOT_MAPPED",
                    "detail": "You are not assigned to teach this course-subject.",
                    "error": "You are not assigned to teach this course-subject."
                }, status=status.HTTP_403_FORBIDDEN)

        session_type = (request.query_params.get('session_type') or 'ONE_TO_ONE').upper()
        q = request.query_params.get('q', '').strip()

        # Balance subquery across CreditLedger to avoid N+1 queries
        balance_subquery = CreditLedger.objects.filter(
            student_id=OuterRef('student_id')
        ).values('student_id').annotate(
            total=Sum('amount')
        ).values('total')

        enrollments = CourseEnrollment.objects.filter(
            course=cs.course,
            student__is_active=True,
            student__role__name='student'
        ).select_related('student').annotate(
            computed_balance=Coalesce(Subquery(balance_subquery, output_field=IntegerField()), Value(0))
        )

        if session_type in ['ONE_TO_ONE', '1:1', '1 ON 1', '1_ON_1', 'ONE-TO-ONE']:
            enrollments = enrollments.filter(is_one_to_one=True)
        # Note: for GROUP sessions, do not filter by is_group/is_one_to_one so all students enrolled in the course are schedulable.

        if q:
            enrollments = enrollments.filter(
                Q(student__name__icontains=q) |
                Q(student__email__icontains=q) |
                Q(student__phone_number__icontains=q)
            )

        enrollments = enrollments.order_by('student__name', 'student__id')

        # Pagination handling:
        # Modals and session scheduling dropdowns need the complete list of schedulable students.
        # Paginate ONLY when a specific page parameter (e.g. ?page=1) is passed and 'all' is not requested.
        page_param = request.query_params.get('page')
        all_param = request.query_params.get('all', '').lower() in ['true', '1']
        page_size_param = str(request.query_params.get('page_size', '')).lower()
        is_all_requested = all_param or page_size_param in ['all', '0', '-1']

        should_paginate = bool(page_param and not is_all_requested)

        paginator = CustomPageNumberPagination()
        page = None
        if should_paginate:
            page = paginator.paginate_queryset(enrollments, request)

        results = []
        for e in (page if page is not None else enrollments):
            is_1to1 = bool(e.is_one_to_one)
            is_grp = bool(e.is_group)
            if is_1to1 and is_grp:
                flag = "Both"
            elif is_1to1:
                flag = "1 on 1"
            elif is_grp:
                flag = "Group"
            else:
                flag = "Enrolled"

            results.append({
                "id": e.student.id,
                "name": e.student.name or e.student.email,
                "email": e.student.email,
                "phone_number": getattr(e.student, 'phone_number', '') or '',
                "is_one_to_one": is_1to1,
                "is_group": is_grp,
                "session_type_display": flag,
                "balance": int(e.computed_balance) if is_1to1 else None,
                "credit_balance": int(e.computed_balance) if is_1to1 else None,
            })

        session_id = request.query_params.get('session_id')
        include_unenrolled = request.query_params.get('include_unenrolled', '').lower() in ['true', '1']
        if (session_id or include_unenrolled) and session_type in ['GROUP', 'GRP'] and not should_paginate:
            enrolled_ids = set(enrollments.values_list('student_id', flat=True))
            other_students = User.objects.filter(
                role__name='student',
                is_active=True
            ).exclude(id__in=enrolled_ids)
            if q:
                other_students = other_students.filter(
                    Q(name__icontains=q) |
                    Q(email__icontains=q) |
                    Q(phone_number__icontains=q)
                )
            for s in other_students:
                results.append({
                    "id": s.id,
                    "name": s.name or s.email,
                    "email": s.email,
                    "phone_number": getattr(s, 'phone_number', '') or '',
                    "is_one_to_one": False,
                    "is_group": False,
                    "session_type_display": "Enrolled",
                    "balance": None,
                    "credit_balance": None,
                })

        if should_paginate and page is not None:
            return paginator.get_paginated_response(results)

        return Response({
            'count': len(results),
            'total_pages': 1,
            'current_page': 1,
            'results': results
        }, status=status.HTTP_200_OK)


class SessionRescheduleView(APIView):
    """
    PATCH /api/tutoring/sessions/{session_id}/reschedule/
    Reschedules an existing SCHEDULED session (admin or assigned faculty only).
    """
    permission_classes = [IsAuthenticated]

    def patch(self, request, session_id):
        user = request.user
        is_admin = is_admin_user(user)
        is_faculty = is_faculty_user(user)

        if not is_admin and not is_faculty:
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "You do not have permission to reschedule sessions.",
                "error": "You do not have permission to reschedule sessions."
            }, status=status.HTTP_403_FORBIDDEN)

        try:
            session = Session.objects.get(id=session_id)
        except Session.DoesNotExist:
            return Response({"detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        if is_faculty and session.faculty_id != user.id:
            return Response({"detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        if is_faculty and request.data.get('override_availability'):
            return Response({
                "error_code": "ADMIN_ONLY_OPTION",
                "detail": "Overriding availability is not allowed.",
                "error": "Overriding availability is not allowed."
            }, status=status.HTTP_403_FORBIDDEN)

        serializer = RescheduleSessionSerializer(data=request.data)
        if not serializer.is_valid():
            return Response({
                "error_code": "VALIDATION_ERROR",
                "detail": serializer.errors,
                "error": serializer.errors
            }, status=status.HTTP_400_BAD_REQUEST)

        data = serializer.validated_data

        update_topic_fields = ('topic_id' in request.data) or ('subtopic_id' in request.data)
        scope = (request.data.get('scope') or 'THIS').upper()
        try:
            if scope == 'THIS_AND_FUTURE':
                from .series_service import reschedule_series_scope
                res = reschedule_series_scope(
                    actor=user,
                    session_id=session,
                    start_at=data['start_at'],
                    scope=scope,
                    mode=data.get('mode'),
                    location=data.get('location'),
                    duration_minutes=data.get('duration_minutes'),
                    override_availability=bool(data.get('override_availability', False)) if is_admin else False,
                    faculty_id=data.get('faculty_id') if is_admin else None,
                    credit_adjustment_mode=data.get('credit_adjustment_mode', 'apply'),
                    custom_credit_adjustments=data.get('custom_credit_adjustments'),
                    title=data.get('title') if 'title' in request.data else None,
                    topic_id=data.get('topic_id'),
                    subtopic_id=data.get('subtopic_id'),
                    update_topic_fields=update_topic_fields,
                )
                out_data = SessionSerializer(res['session'], context={'request': request}).data
                out_data['affected_count'] = res['affected_count']
                return Response(out_data, status=status.HTTP_200_OK)

            updated_session = reschedule_session(
                actor=user,
                session_id=session,
                start_at=data['start_at'],
                mode=data.get('mode'),
                location=data.get('location'),
                duration_minutes=data.get('duration_minutes'),
                faculty_id=data.get('faculty_id') if is_admin else None,
                credit_adjustment_mode=data.get('credit_adjustment_mode', 'apply'),
                custom_credit_adjustments=data.get('custom_credit_adjustments'),
                title=data.get('title') if 'title' in request.data else None,
                topic_id=data.get('topic_id'),
                subtopic_id=data.get('subtopic_id'),
                update_topic_fields=update_topic_fields,
            )
            out = SessionSerializer(updated_session, context={'request': request})
            return Response(out.data, status=status.HTTP_200_OK)
        except Exception as e:
            return service_error_response(e)


class SessionRefundEstimateView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, session_id):
        try:
            session = Session.objects.select_related(
                'faculty', 'course_subject__course', 'course_subject__subject'
            ).prefetch_related('participants').get(id=session_id)
        except Session.DoesNotExist:
            return Response({"error": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        user = request.user
        target_student = user
        if is_admin_user(user):
            student_id = request.query_params.get('student_id')
            if student_id:
                try:
                    target_student = User.objects.get(id=student_id)
                except User.DoesNotExist:
                    return Response({"error": "Student not found."}, status=status.HTTP_404_NOT_FOUND)

        minutes = request.query_params.get('minutes')
        if not minutes:
            duration = int((session.end_at - session.start_at).total_seconds() / 60) if session.start_at and session.end_at else 60
            minutes = duration

        try:
            credits, duration, charged, already = calculate_session_refund_credits(
                session, target_student, minutes
            )
            return Response({
                "session_id": session.id,
                "requested_minutes": int(minutes),
                "calculated_refund_credits": credits,
                "duration_minutes": duration,
                "credits_charged": charged,
                "already_refunded": already,
                "remaining_refundable_credits": charged - already
            }, status=status.HTTP_200_OK)
        except Exception as e:
            return service_error_response(e)


class SessionRefundRequestListCreateView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        is_admin = is_admin_user(user)

        queryset = SessionRefundRequest.objects.select_related(
            'session', 'student', 'faculty',
            'session__course_subject__course', 'session__course_subject__subject',
            'decided_by'
        )

        if not is_admin:
            if not is_student_user(user):
                return Response({
                    "error_code": "FORBIDDEN",
                    "detail": "Only students or admins can access refund requests."
                }, status=status.HTTP_403_FORBIDDEN)
            queryset = queryset.filter(student=user)
        else:
            # Admin filters
            status_filter = request.query_params.get('status', '').strip().upper()
            if status_filter and status_filter != 'ALL':
                queryset = queryset.filter(status=status_filter)

            search = request.query_params.get('search', '').strip()
            if search:
                query = (
                    Q(student__name__icontains=search) |
                    Q(student__email__icontains=search) |
                    Q(faculty__name__icontains=search) |
                    Q(faculty__email__icontains=search) |
                    Q(session__course_subject__course__name__icontains=search) |
                    Q(session__course_subject__subject__name__icontains=search) |
                    Q(reason__icontains=search)
                )
                if search.isdigit():
                    query |= Q(session_id=int(search)) | Q(id=int(search))
                queryset = queryset.filter(query)

        session_id = request.query_params.get('session_id')
        if session_id and session_id.isdigit():
            queryset = queryset.filter(session_id=int(session_id))

        queryset = queryset.order_by('-created_at')

        # Check pending count
        pending_count = SessionRefundRequest.objects.filter(status=SessionRefundRequest.PENDING).count()

        paginator = CustomPageNumberPagination()
        page = paginator.paginate_queryset(queryset, request)
        serializer = SessionRefundRequestSerializer(page, many=True)
        resp = paginator.get_paginated_response(serializer.data)
        resp.data['pending_count'] = pending_count
        return resp

    def post(self, request):
        if not is_student_user(request.user):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only students can submit credit refund requests."
            }, status=status.HTTP_403_FORBIDDEN)

        serializer = CreateRefundRequestSerializer(data=request.data)
        if not serializer.is_valid():
            return Response({
                "error_code": "VALIDATION_ERROR",
                "detail": serializer.errors,
                "error": serializer.errors
            }, status=status.HTTP_400_BAD_REQUEST)

        data = serializer.validated_data
        try:
            refund_req = create_session_refund_request(
                student=request.user,
                session_id=data['session_id'],
                requested_minutes=data['requested_minutes'],
                reason=data['reason']
            )
            out = SessionRefundRequestSerializer(refund_req)
            return Response(out.data, status=status.HTTP_201_CREATED)
        except Exception as e:
            return service_error_response(e)


class SessionRefundRequestDecideView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, request_id):
        if not is_admin_user(request.user):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only admins can review and decide refund requests.",
                "error": "Only admins can review and decide refund requests."
            }, status=status.HTTP_403_FORBIDDEN)

        serializer = DecideRefundRequestSerializer(data=request.data)
        if not serializer.is_valid():
            return Response({
                "error_code": "VALIDATION_ERROR",
                "detail": serializer.errors,
                "error": serializer.errors
            }, status=status.HTTP_400_BAD_REQUEST)

        data = serializer.validated_data
        try:
            refund_req = decide_session_refund_request(
                admin_user=request.user,
                refund_request_id=request_id,
                decision=data['decision'],
                admin_remarks=data.get('admin_remarks', '')
            )
            out = SessionRefundRequestSerializer(refund_req)
            return Response(out.data, status=status.HTTP_200_OK)
        except Exception as e:
            return service_error_response(e)


class SessionAdjustMinutesView(APIView):
    """
    Allow Admin to modify the completed minutes of a session.
    Applies changes to completed minutes only, not scheduled duration.
    Mandatory reason is recorded, and adjustment history is maintained.
    Synchronizes any associated faculty payout automatically.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request, session_id):
        from django.shortcuts import get_object_or_404
        session = get_object_or_404(Session, id=session_id)

        is_admin = is_admin_user(request.user)
        is_faculty = is_faculty_user(request.user) and session.faculty_id == request.user.id
        if not (is_admin or is_faculty):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only admins and assigned faculty can adjust session minutes.",
                "error": "Only admins and assigned faculty can adjust session minutes."
            }, status=status.HTTP_403_FORBIDDEN)

        if session.status != Session.COMPLETED:
            return Response({
                "error_code": "INVALID_STATUS",
                "error": "Minutes can only be adjusted for completed sessions.",
                "detail": "Minutes can only be adjusted for completed sessions."
            }, status=status.HTTP_400_BAD_REQUEST)

        add_on_raw = request.data.get('add_on_minutes')
        raw_minutes = request.data.get('new_minutes')
        reason = request.data.get('reason', '').strip()

        if add_on_raw is not None:
            try:
                add_on = int(add_on_raw)
            except (ValueError, TypeError):
                return Response({"error": "add_on_minutes must be an integer."}, status=status.HTTP_400_BAD_REQUEST)
            base_minutes = session.effective_completed_minutes
            new_minutes = max(0, base_minutes + add_on)
        elif raw_minutes is not None:
            try:
                new_minutes = int(raw_minutes)
                if new_minutes < 0:
                    raise ValueError()
            except (ValueError, TypeError):
                return Response({"error": "new_minutes must be a non-negative integer."}, status=status.HTTP_400_BAD_REQUEST)
        else:
            return Response({"error": "add_on_minutes or new_minutes is required."}, status=status.HTTP_400_BAD_REQUEST)

        if not reason:
            return Response({"error": "Adjustment reason is mandatory."}, status=status.HTTP_400_BAD_REQUEST)

        try:
            from payouts.services import adjust_session_completed_minutes
            session, payout = adjust_session_completed_minutes(
                session=session,
                new_minutes=new_minutes,
                reason=reason,
                admin_user=request.user
            )
            return Response({
                "message": "Session minutes adjusted successfully.",
                "session": SessionSerializer(session, context={'request': request, 'include_credit_breakdown': True}).data,
                "history": SessionMinutesAdjustmentSerializer(session.minutes_adjustments.all(), many=True).data
            }, status=status.HTTP_200_OK)
        except Exception as e:
            return Response({"error": str(e)}, status=status.HTTP_400_BAD_REQUEST)


class SessionMinutesHistoryView(APIView):
    """
    Retrieve minutes adjustment history for a session.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, session_id):
        from django.shortcuts import get_object_or_404
        session = get_object_or_404(Session, id=session_id)

        is_admin = is_admin_user(request.user)
        is_faculty = is_faculty_user(request.user) and session.faculty_id == request.user.id
        if not (is_admin or is_faculty):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only admins and assigned faculty can view adjustment history.",
                "error": "Only admins and assigned faculty can view adjustment history."
            }, status=status.HTTP_403_FORBIDDEN)

        history = session.minutes_adjustments.all().order_by('-created_at')
        return Response(SessionMinutesAdjustmentSerializer(history, many=True).data, status=status.HTTP_200_OK)


class SessionReconcileZoomView(APIView):
    """
    Allow Admin to trigger or re-sync authoritative Zoom duration reconciliation for an ONLINE session.
    POST /api/tutoring/sessions/{session_id}/reconcile-zoom/
    """
    permission_classes = [IsAuthenticated]

    def post(self, request, session_id):
        if not is_admin_user(request.user):
            return Response({
                "error_code": "FORBIDDEN",
                "detail": "Only admins can trigger Zoom reconciliation.",
                "error": "Only admins can trigger Zoom reconciliation."
            }, status=status.HTTP_403_FORBIDDEN)

        from django.shortcuts import get_object_or_404
        session = get_object_or_404(Session, id=session_id)

        if session.status != Session.COMPLETED:
            return Response({
                "error_code": "INVALID_STATUS",
                "error": "Zoom reconciliation is only applicable to completed sessions.",
                "detail": "Zoom reconciliation is only applicable to completed sessions."
            }, status=status.HTTP_400_BAD_REQUEST)

        if session.mode != Session.ONLINE:
            return Response({
                "error": "Zoom reconciliation is only applicable to ONLINE sessions."
            }, status=status.HTTP_400_BAD_REQUEST)

        force = bool(request.data.get('force', False))
        actual_duration = request.data.get('actual_duration')
        actual_start = request.data.get('actual_start')
        actual_end = request.data.get('actual_end')

        from .zoom_service import reconcile_session_zoom_duration
        try:
            reconciled = reconcile_session_zoom_duration(
                session=session,
                actual_duration=actual_duration,
                actual_start=actual_start,
                actual_end=actual_end,
                force=force,
                actor=request.user
            )
            return Response({
                "message": "Zoom session duration reconciled successfully.",
                "session": SessionSerializer(reconciled, context={'request': request, 'include_credit_breakdown': True}).data,
                "history": SessionMinutesAdjustmentSerializer(reconciled.minutes_adjustments.all(), many=True).data
            }, status=status.HTTP_200_OK)
        except Exception as e:
            return Response({"error": str(e)}, status=status.HTTP_400_BAD_REQUEST)


def _series_error_response(e):
    if isinstance(e, TutoringServiceException):
        http_status = status.HTTP_403_FORBIDDEN if e.code == "FORBIDDEN" else status.HTTP_400_BAD_REQUEST
        return service_error_response(e, default_status=http_status)
    return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)


class SeriesPreviewView(APIView):
    """
    POST /api/tutoring/series/preview/
    Validates recurrence & per-occurrence availability/overlaps/credits with zero DB writes.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        from .serializers import SeriesPreviewOrCreateSerializer
        from .series_service import preview_series

        serializer = SeriesPreviewOrCreateSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        try:
            result = preview_series(request.user, serializer.validated_data)
            return Response(result, status=status.HTTP_200_OK)
        except TutoringServiceException as e:
            return _series_error_response(e)


class SeriesListCreateView(APIView):
    """
    POST /api/tutoring/series/
    Atomically creates a recurring SessionSeries and all valid Session occurrences.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request):
        from .serializers import SeriesPreviewOrCreateSerializer, SessionSeriesSerializer
        from .series_service import create_series

        serializer = SeriesPreviewOrCreateSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        try:
            series = create_series(request.user, serializer.validated_data)
            series_obj = (
                series.__class__.objects
                .select_related('faculty', 'course_subject__course', 'course_subject__subject')
                .prefetch_related('occurrences__session')
                .get(id=series.id)
            )
            return Response(SessionSeriesSerializer(series_obj).data, status=status.HTTP_201_CREATED)
        except TutoringServiceException as e:
            return _series_error_response(e)


class SeriesDetailView(APIView):
    """
    GET /api/tutoring/series/{id}/
    Returns series rule, status, and occurrences scoped like sessions.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, series_id):
        from .models import SessionSeries
        from .serializers import SessionSeriesSerializer
        from .series_service import _can_user_view_series

        series = (
            SessionSeries.objects
            .select_related('faculty', 'course_subject__course', 'course_subject__subject')
            .prefetch_related('occurrences__session')
            .filter(id=series_id)
            .first()
        )
        if not series:
            return Response({"error_code": "NOT_FOUND", "detail": "Series not found."}, status=status.HTTP_404_NOT_FOUND)

        if not _can_user_view_series(request.user, series):
            return Response({"error_code": "FORBIDDEN", "detail": "You do not have permission to view this series."}, status=status.HTTP_403_FORBIDDEN)

        return Response(SessionSeriesSerializer(series).data, status=status.HTTP_200_OK)


class SeriesLookupView(APIView):
    """
    GET /api/tutoring/series/lookup/?session_ids=1,2,3
    Returns {session_id: {series_id, sequence, total}} for sessions the caller may see (1 query).
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        from .series_service import lookup_series_for_sessions

        raw_ids = request.query_params.get('session_ids', '')
        session_ids = []
        for part in raw_ids.split(','):
            part = part.strip()
            if part.isdigit():
                session_ids.append(int(part))

        data = lookup_series_for_sessions(request.user, session_ids)
        return Response(data, status=status.HTTP_200_OK)


class TutoringCourseSubjectTopicsView(APIView):
    """
    GET /api/tutoring/topics/?course_subject_id=123
    Returns topics and their subtopics for a CourseSubjects record.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        cs_id = request.query_params.get('course_subject_id')
        if not cs_id or not str(cs_id).isdigit():
            return Response([], status=status.HTTP_200_OK)

        from course_manager.models import Topic
        topics = Topic.objects.filter(course_subject_id=int(cs_id)).prefetch_related('subtopics').order_by('name')
        data = [
            {
                "id": t.id,
                "name": t.name,
                "subtopics": [
                    {"id": st.id, "name": st.name}
                    for st in t.subtopics.all().order_by('name')
                ],
            }
            for t in topics
        ]
        return Response(data, status=status.HTTP_200_OK)


class SessionOverviewView(APIView):
    """
    GET /api/tutoring/sessions/overview/?period=6m|12m|year&faculty_id=<id>
    Role-aware monthly overview for Admin, Faculty, and Student.
    Admin also receives in-dashboard reports (by_faculty, by_course_subject, by_student).
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        is_admin = is_admin_user(user)
        is_faculty = is_faculty_user(user)
        is_student = is_student_user(user)
        is_parent = is_parent_user(user)

        if not (is_admin or is_faculty or is_student or is_parent):
            return Response(
                {"error_code": "FORBIDDEN", "detail": "You do not have permission to view session overview."},
                status=status.HTTP_403_FORBIDDEN,
            )

        period = (request.query_params.get('period') or '6m').strip().lower()
        month_param = (request.query_params.get('month') or '').strip()
        faculty_id = request.query_params.get('faculty_id')
        student_id = request.query_params.get('student_id')

        now = timezone.localtime(timezone.now())
        cur_year = now.year
        cur_month = now.month

        def shift_month(year, month, delta):
            total_m = (year * 12 + (month - 1)) + delta
            return total_m // 12, (total_m % 12) + 1

        if month_param and re.match(r'^\d{4}-\d{2}$', month_param):
            my, mm = map(int, month_param.split('-'))
            month_keys = [month_param]
            start_dt = now.replace(year=my, month=mm, day=1, hour=0, minute=0, second=0, microsecond=0)
            ny, nm = shift_month(my, mm, 1)
            end_dt = now.replace(year=ny, month=nm, day=1, hour=0, minute=0, second=0, microsecond=0)
        elif period == 'year':
            month_keys = [f"{cur_year}-{m:02d}" for m in range(1, cur_month + 1)]
            start_dt = now.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
            end_dt = now.replace(year=cur_year + 1, month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
        else:
            count = 12 if period == '12m' else 6
            month_keys = []
            for delta in range(-(count - 1), 1):
                y, m = shift_month(cur_year, cur_month, delta)
                month_keys.append(f"{y}-{m:02d}")
            sy, sm = shift_month(cur_year, cur_month, -(count - 1))
            start_dt = now.replace(year=sy, month=sm, day=1, hour=0, minute=0, second=0, microsecond=0)
            ey, em = shift_month(cur_year, cur_month, 1)
            end_dt = now.replace(year=ey, month=em, day=1, hour=0, minute=0, second=0, microsecond=0)

        base_role_qs = Session.objects.select_related(
            'course_subject__course',
            'course_subject__subject',
            'faculty',
        )

        if is_admin:
            role_label = 'ADMIN'
        elif is_faculty:
            role_label = 'FACULTY'
            base_role_qs = base_role_qs.filter(faculty=user)
        elif is_parent:
            role_label = 'PARENT'
            children_ids = list(
                StudentMetadata.objects.filter(
                    Q(father=user) | Q(mother=user)
                ).values_list('student_id', flat=True)
            )
            base_role_qs = base_role_qs.filter(participants__student_id__in=children_ids).distinct()
        else:
            role_label = 'STUDENT'
            base_role_qs = base_role_qs.filter(participants__student=user).distinct()

        # Build role-scoped dropdown options across accessible sessions
        faculties_list = []
        if is_admin or is_student or is_parent:
            faculties_list = list(
                base_role_qs.filter(faculty_id__isnull=False)
                .values('faculty_id', 'faculty__name', 'faculty__email')
                .distinct()
                .order_by('faculty__name', 'faculty__email')
            )

        students_list = []
        if is_admin or is_faculty:
            students_list = list(
                SessionParticipant.objects.filter(session__in=base_role_qs)
                .values('student_id', 'student__name', 'student__email')
                .distinct()
                .order_by('student__name', 'student__email')
            )

        cs_rows = list(
            base_role_qs.filter(course_subject_id__isnull=False)
            .values(
                'course_subject__course_id',
                'course_subject__course__name',
                'course_subject_id',
                'course_subject__subject__name',
            )
            .distinct()
            .order_by('course_subject__course__name', 'course_subject__subject__name')
        )
        courses_map = {}
        for r in cs_rows:
            cid = r['course_subject__course_id']
            if not cid:
                continue
            if cid not in courses_map:
                courses_map[cid] = {
                    'course_id': cid,
                    'course_name': r['course_subject__course__name'] or '',
                    'subjects': [],
                }
            courses_map[cid]['subjects'].append({
                'course_subject_id': r['course_subject_id'],
                'subject_name': r['course_subject__subject__name'] or '',
            })

        topic_rows = list(
            base_role_qs.filter(topic_id__isnull=False)
            .values(
                'topic_id',
                'topic__name',
                'course_subject_id',
                'course_subject__course_id',
                'course_subject__course__name',
                'course_subject__subject__name',
                'subtopic_id',
                'subtopic__name',
            )
            .distinct()
            .order_by('topic__name', 'subtopic__name')
        )
        topics_map = {}
        for r in topic_rows:
            tid = r['topic_id']
            if not tid:
                continue
            if tid not in topics_map:
                topics_map[tid] = {
                    'id': tid,
                    'name': r['topic__name'] or '',
                    'course_subject_id': r['course_subject_id'],
                    'course_id': r['course_subject__course_id'],
                    'course_name': r['course_subject__course__name'] or '',
                    'subject_name': r['course_subject__subject__name'] or '',
                    'subtopics': [],
                    '_seen_subtopics': set(),
                }
            stid = r['subtopic_id']
            if stid and stid not in topics_map[tid]['_seen_subtopics']:
                topics_map[tid]['_seen_subtopics'].add(stid)
                topics_map[tid]['subtopics'].append({
                    'id': stid,
                    'name': r['subtopic__name'] or '',
                })
        topics_list = [
            {k: v for k, v in item.items() if k != '_seen_subtopics'}
            for item in topics_map.values()
        ]

        qs = base_role_qs.filter(start_at__gte=start_dt, start_at__lt=end_dt)

        if faculty_id and str(faculty_id).isdigit() and (is_admin or is_student or is_parent):
            qs = qs.filter(faculty_id=int(faculty_id))
        if student_id and str(student_id).isdigit() and (is_admin or is_faculty):
            qs = qs.filter(participants__student_id=int(student_id)).distinct()

        qs = qs.prefetch_related('participants__student', 'minutes_adjustments')

        month_buckets = {
            mk: {
                'month': mk,
                'total': 0,
                'completed': 0,
                'scheduled': 0,
                'missed': 0,
                'cancelled': 0,
                'one_to_one': 0,
                'group': 0,
                'online': 0,
                'offline': 0,
                'total_minutes': 0,
                'completed_minutes': 0,
            }
            for mk in month_keys
        }

        summary = {
            'total': 0,
            'completed': 0,
            'scheduled': 0,
            'missed': 0,
            'cancelled': 0,
            'one_to_one': 0,
            'group': 0,
            'online': 0,
            'offline': 0,
            'total_minutes': 0,
            'completed_minutes': 0,
        }

        by_faculty_map = {}
        by_cs_map = {}
        by_student_map = {}

        for s in qs:
            local_start = timezone.localtime(s.start_at)
            mk = local_start.strftime('%Y-%m')
            if mk not in month_buckets:
                continue

            dur = 0
            if s.end_at and s.start_at:
                dur = max(0, int((s.end_at - s.start_at).total_seconds() // 60))
            adj_mins = sum((int(a.updated_minutes or 0) - int(a.previous_minutes or 0)) for a in s.minutes_adjustments.all())

            if s.status == Session.COMPLETED:
                eff_status = 'completed'
            elif s.status == Session.CANCELLED:
                eff_status = 'cancelled'
            elif s.status == Session.SCHEDULED and s.end_at and s.end_at < timezone.now():
                eff_status = 'missed'
            else:
                eff_status = 'scheduled'

            is_1to1 = s.session_type == Session.ONE_TO_ONE
            is_online = s.mode == Session.ONLINE

            b = month_buckets[mk]
            b['total'] += 1
            b[eff_status] += 1
            b['one_to_one' if is_1to1 else 'group'] += 1
            b['online' if is_online else 'offline'] += 1
            if eff_status != 'cancelled':
                b['total_minutes'] += dur
            if eff_status == 'completed':
                b['completed_minutes'] += dur

            summary['total'] += 1
            summary[eff_status] += 1
            summary['one_to_one' if is_1to1 else 'group'] += 1
            summary['online' if is_online else 'offline'] += 1
            if eff_status != 'cancelled':
                summary['total_minutes'] += dur
            if eff_status == 'completed':
                summary['completed_minutes'] += dur

            if True:
                # Faculty Report
                fid = s.faculty_id
                if fid not in by_faculty_map:
                    by_faculty_map[fid] = {
                        'faculty_id': fid,
                        'faculty_name': (s.faculty.name if s.faculty else '') or (s.faculty.email if s.faculty else f'Faculty #{fid}'),
                        'faculty_email': s.faculty.email if s.faculty else '',
                        'total': 0,
                        'completed': 0,
                        'scheduled': 0,
                        'missed': 0,
                        'cancelled': 0,
                        'one_to_one': 0,
                        'group': 0,
                        'total_minutes': 0,
                        'adjusted_minutes': 0,
                    }
                fb = by_faculty_map[fid]
                fb['total'] += 1
                fb[eff_status] += 1
                fb['one_to_one' if is_1to1 else 'group'] += 1
                if eff_status != 'cancelled':
                    fb['total_minutes'] += dur
                    fb['adjusted_minutes'] += adj_mins

                # Course & Subject Report
                cs_id = s.course_subject_id
                c_name = s.course_subject.course.name if s.course_subject and s.course_subject.course else '—'
                sub_name = s.course_subject.subject.name if s.course_subject and s.course_subject.subject else '—'
                if cs_id not in by_cs_map:
                    by_cs_map[cs_id] = {
                        'course_subject_id': cs_id,
                        'course_name': c_name,
                        'subject_name': sub_name,
                        'total': 0,
                        'completed': 0,
                        'scheduled': 0,
                        'missed': 0,
                        'cancelled': 0,
                        'one_to_one': 0,
                        'group': 0,
                        'total_minutes': 0,
                        'adjusted_minutes': 0,
                    }
                cb = by_cs_map[cs_id]
                cb['total'] += 1
                cb[eff_status] += 1
                cb['one_to_one' if is_1to1 else 'group'] += 1
                if eff_status != 'cancelled':
                    cb['total_minutes'] += dur
                    cb['adjusted_minutes'] += adj_mins

                # Student Report
                for p in s.participants.all():
                    st_id = p.student_id
                    if st_id not in by_student_map:
                        by_student_map[st_id] = {
                            'student_id': st_id,
                            'student_name': (p.student.name if p.student else '') or (p.student.email if p.student else f'Student #{st_id}'),
                            'student_email': p.student.email if p.student else '',
                            'total_sessions': 0,
                            'completed_sessions': 0,
                            'upcoming_sessions': 0,
                            'cancelled_sessions': 0,
                            'total_minutes': 0,
                            'adjusted_minutes': 0,
                        }
                    sb = by_student_map[st_id]
                    sb['total_sessions'] += 1
                    if p.status == SessionParticipant.CANCELLED or eff_status == 'cancelled':
                        sb['cancelled_sessions'] += 1
                    elif eff_status == 'completed':
                        sb['completed_sessions'] += 1
                        sb['total_minutes'] += dur
                        sb['adjusted_minutes'] += adj_mins
                    elif eff_status == 'scheduled':
                        sb['upcoming_sessions'] += 1
                        sb['total_minutes'] += dur
                        sb['adjusted_minutes'] += adj_mins

        payload = {
            'role': role_label,
            'period': period,
            'months': [month_buckets[mk] for mk in month_keys],
            'summary': summary,
        }

        if True:
            by_faculty = []
            for fb in by_faculty_map.values():
                active_cnt = fb['total'] - fb['cancelled']
                fb['completion_rate'] = round((fb['completed'] / active_cnt) * 100) if active_cnt > 0 else 0
                by_faculty.append(fb)
            by_faculty.sort(key=lambda x: (-x['total'], x['faculty_name']))

            by_cs = sorted(by_cs_map.values(), key=lambda x: (-x['total'], x['course_name']))
            by_student = sorted(by_student_map.values(), key=lambda x: (-x['total_sessions'], x['student_name']))

            payload['faculties'] = [
                {
                    'id': f['faculty_id'],
                    'name': f['faculty__name'] or f['faculty__email'],
                    'email': f['faculty__email'],
                }
                for f in faculties_list
                if f['faculty_id']
            ]
            payload['filter_options'] = {
                'faculties': payload['faculties'],
                'students': [
                    {
                        'id': st['student_id'],
                        'name': st['student__name'] or st['student__email'],
                        'email': st['student__email'],
                    }
                    for st in students_list
                    if st['student_id']
                ],
                'courses': list(courses_map.values()),
                'topics': topics_list,
            }
            payload['reports'] = {
                'by_faculty': by_faculty,
                'by_course_subject': by_cs,
                'by_student': by_student,
            }

        return Response(payload, status=status.HTTP_200_OK)


class SessionAnalyticsExportView(APIView):
    """
    GET /api/tutoring/sessions/analytics/export/?report_type=FACULTY|COURSE|STUDENT&period=6m|12m|year&search=
    Admin-only Excel (.xlsx) export for each Analytics tab.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not (is_admin_user(request.user) or is_faculty_user(request.user) or is_student_user(request.user) or is_parent_user(request.user)):
            return Response(
                {"error_code": "FORBIDDEN", "detail": "You do not have permission to export session analytics."},
                status=status.HTTP_403_FORBIDDEN,
            )

        overview_res = SessionOverviewView().get(request)
        if overview_res.status_code != 200:
            return overview_res

        reports = overview_res.data.get('reports', {})
        report_type = (request.query_params.get('report_type') or 'FACULTY').strip().upper()
        search_q = (request.query_params.get('search') or '').strip().lower()

        wb = Workbook()
        ws = wb.active

        if report_type == 'COURSE':
            ws.title = "Course & Subject"
            headers = [
                "Course", "Subject", "Total Sessions", "1 on 1", "Group",
                "Completed", "Scheduled", "Cancelled", "Total Duration (mins)",
            ]
            raw_rows = reports.get('by_course_subject', [])
            if search_q:
                raw_rows = [
                    r for r in raw_rows
                    if search_q in (r.get('course_name') or '').lower()
                    or search_q in (r.get('subject_name') or '').lower()
                ]
            rows = [
                [
                    r.get('course_name', ''),
                    r.get('subject_name', ''),
                    r.get('total', 0),
                    r.get('one_to_one', 0),
                    r.get('group', 0),
                    r.get('completed', 0),
                    r.get('scheduled', 0),
                    r.get('cancelled', 0),
                    r.get('total_minutes', 0),
                ]
                for r in raw_rows
            ]
        elif report_type == 'STUDENT':
            ws.title = "Student Activity"
            headers = [
                "Student Name", "Student Email", "Booked Sessions",
                "Completed", "Upcoming", "Cancelled", "Total Duration (mins)",
            ]
            raw_rows = reports.get('by_student', [])
            if search_q:
                raw_rows = [
                    r for r in raw_rows
                    if search_q in (r.get('student_name') or '').lower()
                    or search_q in (r.get('student_email') or '').lower()
                ]
            rows = [
                [
                    r.get('student_name', ''),
                    r.get('student_email', ''),
                    r.get('total_sessions', 0),
                    r.get('completed_sessions', 0),
                    r.get('upcoming_sessions', 0),
                    r.get('cancelled_sessions', 0),
                    r.get('total_minutes', 0),
                ]
                for r in raw_rows
            ]
        else:
            ws.title = "Faculty Summary"
            headers = [
                "Faculty Name", "Faculty Email", "Total Sessions", "1 on 1", "Group",
                "Completed", "Scheduled", "Cancelled", "Total Duration (mins)", "Completion Rate (%)",
            ]
            raw_rows = reports.get('by_faculty', [])
            if search_q:
                raw_rows = [
                    r for r in raw_rows
                    if search_q in (r.get('faculty_name') or '').lower()
                    or search_q in (r.get('faculty_email') or '').lower()
                ]
            rows = [
                [
                    r.get('faculty_name', ''),
                    r.get('faculty_email', ''),
                    r.get('total', 0),
                    r.get('one_to_one', 0),
                    r.get('group', 0),
                    r.get('completed', 0),
                    r.get('scheduled', 0),
                    r.get('cancelled', 0),
                    r.get('total_minutes', 0),
                    r.get('completion_rate', 0),
                ]
                for r in raw_rows
            ]

        header_fill = PatternFill(start_color="0F172A", end_color="0F172A", fill_type="solid")
        header_font = Font(bold=True, color="FFFFFF", size=11)
        thin_side = Side(style="thin", color="E2E8F0")
        cell_border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)

        ws.append(headers)
        for col_idx in range(1, len(headers) + 1):
            cell = ws.cell(row=1, column=col_idx)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(horizontal="center", vertical="center")
            cell.border = cell_border

        for r_idx, row_vals in enumerate(rows, start=2):
            ws.append(row_vals)
            for c_idx in range(1, len(headers) + 1):
                cell = ws.cell(row=r_idx, column=c_idx)
                cell.border = cell_border
                if isinstance(cell.value, (int, float)):
                    cell.alignment = Alignment(horizontal="right", vertical="center")
                else:
                    cell.alignment = Alignment(horizontal="left", vertical="center")

        for col in ws.columns:
            max_len = max((len(str(c.value or "")) for c in col), default=10)
            ws.column_dimensions[col[0].column_letter].width = min(max_len + 4, 40)

        filename = f"session_analytics_{report_type.lower()}_{timezone.now().strftime('%Y-%m-%d')}.xlsx"
        response = HttpResponse(
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        )
        response["Content-Disposition"] = f'attachment; filename="{filename}"'
        wb.save(response)
        return response








