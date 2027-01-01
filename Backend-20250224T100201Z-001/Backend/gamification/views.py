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

from .models import PracticeStarRule, StarLedgerEntry, StarRedemption, StarSettings
from .permissions import (
    IsStarsAdmin,
    IsStarsAdminOrFaculty,
    IsStarsDashboardViewer,
    IsStarsParent,
    IsStarsStudent,
)
from .serializers import StarLedgerEntrySerializer, StarRedemptionSerializer
from .services import (
    adjust,
    award_full_length,
    build_rules_summary,
    format_full_length_breakdown_label,
    get_admin_weekly_history,
    get_student_weekly_history,
    get_rules_customized_flags,
    is_rules_customized,
    reset_rules_to_default,
    get_top_scorer_board,
    is_parent_of_student,
    request_redemption,
    review_redemption,
    summary,
    validate_and_save_rules,
)


def _combine_full_length_entries(raw_entries):
    """
    Combine Full Length score and completion bonus ledger entries sharing the same
    test_submission_id into one display item with a bifurcated `breakdown` list,
    while preserving chronological (newest-first) order and leaving all other entries untouched.
    """
    ordered_keys = []
    fl_groups = {}
    singles = {}

    for entry in raw_entries:
        if entry.source_type == StarLedgerEntry.FULL_LENGTH and entry.test_submission_id:
            g_key = ("FL_SUB", entry.test_submission_id)
            if g_key not in fl_groups:
                fl_groups[g_key] = []
                ordered_keys.append(g_key)
            fl_groups[g_key].append(entry)
        else:
            s_key = ("ENTRY", entry.id)
            singles[s_key] = entry
            ordered_keys.append(s_key)

    combined_items = []
    for key in ordered_keys:
        if key[0] == "ENTRY":
            data = StarLedgerEntrySerializer(singles[key]).data
            data["breakdown"] = []
            combined_items.append(data)
            continue

        group = sorted(fl_groups[key], key=lambda e: e.id)
        latest = group[-1]
        data = StarLedgerEntrySerializer(latest).data

        score_rows = [
            e for e in group if not (e.idempotency_key or "").startswith("FL_BONUS:")
        ]
        bonus_rows = [
            e for e in group if (e.idempotency_key or "").startswith("FL_BONUS:")
        ]

        total_stars = sum(e.stars for e in group)
        total_before_cap = sum(
            e.stars_before_cap if e.stars_before_cap is not None else e.stars
            for e in group
        )

        breakdown = []
        if score_rows:
            score_stars = sum(e.stars for e in score_rows)
            if score_stars != 0:
                breakdown.append(
                    {
                        "component": "SCORE",
                        "label": format_full_length_breakdown_label(
                            score_rows[-1].rule_label, is_bonus=False
                        ),
                        "stars": score_stars,
                    }
                )

        if bonus_rows:
            bonus_stars = sum(e.stars for e in bonus_rows)
            if bonus_stars != 0:
                breakdown.append(
                    {
                        "component": "COMPLETION_BONUS",
                        "label": format_full_length_breakdown_label(
                            bonus_rows[-1].rule_label, is_bonus=True
                        ),
                        "stars": bonus_stars,
                    }
                )

        meaningful_notes = []
        for e in score_rows:
            txt = (e.reason or "").strip()
            if txt and txt not in meaningful_notes:
                meaningful_notes.append(txt)

        data["stars"] = total_stars
        data["stars_before_cap"] = total_before_cap
        data["score"] = latest.score
        data["breakdown"] = breakdown
        data["reason"] = " | ".join(meaningful_notes)
        if breakdown:
            data["rule_label"] = " + ".join(b["label"] for b in breakdown)

        combined_items.append(data)

    return combined_items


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

    raw_entries = list(qs.order_by("-created_at", "-id"))
    combined_items = _combine_full_length_entries(raw_entries)

    paginator = CustomPageNumberPagination()
    page = paginator.paginate_queryset(combined_items, request)
    return paginator.get_paginated_response(page)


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
            try:
                award_full_length(sub.id)
            except Exception:
                pass
            entries = list(
                StarLedgerEntry.objects.filter(
                    student=request.user,
                    test_submission=sub,
                    source_type=StarLedgerEntry.FULL_LENGTH,
                    entry_type__in=[StarLedgerEntry.EARN, StarLedgerEntry.ADJUSTMENT],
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
                    source_type=StarLedgerEntry.PRACTICE,
                    entry_type__in=[StarLedgerEntry.EARN, StarLedgerEntry.ADJUSTMENT],
                ).order_by("id")
            )

        if not entries:
            return Response(
                {
                    "awarded": False,
                    "stars_earned": 0,
                    "stars_before_cap": 0,
                    "rule_label": None,
                    "breakdown": [],
                },
                status=status.HTTP_200_OK,
            )

        total_earned = sum(e.stars for e in entries)
        total_before_cap = sum(
            e.stars_before_cap if e.stars_before_cap is not None else e.stars
            for e in entries
        )

        breakdown = []
        if test_submission_id:
            score_entries = [
                e for e in entries if not (e.idempotency_key or "").startswith("FL_BONUS:")
            ]
            bonus_entries = [
                e for e in entries if (e.idempotency_key or "").startswith("FL_BONUS:")
            ]

            score_stars = sum(e.stars for e in score_entries)
            score_before_cap = sum(
                e.stars_before_cap if e.stars_before_cap is not None else e.stars
                for e in score_entries
            )
            if score_entries and score_stars > 0:
                latest_score_entry = score_entries[-1]
                breakdown.append(
                    {
                        "component": "SCORE",
                        "label": format_full_length_breakdown_label(
                            latest_score_entry.rule_label, is_bonus=False
                        ),
                        "stars": score_stars,
                        "stars_before_cap": score_before_cap,
                        "score": latest_score_entry.score,
                    }
                )

            for be in bonus_entries:
                if be.stars > 0:
                    breakdown.append(
                        {
                            "component": "COMPLETION_BONUS",
                            "label": format_full_length_breakdown_label(
                                be.rule_label, is_bonus=True
                            ),
                            "stars": be.stars,
                            "stars_before_cap": (
                                be.stars_before_cap
                                if be.stars_before_cap is not None
                                else be.stars
                            ),
                            "score": be.score,
                        }
                    )

            labels = []
            if score_entries and score_stars > 0 and score_entries[-1].rule_label:
                labels.append(score_entries[-1].rule_label)
            for be in bonus_entries:
                if be.stars > 0 and be.rule_label:
                    labels.append(be.rule_label)
        else:
            pt_stars = sum(e.stars for e in entries)
            pt_before_cap = sum(
                e.stars_before_cap if e.stars_before_cap is not None else e.stars
                for e in entries
            )
            latest_pt_entry = entries[-1]
            if pt_stars > 0:
                breakdown.append(
                    {
                        "component": "PRACTICE",
                        "label": latest_pt_entry.rule_label or "Practice Test",
                        "stars": pt_stars,
                        "stars_before_cap": pt_before_cap,
                        "score": latest_pt_entry.score,
                    }
                )
            labels = (
                [latest_pt_entry.rule_label]
                if pt_stars > 0 and latest_pt_entry.rule_label
                else []
            )

        return Response(
            {
                "awarded": total_earned > 0,
                "stars_earned": max(0, total_earned),
                "stars_before_cap": max(0, total_before_cap),
                "rule_label": " + ".join(labels) if labels else None,
                "breakdown": breakdown,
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

        earned_q = Q(star_entries__entry_type__in=[StarLedgerEntry.EARN, StarLedgerEntry.ADJUSTMENT])
        qs = qs.annotate(
            total_stars=Coalesce(Sum("star_entries__stars"), 0),
            lifetime_earned_stars=Coalesce(
                Sum("star_entries__stars", filter=earned_q), 0
            ),
            total_redeemed_raw=Coalesce(
                Sum("star_entries__stars", filter=Q(star_entries__entry_type=StarLedgerEntry.REDEEM)), 0
            ),
            full_length_stars=Coalesce(
                Sum(
                    "star_entries__stars",
                    filter=earned_q & Q(star_entries__source_type=StarLedgerEntry.FULL_LENGTH),
                ),
                0,
            ),
            practice_stars=Coalesce(
                Sum(
                    "star_entries__stars",
                    filter=earned_q & Q(star_entries__source_type=StarLedgerEntry.PRACTICE),
                ),
                0,
            ),
            manual_stars=Coalesce(
                Sum(
                    "star_entries__stars",
                    filter=earned_q & Q(star_entries__source_type=StarLedgerEntry.MANUAL),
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
                    "lifetime_earned_stars": u.lifetime_earned_stars or 0,
                    "total_redeemed_stars": abs(u.total_redeemed_raw or 0),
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
        return Response(
            {
                "detail": "Manual star adjustments are disabled. Admins cannot add or deduct student stars."
            },
            status=status.HTTP_403_FORBIDDEN,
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
        customized_flags = get_rules_customized_flags(settings_obj)
        data["is_customized"] = customized_flags["any"]
        data["customized_by_section"] = customized_flags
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


class AdminStarRulesResetView(APIView):
    """Restore Full Length Score Ranges (all or single category) and/or Practice Test Rules to system defaults."""

    permission_classes = [IsAuthenticated, IsStarsAdmin]

    def post(self, request):
        scope = request.data.get("scope", "all")
        category = request.data.get("category")
        try:
            reset_rules_to_default(request.user, scope=scope, category=category)
        except ValidationError as exc:
            msg = exc.messages[0] if hasattr(exc, "messages") and exc.messages else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)
        payload = AdminStarRulesView()._build_payload()
        return Response(payload, status=status.HTTP_200_OK)


class TopScorerBoardView(APIView):
    """
    Top 3 Scorer Board (Weekly & Monthly) visible across Student, Parent, Faculty, and Admin.
    Privacy-safe: returns Top 3 + viewer-appropriate standing without leaking #4+ peers.
    """

    permission_classes = [IsAuthenticated, IsStarsDashboardViewer]

    def get(self, request):
        period = (request.query_params.get("period") or "weekly").strip().lower()
        if period not in ("weekly", "monthly"):
            return Response(
                {"detail": "period must be 'weekly' or 'monthly'."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        course_id_param = (request.query_params.get("course_id") or "").strip()
        course_id = None
        if course_id_param:
            try:
                course_id = int(course_id_param)
            except ValueError:
                return Response(
                    {"detail": "Invalid course_id."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        data = get_top_scorer_board(
            request.user,
            period=period,
            course_id=course_id,
        )
        return Response(data, status=status.HTTP_200_OK)


class AdminTopScorerWeeklyHistoryView(APIView):
    """Admin-only last 6 months of completed Wednesday-Tuesday Top 3 history, grouped month-wise."""

    permission_classes = [IsAuthenticated, IsStarsAdmin]

    def get(self, request):
        months_param = request.query_params.get("months", 6)
        try:
            months = int(months_param)
        except (TypeError, ValueError):
            months = 6
        data = get_admin_weekly_history(months=months)
        return Response(data, status=status.HTTP_200_OK)


class StudentMyTopScorerWeeklyHistoryView(APIView):
    """Student-only last 6 months of own Top 3 weekly leaderboard placements (Wednesday-Tuesday)."""

    permission_classes = [IsAuthenticated, IsStarsStudent]

    def get(self, request):
        months_param = request.query_params.get("months", 6)
        try:
            months = int(months_param)
        except (TypeError, ValueError):
            months = 6
        data = get_student_weekly_history(request.user, months=months)
        return Response(data, status=status.HTTP_200_OK)


class ParentChildTopScorerWeeklyHistoryView(APIView):
    """Parent-only last 6 months of a linked child's Top 3 weekly leaderboard placements (Wednesday-Tuesday)."""

    permission_classes = [IsAuthenticated, IsStarsParent]

    def get(self, request, student_id):
        child = get_object_or_404(User, pk=student_id, role__name__iexact="student")
        if not is_parent_of_student(request.user, child.id):
            return Response(
                {"detail": "You are not authorized to view this student's leaderboard history."},
                status=status.HTTP_403_FORBIDDEN,
            )
        months_param = request.query_params.get("months", 6)
        try:
            months = int(months_param)
        except (TypeError, ValueError):
            months = 6
        data = get_student_weekly_history(child, months=months)
        return Response(data, status=status.HTTP_200_OK)


class StudentRedemptionsView(APIView):
    permission_classes = [IsAuthenticated, IsStarsStudent]

    def get(self, request):
        qs = StarRedemption.objects.filter(student=request.user).select_related(
            "student", "reviewed_by"
        )
        serializer = StarRedemptionSerializer(qs, many=True, context={"request": request})
        return Response({"results": serializer.data}, status=status.HTTP_200_OK)

    def post(self, request):
        reward_note = request.data.get("reward_note", "")
        try:
            redemption = request_redemption(request.user, reward_note=reward_note)
        except ValidationError as exc:
            msg = exc.messages[0] if hasattr(exc, "messages") and exc.messages else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        return Response(
            {
                "redemption": StarRedemptionSerializer(
                    redemption, context={"request": request}
                ).data,
                "summary": summary(request.user),
            },
            status=status.HTTP_201_CREATED,
        )


class ParentChildRedemptionsView(APIView):
    permission_classes = [IsAuthenticated, IsStarsParent]

    def get(self, request, student_id):
        child = get_object_or_404(User, pk=student_id, role__name__iexact="student")
        if not is_parent_of_student(request.user, child.id):
            return Response(
                {"detail": "You are not authorized to view this student's redemptions."},
                status=status.HTTP_403_FORBIDDEN,
            )
        qs = StarRedemption.objects.filter(student=child).select_related(
            "student", "reviewed_by"
        )
        serializer = StarRedemptionSerializer(qs, many=True, context={"request": request})
        return Response({"results": serializer.data}, status=status.HTTP_200_OK)


class StaffRedemptionsListView(APIView):
    permission_classes = [IsAuthenticated, IsStarsAdminOrFaculty]

    def get(self, request):
        qs = StarRedemption.objects.select_related("student", "reviewed_by")

        status_filter = (request.query_params.get("status") or "").strip().upper()
        if status_filter and status_filter != "ALL":
            if status_filter in (
                StarRedemption.PENDING,
                StarRedemption.APPROVED,
                StarRedemption.REJECTED,
            ):
                qs = qs.filter(status=status_filter)

        student_id = (request.query_params.get("student_id") or "").strip()
        if student_id:
            try:
                qs = qs.filter(student_id=int(student_id))
            except ValueError:
                return Response(
                    {"detail": "Invalid student_id."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        search = (request.query_params.get("search") or "").strip()
        if search:
            qs = qs.filter(
                Q(student__name__icontains=search)
                | Q(student__email__icontains=search)
                | Q(reward_note__icontains=search)
            )

        paginator = CustomPageNumberPagination()
        page = paginator.paginate_queryset(qs, request)
        serializer = StarRedemptionSerializer(page, many=True, context={"request": request})
        resp = paginator.get_paginated_response(serializer.data)
        resp.data["pending_count"] = StarRedemption.objects.filter(
            status=StarRedemption.PENDING
        ).count()
        return resp


class AdminReviewRedemptionView(APIView):
    permission_classes = [IsAuthenticated, IsStarsAdmin]

    def post(self, request, redemption_id):
        return Response(
            {
                "detail": "Admin approval is not required; students redeem stars directly."
            },
            status=status.HTTP_400_BAD_REQUEST,
        )
