import datetime
from datetime import timedelta
from unittest.mock import patch
import pytest
from django.db import transaction, IntegrityError
from django.utils import timezone
from rest_framework.test import APIClient

from course_manager.models import Course, Subject, CourseSubjects, CourseEnrollment, FacultyCourseSubject
from course_manager.services import set_session_types
from system_manager.models import FacultyTimeSlot
from tutoring.constants import (
    DEFAULT_OPENING_CREDITS,
    ONE_TO_ONE_SESSION_COST,
    GROUP_SESSION_COST_FOR_ONE_TO_ONE,
    STUDENT_CANCEL_REFUND_HOURS,
    SESSION_DURATION_MINUTES,
    GROUP_DURATION_CHOICES,
)
from tutoring.models import CreditLedger, Session, SessionParticipant, SessionRequest
from tutoring.services import (
    get_balance,
    grant_opening_credits,
    charge,
    refund,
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
    TutoringServiceException,
    INSUFFICIENT_CREDITS,
    NOT_ONE_TO_ONE,
    FACULTY_NOT_MAPPED,
    FACULTY_BUSY,
    STUDENT_BUSY,
    PAST_START,
    ALREADY_CANCELLED,
    CANCEL_NOT_ALLOWED,
    NOT_ENROLLED,
    STUDENT_ALREADY_IN_SESSION,
    SESSION_NOT_JOINABLE,
    REQUEST_DUPLICATE,
    ALREADY_DECIDED,
    ALREADY_ONE_TO_ONE,
    NOT_GROUP_ENROLLED,
)
from user_manager.models import User, Role, StudentMetadata


@pytest.fixture
def api_client():
    return APIClient()


@pytest.fixture
def setup_tutoring_data(db):
    admin_role, _ = Role.objects.get_or_create(id=1, defaults={'name': 'admin'})
    faculty_role, _ = Role.objects.get_or_create(id=2, defaults={'name': 'faculty'})
    mentor_role, _ = Role.objects.get_or_create(id=3, defaults={'name': 'mentor'})
    parent_role, _ = Role.objects.get_or_create(id=4, defaults={'name': 'parent'})
    student_role, _ = Role.objects.get_or_create(id=5, defaults={'name': 'student'})
    developer_role, _ = Role.objects.get_or_create(id=6, defaults={'name': 'content_developer'})

    admin_user = User.objects.create(
        email="admin_tutoring@test.com",
        name="Admin Tutoring",
        phone_number="+918000000001",
        role=admin_role,
        is_active=True,
    )
    faculty_1 = User.objects.create(
        email="faculty_tutoring_1@test.com",
        name="Faculty One",
        phone_number="+918000000002",
        role=faculty_role,
        is_active=True,
    )
    faculty_2 = User.objects.create(
        email="faculty_tutoring_2@test.com",
        name="Faculty Two",
        phone_number="+918000000003",
        role=faculty_role,
        is_active=True,
    )
    student_1to1 = User.objects.create(
        email="student_1to1@test.com",
        name="Student OneToOne",
        phone_number="+918000000004",
        role=student_role,
        is_active=True,
    )
    student_group = User.objects.create(
        email="student_group@test.com",
        name="Student GroupOnly",
        phone_number="+918000000005",
        role=student_role,
        is_active=True,
    )
    parent_user = User.objects.create(
        email="parent_tutoring@test.com",
        name="Parent Tutoring",
        phone_number="+918000000006",
        role=parent_role,
        is_active=True,
    )
    mentor_user = User.objects.create(
        email="mentor_tutoring@test.com",
        name="Mentor Tutoring",
        phone_number="+918000000007",
        role=mentor_role,
        is_active=True,
    )
    developer_user = User.objects.create(
        email="developer_tutoring@test.com",
        name="Dev Tutoring",
        phone_number="+918000000008",
        role=developer_role,
        is_active=True,
    )

    # Link parent to student_1to1
    StudentMetadata.objects.create(student=student_1to1, father=parent_user)

    # Courses & Subjects
    course = Course.objects.create(name="SAT_TUTORING")
    subject_math = Subject.objects.create(name="Math_Tutoring")
    subject_verbal = Subject.objects.create(name="Verbal_Tutoring")

    cs_math = CourseSubjects.objects.create(course=course, subject=subject_math)
    cs_verbal = CourseSubjects.objects.create(course=course, subject=subject_verbal)

    # Enrollments
    enrollment_1to1 = CourseEnrollment.objects.create(
        student=student_1to1,
        course=course,
        is_one_to_one=True,
        is_group=True,
        subscription_type=CourseEnrollment.PAID,
        subscription_start_date=timezone.now().date(),
        subscription_end_date=timezone.now().date() + timedelta(days=90)
    )
    enrollment_group = CourseEnrollment.objects.create(
        student=student_group,
        course=course,
        is_one_to_one=False,
        is_group=True,
        subscription_type=CourseEnrollment.PAID,
        subscription_start_date=timezone.now().date(),
        subscription_end_date=timezone.now().date() + timedelta(days=90)
    )

    # Map faculty_1 to cs_math
    FacultyCourseSubject.objects.create(faculty=faculty_1, course_subject=cs_math)

    # Configure default working hours for test faculty
    from availability.models import FacultyWorkingHours
    for fac in [faculty_1, faculty_2]:
        for wday in range(7):
            FacultyWorkingHours.objects.create(
                faculty=fac,
                weekday=wday,
                start_time=datetime.time(0, 0),
                end_time=datetime.time(23, 59, 59)
            )

    # Grant opening credits to student_1to1
    grant_opening_credits(student_1to1)

    return {
        'admin_user': admin_user,
        'faculty_1': faculty_1,
        'faculty_2': faculty_2,
        'student_1to1': student_1to1,
        'student_group': student_group,
        'parent_user': parent_user,
        'mentor_user': mentor_user,
        'developer_user': developer_user,
        'course': course,
        'cs_math': cs_math,
        'cs_verbal': cs_verbal,
        'enrollment_1to1': enrollment_1to1,
        'enrollment_group': enrollment_group,
    }


@pytest.mark.django_db
class TestTutoringCredits:

    def test_opening_grant_happens_once_via_signal_and_toggle(self, setup_tutoring_data):
        student = setup_tutoring_data['student_group']
        enrollment = setup_tutoring_data['enrollment_group']

        # Group student currently has 0 balance
        assert get_balance(student) == 0

        # Toggle 1:1 on via set_session_types (triggers one_to_one_enabled signal)
        set_session_types(enrollment, is_one_to_one=True, is_group=True)
        assert get_balance(student) == DEFAULT_OPENING_CREDITS
        assert CreditLedger.objects.filter(student=student, entry_type=CreditLedger.OPENING).count() == 1

        # Toggle 1:1 off
        set_session_types(enrollment, is_one_to_one=False, is_group=True)
        assert get_balance(student) == DEFAULT_OPENING_CREDITS

        # Toggle 1:1 on again: idempotent, must NOT grant a second time
        set_session_types(enrollment, is_one_to_one=True, is_group=True)
        assert get_balance(student) == DEFAULT_OPENING_CREDITS
        assert CreditLedger.objects.filter(student=student, entry_type=CreditLedger.OPENING).count() == 1

    def test_balance_after_charge_and_refund(self, setup_tutoring_data):
        student = setup_tutoring_data['student_1to1']
        init_balance = get_balance(student)
        assert init_balance == 3300

        # Charge 60
        charge(student, 60, reason="Test charge")
        assert get_balance(student) == 3240

        # Refund 60
        refund(student, 60, reason="Test refund")
        assert get_balance(student) == 3300

    def test_adjust_by_amount_and_by_set_balance_to(self, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        student = setup_tutoring_data['student_1to1']

        # Adjust by delta +100
        new_bal = adjust(admin=admin, student=student, amount=100, reason="Bonus credits")
        assert new_bal == 3400
        assert get_balance(student) == 3400

        # Adjust by delta -500
        new_bal = adjust(admin=admin, student=student, amount=-500, reason="Correction")
        assert new_bal == 2900
        assert get_balance(student) == 2900

        # Adjust by set_balance_to
        new_bal = adjust(admin=admin, student=student, set_balance_to=1500, reason="Reset by admin")
        assert new_bal == 1500
        assert get_balance(student) == 1500

    def test_negative_balance_blocked(self, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        student = setup_tutoring_data['student_1to1']

        # Try to deduct more than balance
        with pytest.raises(TutoringServiceException) as excinfo:
            adjust(admin=admin, student=student, amount=-4000, reason="Overdeduct")
        assert excinfo.value.code == INSUFFICIENT_CREDITS

        # Try to set balance negative
        with pytest.raises(TutoringServiceException) as excinfo:
            adjust(admin=admin, student=student, set_balance_to=-100, reason="Set negative")
        assert excinfo.value.code == INSUFFICIENT_CREDITS


@pytest.mark.django_db
class TestTutoringBooking:

    def test_booking_success(self, setup_tutoring_data):
        student = setup_tutoring_data['student_1to1']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']
        start = (timezone.now() + timedelta(days=2)).replace(hour=10, minute=0, second=0, microsecond=0)

        session = book_one_to_one(
            student=student,
            course_subject_id=cs.id,
            faculty_id=faculty.id,
            start_at=start,
            mode='ONLINE'
        )

        assert session.id is not None
        assert session.status == Session.SCHEDULED
        assert session.session_type == Session.ONE_TO_ONE
        assert session.end_at == start + timedelta(minutes=60)
        assert session.participants.count() == 1

        participant = session.participants.first()
        assert participant.student == student
        assert participant.status == SessionParticipant.BOOKED
        assert participant.credits_charged == ONE_TO_ONE_SESSION_COST

        # Balance deducted
        assert get_balance(student) == 3300 - ONE_TO_ONE_SESSION_COST

    def test_group_only_student_blocked(self, setup_tutoring_data):
        student = setup_tutoring_data['student_group']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']
        start = timezone.now() + timedelta(days=2)

        with pytest.raises(TutoringServiceException) as excinfo:
            book_one_to_one(student, cs.id, faculty.id, start, 'ONLINE')
        assert excinfo.value.code == NOT_ONE_TO_ONE

    def test_unmapped_faculty_blocked(self, setup_tutoring_data):
        student = setup_tutoring_data['student_1to1']
        faculty_unmapped = setup_tutoring_data['faculty_2']
        cs = setup_tutoring_data['cs_math']
        start = timezone.now() + timedelta(days=2)

        with pytest.raises(TutoringServiceException) as excinfo:
            book_one_to_one(student, cs.id, faculty_unmapped.id, start, 'ONLINE')
        assert excinfo.value.code == FACULTY_NOT_MAPPED

    def test_past_start_blocked(self, setup_tutoring_data):
        student = setup_tutoring_data['student_1to1']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']
        past = timezone.now() - timedelta(hours=1)

        with pytest.raises(TutoringServiceException) as excinfo:
            book_one_to_one(student, cs.id, faculty.id, past, 'ONLINE')
        assert excinfo.value.code == PAST_START

    def test_insufficient_credits_blocked(self, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        student = setup_tutoring_data['student_1to1']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']
        start = timezone.now() + timedelta(days=2)

        # Set balance to 30 (< 60)
        adjust(admin=admin, student=student, set_balance_to=30, reason="Drop balance")

        with pytest.raises(TutoringServiceException) as excinfo:
            book_one_to_one(student, cs.id, faculty.id, start, 'ONLINE')
        assert excinfo.value.code == INSUFFICIENT_CREDITS

    def test_overlap_boundary_allowed_and_conflict_blocked(self, setup_tutoring_data):
        student = setup_tutoring_data['student_1to1']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']
        t1 = (timezone.now() + timedelta(days=3)).replace(hour=10, minute=0, second=0, microsecond=0)
        t2 = t1 + timedelta(minutes=SESSION_DURATION_MINUTES)  # exactly at end_at of session 1

        # Session 1: [10:00, 11:00)
        s1 = book_one_to_one(student, cs.id, faculty.id, t1, 'ONLINE')
        assert s1.id is not None

        # Session 2: [11:00, 12:00) -> Boundary touch allowed!
        # Need another student to book faculty at 11:00 or same student back-to-back
        # Same student at 11:00 is also back-to-back:
        s2 = book_one_to_one(student, cs.id, faculty.id, t2, 'ONLINE')
        assert s2.id is not None

        # Conflicting session: [10:30, 11:30) overlaps both s1 and s2!
        t_conflict = t1 + timedelta(minutes=30)
        with pytest.raises(TutoringServiceException) as excinfo:
            book_one_to_one(student, cs.id, faculty.id, t_conflict, 'ONLINE')
        assert excinfo.value.code in [FACULTY_BUSY, STUDENT_BUSY]

    def test_booked_faculty_timeslot_blocks_booking(self, setup_tutoring_data):
        student = setup_tutoring_data['student_1to1']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']

        slot_date = (timezone.now() + timedelta(days=4)).date()
        slot_start = datetime.time(14, 0)
        slot_end = datetime.time(15, 0)

        # Create a booked FacultyTimeSlot
        FacultyTimeSlot.objects.create(
            faculty=faculty,
            date=slot_date,
            start_time=slot_start,
            end_time=slot_end,
            is_booked=True
        )

        proj_tz = timezone.get_current_timezone()
        session_start = timezone.make_aware(
            datetime.datetime.combine(slot_date, datetime.time(14, 15)),
            proj_tz
        )

        with pytest.raises(TutoringServiceException) as excinfo:
            book_one_to_one(student, cs.id, faculty.id, session_start, 'ONLINE')
        assert excinfo.value.code == FACULTY_BUSY


@pytest.mark.django_db
class TestTutoringCancelAndRefund:

    def test_admin_cancel_gives_full_refund(self, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        student = setup_tutoring_data['student_1to1']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']
        start = timezone.now() + timedelta(hours=5)  # < 24h, but admin cancels

        session = book_one_to_one(student, cs.id, faculty.id, start, 'ONLINE')
        assert get_balance(student) == 3300 - 60

        cancelled_sess, refund_applied = cancel_session(admin, session, reason="Admin cancelled")
        assert cancelled_sess.status == Session.CANCELLED
        assert refund_applied is True
        assert get_balance(student) == 3300

    def test_faculty_cancel_gives_full_refund(self, setup_tutoring_data):
        student = setup_tutoring_data['student_1to1']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']
        start = timezone.now() + timedelta(hours=3)

        session = book_one_to_one(student, cs.id, faculty.id, start, 'ONLINE')
        cancelled_sess, refund_applied = cancel_session(faculty, session, reason="Faculty emergency")
        assert cancelled_sess.status == Session.CANCELLED
        assert refund_applied is True
        assert get_balance(student) == 3300

    def test_student_cancel_refund_matrix(self, setup_tutoring_data):
        student = setup_tutoring_data['student_1to1']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']

        # Case A: Student cancels > 1h before start -> Full refund
        start_far = timezone.now() + timedelta(hours=2)
        s_far = book_one_to_one(student, cs.id, faculty.id, start_far, 'ONLINE')
        assert get_balance(student) == 3300 - 60

        _, refund_applied = cancel_session(student, s_far, reason="Changed mind")
        assert refund_applied is True
        assert get_balance(student) == 3300

        # Case B: Student cancels <= 1h (within 1h) before start -> No refund
        start_near = timezone.now() + timedelta(minutes=30)
        s_near = book_one_to_one(student, cs.id, faculty.id, start_near, 'ONLINE')
        assert get_balance(student) == 3300 - 60

        _, refund_applied = cancel_session(student, s_near, reason="Late cancellation")
        assert refund_applied is False
        assert get_balance(student) == 3300 - 60  # remains charged!

    def test_idempotent_cancel(self, setup_tutoring_data):
        student = setup_tutoring_data['student_1to1']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']
        start = timezone.now() + timedelta(days=2)

        session = book_one_to_one(student, cs.id, faculty.id, start, 'ONLINE')
        cancel_session(student, session, reason="First cancel")

        # Second cancel raises ALREADY_CANCELLED and does not refund again
        with pytest.raises(TutoringServiceException) as excinfo:
            cancel_session(student, session, reason="Second cancel")
        assert excinfo.value.code == ALREADY_CANCELLED
        assert get_balance(student) == 3300


@pytest.mark.django_db
class TestTutoringAPIAndPermissions:

    def test_credits_me_endpoint_for_1to1_and_forbidden_for_others(self, api_client, setup_tutoring_data):
        # 1:1 Student succeeds
        api_client.force_authenticate(user=setup_tutoring_data['student_1to1'])
        res = api_client.get('/api/tutoring/credits/me/')
        assert res.status_code == 200
        assert res.data['balance'] == 3300
        assert len(res.data['results']) >= 1

        # Group-only Student gets 403
        api_client.force_authenticate(user=setup_tutoring_data['student_group'])
        res = api_client.get('/api/tutoring/credits/me/')
        assert res.status_code == 403
        assert res.data['error_code'] == NOT_ONE_TO_ONE

        # Faculty gets 403
        api_client.force_authenticate(user=setup_tutoring_data['faculty_1'])
        res = api_client.get('/api/tutoring/credits/me/')
        assert res.status_code == 403

    def test_admin_credits_students_and_adjust_api(self, api_client, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        student = setup_tutoring_data['student_1to1']
        api_client.force_authenticate(user=admin)

        # GET /api/tutoring/credits/students/
        res = api_client.get('/api/tutoring/credits/students/')
        assert res.status_code == 200
        assert any(item['id'] == student.id for item in res.data['results'])

        # GET /api/tutoring/credits/students/{id}/ledger/
        res = api_client.get(f'/api/tutoring/credits/students/{student.id}/ledger/')
        assert res.status_code == 200
        assert res.data['balance'] == 3300
        assert len(res.data['results']) >= 1

        # POST /api/tutoring/credits/adjust/
        payload = {
            'student_id': student.id,
            'amount': 200,
            'reason': 'Good performance grant'
        }
        res = api_client.post('/api/tutoring/credits/adjust/', payload, format='json')
        assert res.status_code == 200
        assert res.data['balance'] == 3500

    def test_admin_credits_students_exact_balance_with_multiple_1to1_enrollments(self, api_client, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        student = setup_tutoring_data['student_1to1']

        # Give student an exact ledger adjustment and enroll in multiple 1-on-1 courses
        initial_bal = get_balance(student)
        adjust(admin=admin, student=student, amount=500, reason='Exact balance check')
        expected_balance = initial_bal + 500

        course2 = Course.objects.create(name="SAT Extra", is_active=True)
        course3 = Course.objects.create(name="ACT Prep", is_active=True)
        CourseEnrollment.objects.create(student=student, course=course2, is_one_to_one=True, is_group=False)
        CourseEnrollment.objects.create(student=student, course=course3, is_one_to_one=True, is_group=False)

        api_client.force_authenticate(user=admin)
        res = api_client.get('/api/tutoring/credits/students/')
        assert res.status_code == 200
        matching = [item for item in res.data['results'] if item['id'] == student.id]
        assert len(matching) == 1
        assert matching[0]['balance'] == expected_balance

        ledger_res = api_client.get(f'/api/tutoring/credits/students/{student.id}/ledger/')
        assert ledger_res.status_code == 200
        assert ledger_res.data['balance'] == expected_balance

    def test_bookable_options_api(self, api_client, setup_tutoring_data):
        student = setup_tutoring_data['student_1to1']
        api_client.force_authenticate(user=student)

        res = api_client.get('/api/tutoring/bookable-options/')
        assert res.status_code == 200
        data = res.data
        assert len(data) == 1
        assert data[0]['course_name'] == "SAT_TUTORING"
        subjects = data[0]['subjects']
        math_subj = next(s for s in subjects if s['subject_name'] == "Math_Tutoring")
        assert len(math_subj['faculties']) == 1
        assert math_subj['faculties'][0]['id'] == setup_tutoring_data['faculty_1'].id

    def test_sessions_list_scoping(self, api_client, setup_tutoring_data):
        student = setup_tutoring_data['student_1to1']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']
        parent = setup_tutoring_data['parent_user']
        mentor = setup_tutoring_data['mentor_user']

        start = timezone.now() + timedelta(days=2)
        session = book_one_to_one(student, cs.id, faculty.id, start, 'ONLINE')

        # Student sees own
        api_client.force_authenticate(user=student)
        res = api_client.get('/api/tutoring/sessions/')
        assert res.status_code == 200
        assert len(res.data['results']) == 1
        assert res.data['results'][0]['refundable_now'] is True

        # Faculty sees own
        api_client.force_authenticate(user=faculty)
        res = api_client.get('/api/tutoring/sessions/')
        assert res.status_code == 200
        assert len(res.data['results']) == 1

        # Parent sees child's session
        api_client.force_authenticate(user=parent)
        res = api_client.get('/api/tutoring/sessions/')
        assert res.status_code == 200
        assert len(res.data['results']) == 1

        # Mentor gets 403
        api_client.force_authenticate(user=mentor)
        res = api_client.get('/api/tutoring/sessions/')
        assert res.status_code == 403


@pytest.mark.django_db
class TestModuleCGroupSessionsAndRequests:
    def test_create_group_session_validations_and_overlap(self, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        faculty_1 = setup_tutoring_data['faculty_1']
        faculty_2 = setup_tutoring_data['faculty_2']
        cs_math = setup_tutoring_data['cs_math']

        future_time = timezone.now() + timedelta(days=2)

        # 1. Invalid duration
        with pytest.raises(TutoringServiceException) as exc:
            create_group_session(admin, cs_math.id, faculty_1.id, future_time, 75, 'ONLINE')
        assert exc.value.code == "INVALID_DURATION"

        # 2. Past start
        past_time = timezone.now() - timedelta(hours=1)
        with pytest.raises(TutoringServiceException) as exc:
            create_group_session(admin, cs_math.id, faculty_1.id, past_time, 60, 'ONLINE')
        assert exc.value.code == PAST_START

        # 3. Faculty not mapped
        with pytest.raises(TutoringServiceException) as exc:
            create_group_session(admin, cs_math.id, faculty_2.id, future_time, 60, 'ONLINE')
        assert exc.value.code == FACULTY_NOT_MAPPED

        # 4. Success create without students
        session = create_group_session(admin, cs_math.id, faculty_1.id, future_time, 60, 'ONLINE', 'Zoom Room A')
        assert session.session_type == Session.GROUP
        assert session.status == Session.SCHEDULED
        assert session.participants.count() == 0

        # 5. Success create WITH multiple students
        student_group = setup_tutoring_data['student_group']
        student_1to1 = setup_tutoring_data['student_1to1']
        future_time_with_students = future_time + timedelta(hours=3)
        session_with_students = create_group_session(
            admin, cs_math.id, faculty_1.id, future_time_with_students, 60, 'ONLINE',
            location='Room 101',
            student_ids=[student_group.id, student_1to1.id]
        )
        assert session_with_students.session_type == Session.GROUP
        assert session_with_students.participants.count() == 2
        p_ids = list(session_with_students.participants.values_list('student_id', flat=True))
        assert student_group.id in p_ids
        assert student_1to1.id in p_ids

        # 6. Overlap with faculty scheduled session
        with pytest.raises(TutoringServiceException) as exc:
            create_group_session(admin, cs_math.id, faculty_1.id, future_time + timedelta(minutes=30), 60, 'ONLINE')
        assert exc.value.code == FACULTY_BUSY

    def test_add_and_remove_participant_charge_rules(self, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']
        course = setup_tutoring_data['course']
        student_group = setup_tutoring_data['student_group']
        student_1to1 = setup_tutoring_data['student_1to1']

        # Create a student with 1:1 ONLY (is_one_to_one=True, is_group=False)
        student_role = Role.objects.get(name='student')
        student_1to1_only = User.objects.create(
            email="student_1to1_only@test.com",
            name="Student 1:1 Only",
            phone_number="+918000000010",
            role=student_role,
            is_active=True
        )
        CourseEnrollment.objects.create(
            student=student_1to1_only,
            course=course,
            is_one_to_one=True,
            is_group=False,
            subscription_type=CourseEnrollment.PAID,
            subscription_start_date=timezone.now().date(),
            subscription_end_date=timezone.now().date() + timedelta(days=90)
        )
        grant_opening_credits(student_1to1_only)
        assert get_balance(student_1to1_only) == 3300

        session = create_group_session(admin, cs.id, faculty.id, timezone.now() + timedelta(days=3), 60, 'ONLINE')

        # 1. 1:1-only student default charge: 30 credits (50% of 60m)
        p1 = add_participant(admin, session, student_1to1_only)
        assert p1.credits_charged == 30
        assert p1.status == SessionParticipant.BOOKED
        assert get_balance(student_1to1_only) == 3300 - 30

        # 2. Group-only student default charge: 0 credits
        p2 = add_participant(admin, session, student_group)
        assert p2.credits_charged == 0
        assert get_balance(student_group) == 0

        # 3. Already booked rejection
        with pytest.raises(TutoringServiceException) as exc:
            add_participant(admin, session, student_1to1_only)
        assert exc.value.code == STUDENT_ALREADY_IN_SESSION

        # 4. Remove participant and verify refund
        remove_participant(admin, session, student_1to1_only)
        assert get_balance(student_1to1_only) == 3300
        p1.refresh_from_db()
        assert p1.status == SessionParticipant.CANCELLED

        # 5. Reactivation of cancelled participation
        p1_reactivated = add_participant(admin, session, student_1to1_only, credits=35)
        assert p1_reactivated.id == p1.id
        assert p1_reactivated.status == SessionParticipant.BOOKED
        assert p1_reactivated.credits_charged == 35
        assert get_balance(student_1to1_only) == 3300 - 35

        # 6. Admin override: 0 credits allowed for 1:1 student
        remove_participant(admin, session, student_1to1_only)
        p1_free = add_participant(admin, session, student_1to1_only, credits=0)
        assert p1_free.credits_charged == 0
        assert get_balance(student_1to1_only) == 3300

        # 7. Non-1:1 student cannot be charged credits
        remove_participant(admin, session, student_group)
        with pytest.raises(TutoringServiceException) as exc:
            add_participant(admin, session, student_group, credits=10)
        assert exc.value.code == "INVALID_CREDITS"

    def test_cancel_group_session_refunds_all_charged_participants(self, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']
        course = setup_tutoring_data['course']
        student_group = setup_tutoring_data['student_group']
        student_role = Role.objects.get(name='student')

        # Two 1:1 students
        s1 = User.objects.create(email="s1@test.com", phone_number="+918000000011", role=student_role, is_active=True)
        s2 = User.objects.create(email="s2@test.com", phone_number="+918000000012", role=student_role, is_active=True)

        for s in [s1, s2]:
            CourseEnrollment.objects.create(student=s, course=course, is_one_to_one=True, is_group=False)
            grant_opening_credits(s)

        session = create_group_session(admin, cs.id, faculty.id, timezone.now() + timedelta(days=2), 60, 'ONLINE')
        add_participant(admin, session, s1)  # -30
        add_participant(admin, session, s2)  # -30
        add_participant(admin, session, student_group)  # 0

        assert get_balance(s1) == 3300 - 30
        assert get_balance(s2) == 3300 - 30

        # Student cancel not allowed on group session
        with pytest.raises(TutoringServiceException) as exc:
            cancel_session(s1, session)
        assert exc.value.code == CANCEL_NOT_ALLOWED

        # Admin cancels session
        cancelled_sess, refunded = cancel_session(admin, session, reason="Room issue")
        assert cancelled_sess.status == Session.CANCELLED
        assert refunded is True

        # Both charged participants refunded exactly once
        assert get_balance(s1) == 3300
        assert get_balance(s2) == 3300

        # Idempotent: second cancel rejected
        with pytest.raises(TutoringServiceException) as exc:
            cancel_session(admin, session)
        assert exc.value.code == ALREADY_CANCELLED
        assert get_balance(s1) == 3300

    def test_one_to_one_access_request_flow(self, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        student_group = setup_tutoring_data['student_group']
        student_1to1 = setup_tutoring_data['student_1to1']
        cs = setup_tutoring_data['cs_math']

        # 1. 1:1 student cannot request 1:1 access (already 1:1)
        with pytest.raises(TutoringServiceException) as exc:
            create_request(student_1to1, SessionRequest.ONE_TO_ONE_ACCESS, course_subject_id=cs.id)
        assert exc.value.code == ALREADY_ONE_TO_ONE

        # 2. Group student creates request
        req = create_request(student_group, SessionRequest.ONE_TO_ONE_ACCESS, course_subject_id=cs.id, note="Want 1:1 math")
        assert req.status == SessionRequest.PENDING
        assert req.request_type == SessionRequest.ONE_TO_ONE_ACCESS

        # 3. Duplicate request blocked
        with pytest.raises(TutoringServiceException) as exc:
            create_request(student_group, SessionRequest.ONE_TO_ONE_ACCESS, course_subject_id=cs.id)
        assert exc.value.code == REQUEST_DUPLICATE

        # 4. Admin approves with custom opening credits (e.g. 5000)
        approved = approve_request(admin, req, credits=5000, admin_note="Approved with scholarship")
        assert approved.status == SessionRequest.APPROVED
        assert approved.credits_applied == 5000
        assert get_balance(student_group) == 5000

        # Enrollment is now 1:1
        enrollment = CourseEnrollment.objects.get(student=student_group, course=cs.course)
        assert enrollment.is_one_to_one is True

        # Second approve fails with ALREADY_DECIDED
        with pytest.raises(TutoringServiceException) as exc:
            approve_request(admin, req)
        assert exc.value.code == ALREADY_DECIDED

    def test_group_join_request_flow(self, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']
        course = setup_tutoring_data['course']
        student_role = Role.objects.get(name='student')

        student_1to1_only = User.objects.create(
            email="joiner@test.com",
            phone_number="+918000000013",
            role=student_role,
            is_active=True
        )
        CourseEnrollment.objects.create(student=student_1to1_only, course=course, is_one_to_one=True, is_group=False)
        grant_opening_credits(student_1to1_only)

        session = create_group_session(admin, cs.id, faculty.id, timezone.now() + timedelta(days=2), 60, 'ONLINE')

        # Student submits join request
        req = create_request(student_1to1_only, SessionRequest.GROUP_JOIN, session_id=session.id, note="Faculty busy on 1:1")
        assert req.status == SessionRequest.PENDING

        # Duplicate join request blocked
        with pytest.raises(TutoringServiceException) as exc:
            create_request(student_1to1_only, SessionRequest.GROUP_JOIN, session_id=session.id)
        assert exc.value.code == REQUEST_DUPLICATE

        # Admin approves
        approved = approve_request(admin, req, credits=40, admin_note="Welcome")
        assert approved.status == SessionRequest.APPROVED
        assert approved.credits_applied == 40
        assert get_balance(student_1to1_only) == 3300 - 40
        assert SessionParticipant.objects.filter(session=session, student=student_1to1_only, status=SessionParticipant.BOOKED).exists()

    def test_student_cancel_request_and_reject_request(self, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        student_group = setup_tutoring_data['student_group']
        cs = setup_tutoring_data['cs_math']

        # Student cancels own request
        req1 = create_request(student_group, SessionRequest.ONE_TO_ONE_ACCESS, course_subject_id=cs.id)
        cancelled = cancel_request(student_group, req1)
        assert cancelled.status == SessionRequest.CANCELLED

        # Now can create a new request
        req2 = create_request(student_group, SessionRequest.ONE_TO_ONE_ACCESS, course_subject_id=cs.id)
        rejected = reject_request(admin, req2, admin_note="Not eligible at this time")
        assert rejected.status == SessionRequest.REJECTED

    def test_api_privacy_and_permissions(self, api_client, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']
        course = setup_tutoring_data['course']
        student_group = setup_tutoring_data['student_group']
        student_1to1 = setup_tutoring_data['student_1to1']

        grant_opening_credits(student_1to1)

        # Admin creates group session via API
        api_client.force_authenticate(user=admin)
        start_str = (timezone.now() + timedelta(days=3)).isoformat()
        res = api_client.post('/api/tutoring/group-sessions/', {
            'course_subject_id': cs.id,
            'faculty_id': faculty.id,
            'start_at': start_str,
            'duration_minutes': 60,
            'mode': 'ONLINE',
            'student_ids': [student_group.id],
        })
        assert res.status_code == 201
        session_id = res.data['id']

        # Admin adds 1:1 student
        res = api_client.post(f'/api/tutoring/sessions/{session_id}/participants/', {
            'student_id': student_1to1.id
        })
        assert res.status_code == 201

        # Admin sees all participants with names
        api_client.force_authenticate(user=admin)
        res = api_client.get(f'/api/tutoring/sessions/{session_id}/')
        assert res.status_code == 200
        assert res.data['participant_count'] == 2
        assert len(res.data['participants']) == 2
        assert 'student_name' in res.data['participants'][0]

        # Faculty sees all participants with names
        api_client.force_authenticate(user=faculty)
        res = api_client.get(f'/api/tutoring/sessions/{session_id}/')
        assert res.status_code == 200
        assert len(res.data['participants']) == 2

        # PRIVACY CHECK: Student 1:1 only sees their own participation in the array, NEVER other students!
        api_client.force_authenticate(user=student_1to1)
        res = api_client.get(f'/api/tutoring/sessions/{session_id}/')
        assert res.status_code == 200
        assert res.data['participant_count'] == 2  # Sees the count
        assert len(res.data['participants']) == 1  # Only sees themselves!
        assert res.data['participants'][0]['student_id'] == student_1to1.id

        # Admin pending request count
        api_client.force_authenticate(user=admin)
        res = api_client.get('/api/tutoring/requests/pending-count/')
        assert res.status_code == 200
        assert 'pending_count' in res.data

        # Admin fetches eligible students by course_id (before session creation)
        res = api_client.get(f'/api/tutoring/sessions/eligible-students/?course_id={course.id}')
        assert res.status_code == 200
        assert len(res.data) >= 2
        stud_ids_in_course = [s['id'] for s in res.data]
        assert student_group.id in stud_ids_in_course
        assert student_1to1.id in stud_ids_in_course

        # Admin creates group session with student_ids in one request
        start_str_multi = (timezone.now() + timedelta(days=6)).isoformat()
        res = api_client.post('/api/tutoring/group-sessions/', {
            'course_subject_id': cs.id,
            'faculty_id': faculty.id,
            'start_at': start_str_multi,
            'duration_minutes': 60,
            'mode': 'ONLINE',
            'student_ids': [student_group.id, student_1to1.id]
        })
        assert res.status_code == 201
        assert res.data['participant_count'] == 2
        assert len(res.data['participants']) == 2


    def test_group_session_60_and_120_credit_deductions_and_validation(self, api_client, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']
        student_group = setup_tutoring_data['student_group']
        student_1to1 = setup_tutoring_data['student_1to1']

        # Grant 100 credits to student_1to1
        grant_opening_credits(student_1to1)  # balance = 60
        adjust(admin=admin, student=student_1to1, set_balance_to=150, reason="Top up for test")
        assert get_balance(student_1to1) == 150

        api_client.force_authenticate(user=admin)

        # 1. Validation test: Invalid duration (e.g. 30, 45, 90 min) must be rejected
        start_str = (timezone.now() + timedelta(days=10)).isoformat()
        res = api_client.post('/api/tutoring/group-sessions/', {
            'course_subject_id': cs.id,
            'faculty_id': faculty.id,
            'start_at': start_str,
            'duration_minutes': 90,
            'mode': 'ONLINE',
            'one_to_one_student_ids': [student_1to1.id]
        })
        assert res.status_code == 400
        assert 'duration_minutes' in res.data['detail']

        # 2. Validation test: Missing students must be rejected
        res = api_client.post('/api/tutoring/group-sessions/', {
            'course_subject_id': cs.id,
            'faculty_id': faculty.id,
            'start_at': start_str,
            'duration_minutes': 60,
            'mode': 'ONLINE',
            'group_student_ids': [],
            'one_to_one_student_ids': []
        })
        assert res.status_code == 400
        assert 'students' in res.data['detail']

        # 3. Validation test: Missing mode must be rejected
        res = api_client.post('/api/tutoring/group-sessions/', {
            'course_subject_id': cs.id,
            'faculty_id': faculty.id,
            'start_at': start_str,
            'duration_minutes': 60,
            'one_to_one_student_ids': [student_1to1.id]
        })
        assert res.status_code == 400
        assert 'mode' in res.data['detail']

        # 4. 60-Minute Session: Deduct exactly 30 credits (50% of 60m) for 1:1 student, 0 for group student
        start_60 = (timezone.now() + timedelta(days=11)).isoformat()
        bal_before = get_balance(student_1to1)  # 150
        res = api_client.post('/api/tutoring/group-sessions/', {
            'course_subject_id': cs.id,
            'faculty_id': faculty.id,
            'start_at': start_60,
            'duration_minutes': 60,
            'mode': 'ONLINE',
            'group_student_ids': [student_group.id],
            'one_to_one_student_ids': [student_1to1.id]
        })
        assert res.status_code == 201
        assert res.data['duration_minutes'] == 60
        assert res.data['participant_count'] == 2
        # Verify 30 credits deducted
        assert get_balance(student_1to1) == bal_before - 30  # 150 - 30 = 120

        # Verify participant credit records
        session_id_60 = res.data['id']
        part_1to1 = SessionParticipant.objects.get(session_id=session_id_60, student=student_1to1)
        part_group = SessionParticipant.objects.get(session_id=session_id_60, student=student_group)
        assert part_1to1.credits_charged == 30
        assert part_group.credits_charged == 0

        # 5. 120-Minute Session: Deduct exactly 60 credits (50% of 120m) for 1:1 student
        start_120 = (timezone.now() + timedelta(days=12)).isoformat()
        bal_before_120 = get_balance(student_1to1)  # 120
        res = api_client.post('/api/tutoring/group-sessions/', {
            'course_subject_id': cs.id,
            'faculty_id': faculty.id,
            'start_at': start_120,
            'duration_minutes': 120,
            'mode': 'OFFLINE',
            'location': 'Room 101',
            'one_to_one_student_ids': [student_1to1.id]
        })
        assert res.status_code == 201
        assert res.data['duration_minutes'] == 120
        # Verify 60 credits deducted
        assert get_balance(student_1to1) == bal_before_120 - 60  # 120 - 60 = 60

        session_id_120 = res.data['id']
        part_120 = SessionParticipant.objects.get(session_id=session_id_120, student=student_1to1)
        assert part_120.credits_charged == 60

        # 6. Insufficient Balance Check: student_1to1 has 20 credits left, needs 30 for 60m
        adjust(admin=admin, student=student_1to1, set_balance_to=20, reason="Set to 20")
        start_insufficient = (timezone.now() + timedelta(days=13)).isoformat()
        res = api_client.post('/api/tutoring/group-sessions/', {
            'course_subject_id': cs.id,
            'faculty_id': faculty.id,
            'start_at': start_insufficient,
            'duration_minutes': 60,
            'mode': 'ONLINE',
            'one_to_one_student_ids': [student_1to1.id]
        })
        assert res.status_code == 400
        assert 'insufficient' in str(res.data).lower()
        # Ensure no partial deduction occurred
        assert get_balance(student_1to1) == 20

        # 7. Deduplication Test: If a student is passed in both group_student_ids and one_to_one_student_ids,
        # they must only be enrolled once as 1:1 and charged once without duplication
        adjust(admin=admin, student=student_1to1, set_balance_to=100, reason="Reset balance")
        start_dedup = (timezone.now() + timedelta(days=14)).isoformat()
        res = api_client.post('/api/tutoring/group-sessions/', {
            'course_subject_id': cs.id,
            'faculty_id': faculty.id,
            'start_at': start_dedup,
            'duration_minutes': 60,
            'mode': 'ONLINE',
            'group_student_ids': [student_1to1.id],  # Student included in group
            'one_to_one_student_ids': [student_1to1.id]  # and also 1:1
        })
        assert res.status_code == 201
        assert res.data['participant_count'] == 1
        assert len(res.data['participants']) == 1
        assert get_balance(student_1to1) == 100 - 30  # 70


    def test_admin_schedule_one_to_one_session_60_and_120_credit_deductions(self, api_client, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']
        student_1to1 = setup_tutoring_data['student_1to1']

        grant_opening_credits(student_1to1)  # 60
        adjust(admin=admin, student=student_1to1, set_balance_to=250, reason="Top up balance for 1:1 testing")
        assert get_balance(student_1to1) == 250

        api_client.force_authenticate(user=admin)

        # 1. Missing student_id for admin scheduling -> 400
        start_str = (timezone.now() + timedelta(days=20)).isoformat()
        res = api_client.post('/api/tutoring/sessions/', {
            'course_subject_id': cs.id,
            'faculty_id': faculty.id,
            'start_at': start_str,
            'duration_minutes': 60,
            'mode': 'ONLINE'
        })
        assert res.status_code == 400
        assert 'student_id' in res.data['detail']

        # 2. Invalid duration (e.g. 90 mins) -> 400
        res = api_client.post('/api/tutoring/sessions/', {
            'course_subject_id': cs.id,
            'faculty_id': faculty.id,
            'student_id': student_1to1.id,
            'start_at': start_str,
            'duration_minutes': 90,
            'mode': 'ONLINE'
        })
        assert res.status_code == 400
        assert 'duration_minutes' in res.data['detail']

        # 3. 60-Minute 1:1 Session -> Exactly 60 credits deducted
        start_60 = (timezone.now() + timedelta(days=21)).isoformat()
        res = api_client.post('/api/tutoring/sessions/', {
            'course_subject_id': cs.id,
            'faculty_id': faculty.id,
            'student_id': student_1to1.id,
            'start_at': start_60,
            'duration_minutes': 60,
            'mode': 'ONLINE'
        })
        assert res.status_code == 201
        assert res.data['session_type'] == 'ONE_TO_ONE'
        assert res.data['duration_minutes'] == 60
        assert get_balance(student_1to1) == 250 - 60  # 190

        # 4. 120-Minute 1:1 Session -> Exactly 120 credits deducted
        start_120 = (timezone.now() + timedelta(days=22)).isoformat()
        res = api_client.post('/api/tutoring/sessions/', {
            'course_subject_id': cs.id,
            'faculty_id': faculty.id,
            'student_id': student_1to1.id,
            'start_at': start_120,
            'duration_minutes': 120,
            'mode': 'OFFLINE',
            'location': 'Lab 1'
        })
        assert res.status_code == 201
        assert res.data['session_type'] == 'ONE_TO_ONE'
        assert res.data['duration_minutes'] == 120
        assert get_balance(student_1to1) == 190 - 120  # 70

        # 5. Insufficient credits for 120-minute session (needs 120, balance is 70)
        start_120_insufficient = (timezone.now() + timedelta(days=23)).isoformat()
        res = api_client.post('/api/tutoring/sessions/', {
            'course_subject_id': cs.id,
            'faculty_id': faculty.id,
            'student_id': student_1to1.id,
            'start_at': start_120_insufficient,
            'duration_minutes': 120,
            'mode': 'ONLINE'
        })
        assert res.status_code == 400
        assert 'insufficient' in str(res.data).lower()
        # Balance untouched
        assert get_balance(student_1to1) == 70


class TestCalendarAPI:
    """
    Tests for MODULE E: GET /api/tutoring/calendar/
    """

    @pytest.mark.django_db
    def test_calendar_range_validation(self, api_client, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        api_client.force_authenticate(user=admin)

        # Missing params -> 400
        res = api_client.get('/api/tutoring/calendar/')
        assert res.status_code == 400
        assert res.data['error_code'] == 'DATE_RANGE_REQUIRED'

        # to < from -> 400
        res = api_client.get('/api/tutoring/calendar/?from=2026-10-20&to=2026-10-10')
        assert res.status_code == 400
        assert res.data['error_code'] == 'INVALID_DATE_RANGE'

        # > 62 days -> 400 DATE_RANGE_EXCEEDED
        res = api_client.get('/api/tutoring/calendar/?from=2026-01-01&to=2026-03-15')
        assert res.status_code == 400
        assert res.data['error_code'] == 'DATE_RANGE_EXCEEDED'

    @pytest.mark.django_db
    def test_calendar_forbidden_roles(self, api_client, setup_tutoring_data):
        mentor_user = setup_tutoring_data['mentor_user']
        dev_user = setup_tutoring_data['developer_user']

        # Mentor gets 403
        api_client.force_authenticate(user=mentor_user)
        res = api_client.get('/api/tutoring/calendar/?from=2026-10-01&to=2026-10-31')
        assert res.status_code == 403
        assert res.data['error_code'] == 'FORBIDDEN'

        # Developer gets 403
        api_client.force_authenticate(user=dev_user)
        res = api_client.get('/api/tutoring/calendar/?from=2026-10-01&to=2026-10-31')
        assert res.status_code == 403
        assert res.data['error_code'] == 'FORBIDDEN'

    @pytest.mark.django_db
    def test_calendar_role_scoping_and_privacy(self, api_client, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        faculty = setup_tutoring_data['faculty_1']
        student_1to1 = setup_tutoring_data['student_1to1']
        student_grp = setup_tutoring_data['student_group']
        cs = setup_tutoring_data['cs_math']

        # Create session with both students in group
        tz = timezone.get_current_timezone()
        start = timezone.now() + timedelta(days=2)
        end = start + timedelta(hours=1)

        session = Session.objects.create(
            course_subject=cs,
            faculty=faculty,
            session_type=Session.GROUP,
            mode=Session.ONLINE,
            start_at=start,
            end_at=end,
            status=Session.SCHEDULED,
            created_by=admin
        )
        SessionParticipant.objects.create(
            session=session,
            student=student_1to1,
            status=SessionParticipant.BOOKED,
            credits_charged=40
        )
        SessionParticipant.objects.create(
            session=session,
            student=student_grp,
            status=SessionParticipant.BOOKED,
            credits_charged=0
        )

        from_date = (start - timedelta(days=1)).strftime('%Y-%m-%d')
        to_date = (end + timedelta(days=1)).strftime('%Y-%m-%d')

        # 1. Admin sees session with all participants
        api_client.force_authenticate(user=admin)
        res = api_client.get(f'/api/tutoring/calendar/?from={from_date}&to={to_date}')
        assert res.status_code == 200
        assert len(res.data['sessions']) >= 1
        s_admin = next(s for s in res.data['sessions'] if s['id'] == session.id)
        assert len(s_admin['participants']) == 2

        # 2. Faculty sees their session with all participants
        api_client.force_authenticate(user=faculty)
        res = api_client.get(f'/api/tutoring/calendar/?from={from_date}&to={to_date}')
        assert res.status_code == 200
        s_fac = next(s for s in res.data['sessions'] if s['id'] == session.id)
        assert len(s_fac['participants']) == 2

        # 3. Student only sees their own participant record, NEVER other students' names
        api_client.force_authenticate(user=student_1to1)
        res = api_client.get(f'/api/tutoring/calendar/?from={from_date}&to={to_date}')
        assert res.status_code == 200
        s_stu = next(s for s in res.data['sessions'] if s['id'] == session.id)
        assert len(s_stu['participants']) == 1
        assert s_stu['participants'][0]['student_id'] == student_1to1.id
        # Availability is hidden from student
        assert res.data['working_windows'] == []
        assert res.data['leaves'] == []

    @pytest.mark.django_db
    def test_calendar_cancelled_toggle(self, api_client, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']

        start = timezone.now() + timedelta(days=5)
        end = start + timedelta(hours=1)
        cancelled_sess = Session.objects.create(
            course_subject=cs,
            faculty=faculty,
            session_type=Session.ONE_TO_ONE,
            mode=Session.ONLINE,
            start_at=start,
            end_at=end,
            status=Session.CANCELLED,
            created_by=admin
        )

        from_date = (start - timedelta(days=1)).strftime('%Y-%m-%d')
        to_date = (end + timedelta(days=1)).strftime('%Y-%m-%d')

        api_client.force_authenticate(user=admin)

        # By default: cancelled sessions excluded
        res = api_client.get(f'/api/tutoring/calendar/?from={from_date}&to={to_date}')
        assert res.status_code == 200
        assert not any(s['id'] == cancelled_sess.id for s in res.data['sessions'])

        # With include_cancelled=true: included
        res = api_client.get(f'/api/tutoring/calendar/?from={from_date}&to={to_date}&include_cancelled=true')
        assert res.status_code == 200
        assert any(s['id'] == cancelled_sess.id for s in res.data['sessions'])


class TestSessionListFilters:
    """
    Tests for GET /api/tutoring/sessions/ filter parameters:
    session_type, status, mode, course_subject_id
    """

    @pytest.mark.django_db
    def test_filter_by_session_type(self, api_client, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        faculty = setup_tutoring_data['faculty_1']
        cs = setup_tutoring_data['cs_math']

        start = timezone.now() + timedelta(days=3)
        end = start + timedelta(hours=1)

        sess_1to1 = Session.objects.create(
            course_subject=cs,
            faculty=faculty,
            session_type=Session.ONE_TO_ONE,
            mode=Session.ONLINE,
            start_at=start,
            end_at=end,
            status=Session.SCHEDULED,
            created_by=admin
        )

        sess_group = Session.objects.create(
            course_subject=cs,
            faculty=faculty,
            session_type=Session.GROUP,
            mode=Session.OFFLINE,
            start_at=start + timedelta(hours=2),
            end_at=end + timedelta(hours=2),
            status=Session.SCHEDULED,
            created_by=admin
        )

        api_client.force_authenticate(user=admin)

        # 1. No filter returns both
        res = api_client.get('/api/tutoring/sessions/')
        assert res.status_code == 200
        ids = [s['id'] for s in res.data['results']]
        assert sess_1to1.id in ids
        assert sess_group.id in ids

        # 2. Filter by session_type=ONE_TO_ONE
        res_1to1 = api_client.get('/api/tutoring/sessions/?session_type=ONE_TO_ONE')
        assert res_1to1.status_code == 200
        ids_1to1 = [s['id'] for s in res_1to1.data['results']]
        assert sess_1to1.id in ids_1to1
        assert sess_group.id not in ids_1to1

        # 3. Filter by session_type=GROUP
        res_grp = api_client.get('/api/tutoring/sessions/?session_type=GROUP')
        assert res_grp.status_code == 200
        ids_grp = [s['id'] for s in res_grp.data['results']]
        assert sess_group.id in ids_grp
        assert sess_1to1.id not in ids_grp

        # 4. Filter with alias ?type=1:1
        res_alias = api_client.get('/api/tutoring/sessions/?type=1:1')
        assert res_alias.status_code == 200
        ids_alias = [s['id'] for s in res_alias.data['results']]
        assert sess_1to1.id in ids_alias
        assert sess_group.id not in ids_alias


@pytest.mark.django_db
class TestModuleGFacultySchedulingAndManagement:
    """
    Module G: Faculty schedules and manages sessions for their own students.
    Verifies success paths, denial paths, parity with admin flows, schedulable-students endpoint,
    credit protections, and permission matrix.
    """

    def test_faculty_schedule_1to1_success(self, api_client, setup_tutoring_data):
        faculty = setup_tutoring_data['faculty_1']
        student = setup_tutoring_data['student_1to1']
        cs = setup_tutoring_data['cs_math']
        start = timezone.now() + timedelta(days=2)
        api_client.force_authenticate(user=faculty)

        payload = {
            "course_subject_id": cs.id,
            "faculty_id": faculty.id,
            "student_id": student.id,
            "start_at": start.isoformat(),
            "duration": 60,
            "mode": "ONLINE",
            "location": "Virtual Room A",
        }
        res = api_client.post('/api/tutoring/sessions/', payload, format='json')
        assert res.status_code == 201
        session_id = res.data['id']
        session = Session.objects.get(id=session_id)
        assert session.created_by == faculty
        assert session.faculty == faculty
        assert session.session_type == Session.ONE_TO_ONE
        assert session.status == Session.SCHEDULED

        # Participant and credit ledger attribution
        participant = session.participants.get()
        assert participant.student == student
        assert participant.credits_charged == 60

        entry = CreditLedger.objects.filter(student=student, session=session).first()
        assert entry is not None
        assert entry.amount == -60
        assert entry.created_by == faculty

    def test_faculty_schedule_group_success(self, api_client, setup_tutoring_data):
        faculty = setup_tutoring_data['faculty_1']
        s_1to1 = setup_tutoring_data['student_1to1']
        s_grp = setup_tutoring_data['student_group']
        cs = setup_tutoring_data['cs_math']
        start = timezone.now() + timedelta(days=3)
        api_client.force_authenticate(user=faculty)

        payload = {
            "course_subject_id": cs.id,
            "faculty_id": faculty.id,
            "start_at": start.isoformat(),
            "duration_minutes": 60,
            "mode": "OFFLINE",
            "location": "Room 201",
            "student_ids": [s_1to1.id, s_grp.id],
        }
        res = api_client.post('/api/tutoring/group-sessions/', payload, format='json')
        assert res.status_code == 201
        session = Session.objects.get(id=res.data['id'])
        assert session.created_by == faculty
        assert session.faculty == faculty
        assert session.session_type == Session.GROUP
        assert session.participants.count() == 2

    def test_faculty_cancel_own_sessions(self, api_client, setup_tutoring_data):
        faculty = setup_tutoring_data['faculty_1']
        student = setup_tutoring_data['student_1to1']
        cs = setup_tutoring_data['cs_math']
        start = timezone.now() + timedelta(days=4)
        api_client.force_authenticate(user=faculty)

        # 1:1 session scheduled by faculty
        sess = book_one_to_one(student, cs.id, faculty.id, start, mode='ONLINE', duration_minutes=60, booked_by=faculty)
        initial_balance = get_balance(student)

        res = api_client.post(f'/api/tutoring/sessions/{sess.id}/cancel/', {"reason": "Schedule clash"}, format='json')
        assert res.status_code == 200
        sess.refresh_from_db()
        assert sess.status == Session.CANCELLED
        assert sess.cancelled_by == faculty
        assert get_balance(student) == initial_balance + 60

        # Attempting to cancel again is blocked
        res_again = api_client.post(f'/api/tutoring/sessions/{sess.id}/cancel/', {"reason": "Again"}, format='json')
        assert res_again.status_code == 400
        assert res_again.data.get('error_code') == ALREADY_CANCELLED

    def test_faculty_add_and_remove_group_participant(self, api_client, setup_tutoring_data):
        faculty = setup_tutoring_data['faculty_1']
        course = setup_tutoring_data['course']
        student_role = Role.objects.get(name='student')
        s_1to1_only = User.objects.create(
            email="s_1to1_only_test@test.com",
            name="Student 1to1 Only",
            phone_number="+918000000099",
            role=student_role,
            is_active=True,
        )
        CourseEnrollment.objects.create(
            student=s_1to1_only,
            course=course,
            is_one_to_one=True,
            is_group=False,
            subscription_type=CourseEnrollment.PAID,
            subscription_start_date=timezone.now().date(),
            subscription_end_date=timezone.now().date() + timedelta(days=90)
        )
        grant_opening_credits(s_1to1_only)

        cs = setup_tutoring_data['cs_math']
        start = timezone.now() + timedelta(days=5)
        sess = create_group_session(faculty, cs.id, faculty.id, start, 60, 'ONLINE', creator=faculty)

        api_client.force_authenticate(user=faculty)
        bal_before = get_balance(s_1to1_only)

        # Add participant with default charge (30 credits for 1:1-only student in 60m session)
        res_add = api_client.post(f'/api/tutoring/sessions/{sess.id}/participants/', {"student_id": s_1to1_only.id}, format='json')
        assert res_add.status_code == 201
        p = sess.participants.get(student=s_1to1_only)
        assert p.credits_charged == 30
        assert get_balance(s_1to1_only) == bal_before - 30

        # Remove participant refunds credits
        res_del = api_client.delete(f'/api/tutoring/sessions/{sess.id}/participants/{s_1to1_only.id}/')
        assert res_del.status_code in [200, 204]
        p.refresh_from_db()
        assert p.status == SessionParticipant.CANCELLED
        assert not sess.participants.filter(student=s_1to1_only, status=SessionParticipant.BOOKED).exists()
        assert get_balance(s_1to1_only) == bal_before

    @pytest.mark.django_db(transaction=True)
    def test_faculty_reschedule_success(self, api_client, setup_tutoring_data):
        faculty = setup_tutoring_data['faculty_1']
        student = setup_tutoring_data['student_1to1']
        cs = setup_tutoring_data['cs_math']
        start = timezone.now() + timedelta(days=6)
        sess = book_one_to_one(student, cs.id, faculty.id, start, mode='ONLINE', duration_minutes=60, booked_by=faculty)

        api_client.force_authenticate(user=faculty)
        new_start = start + timedelta(hours=3)

        signal_calls = []
        def handler(sender, session, old_start_at, old_mode, **kwargs):
            signal_calls.append((session.id, old_start_at, old_mode))

        from tutoring.signals import session_rescheduled
        session_rescheduled.connect(handler)
        try:
            res = api_client.patch(
                f'/api/tutoring/sessions/{sess.id}/reschedule/',
                {
                    "start_at": new_start.isoformat(),
                    "duration_minutes": 60,
                    "mode": "OFFLINE",
                    "location": "Classroom B",
                },
                format='json'
            )
            assert res.status_code == 200
            sess.refresh_from_db()
            assert sess.mode == Session.OFFLINE
            assert sess.location == "Classroom B"
            assert len(signal_calls) == 1
            assert signal_calls[0][0] == sess.id
        finally:
            session_rescheduled.disconnect(handler)

    def test_faculty_mismatch_denial(self, api_client, setup_tutoring_data):
        faculty_1 = setup_tutoring_data['faculty_1']
        faculty_2 = setup_tutoring_data['faculty_2']
        student = setup_tutoring_data['student_1to1']
        cs = setup_tutoring_data['cs_math']
        start = timezone.now() + timedelta(days=2)
        api_client.force_authenticate(user=faculty_1)

        # 1:1 with other faculty id
        res_1to1 = api_client.post('/api/tutoring/sessions/', {
            "course_subject_id": cs.id,
            "faculty_id": faculty_2.id,
            "student_id": student.id,
            "start_at": start.isoformat(),
            "mode": "ONLINE",
            "duration_minutes": 60,
        }, format='json')
        assert res_1to1.status_code == 403
        assert res_1to1.data.get('error_code') == 'FACULTY_MISMATCH'

        # Group with other faculty id
        res_grp = api_client.post('/api/tutoring/group-sessions/', {
            "course_subject_id": cs.id,
            "faculty_id": faculty_2.id,
            "start_at": start.isoformat(),
            "duration_minutes": 60,
            "mode": "ONLINE",
            "student_ids": [student.id],
        }, format='json')
        assert res_grp.status_code == 403
        assert res_grp.data.get('error_code') == 'FACULTY_MISMATCH'

    def test_faculty_cannot_manage_other_faculty_session(self, api_client, setup_tutoring_data):
        faculty_1 = setup_tutoring_data['faculty_1']
        faculty_2 = setup_tutoring_data['faculty_2']
        student = setup_tutoring_data['student_1to1']
        cs = setup_tutoring_data['cs_math']
        start = timezone.now() + timedelta(days=7)
        sess = book_one_to_one(student, cs.id, faculty_1.id, start, mode='ONLINE', duration_minutes=60, booked_by=faculty_1)

        # Faculty 2 attempts management actions on Faculty 1's session
        api_client.force_authenticate(user=faculty_2)

        res_cancel = api_client.post(f'/api/tutoring/sessions/{sess.id}/cancel/', {"reason": "Hacking"})
        assert res_cancel.status_code == 404

        res_resched = api_client.patch(f'/api/tutoring/sessions/{sess.id}/reschedule/', {
            "start_at": (start + timedelta(hours=1)).isoformat()
        }, format='json')
        assert res_resched.status_code == 404

        res_add = api_client.post(f'/api/tutoring/sessions/{sess.id}/participants/', {"student_id": student.id})
        assert res_add.status_code == 404

        res_del = api_client.delete(f'/api/tutoring/sessions/{sess.id}/participants/{student.id}/')
        assert res_del.status_code == 404

    def test_faculty_unmapped_course_subject(self, api_client, setup_tutoring_data):
        faculty_1 = setup_tutoring_data['faculty_1']
        student = setup_tutoring_data['student_1to1']
        cs_verbal = setup_tutoring_data['cs_verbal']
        start = timezone.now() + timedelta(days=2)
        api_client.force_authenticate(user=faculty_1)

        res = api_client.post('/api/tutoring/sessions/', {
            "course_subject_id": cs_verbal.id,
            "faculty_id": faculty_1.id,
            "student_id": student.id,
            "start_at": start.isoformat(),
            "mode": "ONLINE",
            "duration_minutes": 60,
        }, format='json')
        assert res.status_code in [400, 403]
        assert res.data.get('error_code') == FACULTY_NOT_MAPPED

    def test_faculty_1to1_with_group_only_student(self, api_client, setup_tutoring_data):
        faculty_1 = setup_tutoring_data['faculty_1']
        student_group = setup_tutoring_data['student_group']
        cs = setup_tutoring_data['cs_math']
        start = timezone.now() + timedelta(days=2)
        api_client.force_authenticate(user=faculty_1)

        res = api_client.post('/api/tutoring/sessions/', {
            "course_subject_id": cs.id,
            "faculty_id": faculty_1.id,
            "student_id": student_group.id,
            "start_at": start.isoformat(),
            "mode": "ONLINE",
            "duration_minutes": 60,
        }, format='json')
        assert res.status_code in [400, 403]
        assert res.data.get('error_code') == NOT_ONE_TO_ONE

    def test_faculty_admin_only_options_denied(self, api_client, setup_tutoring_data):
        faculty_1 = setup_tutoring_data['faculty_1']
        student = setup_tutoring_data['student_1to1']
        cs = setup_tutoring_data['cs_math']
        start = timezone.now() + timedelta(days=2)
        api_client.force_authenticate(user=faculty_1)

        # 1:1 override_availability
        res_1to1 = api_client.post('/api/tutoring/sessions/', {
            "course_subject_id": cs.id,
            "faculty_id": faculty_1.id,
            "student_id": student.id,
            "start_at": start.isoformat(),
            "duration": 60,
            "override_availability": True,
        }, format='json')
        assert res_1to1.status_code == 403
        assert res_1to1.data.get('error_code') == 'ADMIN_ONLY_OPTION'

        # Group override_availability
        res_grp = api_client.post('/api/tutoring/group-sessions/', {
            "course_subject_id": cs.id,
            "faculty_id": faculty_1.id,
            "start_at": start.isoformat(),
            "duration_minutes": 60,
            "student_ids": [student.id],
            "override_availability": True,
        }, format='json')
        assert res_grp.status_code == 403
        assert res_grp.data.get('error_code') == 'ADMIN_ONLY_OPTION'

        # Custom credits amount
        grp_sess = create_group_session(faculty_1, cs.id, faculty_1.id, start + timedelta(days=1), 60, 'ONLINE', creator=faculty_1)
        res_add = api_client.post(f'/api/tutoring/sessions/{grp_sess.id}/participants/', {
            "student_id": student.id,
            "credits": 25,
        }, format='json')
        assert res_add.status_code == 403
        assert res_add.data.get('error_code') == 'ADMIN_ONLY_OPTION'

    def test_faculty_reschedule_duration_lock_for_1to1(self, api_client, setup_tutoring_data):
        faculty = setup_tutoring_data['faculty_1']
        student = setup_tutoring_data['student_1to1']
        cs = setup_tutoring_data['cs_math']
        start = timezone.now() + timedelta(days=8)
        sess = book_one_to_one(student, cs.id, faculty.id, start, mode='ONLINE', duration_minutes=60, booked_by=faculty)

        api_client.force_authenticate(user=faculty)
        res = api_client.patch(
            f'/api/tutoring/sessions/{sess.id}/reschedule/',
            {
                "start_at": (start + timedelta(hours=2)).isoformat(),
                "duration_minutes": 120,
            },
            format='json'
        )
        assert res.status_code == 400
        assert res.data.get('error_code') == 'INVALID_DURATION'

    def test_schedulable_students_endpoint(self, api_client, setup_tutoring_data):
        faculty_1 = setup_tutoring_data['faculty_1']
        faculty_2 = setup_tutoring_data['faculty_2']
        cs_math = setup_tutoring_data['cs_math']
        cs_verbal = setup_tutoring_data['cs_verbal']
        s_1to1 = setup_tutoring_data['student_1to1']
        s_grp = setup_tutoring_data['student_group']

        api_client.force_authenticate(user=faculty_1)

        # 1. 1:1 filter returns only 1:1 student and includes balance
        res_1to1 = api_client.get(f'/api/tutoring/schedulable-students/?course_subject_id={cs_math.id}&session_type=ONE_TO_ONE')
        assert res_1to1.status_code == 200
        results_1to1 = res_1to1.data.get('results', [])
        ids_1to1 = [s['id'] for s in results_1to1]
        assert s_1to1.id in ids_1to1
        assert s_grp.id not in ids_1to1
        stud_data = [s for s in results_1to1 if s['id'] == s_1to1.id][0]
        assert stud_data['balance'] == get_balance(s_1to1)
        assert stud_data['is_one_to_one'] is True

        # 2. GROUP filter returns both
        res_grp = api_client.get(f'/api/tutoring/schedulable-students/?course_subject_id={cs_math.id}&session_type=GROUP')
        assert res_grp.status_code == 200
        results_grp = res_grp.data.get('results', [])
        ids_grp = [s['id'] for s in results_grp]
        assert s_1to1.id in ids_grp
        assert s_grp.id in ids_grp

        # 3. Unmapped course subject returns 403 FACULTY_NOT_MAPPED
        res_unmapped = api_client.get(f'/api/tutoring/schedulable-students/?course_subject_id={cs_verbal.id}&session_type=ONE_TO_ONE')
        assert res_unmapped.status_code == 403
        assert res_unmapped.data.get('error_code') == FACULTY_NOT_MAPPED

    def test_faculty_credits_admin_pages_blocked(self, api_client, setup_tutoring_data):
        faculty = setup_tutoring_data['faculty_1']
        student = setup_tutoring_data['student_1to1']
        api_client.force_authenticate(user=faculty)

        # Student credits list is admin-only
        res_list = api_client.get('/api/tutoring/credits/students/')
        assert res_list.status_code == 403

        # Adjust credits is admin-only
        res_adj = api_client.post('/api/tutoring/credits/adjust/', {
            "student_id": student.id,
            "amount": 50,
            "reason": "Bonus",
        }, format='json')
        assert res_adj.status_code == 403

    def test_other_roles_cannot_access_module_g_endpoints(self, api_client, setup_tutoring_data):
        student = setup_tutoring_data['student_1to1']
        parent = setup_tutoring_data['parent_user']
        mentor = setup_tutoring_data['mentor_user']
        dev = setup_tutoring_data['developer_user']
        cs_math = setup_tutoring_data['cs_math']

        for u in [student, parent, mentor, dev]:
            api_client.force_authenticate(user=u)
            res_ss = api_client.get(f'/api/tutoring/schedulable-students/?course_subject_id={cs_math.id}&session_type=ONE_TO_ONE')
            assert res_ss.status_code == 403, f"Expected 403 for user role {u.role.name}"

    def test_admin_faculty_scheduling_parity(self, api_client, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        faculty = setup_tutoring_data['faculty_1']
        student = setup_tutoring_data['student_1to1']
        cs = setup_tutoring_data['cs_math']

        # Admin schedules 1:1 session
        api_client.force_authenticate(user=admin)
        start_admin = timezone.now() + timedelta(days=9)
        res_admin = api_client.post('/api/tutoring/sessions/', {
            "course_subject_id": cs.id,
            "faculty_id": faculty.id,
            "student_id": student.id,
            "start_at": start_admin.isoformat(),
            "duration": 60,
            "mode": "ONLINE",
            "location": "Room Parity",
        }, format='json')
        assert res_admin.status_code == 201
        admin_sess = Session.objects.get(id=res_admin.data['id'])

        # Faculty schedules 1:1 session with exact same parameters
        api_client.force_authenticate(user=faculty)
        start_fac = timezone.now() + timedelta(days=10)
        res_fac = api_client.post('/api/tutoring/sessions/', {
            "course_subject_id": cs.id,
            "faculty_id": faculty.id,
            "student_id": student.id,
            "start_at": start_fac.isoformat(),
            "duration": 60,
            "mode": "ONLINE",
            "location": "Room Parity",
        }, format='json')
        assert res_fac.status_code == 201
        fac_sess = Session.objects.get(id=res_fac.data['id'])

        # Parity assertions:
        assert admin_sess.session_type == fac_sess.session_type
        assert admin_sess.mode == fac_sess.mode
        assert admin_sess.status == fac_sess.status
        assert admin_sess.course_subject == fac_sess.course_subject
        assert admin_sess.faculty == fac_sess.faculty

        admin_p = admin_sess.participants.get()
        fac_p = fac_sess.participants.get()
        assert admin_p.credits_charged == fac_p.credits_charged == 60
        assert admin_p.status == fac_p.status

        admin_ledger = CreditLedger.objects.get(session=admin_sess)
        fac_ledger = CreditLedger.objects.get(session=fac_sess)
        assert admin_ledger.amount == fac_ledger.amount == -60
        assert admin_ledger.entry_type == fac_ledger.entry_type == CreditLedger.SESSION_CHARGE

        # Only actor/creator differ
        assert admin_sess.created_by == admin
        assert fac_sess.created_by == faculty
        assert admin_ledger.created_by == admin
        assert fac_ledger.created_by == faculty


@pytest.mark.django_db
class TestCalendarAndSessionsModuleEnhancements:
    def test_past_unstarted_session_has_missed_status(self, api_client, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        faculty = setup_tutoring_data['faculty_1']
        student = setup_tutoring_data['student_1to1']
        cs = setup_tutoring_data['cs_math']

        past_start = timezone.now() - timedelta(days=2)
        past_end = past_start + timedelta(hours=1)

        past_sess = Session.objects.create(
            course_subject=cs,
            faculty=faculty,
            session_type=Session.ONE_TO_ONE,
            mode=Session.ONLINE,
            start_at=past_start,
            end_at=past_end,
            status=Session.SCHEDULED,
            created_by=admin
        )
        SessionParticipant.objects.create(
            session=past_sess,
            student=student,
            credits_charged=60,
            status=SessionParticipant.BOOKED
        )

        api_client.force_authenticate(user=admin)

        # 1. Check sessions list endpoint
        res = api_client.get(f'/api/tutoring/sessions/{past_sess.id}/')
        assert res.status_code == 200
        assert res.data['status'] == 'MISSED'
        assert res.data['raw_status'] == 'SCHEDULED'

        # 2. Check calendar endpoint
        from_date = (past_start - timedelta(days=1)).strftime('%Y-%m-%d')
        to_date = (past_end + timedelta(days=1)).strftime('%Y-%m-%d')
        cal_res = api_client.get(f'/api/tutoring/calendar/?from={from_date}&to={to_date}')
        assert cal_res.status_code == 200
        sess_item = next((s for s in cal_res.data['sessions'] if s['id'] == past_sess.id), None)
        assert sess_item is not None
        assert sess_item['status'] == 'MISSED'

    def test_student_1to1_cancellation_requires_reason(self, api_client, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        faculty = setup_tutoring_data['faculty_1']
        student = setup_tutoring_data['student_1to1']
        cs = setup_tutoring_data['cs_math']

        future_start = timezone.now() + timedelta(days=3)
        future_end = future_start + timedelta(hours=1)

        sess = Session.objects.create(
            course_subject=cs,
            faculty=faculty,
            session_type=Session.ONE_TO_ONE,
            mode=Session.ONLINE,
            start_at=future_start,
            end_at=future_end,
            status=Session.SCHEDULED,
            created_by=admin
        )
        SessionParticipant.objects.create(
            session=sess,
            student=student,
            credits_charged=60,
            status=SessionParticipant.BOOKED
        )

        api_client.force_authenticate(user=student)

        # 1. Attempt cancel without reason -> 400
        res_fail = api_client.post(f'/api/tutoring/sessions/{sess.id}/cancel/', {"reason": ""})
        assert res_fail.status_code == 400
        assert res_fail.data['error_code'] == 'CANCELLATION_REASON_REQUIRED'

        # 2. Attempt cancel with valid reason -> 200
        res_ok = api_client.post(f'/api/tutoring/sessions/{sess.id}/cancel/', {"reason": "Doctor appointment"})
        assert res_ok.status_code == 200
        sess.refresh_from_db()
        assert sess.status == Session.CANCELLED
        assert sess.cancel_reason == "Doctor appointment"

    def test_cancellation_reason_visible_in_student_ledger_for_admin_and_faculty(self, api_client, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        faculty = setup_tutoring_data['faculty_1']
        student = setup_tutoring_data['student_1to1']
        cs = setup_tutoring_data['cs_math']

        future_start = timezone.now() + timedelta(days=4)
        future_end = future_start + timedelta(hours=1)

        sess = Session.objects.create(
            course_subject=cs,
            faculty=faculty,
            session_type=Session.ONE_TO_ONE,
            mode=Session.ONLINE,
            start_at=future_start,
            end_at=future_end,
            status=Session.SCHEDULED,
            created_by=admin
        )
        SessionParticipant.objects.create(
            session=sess,
            student=student,
            credits_charged=60,
            status=SessionParticipant.BOOKED
        )

        # Cancel with reason
        api_client.force_authenticate(user=student)
        res_cancel = api_client.post(f'/api/tutoring/sessions/{sess.id}/cancel/', {"reason": "Family emergency"})
        assert res_cancel.status_code == 200

        # Check Admin view of ledger
        api_client.force_authenticate(user=admin)
        admin_ledger_res = api_client.get(f'/api/tutoring/credits/students/{student.id}/ledger/')
        assert admin_ledger_res.status_code == 200
        refund_entry = next((e for e in admin_ledger_res.data['results'] if e['entry_type'] == 'REFUND'), None)
        assert refund_entry is not None
        assert refund_entry['cancellation_reason'] == "Family emergency"

        # Check Faculty view of ledger
        api_client.force_authenticate(user=faculty)
        fac_ledger_res = api_client.get(f'/api/tutoring/credits/students/{student.id}/ledger/')
        assert fac_ledger_res.status_code == 200
        refund_entry_fac = next((e for e in fac_ledger_res.data['results'] if e['entry_type'] == 'REFUND'), None)
        assert refund_entry_fac is not None
        assert refund_entry_fac['cancellation_reason'] == "Family emergency"

    def test_calendar_course_and_subject_filters(self, api_client, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        faculty = setup_tutoring_data['faculty_1']
        cs_math = setup_tutoring_data['cs_math']
        cs_verbal = setup_tutoring_data['cs_verbal']

        start = timezone.now() + timedelta(days=2)
        end = start + timedelta(hours=1)

        sess_math = Session.objects.create(
            course_subject=cs_math,
            faculty=faculty,
            session_type=Session.ONE_TO_ONE,
            mode=Session.ONLINE,
            start_at=start,
            end_at=end,
            status=Session.SCHEDULED,
            created_by=admin
        )
        sess_verbal = Session.objects.create(
            course_subject=cs_verbal,
            faculty=faculty,
            session_type=Session.ONE_TO_ONE,
            mode=Session.ONLINE,
            start_at=start + timedelta(hours=2),
            end_at=end + timedelta(hours=2),
            status=Session.SCHEDULED,
            created_by=admin
        )

        from_date = (start - timedelta(days=1)).strftime('%Y-%m-%d')
        to_date = (end + timedelta(days=1)).strftime('%Y-%m-%d')

        api_client.force_authenticate(user=admin)

        # Filter by course_id of math
        math_course_id = cs_math.course_id
        res_course = api_client.get(f'/api/tutoring/calendar/?from={from_date}&to={to_date}&course_id={math_course_id}')
        assert res_course.status_code == 200
        ids = [s['id'] for s in res_course.data['sessions']]
        assert sess_math.id in ids

        # Filter by subject_id of verbal
        verbal_sub_id = cs_verbal.subject_id
        res_subj = api_client.get(f'/api/tutoring/calendar/?from={from_date}&to={to_date}&subject_id={verbal_sub_id}')
        assert res_subj.status_code == 200
        ids_verbal = [s['id'] for s in res_subj.data['sessions']]
        assert sess_verbal.id in ids_verbal
        assert sess_math.id not in ids_verbal

    def test_calendar_view_displays_sessions_and_holidays_by_default_for_all_roles(self, api_client, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        faculty = setup_tutoring_data['faculty_1']
        student = setup_tutoring_data['student_1to1']
        cs = setup_tutoring_data['cs_math']

        from availability.models import InstituteHoliday
        from tutoring.models import SessionParticipant

        start = (timezone.now() + timedelta(days=2)).replace(hour=10, minute=0, second=0, microsecond=0)
        end = start + timedelta(hours=1)

        # Session with created_by=None (tests nullable created_by)
        session = Session.objects.create(
            course_subject=cs,
            faculty=faculty,
            session_type=Session.ONE_TO_ONE,
            mode=Session.ONLINE,
            start_at=start,
            end_at=end,
            status=Session.SCHEDULED,
            created_by=None
        )
        SessionParticipant.objects.create(
            session=session,
            student=student,
            status=SessionParticipant.BOOKED
        )

        holiday = InstituteHoliday.objects.create(
            date=start.date(),
            name='Test Diwali Holiday',
            created_by=admin
        )

        from_date = (start - timedelta(days=2)).strftime('%Y-%m-%d')
        to_date = (start + timedelta(days=2)).strftime('%Y-%m-%d')

        # 1. Admin gets session and holiday by default
        api_client.force_authenticate(user=admin)
        res_admin = api_client.get(f'/api/tutoring/calendar/?from={from_date}&to={to_date}&include_cancelled=true')
        assert res_admin.status_code == 200
        assert any(s['id'] == session.id for s in res_admin.data['sessions'])
        assert any(h['id'] == holiday.id for h in res_admin.data['holidays'])

        # 2. Faculty gets session and holiday by default
        api_client.force_authenticate(user=faculty)
        res_faculty = api_client.get(f'/api/tutoring/calendar/?from={from_date}&to={to_date}&include_cancelled=true')
        assert res_faculty.status_code == 200
        assert any(s['id'] == session.id for s in res_faculty.data['sessions'])
        assert any(h['id'] == holiday.id for h in res_faculty.data['holidays'])

        # 3. Student gets session and holiday by default
        api_client.force_authenticate(user=student)
        res_student = api_client.get(f'/api/tutoring/calendar/?from={from_date}&to={to_date}&include_cancelled=true')
        assert res_student.status_code == 200
        assert any(s['id'] == session.id for s in res_student.data['sessions'])
        assert any(h['id'] == holiday.id for h in res_student.data['holidays'])

    def test_group_duration_credit_adjustments_and_admin_edit(self, api_client, setup_tutoring_data):
        admin = setup_tutoring_data['admin_user']
        faculty_1 = setup_tutoring_data['faculty_1']
        faculty_2 = setup_tutoring_data['faculty_2']
        cs_math = setup_tutoring_data['cs_math']
        s_1to1 = setup_tutoring_data['student_1to1']
        s_grp = setup_tutoring_data['student_group']

        initial_bal_1to1 = get_balance(s_1to1)
        initial_bal_grp = get_balance(s_grp)

        start_time = timezone.now() + timedelta(days=12)

        # 1. Create a 60-minute group session with 1:1 student and group student
        session = create_group_session(
            admin=admin,
            course_subject_id=cs_math.id,
            faculty_id=faculty_1.id,
            start_at=start_time,
            duration_minutes=60,
            mode=Session.ONLINE,
            student_ids=[s_1to1.id, s_grp.id],
            override_availability=True
        )

        p_1to1 = session.participants.get(student=s_1to1)
        p_grp = session.participants.get(student=s_grp)

        assert p_1to1.credits_charged == 30
        assert p_grp.credits_charged == 0
        assert get_balance(s_1to1) == initial_bal_1to1 - 30
        assert get_balance(s_grp) == initial_bal_grp

        # 2. Reschedule: Change duration to 120 minutes (Faculty or Admin)
        # Should deduct only the difference: +30 credits for 1:1 student, 0 for group student
        api_client.force_authenticate(user=admin)
        res_ext = api_client.patch(
            f'/api/tutoring/sessions/{session.id}/reschedule/',
            {
                "start_at": start_time.isoformat(),
                "duration_minutes": 120,
                "credit_adjustment_mode": "apply"
            },
            format='json'
        )
        assert res_ext.status_code == 200

        p_1to1.refresh_from_db()
        p_grp.refresh_from_db()
        assert p_1to1.credits_charged == 60
        assert p_grp.credits_charged == 0
        assert get_balance(s_1to1) == initial_bal_1to1 - 60
        assert get_balance(s_grp) == initial_bal_grp

        # 3. Reschedule: Change duration back to 60 minutes
        # Should refund the difference: -30 credits for 1:1 student (balance +30)
        res_red = api_client.patch(
            f'/api/tutoring/sessions/{session.id}/reschedule/',
            {
                "start_at": start_time.isoformat(),
                "duration_minutes": 60,
                "credit_adjustment_mode": "apply"
            },
            format='json'
        )
        assert res_red.status_code == 200

        p_1to1.refresh_from_db()
        assert p_1to1.credits_charged == 30
        assert get_balance(s_1to1) == initial_bal_1to1 - 30

        # 4. Admin Edit: Skip credit adjustment mode (60 -> 120 without charging extra)
        res_skip = api_client.patch(
            f'/api/tutoring/sessions/{session.id}/reschedule/',
            {
                "start_at": start_time.isoformat(),
                "duration_minutes": 120,
                "credit_adjustment_mode": "skip"
            },
            format='json'
        )
        assert res_skip.status_code == 200
        p_1to1.refresh_from_db()
        assert p_1to1.credits_charged == 30  # Unchanged
        assert get_balance(s_1to1) == initial_bal_1to1 - 30  # Unchanged

        # 5. Admin Edit: Faculty Reassignment
        res_reassign = api_client.patch(
            f'/api/tutoring/sessions/{session.id}/reschedule/',
            {
                "start_at": (start_time + timedelta(hours=1)).isoformat(),
                "duration_minutes": 120,
                "faculty_id": faculty_2.id,
                "override_availability": True,
                "credit_adjustment_mode": "skip"
            },
            format='json'
        )
        assert res_reassign.status_code == 200
        session.refresh_from_db()
        assert session.faculty_id == faculty_2.id

    def test_faculty_cannot_change_session_duration(self, setup_tutoring_data, api_client):
        """Faculty cannot change session duration for 1:1 or group sessions."""
        admin = setup_tutoring_data['admin_user']
        faculty_1 = setup_tutoring_data['faculty_1']
        cs_math = setup_tutoring_data['cs_math']
        s_1to1 = setup_tutoring_data['student_1to1']

        start_time = timezone.now() + timedelta(days=15)
        session = create_group_session(
            admin=admin,
            course_subject_id=cs_math.id,
            faculty_id=faculty_1.id,
            start_at=start_time,
            duration_minutes=60,
            mode=Session.ONLINE,
            student_ids=[s_1to1.id],
            override_availability=True
        )

        api_client.force_authenticate(user=faculty_1)
        res = api_client.patch(
            f'/api/tutoring/sessions/{session.id}/reschedule/',
            {
                "start_at": (start_time + timedelta(hours=1)).isoformat(),
                "duration_minutes": 120,
            },
            format='json'
        )
        assert res.status_code == 400
        assert res.json().get('error_code') == 'INVALID_DURATION'
        assert "Faculty cannot change session duration" in res.json().get('detail', '')

    def test_admin_can_reschedule_one_to_one_session_duration_with_credits(self, setup_tutoring_data, api_client):
        """Admin can change 1:1 session duration (60m -> 120m and 120m -> 60m) with credit adjustment."""
        admin = setup_tutoring_data['admin_user']
        faculty_1 = setup_tutoring_data['faculty_1']
        cs_math = setup_tutoring_data['cs_math']
        s_1to1 = setup_tutoring_data['student_1to1']
        initial_balance = get_balance(s_1to1)

        start_time = timezone.now() + timedelta(days=16)
        end_time = start_time + timedelta(minutes=60)

        # Create 1:1 session with 60 credits charged
        sess_1to1 = Session.objects.create(
            session_type=Session.ONE_TO_ONE,
            course_subject=cs_math,
            faculty=faculty_1,
            start_at=start_time,
            end_at=end_time,
            mode=Session.ONLINE,
            status=Session.SCHEDULED,
            created_by=admin
        )
        p = SessionParticipant.objects.create(
            session=sess_1to1,
            student=s_1to1,
            credits_charged=60,
            status=SessionParticipant.BOOKED
        )
        CreditLedger.objects.create(
            student=s_1to1,
            amount=-60,
            entry_type=CreditLedger.SESSION_CHARGE,
            reason="Initial 1:1 booking",
            session=sess_1to1,
            created_by=admin
        )
        assert get_balance(s_1to1) == initial_balance - 60

        # 1. Admin extends duration to 120 minutes with standard adjustment
        # Should charge +60 credits (total 120 credits)
        api_client.force_authenticate(user=admin)
        res_ext = api_client.patch(
            f'/api/tutoring/sessions/{sess_1to1.id}/reschedule/',
            {
                "start_at": start_time.isoformat(),
                "duration_minutes": 120,
                "override_availability": True,
                "credit_adjustment_mode": "apply"
            },
            format='json'
        )
        assert res_ext.status_code == 200
        p.refresh_from_db()
        sess_1to1.refresh_from_db()
        assert (sess_1to1.end_at - sess_1to1.start_at).total_seconds() == 7200
        assert p.credits_charged == 120
        assert get_balance(s_1to1) == initial_balance - 120

        # 2. Admin reduces duration back to 60 minutes with standard refund
        # Should refund 60 credits (total 60 credits)
        res_red = api_client.patch(
            f'/api/tutoring/sessions/{sess_1to1.id}/reschedule/',
            {
                "start_at": start_time.isoformat(),
                "duration_minutes": 60,
                "override_availability": True,
                "credit_adjustment_mode": "apply"
            },
            format='json'
        )
        assert res_red.status_code == 200
        p.refresh_from_db()
        sess_1to1.refresh_from_db()

@pytest.mark.django_db
def test_student_session_reminders_window(setup_base, api_client):
    admin, student, faculty, course, cs = setup_base
    now = timezone.now()

    # Session 1: starts in 3 hours -> SHOULD be included
    s_3h = Session.objects.create(
        course_subject=cs,
        faculty=faculty,
        session_type=Session.ONE_TO_ONE,
        mode=Session.ONLINE,
        start_at=now + timedelta(hours=3),
        end_at=now + timedelta(hours=4),
        status=Session.SCHEDULED,
        created_by=admin
    )
    SessionParticipant.objects.create(session=s_3h, student=student, status=SessionParticipant.BOOKED)

    # Session 2: starts in 18 hours (tomorrow) -> SHOULD be included
    s_18h = Session.objects.create(
        course_subject=cs,
        faculty=faculty,
        session_type=Session.GROUP,
        mode=Session.ONLINE,
        start_at=now + timedelta(hours=18),
        end_at=now + timedelta(hours=19),
        status=Session.SCHEDULED,
        created_by=admin
    )
    SessionParticipant.objects.create(session=s_18h, student=student, status=SessionParticipant.BOOKED)

    # Session 3: starts in 30 minutes (< 1 hour) -> SHOULD BE EXCLUDED
    s_30m = Session.objects.create(
        course_subject=cs,
        faculty=faculty,
        session_type=Session.ONE_TO_ONE,
        mode=Session.ONLINE,
        start_at=now + timedelta(minutes=30),
        end_at=now + timedelta(minutes=90),
        status=Session.SCHEDULED,
        created_by=admin
    )
    SessionParticipant.objects.create(session=s_30m, student=student, status=SessionParticipant.BOOKED)

    # Session 4: starts in 36 hours (> 24 hours) -> SHOULD BE EXCLUDED
    s_36h = Session.objects.create(
        course_subject=cs,
        faculty=faculty,
        session_type=Session.ONE_TO_ONE,
        mode=Session.ONLINE,
        start_at=now + timedelta(hours=36),
        end_at=now + timedelta(hours=37),
        status=Session.SCHEDULED,
        created_by=admin
    )
    SessionParticipant.objects.create(session=s_36h, student=student, status=SessionParticipant.BOOKED)

    # Session 5: cancelled session in 5 hours -> SHOULD BE EXCLUDED
    s_canc = Session.objects.create(
        course_subject=cs,
        faculty=faculty,
        session_type=Session.ONE_TO_ONE,
        mode=Session.ONLINE,
        start_at=now + timedelta(hours=5),
        end_at=now + timedelta(hours=6),
        status=Session.CANCELLED,
        created_by=admin
    )
    SessionParticipant.objects.create(session=s_canc, student=student, status=SessionParticipant.CANCELLED)

    # Request as student
    api_client.force_authenticate(user=student)
    res = api_client.get('/api/tutoring/sessions/reminders/')
    assert res.status_code == 200

    reminder_ids = [item['id'] for item in res.data]
    # Exactly s_3h and s_18h must be returned, in ascending order of start_at
    assert reminder_ids == [s_3h.id, s_18h.id]

    # Verify session details are present
    first_item = res.data[0]
    assert first_item['id'] == s_3h.id
    assert first_item['faculty_name'] == faculty.name
    assert first_item['session_type'] == 'ONE_TO_ONE'
    assert first_item['mode'] == 'ONLINE'
    assert 'start_at' in first_item
    assert 'course_name' in first_item
    assert 'subject_name' in first_item

    # Verify second item (group session)
    second_item = res.data[1]
    assert second_item['id'] == s_18h.id
    assert second_item['session_type'] == 'GROUP'











