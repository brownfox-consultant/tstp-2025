from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from course_manager.models import Course, CourseSubjects, Subject
from test_manager.models import PracticeTest
from test_manager.inactivity import (
    compute_practice_test_inactivity,
    format_practice_inactivity_label,
)
from user_manager.models import Role, User


@pytest.mark.parametrize(
    "days,expected_label",
    [
        (0, None),
        (5, None),
        (7, None),
        (8, "1 week without a test"),
        (13, "1 week without a test"),
        (14, "2 weeks without a test"),
        (20, "2 weeks without a test"),
        (21, "3 weeks without a test"),
        (27, "3 weeks without a test"),
        (28, "4 weeks without a test"),
        (29, "4 weeks without a test"),
        (30, "1 month without a test"),
        (59, "1 month without a test"),
        (60, "2 months without a test"),
        (95, "3 months without a test"),
    ],
)
def test_format_practice_inactivity_label_boundaries(days, expected_label):
    assert format_practice_inactivity_label(days) == expected_label


@pytest.mark.django_db
def test_compute_practice_inactivity_for_attempted_and_never_attempted_students():
    tz = ZoneInfo("Asia/Kolkata")
    ref_now = datetime(2026, 12, 21, 10, 30, 0, tzinfo=tz)

    role_student, _ = Role.objects.get_or_create(name="student", defaults={"description": "Student"})
    role_admin, _ = Role.objects.get_or_create(name="admin", defaults={"description": "Admin"})

    student_attempted = User.objects.create_user(
        email="pt_inact_stu1@example.com",
        phone_number="+919000000701",
        name="Attempted Student",
        role=role_student,
    )
    student_never_old = User.objects.create_user(
        email="pt_inact_stu2@example.com",
        phone_number="+919000000702",
        name="Never Old Student",
        role=role_student,
    )
    student_never_new = User.objects.create_user(
        email="pt_inact_stu3@example.com",
        phone_number="+919000000703",
        name="Never New Student",
        role=role_student,
    )
    admin_user = User.objects.create_user(
        email="pt_inact_admin@example.com",
        phone_number="+919000000704",
        name="Inact Admin",
        role=role_admin,
    )

    User.objects.filter(pk=student_never_old.pk).update(created_at=ref_now - timedelta(days=16))
    User.objects.filter(pk=student_never_new.pk).update(created_at=ref_now - timedelta(days=5))
    student_never_old.refresh_from_db()
    student_never_new.refresh_from_db()

    # Never attempted: joined 5 days ago -> not > 7 days -> no alert
    res_new = compute_practice_test_inactivity(student_never_new, reference_dt=ref_now)
    assert res_new["has_attempted"] is False
    assert res_new["last_attempt_at"] is None
    assert res_new["inactive_days"] == 5
    assert res_new["show_alert"] is False
    assert res_new["duration_label"] is None

    # Never attempted: joined 16 days ago -> > 7 days -> 2 weeks alert
    res_old = compute_practice_test_inactivity(student_never_old, reference_dt=ref_now)
    assert res_old["has_attempted"] is False
    assert res_old["last_attempt_at"] is None
    assert res_old["inactive_days"] == 16
    assert res_old["show_alert"] is True
    assert res_old["duration_label"] == "2 weeks without a test"

    # Attempted student with practice tests at different timestamps -> picks latest
    course, _ = Course.objects.get_or_create(name="SAT Inactivity Test")
    subject, _ = Subject.objects.get_or_create(name="Math")
    cs, _ = CourseSubjects.objects.get_or_create(
        course=course,
        subject=subject,
        defaults={"order": 1, "metadata": {}},
    )

    pt_older = PracticeTest.objects.create(
        student=student_attempted, course_subject=cs, question_mode="UNANSWERED"
    )
    pt_latest = PracticeTest.objects.create(
        student=student_attempted, course_subject=cs, question_mode="UNANSWERED"
    )
    PracticeTest.objects.filter(pk=pt_older.pk).update(created_at=ref_now - timedelta(days=45))
    PracticeTest.objects.filter(pk=pt_latest.pk).update(created_at=ref_now - timedelta(days=22))

    res_att = compute_practice_test_inactivity(student_attempted, reference_dt=ref_now)
    assert res_att["has_attempted"] is True
    assert res_att["inactive_days"] == 22
    assert res_att["show_alert"] is True
    assert res_att["duration_label"] == "3 weeks without a test"

    # Exactly 7 days -> hidden (> 7 days required)
    PracticeTest.objects.filter(pk=pt_latest.pk).update(created_at=ref_now - timedelta(days=7))
    res_7d = compute_practice_test_inactivity(student_attempted, reference_dt=ref_now)
    assert res_7d["inactive_days"] == 7
    assert res_7d["show_alert"] is False
    assert res_7d["duration_label"] is None

    # API endpoint permissions & live check
    PracticeTest.objects.filter(pk=pt_latest.pk).update(created_at=timezone.now() - timedelta(days=10))
    client = APIClient()
    client.force_authenticate(user=student_attempted)
    r_stu = client.get("/api/practice/inactivity-status/")
    assert r_stu.status_code == 200
    assert r_stu.data["show_alert"] is True
    assert r_stu.data["duration_label"] == "1 week without a test"
    assert r_stu.data["inactive_days"] == 10

    client.force_authenticate(user=admin_user)
    r_adm = client.get("/api/practice/inactivity-status/")
    assert r_adm.status_code == 403
