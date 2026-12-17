from django.core.exceptions import ValidationError
from django.db.models import Max, Q, Sum
from django.db.models.functions import Coalesce
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from course_manager.models import Course, CourseEnrollment
from sTest.utils import CustomPageNumberPagination
from test_manager.models import PracticeTest, TestSubmission
from user_manager.models import StudentMetadata, User

from .models import PracticeStarRule, StarLedgerEntry, StarSettings
from .permissions import (
    IsStarsAdmin,
    IsStarsAdminOrFaculty,
    IsStarsParent,
    IsStarsStudent,
)
from .serializers import StarLedgerEntrySerializer
from .services import (
    adjust,
    build_rules_summary,
    is_parent_of_student,
    summary,
    validate_and_save_rules,
)


def _paginated_entries_response(request, student):
    qs = StarLedgerEntry.objects.filter(student=student).select_related(
        "test",
        "test_submission",
        "practice_test",
        "practice_test__course_subject__course",
        "practice_test__course_subject__subject",
        "created_by",
    )

    source_type = (request.query_params.get("source_type") or "").strip().upper()
    if source_type and source_type != "ALL":
        if source_type in (
            StarLedgerEntry.FULL_LENGTH,
            StarLedgerEntry.PRACTICE,
            StarLedgerEntry.MANUAL,
        ):
            qs = qs.filter(source_type=source_type)

    qs = qs.order_by("-created_at", "-id")
    paginator = CustomPageNumberPagination()
    page = paginator.paginate_queryset(qs, request)
    serializer = StarLedgerEntrySerializer(page, many=True)
    return paginator.get_paginated_response(serializer.data)


def _student_courses_map(student_ids):
    enrollments = (
        CourseEnrollment.objects.filter(student_id__in=student_ids)
        .select_related("course")
        .order_by("course__name")
    )
    courses_map = {}
    for enr in enrollments:
        courses_map.setdefault(enr.student_id, []).append(
            {"id": enr.course_id, "name": enr.course.name}
        )
    return courses_map


class StudentMyStarsView(APIView):
    permission_classes = [IsAuthenticated, IsStarsStudent]

    def get(self, request):
        data = summary(request.user)
        return Response(data, status=status.HTTP_200_OK)


class StudentMyStarEntriesView(APIView):
    permission_classes = [IsAuthenticated, IsStarsStudent]

    def get(self, request):
        return _paginated_entries_response(request, request.user)


class StudentAwardStatusView(APIView):
    """Lightweight poll/fetch for the result-screen 'You earned N stars' banner."""

    permission_classes = [IsAuthenticated, IsStarsStudent]

    def get(self, request):
        test_submission_id = request.query_params.get("test_submission_id")
        practice_test_id = request.query_params.get("practice_test_id")

        if not test_submission_id and not practice_test_id:
            return Response(
                {"detail": "test_submission_id or practice_test_id is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        entries = []
        if test_submission_id:
            sub = get_object_or_404(TestSubmission, pk=test_submission_id)
            if sub.student_id != request.user.id:
                return Response(
                    {"detail": "Not authorized."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            entries = list(
                StarLedgerEntry.objects.filter(
                    student=request.user,
                    test_submission=sub,
                    entry_type=StarLedgerEntry.EARN,
                ).order_by("id")
            )
        elif practice_test_id:
            pt = get_object_or_404(PracticeTest, pk=practice_test_id)
            if pt.student_id != request.user.id:
                return Response(
                    {"detail": "Not authorized."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            entries = list(
                StarLedgerEntry.objects.filter(
                    student=request.user,
                    practice_test=pt,
                    entry_type=StarLedgerEntry.EARN,
                ).order_by("id")
            )

        if not entries:
            return Response(
                {"awarded": False, "stars_earned": 0, "stars_before_cap": 0, "rule_label": None},
                status=status.HTTP_200_OK,
            )

        total_earned = sum(e.stars for e in entries)
        total_before_cap = sum(
            e.stars_before_cap if e.stars_before_cap is not None else e.stars
            for e in entries
        )
        labels = [e.rule_label for e in entries if e.rule_label]

        return Response(
            {
                "awarded": total_earned > 0,
                "stars_earned": total_earned,
                "stars_before_cap": total_before_cap,
                "rule_label": " + ".join(labels) if labels else None,
            },
            status=status.HTTP_200_OK,
        )


class ParentChildrenStarsListView(APIView):
    permission_classes = [IsAuthenticated, IsStarsParent]

    def get(self, request):
        child_ids = list(
            StudentMetadata.objects.filter(
                Q(father=request.user) | Q(mother=request.user)
            )
            .values_list("student_id", flat=True)
            .distinct()
        )
        children_qs = (
            User.objects.filter(id__in=child_ids, is_active=True)
            .order_by("name", "id")
        )
        courses_map = _student_courses_map(child_ids)
        results = []
        for child in children_qs:
            child_summary = summary(child)
            child_summary["courses"] = courses_map.get(child.id, [])
            results.append(child_summary)

        return Response({"children": results}, status=status.HTTP_200_OK)


class ParentChildStarsDetailView(APIView):
    permission_classes = [IsAuthenticated, IsStarsParent]

    def get(self, request, student_id):
        child = get_object_or_404(User, pk=student_id, role__name__iexact="student")
        if not is_parent_of_student(request.user, child.id):
            return Response(
                {"detail": "You are not authorized to view this student's stars."},
                status=status.HTTP_403_FORBIDDEN,
            )
        data = summary(child)
        data["courses"] = _student_courses_map([child.id]).get(child.id, [])
        return Response(data, status=status.HTTP_200_OK)


class ParentChildStarEntriesView(APIView):
    permission_classes = [IsAuthenticated, IsStarsParent]

    def get(self, request, student_id):
        child = get_object_or_404(User, pk=student_id, role__name__iexact="student")
        if not is_parent_of_student(request.user, child.id):
            return Response(
                {"detail": "You are not authorized to view this student's stars."},
                status=status.HTTP_403_FORBIDDEN,
            )
        return _paginated_entries_response(request, child)


class StaffStudentsStarsListView(APIView):
    """Admin and Faculty table of students' star balances (no rank column)."""

    permission_classes = [IsAuthenticated, IsStarsAdminOrFaculty]

    def get(self, request):
        qs = User.objects.filter(role__name__iexact="student", is_active=True)

        search = (request.query_params.get("search") or "").strip()
        if search:
            qs = qs.filter(Q(name__icontains=search) | Q(email__icontains=search))

        course_id = (request.query_params.get("course_id") or "").strip()
        if course_id:
            try:
                cid = int(course_id)
                enrolled_ids = CourseEnrollment.objects.filter(course_id=cid).values_list(
                    "student_id", flat=True
                )
                qs = qs.filter(id__in=enrolled_ids)
            except ValueError:
                return Response(
                    {"detail": "Invalid course_id."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        qs = qs.annotate(
            total_stars=Coalesce(Sum("star_entries__stars"), 0),
            full_length_stars=Coalesce(
                Sum(
                    "star_entries__stars",
                    filter=Q(star_entries__source_type=StarLedgerEntry.FULL_LENGTH),
                ),
                0,
            ),
            practice_stars=Coalesce(
                Sum(
                    "star_entries__stars",
                    filter=Q(star_entries__source_type=StarLedgerEntry.PRACTICE),
                ),
                0,
            ),
            manual_stars=Coalesce(
                Sum(
                    "star_entries__stars",
                    filter=Q(star_entries__source_type=StarLedgerEntry.MANUAL),
                ),
                0,
            ),
            last_earned_at=Max("star_entries__created_at"),
        )

        sort_by = (request.query_params.get("sort_by") or "name").strip().lower()
        sort_dir = (request.query_params.get("sort_dir") or "asc").strip().lower()
        prefix = "-" if sort_dir == "desc" else ""

        if sort_by == "stars":
            qs = qs.order_by(f"{prefix}total_stars", "name", "id")
        else:
            qs = qs.order_by(f"{prefix}name", "id")

        paginator = CustomPageNumberPagination()
        page = paginator.paginate_queryset(qs, request)

        settings_obj = StarSettings.get_solo()
        max_stars = max(1, settings_obj.max_stars)
        student_ids = [u.id for u in page]
        courses_map = _student_courses_map(student_ids)

        rows = []
        for u in page:
            bal = u.total_stars or 0
            rows.append(
                {
                    "student_id": u.id,
                    "student_name": u.name or u.email,
                    "student_email": u.email,
                    "courses": courses_map.get(u.id, []),
                    "balance": bal,
                    "max_stars": max_stars,
                    "progress_percent": round(
                        min(100.0, max(0.0, (bal / max_stars) * 100.0)), 1
                    ),
                    "full_length_stars": u.full_length_stars or 0,
                    "practice_stars": u.practice_stars or 0,
                    "manual_stars": u.manual_stars or 0,
                    "last_earned_at": u.last_earned_at,
                }
            )

        resp = paginator.get_paginated_response(rows)
        resp.data["max_stars"] = max_stars
        return resp


class StaffStudentStarsDetailView(APIView):
    permission_classes = [IsAuthenticated, IsStarsAdminOrFaculty]

    def get(self, request, student_id):
        student = get_object_or_404(User, pk=student_id, role__name__iexact="student")
        data = summary(student)
        data["courses"] = _student_courses_map([student.id]).get(student.id, [])
        return Response(data, status=status.HTTP_200_OK)


class StaffStudentStarEntriesView(APIView):
    permission_classes = [IsAuthenticated, IsStarsAdminOrFaculty]

    def get(self, request, student_id):
        student = get_object_or_404(User, pk=student_id, role__name__iexact="student")
        return _paginated_entries_response(request, student)


class AdminAdjustStudentStarsView(APIView):
    permission_classes = [IsAuthenticated, IsStarsAdmin]

    def post(self, request, student_id):
        student = get_object_or_404(User, pk=student_id, role__name__iexact="student")
        stars = request.data.get("stars")
        reason = request.data.get("reason", "")

        try:
            entry = adjust(request.user, student, stars, reason)
        except ValidationError as exc:
            msg = exc.messages[0] if hasattr(exc, "messages") and exc.messages else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        updated_summary = summary(student)
        updated_summary["courses"] = _student_courses_map([student.id]).get(student.id, [])
        return Response(
            {
                "entry": StarLedgerEntrySerializer(entry).data,
                "summary": updated_summary,
            },
            status=status.HTTP_201_CREATED,
        )


class AdminStarRulesView(APIView):
    permission_classes = [IsAuthenticated, IsStarsAdmin]

    def _build_payload(self, warnings=None):
        settings_obj = StarSettings.get_solo()
        data = build_rules_summary(settings_obj)
        data["updated_by_name"] = (
            (settings_obj.updated_by.name or settings_obj.updated_by.email)
            if settings_obj.updated_by
            else None
        )
        data["updated_at"] = settings_obj.updated_at
        data["all_courses"] = list(Course.objects.order_by("name").values("id", "name"))
        # Flag any practice modes used in DB without a configured active rule
        known_rule_modes = set(PracticeStarRule.objects.values_list("mode_key", flat=True))
        observed_modes = set(
            PracticeTest.objects.exclude(question_mode__isnull=True)
            .exclude(question_mode="")
            .values_list("question_mode", flat=True)
            .distinct()
        )
        data["unconfigured_practice_modes"] = sorted(observed_modes - known_rule_modes)
        data["warnings"] = warnings or []
        return data

    def get(self, request):
        return Response(self._build_payload(), status=status.HTTP_200_OK)

    def put(self, request):
        try:
            _, warnings = validate_and_save_rules(request.user, request.data)
        except ValidationError as exc:
            msg = exc.messages[0] if hasattr(exc, "messages") and exc.messages else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        return Response(self._build_payload(warnings=warnings), status=status.HTTP_200_OK)
