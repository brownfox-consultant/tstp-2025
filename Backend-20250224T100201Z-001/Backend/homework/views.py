import json
import mimetypes
from decimal import Decimal, InvalidOperation

from django.core.files.base import ContentFile
from django.db import transaction
from django.db.models import Q
from django.http import FileResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import status
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from course_manager.models import (
    CourseEnrollment,
    CourseSubjects,
    FacultyCourseSubject,
    Material,
    SubTopic,
    Topic,
)
from test_manager.models import PracticeTest, Test
from tutoring.models import Session, SessionParticipant
from user_manager.models import User

from .models import (
    Homework,
    HomeworkAttachment,
    HomeworkSubmission,
    HomeworkSubmissionFile,
    HomeworkSubmissionHistory,
)
from .notifications import (
    notify_homework_graded,
    notify_homework_published,
    notify_homework_reminder,
    notify_homework_submitted,
    notify_resubmission_requested,
)
from .permissions import (
    HasHomeworkAccess,
    IsHomeworkAdminOrFaculty,
    IsHomeworkStudent,
    faculty_can_manage_homework,
    get_faculty_course_subject_ids,
    get_parent_child_ids,
    get_role_name,
)
from .serializers import (
    HomeworkSubmissionSerializer,
    HomeworkSummarySerializer,
    serialize_submission_file,
    validate_file_size,
    validate_marking_criteria_payload,
)


def _parse_bool(val, default=False):
    if val is None or val == "":
        return default
    if isinstance(val, bool):
        return val
    return str(val).strip().lower() in ("true", "1", "yes", "on")


def _parse_dt(val):
    if not val or val in ("null", "None"):
        return None
    dt = parse_datetime(str(val))
    if dt is None:
        return None
    if timezone.is_naive(dt):
        dt = timezone.make_aware(dt, timezone.get_current_timezone())
    return dt


def _parse_int_list(val):
    if val is None or val == "":
        return []
    if isinstance(val, list):
        out = []
        for x in val:
            try:
                out.append(int(x))
            except (TypeError, ValueError):
                pass
        return out
    s = str(val).strip()
    if s.startswith("["):
        try:
            parsed = json.loads(s)
            if isinstance(parsed, list):
                return [int(x) for x in parsed if str(x).strip().isdigit()]
        except Exception:
            pass
    out = []
    for part in s.split(","):
        part = part.strip()
        if part.isdigit():
            out.append(int(part))
    return out


def _parse_json_list(val):
    if val is None or val == "":
        return []
    if isinstance(val, list):
        return val
    try:
        parsed = json.loads(str(val))
        return parsed if isinstance(parsed, list) else []
    except Exception:
        return []


def _parse_decimal(val):
    if val is None or val in ("", "null", "None"):
        return None
    try:
        return Decimal(str(val))
    except (InvalidOperation, ValueError, TypeError):
        return None


def _resolve_target_student_ids(audience_type, course_subject, session_obj, selected_ids):
    if audience_type == Homework.AUDIENCE_SESSION:
        if not session_obj:
            return []
        return list(
            SessionParticipant.objects.filter(
                session=session_obj, status=SessionParticipant.BOOKED
            ).values_list("student_id", flat=True)
        )
    if audience_type == Homework.AUDIENCE_COURSE:
        return list(
            CourseEnrollment.objects.filter(
                course=course_subject.course, student__is_active=True
            ).values_list("student_id", flat=True)
        )
    # SELECTED_STUDENTS
    return list(
        User.objects.filter(
            id__in=selected_ids, is_active=True, role__name__iexact="student"
        ).values_list("id", flat=True)
    )


def _attach_files_to_homework(homework, files_list, user):
    created = []
    for f in files_list:
        validate_file_size(f)
        att = HomeworkAttachment.objects.create(
            homework=homework,
            file=f,
            original_filename=getattr(f, "name", "")[:255],
            file_size=getattr(f, "size", 0) or 0,
            content_type=(getattr(f, "content_type", "") or mimetypes.guess_type(getattr(f, "name", ""))[0] or "")[:150],
            uploaded_by=user,
        )
        created.append(att)
    return created


def _attach_files_to_submission(submission, files_list, file_role, user):
    created = []
    for f in files_list:
        validate_file_size(f)
        sf = HomeworkSubmissionFile.objects.create(
            submission=submission,
            file_role=file_role,
            file=f,
            original_filename=getattr(f, "name", "")[:255],
            file_size=getattr(f, "size", 0) or 0,
            content_type=(getattr(f, "content_type", "") or mimetypes.guess_type(getattr(f, "name", ""))[0] or "")[:150],
            uploaded_by=user,
        )
        created.append(sf)
    return created


def _record_submission_history(
    submission,
    action,
    actor,
    note="",
    is_late=False,
    marks_obtained=None,
    criteria_scores=None,
    files=None,
    created_at=None,
):
    snapshot = [
        {
            "id": sf.id,
            "file_role": sf.file_role,
            "original_filename": sf.original_filename or sf.file.name.split("/")[-1],
            "file_size": sf.file_size,
            "url": f"/api/homework/files/submission/{sf.id}/",
        }
        for sf in (files or [])
    ]
    return HomeworkSubmissionHistory.objects.create(
        submission=submission,
        action=action,
        actor=actor,
        note=note or "",
        is_late=bool(is_late),
        marks_obtained=marks_obtained,
        criteria_scores=criteria_scores or [],
        files_snapshot=snapshot,
        created_at=created_at or timezone.now(),
    )


def _can_view_best_solutions(hw, viewer_subs=None, now=None):
    """Option A visibility rule:
    Other students/parents see Best Solutions only after the homework is Closed/Archived,
    its due date has passed, or their own submission is Graded.
    """
    if hw.status == Homework.STATUS_DRAFT:
        return False
    if hw.status in (Homework.STATUS_CLOSED, Homework.STATUS_ARCHIVED):
        return True
    now = now or timezone.now()
    if hw.due_at is not None and now >= hw.due_at:
        return True
    if viewer_subs:
        return any(s.status == HomeworkSubmission.STATUS_GRADED for s in viewer_subs)
    return False


def _get_best_solutions_map(hw_ids):
    if not hw_ids:
        return {}
    qs = (
        HomeworkSubmission.objects.filter(
            homework_id__in=hw_ids,
            is_best_solution=True,
            status=HomeworkSubmission.STATUS_GRADED,
        )
        .prefetch_related("files")
        .order_by("id")
    )
    out = {}
    for bs in qs:
        out.setdefault(bs.homework_id, []).append(bs)
    return out


def _serialize_best_solutions_for_viewer(hw, best_subs, viewer_subs=None, now=None):
    """Option B privacy rule: strictly anonymous (no name, email, marks, feedback, or corrected files)."""
    if not best_subs or not _can_view_best_solutions(hw, viewer_subs=viewer_subs, now=now):
        return []
    own_ids = {s.id for s in (viewer_subs or [])}
    others = [bs for bs in best_subs if bs.id not in own_ids]
    if not others:
        return []
    total = len(others)
    out = []
    for idx, bs in enumerate(others, start=1):
        student_files = [
            serialize_submission_file(f)
            for f in bs.files.all()
            if f.file_role == HomeworkSubmissionFile.ROLE_STUDENT
        ]
        out.append(
            {
                "id": bs.id,
                "label": "Sample Best Solution" if total == 1 else f"Sample Best Solution #{idx}",
                "student_note": bs.student_note,
                "student_files": student_files,
            }
        )
    return out


def _build_homework_queryset():
    return Homework.objects.select_related(
        "course_subject",
        "course_subject__course",
        "course_subject__subject",
        "topic",
        "subtopic",
        "session",
        "session__course_subject__subject",
        "faculty",
        "linked_material",
        "linked_practice_test",
        "linked_test",
    ).prefetch_related(
        "attachments",
        "submissions",
        "submissions__student",
        "submissions__files",
        "submissions__history",
        "submissions__history__actor",
    )


class HomeworkMetaView(APIView):
    """Role-scoped metadata for dropdowns in Assign Homework form & filters."""

    permission_classes = [HasHomeworkAccess]

    def get(self, request):
        user = request.user
        role = get_role_name(user)

        if role == "admin":
            cs_qs = CourseSubjects.objects.select_related("course", "subject").order_by(
                "course__name", "subject__name"
            )
            sessions_qs = Session.objects.select_related(
                "course_subject", "course_subject__course", "course_subject__subject", "faculty"
            ).exclude(status=Session.CANCELLED).order_by("-start_at")[:150]
            students_qs = User.objects.filter(
                role__name__iexact="student", is_active=True
            ).order_by("name", "email")
            faculty_qs = User.objects.filter(
                role__name__iexact="faculty", is_active=True
            ).order_by("name", "email")
        elif role == "faculty":
            cs_ids = get_faculty_course_subject_ids(user)
            cs_qs = CourseSubjects.objects.filter(id__in=cs_ids).select_related(
                "course", "subject"
            ).order_by("course__name", "subject__name")
            sessions_qs = Session.objects.filter(faculty=user).select_related(
                "course_subject", "course_subject__course", "course_subject__subject", "faculty"
            ).exclude(status=Session.CANCELLED).order_by("-start_at")[:150]
            course_ids = list(cs_qs.values_list("course_id", flat=True).distinct())
            students_qs = User.objects.filter(
                role__name__iexact="student",
                is_active=True,
                course_enrollments__course_id__in=course_ids,
            ).distinct().order_by("name", "email")
            faculty_qs = User.objects.filter(id=user.id)
        elif role == "parent":
            child_ids = get_parent_child_ids(user)
            students_qs = User.objects.filter(id__in=child_ids).order_by("name", "email")
            course_ids = list(
                CourseEnrollment.objects.filter(student_id__in=child_ids).values_list(
                    "course_id", flat=True
                ).distinct()
            )
            cs_qs = CourseSubjects.objects.filter(course_id__in=course_ids).select_related(
                "course", "subject"
            )
            return Response(
                {
                    "role": role,
                    "children": [
                        {"id": s.id, "name": s.name or s.email, "email": s.email}
                        for s in students_qs
                    ],
                    "course_subjects": [
                        {
                            "id": cs.id,
                            "course_id": cs.course_id,
                            "subject_id": cs.subject_id,
                            "course_name": cs.course.name,
                            "subject_name": cs.subject.name,
                            "label": f"{cs.course.name} — {cs.subject.name}",
                        }
                        for cs in cs_qs
                    ],
                },
                status=status.HTTP_200_OK,
            )
        else:
            # student
            course_ids = list(
                CourseEnrollment.objects.filter(student=user).values_list(
                    "course_id", flat=True
                ).distinct()
            )
            cs_qs = CourseSubjects.objects.filter(course_id__in=course_ids).select_related(
                "course", "subject"
            )
            return Response(
                {
                    "role": role,
                    "course_subjects": [
                        {
                            "id": cs.id,
                            "course_id": cs.course_id,
                            "subject_id": cs.subject_id,
                            "course_name": cs.course.name,
                            "subject_name": cs.subject.name,
                            "label": f"{cs.course.name} — {cs.subject.name}",
                        }
                        for cs in cs_qs
                    ],
                },
                status=status.HTTP_200_OK,
            )

        cs_ids_list = list(cs_qs.values_list("id", flat=True))
        topics_qs = Topic.objects.filter(course_subject_id__in=cs_ids_list).order_by("name")
        subtopics_qs = SubTopic.objects.filter(topic__course_subject_id__in=cs_ids_list).order_by("name")
        materials_qs = Material.objects.filter(course_subject_id__in=cs_ids_list).order_by("name")[:200]
        course_ids_all = list(cs_qs.values_list("course_id", flat=True).distinct())
        tests_qs = Test.objects.filter(course_id__in=course_ids_all, is_active=True).order_by("-created_at")[:100]

        enrollments_by_student = {}
        for enr in CourseEnrollment.objects.filter(
            student_id__in=list(students_qs.values_list("id", flat=True))
        ).values("student_id", "course_id"):
            enrollments_by_student.setdefault(enr["student_id"], []).append(enr["course_id"])

        session_participants_map = {}
        for sp in SessionParticipant.objects.filter(
            session_id__in=[s.id for s in sessions_qs], status=SessionParticipant.BOOKED
        ).values("session_id", "student_id"):
            session_participants_map.setdefault(sp["session_id"], []).append(sp["student_id"])

        return Response(
            {
                "role": role,
                "max_file_size_mb": 25,
                "course_subjects": [
                    {
                        "id": cs.id,
                        "course_id": cs.course_id,
                        "subject_id": cs.subject_id,
                        "course_name": cs.course.name,
                        "subject_name": cs.subject.name,
                        "label": f"{cs.course.name} — {cs.subject.name}",
                    }
                    for cs in cs_qs
                ],
                "topics": [
                    {"id": t.id, "name": t.name, "course_subject_id": t.course_subject_id}
                    for t in topics_qs
                ],
                "subtopics": [
                    {"id": st.id, "name": st.name, "topic_id": st.topic_id}
                    for st in subtopics_qs
                ],
                "students": [
                    {
                        "id": s.id,
                        "name": s.name or s.email,
                        "email": s.email,
                        "course_ids": enrollments_by_student.get(s.id, []),
                    }
                    for s in students_qs
                ],
                "faculties": [
                    {"id": f.id, "name": f.name or f.email, "email": f.email}
                    for f in faculty_qs
                ],
                "sessions": [
                    {
                        "id": s.id,
                        "title": s.title or f"{s.course_subject.subject.name} Session",
                        "course_subject_id": s.course_subject_id,
                        "topic_id": s.topic_id,
                        "subtopic_id": s.subtopic_id,
                        "faculty_id": s.faculty_id,
                        "start_at": s.start_at,
                        "session_type": s.session_type,
                        "status": s.status,
                        "participant_ids": session_participants_map.get(s.id, []),
                    }
                    for s in sessions_qs
                ],
                "materials": [
                    {
                        "id": m.id,
                        "name": m.name,
                        "course_subject_id": m.course_subject_id,
                        "material_type": m.material_type,
                    }
                    for m in materials_qs
                ],
                "tests": [
                    {"id": t.id, "name": t.name, "course_id": t.course_id, "test_type": t.test_type}
                    for t in tests_qs
                ],
            },
            status=status.HTTP_200_OK,
        )


class HomeworkListCreateView(APIView):
    permission_classes = [HasHomeworkAccess]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get(self, request):
        user = request.user
        role = get_role_name(user)
        search = (request.query_params.get("search") or "").strip()
        status_filter = (request.query_params.get("status") or "").strip().upper()
        cs_filter = (request.query_params.get("course_subject_id") or "").strip()
        course_filter = (request.query_params.get("course_id") or "").strip()
        subject_filter = (request.query_params.get("subject_id") or "").strip()
        session_filter = (request.query_params.get("session_id") or "").strip()
        faculty_filter = (request.query_params.get("faculty_id") or "").strip()
        student_filter = (request.query_params.get("student_id") or "").strip()

        if role in ("admin", "faculty"):
            qs = _build_homework_queryset()
            if role == "faculty":
                cs_ids = get_faculty_course_subject_ids(user)
                qs = qs.filter(Q(faculty=user) | Q(course_subject_id__in=cs_ids)).distinct()
            elif faculty_filter.isdigit():
                qs = qs.filter(faculty_id=int(faculty_filter))

            if status_filter and status_filter != "ALL":
                qs = qs.filter(status=status_filter)
            if cs_filter.isdigit():
                qs = qs.filter(course_subject_id=int(cs_filter))
            if course_filter.isdigit():
                qs = qs.filter(course_subject__course_id=int(course_filter))
            if subject_filter.isdigit():
                qs = qs.filter(course_subject__subject_id=int(subject_filter))
            if session_filter.isdigit():
                qs = qs.filter(session_id=int(session_filter))
            if search:
                qs = qs.filter(
                    Q(title__icontains=search)
                    | Q(description__icontains=search)
                    | Q(course_subject__course__name__icontains=search)
                    | Q(course_subject__subject__name__icontains=search)
                    | Q(faculty__name__icontains=search)
                )

            data = HomeworkSummarySerializer(qs, many=True).data
            return Response({"role": role, "results": data}, status=status.HTTP_200_OK)

        # Student or Parent: return per-student homework submission items
        now = timezone.now()
        sub_qs = (
            HomeworkSubmission.objects.select_related(
                "student",
                "evaluated_by",
                "homework",
                "homework__course_subject",
                "homework__course_subject__course",
                "homework__course_subject__subject",
                "homework__topic",
                "homework__subtopic",
                "homework__session",
                "homework__session__course_subject__subject",
                "homework__faculty",
                "homework__linked_material",
                "homework__linked_practice_test",
                "homework__linked_test",
            )
            .prefetch_related("files", "history", "history__actor", "homework__attachments")
            .exclude(homework__status=Homework.STATUS_DRAFT)
            .order_by("-homework__published_at", "-homework__created_at")
        )

        if role == "student":
            sub_qs = sub_qs.filter(student=user)
            # Respect start_at for students
            sub_qs = sub_qs.filter(Q(homework__start_at__isnull=True) | Q(homework__start_at__lte=now))
        else:
            child_ids = get_parent_child_ids(user)
            if student_filter.isdigit():
                sid = int(student_filter)
                if sid not in child_ids:
                    return Response(
                        {"detail": "You are not authorized to view this student's homework."},
                        status=status.HTTP_403_FORBIDDEN,
                    )
                sub_qs = sub_qs.filter(student_id=sid)
            else:
                sub_qs = sub_qs.filter(student_id__in=child_ids)

        if cs_filter.isdigit():
            sub_qs = sub_qs.filter(homework__course_subject_id=int(cs_filter))
        if course_filter.isdigit():
            sub_qs = sub_qs.filter(homework__course_subject__course_id=int(course_filter))
        if subject_filter.isdigit():
            sub_qs = sub_qs.filter(homework__course_subject__subject_id=int(subject_filter))
        if session_filter.isdigit():
            sub_qs = sub_qs.filter(homework__session_id=int(session_filter))
        if search:
            sub_qs = sub_qs.filter(
                Q(homework__title__icontains=search)
                | Q(homework__description__icontains=search)
                | Q(homework__course_subject__course__name__icontains=search)
                | Q(homework__course_subject__subject__name__icontains=search)
            )

        filtered_subs = []
        for sub in sub_qs:
            eff = sub.display_status
            if status_filter and status_filter != "ALL":
                if status_filter == "OVERDUE" and eff != "OVERDUE":
                    continue
                elif status_filter == "PENDING" and eff != "PENDING":
                    continue
                elif status_filter not in ("OVERDUE", "PENDING") and sub.status != status_filter:
                    continue
            filtered_subs.append(sub)

        best_map = _get_best_solutions_map(list({s.homework_id for s in filtered_subs}))
        items = []
        for sub in filtered_subs:
            hw_data = HomeworkSummarySerializer(sub.homework).data
            hw_data.pop("stats", None)
            sub_data = HomeworkSubmissionSerializer(sub).data
            best_list = _serialize_best_solutions_for_viewer(
                sub.homework,
                best_map.get(sub.homework_id, []),
                viewer_subs=[sub],
                now=now,
            )
            items.append({**hw_data, "submission": sub_data, "best_solutions": best_list})

        return Response({"role": role, "results": items}, status=status.HTTP_200_OK)

    def post(self, request):
        user = request.user
        role = get_role_name(user)
        if role not in ("admin", "faculty"):
            return Response(
                {"detail": "Only Admin or Faculty can create homework."},
                status=status.HTTP_403_FORBIDDEN,
            )

        data = request.data
        title = (data.get("title") or "").strip()
        if not title:
            return Response({"detail": "Homework title is required."}, status=status.HTTP_400_BAD_REQUEST)

        cs_id = data.get("course_subject")
        if not cs_id:
            return Response({"detail": "Course & Subject is required."}, status=status.HTTP_400_BAD_REQUEST)
        course_subject = get_object_or_404(CourseSubjects, pk=int(cs_id))

        if role == "faculty" and not FacultyCourseSubject.objects.filter(
            faculty=user, course_subject=course_subject
        ).exists():
            return Response(
                {"detail": "You are not assigned to this course & subject."},
                status=status.HTTP_403_FORBIDDEN,
            )

        faculty_user = user
        if role == "admin" and data.get("faculty"):
            faculty_user = get_object_or_404(User, pk=int(data.get("faculty")))

        topic = get_object_or_404(Topic, pk=int(data.get("topic"))) if data.get("topic") else None
        subtopic = get_object_or_404(SubTopic, pk=int(data.get("subtopic"))) if data.get("subtopic") else None
        session_obj = get_object_or_404(Session, pk=int(data.get("session"))) if data.get("session") else None
        linked_material = get_object_or_404(Material, pk=int(data.get("linked_material"))) if data.get("linked_material") else None
        linked_test = get_object_or_404(Test, pk=int(data.get("linked_test"))) if data.get("linked_test") else None
        linked_practice_test = (
            get_object_or_404(PracticeTest, pk=int(data.get("linked_practice_test")))
            if data.get("linked_practice_test")
            else None
        )

        audience_type = (data.get("audience_type") or Homework.AUDIENCE_SELECTED).strip().upper()
        if audience_type not in (Homework.AUDIENCE_SESSION, Homework.AUDIENCE_SELECTED, Homework.AUDIENCE_COURSE):
            return Response({"detail": "Invalid audience_type."}, status=status.HTTP_400_BAD_REQUEST)

        selected_ids = _parse_int_list(data.get("student_ids"))
        target_student_ids = _resolve_target_student_ids(audience_type, course_subject, session_obj, selected_ids)
        if not target_student_ids:
            return Response(
                {"detail": "Select at least one student (or a session/course with enrolled students)."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        publish_status = (data.get("status") or Homework.STATUS_PUBLISHED).strip().upper()
        if publish_status not in (Homework.STATUS_DRAFT, Homework.STATUS_PUBLISHED):
            publish_status = Homework.STATUS_PUBLISHED

        grading_mode = (data.get("grading_mode") or Homework.GRADING_GRADED).strip().upper()
        if grading_mode not in (Homework.GRADING_GRADED, Homework.GRADING_UNGRADED):
            grading_mode = Homework.GRADING_GRADED

        max_marks = _parse_decimal(data.get("max_marks"))
        enable_criteria = _parse_bool(data.get("enable_marking_criteria"), default=False)
        marking_criteria = []
        if grading_mode == Homework.GRADING_GRADED:
            if enable_criteria:
                raw_criteria = _parse_json_list(data.get("marking_criteria"))
                try:
                    marking_criteria, total_c = validate_marking_criteria_payload(raw_criteria, max_marks)
                except Exception as exc:
                    msg = exc.messages[0] if hasattr(exc, "messages") else (exc.detail[0] if hasattr(exc, "detail") and isinstance(exc.detail, list) else str(exc))
                    return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)
                if max_marks is None:
                    max_marks = total_c
            elif max_marks is not None and max_marks <= 0:
                return Response({"detail": "Maximum marks must be greater than 0."}, status=status.HTTP_400_BAD_REQUEST)
        else:
            max_marks = None
            enable_criteria = False

        start_at = _parse_dt(data.get("start_at"))
        due_at = _parse_dt(data.get("due_at"))
        if not start_at:
            return Response({"detail": "Start date & time is required."}, status=status.HTTP_400_BAD_REQUEST)
        if not due_at:
            return Response({"detail": "Due date & time is required."}, status=status.HTTP_400_BAD_REQUEST)
        today_local = timezone.localdate()
        if timezone.localtime(start_at).date() < today_local:
            return Response({"detail": "Start date cannot be in the past."}, status=status.HTTP_400_BAD_REQUEST)
        if timezone.localtime(due_at).date() < today_local:
            return Response({"detail": "Due date cannot be in the past."}, status=status.HTTP_400_BAD_REQUEST)
        if due_at <= start_at:
            return Response({"detail": "Due date & time must be after Start date & time."}, status=status.HTTP_400_BAD_REQUEST)

        files_list = request.FILES.getlist("attachments")
        try:
            for f in files_list:
                validate_file_size(f)
        except Exception as exc:
            msg = exc.detail[0] if hasattr(exc, "detail") and isinstance(exc.detail, list) else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        copy_from_hw = None
        copy_from_id = (data.get("copy_from_homework_id") or "").strip()
        copy_att_ids = _parse_int_list(data.get("copy_attachment_ids"))
        if copy_from_id.isdigit():
            copy_from_hw = get_object_or_404(
                Homework.objects.prefetch_related("attachments"), pk=int(copy_from_id)
            )
            if not faculty_can_manage_homework(user, copy_from_hw):
                return Response(
                    {"detail": "Not authorized to copy attachments from this homework."},
                    status=status.HTTP_403_FORBIDDEN,
                )

        with transaction.atomic():
            hw = Homework.objects.create(
                title=title,
                description=(data.get("description") or "").strip(),
                course_subject=course_subject,
                topic=topic,
                subtopic=subtopic,
                session=session_obj,
                linked_material=linked_material,
                linked_test=linked_test,
                linked_practice_test=linked_practice_test,
                audience_type=audience_type,
                faculty=faculty_user,
                created_by=user,
                status=publish_status,
                start_at=start_at,
                due_at=due_at,
                allow_late_submission=_parse_bool(data.get("allow_late_submission"), default=True),
                allow_resubmission=_parse_bool(data.get("allow_resubmission"), default=True),
                grading_mode=grading_mode,
                max_marks=max_marks,
                enable_marking_criteria=enable_criteria,
                marking_criteria=marking_criteria,
                published_at=timezone.now() if publish_status == Homework.STATUS_PUBLISHED else None,
            )

            created_subs = []
            for sid in sorted(set(target_student_ids)):
                created_subs.append(
                    HomeworkSubmission.objects.create(
                        homework=hw,
                        student_id=sid,
                        status=HomeworkSubmission.STATUS_PENDING,
                    )
                )

            if copy_from_hw and "copy_attachment_ids" in data:
                atts_to_copy = [
                    a for a in copy_from_hw.attachments.all() if a.id in set(copy_att_ids)
                ]
            elif copy_from_hw:
                atts_to_copy = list(copy_from_hw.attachments.all())
            else:
                atts_to_copy = []

            for att in atts_to_copy:
                if att.file:
                    att.file.open("rb")
                    try:
                        content = ContentFile(att.file.read(), name=att.original_filename or att.file.name.split("/")[-1])
                    finally:
                        att.file.close()
                    HomeworkAttachment.objects.create(
                        homework=hw,
                        file=content,
                        original_filename=att.original_filename,
                        file_size=att.file_size,
                        content_type=att.content_type,
                        uploaded_by=user,
                    )

            if files_list:
                _attach_files_to_homework(hw, files_list, user)

        if publish_status == Homework.STATUS_PUBLISHED:
            notify_homework_published(hw, hw.submissions.select_related("student").all())

        hw = _build_homework_queryset().get(pk=hw.pk)
        return Response(HomeworkSummarySerializer(hw).data, status=status.HTTP_201_CREATED)


class HomeworkDetailView(APIView):
    permission_classes = [HasHomeworkAccess]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get(self, request, hw_id):
        hw = get_object_or_404(_build_homework_queryset(), pk=hw_id)
        user = request.user
        role = get_role_name(user)

        if role in ("admin", "faculty"):
            if not faculty_can_manage_homework(user, hw):
                return Response({"detail": "Not authorized."}, status=status.HTTP_403_FORBIDDEN)
            hw_data = HomeworkSummarySerializer(hw).data
            subs = hw.submissions.select_related("student", "evaluated_by").prefetch_related("files", "history", "history__actor").all()
            hw_data["submissions"] = HomeworkSubmissionSerializer(subs, many=True).data
            return Response({"role": role, **hw_data}, status=status.HTTP_200_OK)

        if hw.status == Homework.STATUS_DRAFT:
            return Response({"detail": "Homework not found."}, status=status.HTTP_404_NOT_FOUND)

        if role == "student":
            sub = hw.submissions.select_related("student", "evaluated_by").prefetch_related("files", "history", "history__actor").filter(student=user).first()
            if not sub:
                return Response({"detail": "Not assigned to you."}, status=status.HTTP_403_FORBIDDEN)
            hw_data = HomeworkSummarySerializer(hw).data
            hw_data.pop("stats", None)
            hw_data["submission"] = HomeworkSubmissionSerializer(sub).data
            best_map = _get_best_solutions_map([hw.id])
            hw_data["best_solutions"] = _serialize_best_solutions_for_viewer(
                hw, best_map.get(hw.id, []), viewer_subs=[sub]
            )
            return Response({"role": role, **hw_data}, status=status.HTTP_200_OK)

        # parent
        child_ids = get_parent_child_ids(user)
        subs = list(
            hw.submissions.select_related("student", "evaluated_by")
            .prefetch_related("files", "history", "history__actor")
            .filter(student_id__in=child_ids)
        )
        if not subs:
            return Response({"detail": "Not authorized."}, status=status.HTTP_403_FORBIDDEN)
        hw_data = HomeworkSummarySerializer(hw).data
        hw_data.pop("stats", None)
        hw_data["submissions"] = HomeworkSubmissionSerializer(subs, many=True).data
        hw_data["submission"] = HomeworkSubmissionSerializer(subs[0]).data
        best_map = _get_best_solutions_map([hw.id])
        hw_data["best_solutions"] = _serialize_best_solutions_for_viewer(
            hw, best_map.get(hw.id, []), viewer_subs=subs
        )
        return Response({"role": role, **hw_data}, status=status.HTTP_200_OK)

    def patch(self, request, hw_id):
        hw = get_object_or_404(_build_homework_queryset(), pk=hw_id)
        if not faculty_can_manage_homework(request.user, hw):
            return Response({"detail": "Not authorized."}, status=status.HTTP_403_FORBIDDEN)

        data = request.data
        role = get_role_name(request.user)
        if "title" in data:
            new_title = (data.get("title") or "").strip()
            if not new_title:
                return Response({"detail": "Title cannot be empty."}, status=status.HTTP_400_BAD_REQUEST)
            hw.title = new_title
        if "description" in data:
            hw.description = (data.get("description") or "").strip()
        if "course_subject" in data and data.get("course_subject"):
            new_cs = get_object_or_404(CourseSubjects, pk=int(data.get("course_subject")))
            if role == "faculty" and not FacultyCourseSubject.objects.filter(
                faculty=request.user, course_subject=new_cs
            ).exists():
                return Response(
                    {"detail": "You are not assigned to this course & subject."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            hw.course_subject = new_cs
        if "session" in data:
            s_val = data.get("session")
            if s_val in (None, "", "null", "None"):
                hw.session = None
            else:
                hw.session = get_object_or_404(Session, pk=int(s_val))
        if "topic" in data:
            t_val = data.get("topic")
            hw.topic = None if t_val in (None, "", "null", "None") else get_object_or_404(Topic, pk=int(t_val))
        if "subtopic" in data:
            st_val = data.get("subtopic")
            hw.subtopic = None if st_val in (None, "", "null", "None") else get_object_or_404(SubTopic, pk=int(st_val))
        if role == "admin" and "faculty" in data:
            f_val = data.get("faculty")
            if f_val not in (None, "", "null", "None"):
                hw.faculty = get_object_or_404(User, pk=int(f_val))
        if "audience_type" in data:
            aud = (data.get("audience_type") or "").strip().upper()
            if aud in (Homework.AUDIENCE_SESSION, Homework.AUDIENCE_SELECTED, Homework.AUDIENCE_COURSE):
                hw.audience_type = aud
        if "start_at" in data:
            hw.start_at = _parse_dt(data.get("start_at"))
        if "due_at" in data:
            hw.due_at = _parse_dt(data.get("due_at"))
        if hw.start_at and hw.due_at and hw.due_at < hw.start_at:
            return Response({"detail": "Due date cannot be earlier than Start date."}, status=status.HTTP_400_BAD_REQUEST)
        if "allow_late_submission" in data:
            hw.allow_late_submission = _parse_bool(data.get("allow_late_submission"), hw.allow_late_submission)
        if "allow_resubmission" in data:
            hw.allow_resubmission = _parse_bool(data.get("allow_resubmission"), hw.allow_resubmission)
        if "grading_mode" in data:
            gm = (data.get("grading_mode") or "").strip().upper()
            if gm in (Homework.GRADING_GRADED, Homework.GRADING_UNGRADED):
                hw.grading_mode = gm
        if hw.grading_mode == Homework.GRADING_GRADED:
            if "max_marks" in data:
                hw.max_marks = _parse_decimal(data.get("max_marks"))
            if "enable_marking_criteria" in data:
                hw.enable_marking_criteria = _parse_bool(data.get("enable_marking_criteria"))
            if hw.enable_marking_criteria and "marking_criteria" in data:
                try:
                    hw.marking_criteria, total_c = validate_marking_criteria_payload(
                        _parse_json_list(data.get("marking_criteria")), hw.max_marks
                    )
                    if hw.max_marks is None:
                        hw.max_marks = total_c
                except Exception as exc:
                    msg = exc.detail[0] if hasattr(exc, "detail") and isinstance(exc.detail, list) else str(exc)
                    return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)
        else:
            hw.max_marks = None
            hw.enable_marking_criteria = False
            hw.marking_criteria = []

        files_list = request.FILES.getlist("attachments")
        if files_list:
            try:
                _attach_files_to_homework(hw, files_list, request.user)
            except Exception as exc:
                msg = exc.detail[0] if hasattr(exc, "detail") and isinstance(exc.detail, list) else str(exc)
                return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        # Sync students: support ENTIRE COURSE or edited student list
        if hw.audience_type == Homework.AUDIENCE_COURSE and "audience_type" in data:
            target_ids = set(
                _resolve_target_student_ids(Homework.AUDIENCE_COURSE, hw.course_subject, hw.session, [])
            )
            existing_ids = set(hw.submissions.values_list("student_id", flat=True))
            for sid in target_ids - existing_ids:
                sub = HomeworkSubmission.objects.create(
                    homework=hw, student_id=sid, status=HomeworkSubmission.STATUS_PENDING
                )
                if hw.status == Homework.STATUS_PUBLISHED:
                    notify_homework_published(hw, [sub])
        elif "student_ids" in data:
            new_ids = set(_parse_int_list(data.get("student_ids")))
            existing_subs = list(hw.submissions.all())
            existing_ids = {s.student_id for s in existing_subs}
            for sid in new_ids - existing_ids:
                sub = HomeworkSubmission.objects.create(
                    homework=hw, student_id=sid, status=HomeworkSubmission.STATUS_PENDING
                )
                if hw.status == Homework.STATUS_PUBLISHED:
                    notify_homework_published(hw, [sub])
            # Safely remove unchecked students ONLY if they haven't submitted/been graded
            for s in existing_subs:
                if s.student_id not in new_ids and s.status == HomeworkSubmission.STATUS_PENDING and not s.submitted_at:
                    s.delete()

        hw.save()
        hw = _build_homework_queryset().get(pk=hw.pk)
        return Response(HomeworkSummarySerializer(hw).data, status=status.HTTP_200_OK)

    def delete(self, request, hw_id):
        hw = get_object_or_404(Homework, pk=hw_id)
        if not faculty_can_manage_homework(request.user, hw):
            return Response({"detail": "Not authorized."}, status=status.HTTP_403_FORBIDDEN)
        hw.delete()
        return Response({"detail": "Homework deleted."}, status=status.HTTP_200_OK)


class HomeworkStatusView(APIView):
    permission_classes = [IsHomeworkAdminOrFaculty]

    def post(self, request, hw_id):
        hw = get_object_or_404(_build_homework_queryset(), pk=hw_id)
        if not faculty_can_manage_homework(request.user, hw):
            return Response({"detail": "Not authorized."}, status=status.HTTP_403_FORBIDDEN)

        action = (request.data.get("action") or "").strip().upper()
        if action == "PUBLISH":
            was_draft = hw.status == Homework.STATUS_DRAFT
            hw.status = Homework.STATUS_PUBLISHED
            if not hw.published_at:
                hw.published_at = timezone.now()
            hw.save(update_fields=["status", "published_at", "updated_at"])
            if was_draft:
                notify_homework_published(hw, hw.submissions.select_related("student").all())
        elif action == "CLOSE":
            hw.status = Homework.STATUS_CLOSED
            hw.save(update_fields=["status", "updated_at"])
        elif action == "ARCHIVE":
            hw.status = Homework.STATUS_ARCHIVED
            hw.save(update_fields=["status", "updated_at"])
        elif action == "REOPEN":
            hw.status = Homework.STATUS_PUBLISHED
            hw.save(update_fields=["status", "updated_at"])
        else:
            return Response({"detail": "Invalid action. Use PUBLISH, CLOSE, ARCHIVE, or REOPEN."}, status=status.HTTP_400_BAD_REQUEST)

        hw = _build_homework_queryset().get(pk=hw.pk)
        return Response(HomeworkSummarySerializer(hw).data, status=status.HTTP_200_OK)


class HomeworkDuplicateView(APIView):
    permission_classes = [IsHomeworkAdminOrFaculty]

    def post(self, request, hw_id):
        src = get_object_or_404(_build_homework_queryset(), pk=hw_id)
        if not faculty_can_manage_homework(request.user, src):
            return Response({"detail": "Not authorized."}, status=status.HTTP_403_FORBIDDEN)

        with transaction.atomic():
            clone = Homework.objects.create(
                title=f"{src.title} (Copy)"[:255],
                description=src.description,
                course_subject=src.course_subject,
                topic=src.topic,
                subtopic=src.subtopic,
                session=None,
                linked_material=src.linked_material,
                linked_test=src.linked_test,
                linked_practice_test=src.linked_practice_test,
                audience_type=Homework.AUDIENCE_SELECTED,
                faculty=request.user if get_role_name(request.user) == "faculty" else src.faculty,
                created_by=request.user,
                status=Homework.STATUS_DRAFT,
                start_at=None,
                due_at=None,
                allow_late_submission=src.allow_late_submission,
                allow_resubmission=src.allow_resubmission,
                grading_mode=src.grading_mode,
                max_marks=src.max_marks,
                enable_marking_criteria=src.enable_marking_criteria,
                marking_criteria=list(src.marking_criteria or []),
            )
            # Copy attachments
            for att in src.attachments.all():
                try:
                    att.file.open("rb")
                    content = att.file.read()
                    att.file.close()
                    new_att = HomeworkAttachment(
                        homework=clone,
                        original_filename=att.original_filename,
                        file_size=att.file_size,
                        content_type=att.content_type,
                        uploaded_by=request.user,
                    )
                    new_att.file.save(att.original_filename or "attachment", ContentFile(content), save=True)
                except Exception:
                    pass
            # Copy assigned student roster into draft
            for sid in src.submissions.values_list("student_id", flat=True):
                HomeworkSubmission.objects.create(
                    homework=clone, student_id=sid, status=HomeworkSubmission.STATUS_PENDING
                )

        clone = _build_homework_queryset().get(pk=clone.pk)
        return Response(HomeworkSummarySerializer(clone).data, status=status.HTTP_201_CREATED)


class HomeworkRemindView(APIView):
    permission_classes = [IsHomeworkAdminOrFaculty]

    def post(self, request, hw_id):
        hw = get_object_or_404(Homework, pk=hw_id)
        if not faculty_can_manage_homework(request.user, hw):
            return Response({"detail": "Not authorized."}, status=status.HTTP_403_FORBIDDEN)
        if hw.status != Homework.STATUS_PUBLISHED:
            return Response({"detail": "Reminders can only be sent for published homework."}, status=status.HTTP_400_BAD_REQUEST)

        include_parents = _parse_bool(request.data.get("include_parents"), default=False)
        selected_student_ids = _parse_int_list(request.data.get("student_ids"))
        pending_subs = hw.submissions.select_related("student", "homework").filter(
            status__in=[HomeworkSubmission.STATUS_PENDING, HomeworkSubmission.STATUS_RESUBMIT_REQUESTED]
        )
        if selected_student_ids:
            pending_subs = pending_subs.filter(student_id__in=selected_student_ids)
        now = timezone.now()
        count = 0
        for sub in pending_subs:
            notify_homework_reminder(sub, include_parents=include_parents)
            sub.last_reminded_at = now
            sub.save(update_fields=["last_reminded_at"])
            count += 1
        return Response({"reminded_count": count}, status=status.HTTP_200_OK)


class HomeworkAttachmentUploadView(APIView):
    permission_classes = [IsHomeworkAdminOrFaculty]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request, hw_id):
        hw = get_object_or_404(Homework, pk=hw_id)
        if not faculty_can_manage_homework(request.user, hw):
            return Response({"detail": "Not authorized."}, status=status.HTTP_403_FORBIDDEN)
        files_list = request.FILES.getlist("attachments") or request.FILES.getlist("file")
        if not files_list:
            return Response({"detail": "No file uploaded."}, status=status.HTTP_400_BAD_REQUEST)
        try:
            _attach_files_to_homework(hw, files_list, request.user)
        except Exception as exc:
            msg = exc.detail[0] if hasattr(exc, "detail") and isinstance(exc.detail, list) else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)
        hw = _build_homework_queryset().get(pk=hw.pk)
        return Response(HomeworkSummarySerializer(hw).data, status=status.HTTP_201_CREATED)


class HomeworkAttachmentDeleteView(APIView):
    permission_classes = [IsHomeworkAdminOrFaculty]

    def delete(self, request, att_id):
        att = get_object_or_404(HomeworkAttachment.objects.select_related("homework"), pk=att_id)
        if not faculty_can_manage_homework(request.user, att.homework):
            return Response({"detail": "Not authorized."}, status=status.HTTP_403_FORBIDDEN)
        att.file.delete(save=False)
        att.delete()
        return Response({"detail": "Attachment removed."}, status=status.HTTP_200_OK)


class HomeworkSubmitView(APIView):
    permission_classes = [IsHomeworkStudent]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def post(self, request, hw_id):
        hw = get_object_or_404(Homework, pk=hw_id)
        sub = HomeworkSubmission.objects.filter(homework=hw, student=request.user).first()
        if not sub or hw.status == Homework.STATUS_DRAFT:
            return Response({"detail": "Homework not assigned to you."}, status=status.HTTP_404_NOT_FOUND)
        if hw.status != Homework.STATUS_PUBLISHED:
            return Response({"detail": "This homework is closed for submissions."}, status=status.HTTP_400_BAD_REQUEST)

        now = timezone.now()
        if hw.start_at and now < hw.start_at:
            return Response({"detail": "This homework is not open yet."}, status=status.HTTP_400_BAD_REQUEST)

        is_resubmit = sub.submitted_at is not None or sub.status in (
            HomeworkSubmission.STATUS_SUBMITTED,
            HomeworkSubmission.STATUS_LATE_SUBMITTED,
            HomeworkSubmission.STATUS_RESUBMIT_REQUESTED,
        )

        if sub.status == HomeworkSubmission.STATUS_GRADED:
            return Response({"detail": "This homework has already been graded."}, status=status.HTTP_400_BAD_REQUEST)

        if (
            sub.status in (HomeworkSubmission.STATUS_SUBMITTED, HomeworkSubmission.STATUS_LATE_SUBMITTED)
            and not hw.allow_resubmission
        ):
            return Response({"detail": "Resubmission is not allowed for this homework."}, status=status.HTTP_400_BAD_REQUEST)

        is_late = bool(hw.due_at and now > hw.due_at)
        if is_late and not hw.allow_late_submission and sub.status != HomeworkSubmission.STATUS_RESUBMIT_REQUESTED:
            return Response({"detail": "The deadline has passed and late submissions are disabled."}, status=status.HTTP_400_BAD_REQUEST)

        files_list = request.FILES.getlist("files") or request.FILES.getlist("attachments")
        note = (request.data.get("student_note") or "").strip()
        if not files_list and not note and not sub.files.filter(file_role=HomeworkSubmissionFile.ROLE_STUDENT).exists():
            return Response(
                {"detail": "Please upload at least one file or enter a written note before submitting."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            for f in files_list:
                validate_file_size(f)
        except Exception as exc:
            msg = exc.detail[0] if hasattr(exc, "detail") and isinstance(exc.detail, list) else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        replace_files = _parse_bool(request.data.get("replace_files"), default=False)
        with transaction.atomic():
            if replace_files and files_list:
                for old_f in sub.files.filter(file_role=HomeworkSubmissionFile.ROLE_STUDENT):
                    old_f.file.delete(save=False)
                    old_f.delete()
            created_files = []
            if files_list:
                created_files = _attach_files_to_submission(
                    sub, files_list, HomeworkSubmissionFile.ROLE_STUDENT, request.user
                )
            sub.student_note = note
            if is_resubmit:
                if sub.submitted_at is None:
                    sub.submitted_at = now
                sub.resubmitted_at = now
            else:
                sub.submitted_at = now
            sub.is_late = is_late
            sub.status = (
                HomeworkSubmission.STATUS_LATE_SUBMITTED
                if is_late
                else HomeworkSubmission.STATUS_SUBMITTED
            )
            sub.save()
            _record_submission_history(
                sub,
                action=(
                    HomeworkSubmissionHistory.ACTION_RESUBMITTED
                    if is_resubmit
                    else HomeworkSubmissionHistory.ACTION_SUBMITTED
                ),
                actor=request.user,
                note=note,
                is_late=is_late,
                files=created_files,
                created_at=now,
            )

        notify_homework_submitted(sub, is_resubmit=is_resubmit)
        sub = (
            HomeworkSubmission.objects.select_related("student", "evaluated_by")
            .prefetch_related("files", "history", "history__actor")
            .get(pk=sub.pk)
        )
        return Response(HomeworkSubmissionSerializer(sub).data, status=status.HTTP_200_OK)


class HomeworkSubmissionGradeView(APIView):
    permission_classes = [IsHomeworkAdminOrFaculty]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def post(self, request, sub_id):
        sub = get_object_or_404(
            HomeworkSubmission.objects.select_related("homework", "student"), pk=sub_id
        )
        hw = sub.homework
        if not faculty_can_manage_homework(request.user, hw):
            return Response({"detail": "Not authorized."}, status=status.HTTP_403_FORBIDDEN)

        data = request.data
        feedback = (data.get("evaluation_feedback") or "").strip()
        is_best = _parse_bool(data.get("is_best_solution"), default=sub.is_best_solution)

        marks_obtained = None
        criteria_scores = []
        if hw.grading_mode == Homework.GRADING_GRADED:
            if hw.enable_marking_criteria and hw.marking_criteria:
                raw_scores = _parse_json_list(data.get("criteria_scores"))
                total = Decimal("0")
                for crit in hw.marking_criteria:
                    name = crit["name"]
                    c_max = Decimal(str(crit["max_marks"]))
                    matched = next((x for x in raw_scores if str(x.get("name", "")).strip() == name), None)
                    val = _parse_decimal(matched.get("marks")) if matched else Decimal("0")
                    if val is None or val < 0 or val > c_max:
                        return Response(
                            {"detail": f"Marks for '{name}' must be between 0 and {c_max}."},
                            status=status.HTTP_400_BAD_REQUEST,
                        )
                    criteria_scores.append({"name": name, "max_marks": float(c_max), "marks": float(val)})
                    total += val
                marks_obtained = total
            else:
                marks_obtained = _parse_decimal(data.get("marks_obtained"))
                if marks_obtained is None:
                    return Response({"detail": "Marks obtained is required for graded homework."}, status=status.HTTP_400_BAD_REQUEST)
                if marks_obtained < 0:
                    return Response({"detail": "Marks cannot be negative."}, status=status.HTTP_400_BAD_REQUEST)
                if hw.max_marks is not None and marks_obtained > hw.max_marks:
                    return Response(
                        {"detail": f"Marks obtained cannot exceed maximum marks ({hw.max_marks})."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

        corrected_files = request.FILES.getlist("corrected_files") or request.FILES.getlist("corrected_file")
        try:
            for f in corrected_files:
                validate_file_size(f)
        except Exception as exc:
            msg = exc.detail[0] if hasattr(exc, "detail") and isinstance(exc.detail, list) else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            created_files = []
            if corrected_files:
                created_files = _attach_files_to_submission(
                    sub, corrected_files, HomeworkSubmissionFile.ROLE_CORRECTED, request.user
                )
            now = timezone.now()
            sub.marks_obtained = marks_obtained
            sub.criteria_scores = criteria_scores
            sub.evaluation_feedback = feedback
            sub.is_best_solution = is_best
            sub.evaluated_by = request.user
            sub.evaluated_at = now
            sub.status = HomeworkSubmission.STATUS_GRADED
            sub.save()
            _record_submission_history(
                sub,
                action=HomeworkSubmissionHistory.ACTION_GRADED,
                actor=request.user,
                note=feedback,
                marks_obtained=marks_obtained,
                criteria_scores=criteria_scores,
                files=created_files,
                created_at=now,
            )

        notify_homework_graded(sub)
        sub = (
            HomeworkSubmission.objects.select_related("student", "evaluated_by")
            .prefetch_related("files", "history", "history__actor")
            .get(pk=sub.pk)
        )
        return Response(HomeworkSubmissionSerializer(sub).data, status=status.HTTP_200_OK)


class HomeworkSubmissionRequestResubmitView(APIView):
    permission_classes = [IsHomeworkAdminOrFaculty]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def post(self, request, sub_id):
        sub = get_object_or_404(
            HomeworkSubmission.objects.select_related("homework", "student"), pk=sub_id
        )
        if not faculty_can_manage_homework(request.user, sub.homework):
            return Response({"detail": "Not authorized."}, status=status.HTTP_403_FORBIDDEN)

        feedback = (request.data.get("evaluation_feedback") or "").strip()
        corrected_files = (
            request.FILES.getlist("corrected_files")
            or request.FILES.getlist("corrected_file")
        )
        try:
            for f in corrected_files:
                validate_file_size(f)
        except Exception as exc:
            msg = exc.detail[0] if hasattr(exc, "detail") and isinstance(exc.detail, list) else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            created_files = []
            if corrected_files:
                created_files = _attach_files_to_submission(
                    sub, corrected_files, HomeworkSubmissionFile.ROLE_CORRECTED, request.user
                )
            now = timezone.now()
            sub.evaluation_feedback = feedback
            sub.status = HomeworkSubmission.STATUS_RESUBMIT_REQUESTED
            sub.evaluated_by = request.user
            sub.evaluated_at = now
            sub.save(update_fields=["evaluation_feedback", "status", "evaluated_by", "evaluated_at", "updated_at"])
            _record_submission_history(
                sub,
                action=HomeworkSubmissionHistory.ACTION_RESUBMIT_REQUESTED,
                actor=request.user,
                note=feedback,
                files=created_files,
                created_at=now,
            )

        notify_resubmission_requested(sub)
        sub = (
            HomeworkSubmission.objects.select_related("student", "evaluated_by")
            .prefetch_related("files", "history", "history__actor")
            .get(pk=sub.pk)
        )
        return Response(HomeworkSubmissionSerializer(sub).data, status=status.HTTP_200_OK)


class HomeworkDashboardSummaryView(APIView):
    """Compact summary counts for Student (and Parent) dashboard alert."""

    permission_classes = [HasHomeworkAccess]

    def get(self, request):
        user = request.user
        role = get_role_name(user)
        now = timezone.now()
        soon_cutoff = now + timezone.timedelta(hours=48)

        if role == "student":
            subs = HomeworkSubmission.objects.select_related("homework").filter(
                student=user, homework__status=Homework.STATUS_PUBLISHED
            ).filter(Q(homework__start_at__isnull=True) | Q(homework__start_at__lte=now))
        elif role == "parent":
            child_ids = get_parent_child_ids(user)
            subs = HomeworkSubmission.objects.select_related("homework").filter(
                student_id__in=child_ids, homework__status=Homework.STATUS_PUBLISHED
            )
        else:
            return Response(
                {
                    "pending_count": 0,
                    "due_soon_count": 0,
                    "overdue_count": 0,
                    "resubmit_count": 0,
                    "total_action_count": 0,
                    "next_due": None,
                },
                status=status.HTTP_200_OK,
            )

        pending = 0
        due_soon = 0
        overdue = 0
        resubmit = 0
        next_due_sub = None
        for s in subs:
            if s.status == HomeworkSubmission.STATUS_RESUBMIT_REQUESTED:
                resubmit += 1
            elif s.status == HomeworkSubmission.STATUS_PENDING:
                due = s.homework.due_at
                if due and now > due:
                    overdue += 1
                else:
                    pending += 1
                    if due and due <= soon_cutoff:
                        due_soon += 1
                    if due and (next_due_sub is None or due < next_due_sub.homework.due_at):
                        next_due_sub = s

        return Response(
            {
                "pending_count": pending,
                "due_soon_count": due_soon,
                "overdue_count": overdue,
                "resubmit_count": resubmit,
                "total_action_count": pending + overdue + resubmit,
                "next_due": (
                    {
                        "homework_id": next_due_sub.homework_id,
                        "title": next_due_sub.homework.title,
                        "due_at": next_due_sub.homework.due_at,
                    }
                    if next_due_sub
                    else None
                ),
            },
            status=status.HTTP_200_OK,
        )


class HomeworkCalendarView(APIView):
    """Returns homework due dates in [start, end] range for TSTP Calendar."""

    permission_classes = [HasHomeworkAccess]

    def get(self, request):
        user = request.user
        role = get_role_name(user)
        start_dt = _parse_dt(request.query_params.get("start"))
        end_dt = _parse_dt(request.query_params.get("end"))

        qs = Homework.objects.select_related(
            "course_subject", "course_subject__course", "course_subject__subject", "faculty"
        ).filter(due_at__isnull=False).exclude(status=Homework.STATUS_DRAFT)

        if start_dt:
            qs = qs.filter(due_at__gte=start_dt)
        if end_dt:
            qs = qs.filter(due_at__lte=end_dt)

        if role == "faculty":
            cs_ids = get_faculty_course_subject_ids(user)
            qs = qs.filter(Q(faculty=user) | Q(course_subject_id__in=cs_ids)).distinct()
        elif role == "student":
            qs = qs.filter(submissions__student=user).distinct()
        elif role == "parent":
            child_ids = get_parent_child_ids(user)
            qs = qs.filter(submissions__student_id__in=child_ids).distinct()

        events = [
            {
                "id": hw.id,
                "title": hw.title,
                "due_at": hw.due_at,
                "status": hw.status,
                "course_name": hw.course_subject.course.name,
                "subject_name": hw.course_subject.subject.name,
                "faculty_name": hw.faculty.name or hw.faculty.email,
                "event_type": "HOMEWORK_DUE",
            }
            for hw in qs
        ]
        return Response({"results": events}, status=status.HTTP_200_OK)


class HomeworkAttachmentFileView(APIView):
    """Protected open/download for teacher reference attachments."""

    permission_classes = [HasHomeworkAccess]

    def get(self, request, att_id):
        att = get_object_or_404(HomeworkAttachment.objects.select_related("homework"), pk=att_id)
        hw = att.homework
        user = request.user
        role = get_role_name(user)

        allowed = False
        if role in ("admin", "faculty"):
            allowed = faculty_can_manage_homework(user, hw)
        elif role == "student":
            allowed = hw.status != Homework.STATUS_DRAFT and hw.submissions.filter(student=user).exists()
        elif role == "parent":
            child_ids = get_parent_child_ids(user)
            allowed = hw.status != Homework.STATUS_DRAFT and hw.submissions.filter(student_id__in=child_ids).exists()

        if not allowed:
            return Response({"detail": "Not authorized to access this file."}, status=status.HTTP_403_FORBIDDEN)

        as_download = request.query_params.get("download") == "1"
        resp = FileResponse(
            att.file.open("rb"),
            content_type=att.content_type or "application/octet-stream",
            as_attachment=as_download,
            filename=att.original_filename or att.file.name.split("/")[-1],
        )
        return resp


class HomeworkSubmissionFileView(APIView):
    """Protected open/download for student uploads and corrected/marked-up returns."""

    permission_classes = [HasHomeworkAccess]

    def get(self, request, file_id):
        sf = get_object_or_404(
            HomeworkSubmissionFile.objects.select_related("submission", "submission__homework"),
            pk=file_id,
        )
        sub = sf.submission
        hw = sub.homework
        user = request.user
        role = get_role_name(user)

        allowed = False
        if role in ("admin", "faculty"):
            allowed = faculty_can_manage_homework(user, hw)
        elif role == "student":
            if sub.student_id == user.id:
                allowed = True
            elif (
                sf.file_role == HomeworkSubmissionFile.ROLE_STUDENT
                and sub.is_best_solution
                and sub.status == HomeworkSubmission.STATUS_GRADED
            ):
                viewer_sub = hw.submissions.filter(student=user).first()
                allowed = bool(
                    viewer_sub and _can_view_best_solutions(hw, viewer_subs=[viewer_sub])
                )
        elif role == "parent":
            child_ids = get_parent_child_ids(user)
            if sub.student_id in child_ids:
                allowed = True
            elif (
                sf.file_role == HomeworkSubmissionFile.ROLE_STUDENT
                and sub.is_best_solution
                and sub.status == HomeworkSubmission.STATUS_GRADED
            ):
                viewer_subs = list(hw.submissions.filter(student_id__in=child_ids))
                allowed = bool(
                    viewer_subs and _can_view_best_solutions(hw, viewer_subs=viewer_subs)
                )

        if not allowed:
            return Response({"detail": "Not authorized to access this file."}, status=status.HTTP_403_FORBIDDEN)

        as_download = request.query_params.get("download") == "1"
        resp = FileResponse(
            sf.file.open("rb"),
            content_type=sf.content_type or "application/octet-stream",
            as_attachment=as_download,
            filename=sf.original_filename or sf.file.name.split("/")[-1],
        )
        return resp
