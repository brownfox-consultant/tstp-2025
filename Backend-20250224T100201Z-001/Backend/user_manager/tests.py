from unittest.mock import patch
import pytest
from django.test import TestCase
from rest_framework.test import APIClient
from user_manager.models import User, Role, TempUser, StudentMetadata
from course_manager.models import Course, Subject, CourseSubjects, CourseEnrollment, FacultyCourseSubject
import datetime


@pytest.fixture(autouse=True)
def mock_notifications():
    with patch('user_manager.serializers.send_password_reset_link'):
        yield


@pytest.fixture
def api_client():
    return APIClient()


@pytest.fixture
def setup_data(db):
    admin_role, _ = Role.objects.get_or_create(id=1, defaults={'name': 'admin'})
    faculty_role, _ = Role.objects.get_or_create(id=2, defaults={'name': 'faculty'})
    student_role, _ = Role.objects.get_or_create(id=5, defaults={'name': 'student'})

    admin_user, _ = User.objects.get_or_create(
        email="admin_test@example.com",
        defaults={
            'name': 'Admin User',
            'phone_number': '+919000000001',
            'role': admin_role,
            'is_active': True,
        }
    )

    non_admin_user, _ = User.objects.get_or_create(
        email="nonadmin_test@example.com",
        defaults={
            'name': 'Faculty Tester',
            'phone_number': '+919000000002',
            'role': faculty_role,
            'is_active': True,
        }
    )

    course_sat, _ = Course.objects.get_or_create(name="SAT_API_TEST")
    course_gre, _ = Course.objects.get_or_create(name="GRE_API_TEST")

    subj_math, _ = Subject.objects.get_or_create(name="Math_API")
    subj_verbal, _ = Subject.objects.get_or_create(name="Verbal_API")

    cs_sat_math, _ = CourseSubjects.objects.get_or_create(course=course_sat, subject=subj_math)
    cs_sat_verbal, _ = CourseSubjects.objects.get_or_create(course=course_sat, subject=subj_verbal)

    return {
        'admin_role': admin_role,
        'faculty_role': faculty_role,
        'student_role': student_role,
        'admin_user': admin_user,
        'non_admin_user': non_admin_user,
        'course_sat': course_sat,
        'course_gre': course_gre,
        'cs_sat_math': cs_sat_math,
        'cs_sat_verbal': cs_sat_verbal,
    }


@pytest.mark.django_db
class TestUserTutoringFieldsAPI:

    def test_student_create_with_session_types_and_detail(self, api_client, setup_data):
        api_client.force_authenticate(user=setup_data['admin_user'])

        payload = {
            'email': 'student_sessions@example.com',
            'name': 'Student With Sessions',
            'phone_number': '+919111111111',
            'role': setup_data['student_role'].id,
            'courses': [
                {
                    'course': setup_data['course_sat'].name,
                    'session_types': ['ONE_TO_ONE', 'GROUP']
                }
            ],
            'dob': '2000-01-01',
            'address': '123 Test St',
        }

        resp = api_client.post('/api/user/', payload, format='json')
        assert resp.status_code == 201
        student_id = resp.data['id']

        # Verify detail endpoint includes session_types
        detail_resp = api_client.get(f'/api/user/{student_id}/')
        assert detail_resp.status_code == 200
        course_details = detail_resp.data.get('course_details')
        assert course_details is not None
        assert len(course_details) == 1
        assert course_details[0]['is_one_to_one'] is True
        assert course_details[0]['is_group'] is True
        assert set(course_details[0]['session_types']) == {'ONE_TO_ONE', 'GROUP'}

    def test_student_create_legacy_payload_regression(self, api_client, setup_data):
        api_client.force_authenticate(user=setup_data['admin_user'])

        # Legacy payload: list of strings
        payload = {
            'email': 'student_legacy@example.com',
            'name': 'Student Legacy',
            'phone_number': '+919111111112',
            'role': setup_data['student_role'].id,
            'courses': [setup_data['course_sat'].name],
            'dob': '2000-01-01',
            'address': '123 Test St',
        }

        resp = api_client.post('/api/user/', payload, format='json')
        assert resp.status_code == 201
        student_id = resp.data['id']

        detail_resp = api_client.get(f'/api/user/{student_id}/')
        assert detail_resp.status_code == 200
        course_details = detail_resp.data.get('course_details')
        assert course_details[0]['is_one_to_one'] is False
        assert course_details[0]['is_group'] is False
        assert course_details[0]['session_types'] == []

    def test_faculty_create_with_teaches_and_detail(self, api_client, setup_data):
        api_client.force_authenticate(user=setup_data['admin_user'])

        cs1 = setup_data['cs_sat_math']
        cs2 = setup_data['cs_sat_verbal']

        payload = {
            'email': 'faculty_with_teaches@example.com',
            'name': 'Faculty Teaches',
            'phone_number': '+919111111113',
            'role': setup_data['faculty_role'].id,
            'teaches': [
                {'course_id': cs1.course_id, 'subject_id': cs1.subject_id},
                {'course_id': cs2.course_id, 'subject_id': cs2.subject_id},
            ],
            'dob': '1990-01-01',
            'address': '456 Faculty Ave',
        }

        resp = api_client.post('/api/user/', payload, format='json')
        assert resp.status_code == 201
        faculty_id = resp.data['id']

        # Verify detail includes teaches
        detail_resp = api_client.get(f'/api/user/{faculty_id}/')
        assert detail_resp.status_code == 200
        teaches = detail_resp.data.get('teaches')
        assert teaches is not None
        assert len(teaches) == 2
        assigned_cs_ids = {t['course_subject_id'] for t in teaches}
        assert assigned_cs_ids == {cs1.id, cs2.id}

    def test_faculty_update_teaches(self, api_client, setup_data):
        api_client.force_authenticate(user=setup_data['admin_user'])

        faculty = User.objects.create(
            email="faculty_update_test@example.com",
            phone_number="+919111111114",
            name="Faculty Update",
            role=setup_data['faculty_role'],
            is_active=True,
        )

        cs1 = setup_data['cs_sat_math']
        cs2 = setup_data['cs_sat_verbal']

        # Initial assignment
        FacultyCourseSubject.objects.create(faculty=faculty, course_subject=cs1)

        # Update via PATCH /api/user/<id>/
        patch_resp = api_client.patch(
            f'/api/user/{faculty.id}/',
            {'teaches': [{'course_subject_id': cs2.id}]},
            format='json'
        )
        assert patch_resp.status_code == 200

        # Verify replacement
        assignments = list(faculty.teaching_assignments.values_list('course_subject_id', flat=True))
        assert assignments == [cs2.id]

    def test_editing_student_courses_preserves_unchanged_course_flags(self, api_client, setup_data):
        api_client.force_authenticate(user=setup_data['admin_user'])

        student = User.objects.create(
            email="student_edit_flags@example.com",
            phone_number="+919111111115",
            name="Student Preserved Flags",
            role=setup_data['student_role'],
            is_active=True,
        )
        StudentMetadata.objects.create(student=student)

        # Enroll in SAT with 1:1 and Group flags True
        enrollment_sat = CourseEnrollment.objects.create(
            student=student,
            course=setup_data['course_sat'],
            subscription_start_date=datetime.date.today(),
            subscription_end_date=datetime.date.today() + datetime.timedelta(days=120),
            subscription_type=CourseEnrollment.PAID,
            is_one_to_one=True,
            is_group=True,
        )

        # Admin edits student (e.g. adding GRE course without passing session_types for SAT)
        update_payload = {
            'courses': [
                {
                    'course': setup_data['course_sat'].name,
                    'subscription_start_date': str(datetime.date.today()),
                    'subscription_end_date': str(datetime.date.today() + datetime.timedelta(days=120)),
                    'subscription_type': CourseEnrollment.PAID,
                    # Note: session_types omitted to verify preservation
                },
                {
                    'course': setup_data['course_gre'].name,
                    'subscription_start_date': str(datetime.date.today()),
                    'subscription_end_date': str(datetime.date.today() + datetime.timedelta(days=120)),
                    'subscription_type': CourseEnrollment.PAID,
                }
            ]
        }

        patch_resp = api_client.patch(
            f'/api/user/{student.id}/',
            update_payload,
            format='json'
        )
        assert patch_resp.status_code == 200

        # SAT flags MUST still be True
        enrollment_sat.refresh_from_db()
        assert enrollment_sat.is_one_to_one is True
        assert enrollment_sat.is_group is True

        # GRE flags default to False
        enrollment_gre = CourseEnrollment.objects.get(student=student, course=setup_data['course_gre'])
        assert enrollment_gre.is_one_to_one is False
        assert enrollment_gre.is_group is False

    def test_non_admin_cannot_set_tutoring_fields(self, api_client, setup_data):
        api_client.force_authenticate(user=setup_data['non_admin_user'])

        payload = {
            'email': 'student_unauthorized@example.com',
            'name': 'Unauthorized Student',
            'phone_number': '+919111111116',
            'role': setup_data['student_role'].id,
            'courses': [
                {
                    'course': setup_data['course_sat'].name,
                    'session_types': ['ONE_TO_ONE']
                }
            ],
            'dob': '2000-01-01',
            'address': '123 Test St',
        }

        # Non-admin user denied by serializer validation (400) or permission (403)
        resp = api_client.post('/api/user/', payload, format='json')
        assert resp.status_code in [400, 401, 403]

    def test_export_users_includes_student_and_faculty_fields(self, api_client, setup_data):
        import csv
        import io

        api_client.force_authenticate(user=setup_data['admin_user'])

        # Create a student with 1:1 and Group
        student = User.objects.create(
            email='export_student@example.com',
            name='Export Student',
            phone_number='+919888888881',
            role=setup_data['student_role'],
            is_active=True,
        )
        CourseEnrollment.objects.create(
            student=student,
            course=setup_data['course_sat'],
            is_one_to_one=True,
            is_group=True,
        )

        # Create a student with 1:1 ONLY
        student_1to1 = User.objects.create(
            email='export_student_1to1@example.com',
            name='Export Student 1to1',
            phone_number='+919888888883',
            role=setup_data['student_role'],
            is_active=True,
        )
        CourseEnrollment.objects.create(
            student=student_1to1,
            course=setup_data['course_sat'],
            is_one_to_one=True,
            is_group=False,
        )

        # Create a faculty with teaching assignments
        faculty = User.objects.create(
            email='export_faculty@example.com',
            name='Export Faculty',
            phone_number='+919888888882',
            role=setup_data['faculty_role'],
            is_active=True,
        )
        FacultyCourseSubject.objects.create(
            faculty=faculty,
            course_subject=setup_data['cs_sat_math'],
        )
        FacultyCourseSubject.objects.create(
            faculty=faculty,
            course_subject=setup_data['cs_sat_verbal'],
        )

        resp = api_client.get('/api/user/export/')
        assert resp.status_code == 200
        assert resp['Content-Type'] == 'text/csv'

        content = resp.content.decode('utf-8-sig')
        reader = list(csv.reader(io.StringIO(content)))

        # Verify header (Subject column removed)
        header = reader[0]
        assert header == ["Role", "Name", "Email", "Phone Number", "Status", "Course", "Session Type"]

        # Find student and faculty rows
        student_row = next(r for r in reader if len(r) > 2 and r[2] == 'export_student@example.com')
        student_1to1_row = next(r for r in reader if len(r) > 2 and r[2] == 'export_student_1to1@example.com')
        faculty_row = next(r for r in reader if len(r) > 2 and r[2] == 'export_faculty@example.com')

        assert student_row[0] == 'student'
        assert student_row[1] == 'Export Student'
        assert student_row[4] == 'Active'
        assert student_row[5] == f"{setup_data['course_sat'].name} - 1 on 1, Group"
        assert '1 on 1' in student_row[6] and 'Group' in student_row[6]

        # Verify 1 on 1 ONLY student is formatted with course - 1 on 1 and session_type as ='1 on 1'
        assert student_1to1_row[0] == 'student'
        assert student_1to1_row[1] == 'Export Student 1to1'
        assert student_1to1_row[5] == f"{setup_data['course_sat'].name} - 1 on 1"
        assert student_1to1_row[6] == '="1 on 1"'

        # Verify faculty course and subject combined with hyphen
        assert faculty_row[0] == 'faculty'
        assert faculty_row[1] == 'Export Faculty'
        assert faculty_row[4] == 'Active'
        assert f"{setup_data['course_sat'].name} - Math_API" in faculty_row[5]
        assert f"{setup_data['course_sat'].name} - Verbal_API" in faculty_row[5]
        assert faculty_row[6] == ''


class StudentCountByCourseTests(TestCase):
    def test_counts_only_active_students_and_keeps_empty_courses(self):
        role = Role.objects.create(name="student")
        active = User.objects.create(
            email="active@example.com", phone_number="+919000000001", role=role
        )
        inactive = User.objects.create(
            email="inactive@example.com", phone_number="+919000000002",
            role=role, is_active=False
        )
        course = Course.objects.create(name="Enrolled")
        inactive_only = Course.objects.create(name="Inactive only")
        empty = Course.objects.create(name="Empty")
        CourseEnrollment.objects.create(student=active, course=course)
        CourseEnrollment.objects.create(student=inactive, course=course)
        CourseEnrollment.objects.create(student=inactive, course=inactive_only)

        client = APIClient()
        client.force_authenticate(user=active)

        def counts():
            response = client.get("/api/user/student-count-by-course/")
            self.assertEqual(response.status_code, 200)
            return {item["course_name"]: item["student_count"] for item in response.data}

        self.assertEqual(counts(), {course.name: 1, inactive_only.name: 0, empty.name: 0})

        inactive.is_active = True
        inactive.save(update_fields=["is_active"])
        self.assertEqual(counts(), {course.name: 2, inactive_only.name: 1, empty.name: 0})

