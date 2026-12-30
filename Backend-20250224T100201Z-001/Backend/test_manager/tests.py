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
        (6, "6 days without a test"),
        (7, "1 week without a test"),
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

    # Exactly 5 days -> hidden (> 5 days required)
    PracticeTest.objects.filter(pk=pt_latest.pk).update(created_at=ref_now - timedelta(days=5))
    res_5d = compute_practice_test_inactivity(student_attempted, reference_dt=ref_now)
    assert res_5d["inactive_days"] == 5
    assert res_5d["show_alert"] is False
    assert res_5d["duration_label"] is None

    # 6 days (> 5 days) -> shown
    PracticeTest.objects.filter(pk=pt_latest.pk).update(created_at=ref_now - timedelta(days=6))
    res_6d = compute_practice_test_inactivity(student_attempted, reference_dt=ref_now)
    assert res_6d["inactive_days"] == 6
    assert res_6d["show_alert"] is True
    assert res_6d["duration_label"] == "6 days without a test"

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


@pytest.mark.django_db
def test_dashboard_topic_insights_all_6_features_and_permissions():
    from course_manager.models import CourseEnrollment, Question, SubTopic, Topic
    from test_manager.models import (
        PracticeQuestionAnswer,
        PracticeTestResult,
        QuestionAnswer,
        Result,
        Test,
        TestSubmission,
    )
    from test_manager.topic_insights import build_student_topic_insights
    from user_manager.models import StudentMetadata

    role_student, _ = Role.objects.get_or_create(name="student", defaults={"description": "Student"})
    role_parent, _ = Role.objects.get_or_create(name="parent", defaults={"description": "Parent"})
    role_admin, _ = Role.objects.get_or_create(name="admin", defaults={"description": "Admin"})

    student = User.objects.create_user(
        email="insights_stu@example.com", phone_number="+919000000801", name="Insight Student", role=role_student
    )
    other_student = User.objects.create_user(
        email="insights_other@example.com", phone_number="+919000000802", name="Other Student", role=role_student
    )
    parent = User.objects.create_user(
        email="insights_parent@example.com", phone_number="+919000000803", name="Insight Parent", role=role_parent
    )
    admin = User.objects.create_user(
        email="insights_admin@example.com", phone_number="+919000000804", name="Insight Admin", role=role_admin
    )
    StudentMetadata.objects.create(student=student, father=parent)

    course, _ = Course.objects.get_or_create(name="SAT Insights")
    CourseEnrollment.objects.create(student=student, course=course)
    math_subj, _ = Subject.objects.get_or_create(name="Math")
    eng_subj, _ = Subject.objects.get_or_create(name="English")
    sec_meta = {
        "sections": [
            {"id": 1, "name": "Sec 1", "time_limit": 30, "no_of_questions": 2},
        ]
    }
    cs_math, _ = CourseSubjects.objects.get_or_create(
        course=course, subject=math_subj, defaults={"order": 1, "metadata": sec_meta}
    )
    cs_eng, _ = CourseSubjects.objects.get_or_create(
        course=course, subject=eng_subj, defaults={"order": 2, "metadata": sec_meta}
    )

    t_weak = Topic.objects.create(name="Quadratics", course_subject=cs_math)
    st_weak = SubTopic.objects.create(name="Factoring", topic=t_weak)
    t_decline = Topic.objects.create(name="Geometry", course_subject=cs_math)
    t_master = Topic.objects.create(name="Grammar Mastery", course_subject=cs_eng)

    def mk_q(cs, topic, sub_topic=None, diff="MODERATE", q_tt="FULL_LENGTH_TEST", desc="Q?"):
        return Question.objects.create(
            course_subject=cs,
            topic=topic,
            sub_topic=sub_topic,
            difficulty=diff,
            test_type=q_tt,
            description=desc,
            options={"A": "1", "B": "2"},
            created_by=admin,
            updated_by=admin,
            is_active=True,
        )

    # Full-length questions + extra SELF_PRACTICE_TEST questions for recommended practice
    q_weak_fl = [mk_q(cs_math, t_weak, st_weak, desc="<p>Repeated mistake quadratic Q1</p>") for _ in range(4)]
    q_weak_pt = [mk_q(cs_math, t_weak, st_weak, q_tt="SELF_PRACTICE_TEST", desc="Practice Quad") for _ in range(6)]
    q_dec_pool = [mk_q(cs_math, t_decline, desc=f"Geo {i}") for i in range(6)]
    q_mas_pool = [mk_q(cs_eng, t_master, desc=f"Gram {i}") for i in range(6)]

    now = timezone.now()
    test1 = Test.objects.create(
        course=course, name="Mock Exam 1", test_type=Test.EXAM, format_type=Test.LINEAR, created_by=admin, updated_by=admin
    )
    test2 = Test.objects.create(
        course=course, name="Mock Exam 2", test_type=Test.EXAM, format_type=Test.LINEAR, created_by=admin, updated_by=admin
    )

    sub1 = TestSubmission.objects.create(
        test=test1, student=student, assigned_date=now - timedelta(days=10),
        expiration_date=now + timedelta(days=5), completion_date=now - timedelta(days=9),
        status=TestSubmission.COMPLETED,
    )
    res1 = Result.objects.create(test_submission=sub1, correct_answer_count=0, incorrect_answer_count=0)

    sub2 = TestSubmission.objects.create(
        test=test2, student=student, assigned_date=now - timedelta(days=3),
        expiration_date=now + timedelta(days=5), completion_date=now - timedelta(days=2),
        status=TestSubmission.COMPLETED,
    )
    res2 = Result.objects.create(test_submission=sub2, correct_answer_count=0, incorrect_answer_count=0)

    def add_fl_ans(res, cs, q, is_corr, time_taken=45):
        QuestionAnswer.objects.create(
            result=res, course_subject=cs, section_id=1, question=q,
            is_correct=is_corr, is_skipped=False, time_taken=time_taken,
            times_visited=1, first_time_taken=time_taken, is_marked_for_review=False,
        )

    # Test 1: Quadratics weak (1/4 = 25%, fast rushed 15s), Geometry strong initially (3/3 = 100%), Grammar (3/3 = 100%)
    add_fl_ans(res1, cs_math, q_weak_fl[0], False, time_taken=15)  # Repeated miss #1 on Q0
    add_fl_ans(res1, cs_math, q_weak_fl[1], False, time_taken=15)
    add_fl_ans(res1, cs_math, q_weak_fl[2], False, time_taken=15)
    add_fl_ans(res1, cs_math, q_weak_fl[3], True, time_taken=20)
    for gq in q_dec_pool[:3]:
        add_fl_ans(res1, cs_math, gq, True, time_taken=40)
    for mq in q_mas_pool[:3]:
        add_fl_ans(res1, cs_eng, mq, True, time_taken=35)

    # Test 2: Geometry drops cleanly (0/3 = 0% -> 100% -> 0% = -100% decline), Grammar stays 3/3 (100% mastered across 2 tests!),
    # plus Q0 missed a second time -> repeated mistake!
    add_fl_ans(res2, cs_math, q_weak_fl[0], False, time_taken=18)  # Repeated miss #2 on Q0
    for gq in q_dec_pool[3:]:
        add_fl_ans(res2, cs_math, gq, False, time_taken=95)
    for mq in q_mas_pool[3:]:
        add_fl_ans(res2, cs_eng, mq, True, time_taken=30)

    # Also add a completed PracticeTest on Quadratics missing q_weak_pt[0] so recommended incorrect pool works too
    pt = PracticeTest.objects.create(student=student, course_subject=cs_math, question_mode="BOTH")
    ptr = PracticeTestResult.objects.create(
        practice_test=pt, correct_answer_count=0, incorrect_answer_count=1, status="COMPLETED"
    )
    PracticeQuestionAnswer.objects.create(
        practice_test_result=ptr, question=q_weak_pt[0], order=0,
        is_correct=False, is_skipped=False, time_taken=20, times_visited=1, first_time_taken=20, is_marked_for_review=False,
    )

    insights = build_student_topic_insights(student=student, course_id=course.id, test_type="ALL")

    # 1. Weak topics identified
    weak_names = [w["topic_name"] for w in insights["weak_topics"]]
    assert "Quadratics" in weak_names
    quad_weak = next(w for w in insights["weak_topics"] if w["topic_name"] == "Quadratics")
    assert quad_weak["severity"] == "Critical"
    assert quad_weak["how_to_improve"]

    # 2. Recommended practice questions + verified start-practice compatibility
    rec_topics = [r["topic_name"] for r in insights["recommended_practice"]]
    assert "Quadratics" in rec_topics
    quad_rec = next(r for r in insights["recommended_practice"] if r["topic_name"] == "Quadratics")
    assert quad_rec["incorrect_available"] == 1
    assert quad_rec["unanswered_available"] == 5

    # 3. Repeated mistakes (both same question missed twice and sub-topic missed >=3 across >=2 tests)
    rep_q_ids = [q["question_id"] for q in insights["repeated_mistakes"]["questions"]]
    assert q_weak_fl[0].id in rep_q_ids
    rep_subtopics = [s["sub_topic_name"] for s in insights["repeated_mistakes"]["subtopics"]]
    assert "Factoring" in rep_subtopics

    # 4. Declining topics
    decl_names = [d["topic_name"] for d in insights["declining_topics"]]
    assert "Geometry" in decl_names
    geo_dec = next(d for d in insights["declining_topics"] if d["topic_name"] == "Geometry")
    assert geo_dec["baseline_accuracy"] == 100.0
    assert geo_dec["recent_accuracy"] == 0.0
    assert geo_dec["delta"] == -100.0

    # 5. Mastered topics
    mas_names = [m["topic_name"] for m in insights["mastered_topics"]]
    assert "Grammar Mastery" in mas_names

    # 6. Test performance analysis
    tpa = insights["test_performance_analysis"]
    assert tpa["lowest_subject"]["subject_name"] == "Math"
    assert len(tpa["recent_tests"]) == 3  # Mock Exam 2, Practice Math, Mock Exam 1

    # API endpoint permissions & 1-click launch integration
    client = APIClient()
    client.force_authenticate(user=student)
    r_self = client.get(f"/api/result/dashboard-topic-insights/?student_id={student.id}")
    assert r_self.status_code == 200
    assert r_self.data["summary"]["mastered_topics_count"] == 1

    # Launch recommended practice directly via start-practice
    r_launch = client.post("/api/practice/start-practice/", quad_rec["launch_payload"], format="json")
    assert r_launch.status_code in (200, 201)
    assert len(r_launch.data["question_ids"]) == quad_rec["recommended_question_count"]

    # Student cannot view another student's insights
    assert client.get(f"/api/result/dashboard-topic-insights/?student_id={other_student.id}").status_code == 403

    # Linked parent can view child, rejected for unrelated student
    client.force_authenticate(user=parent)
    assert client.get(f"/api/result/dashboard-topic-insights/?student_id={student.id}").status_code == 200
    assert client.get(f"/api/result/dashboard-topic-insights/?student_id={other_student.id}").status_code == 403


@pytest.mark.django_db
def test_stagnant_topics_and_next_target_score_analysis():
    from course_manager.models import CombinedScore, CourseEnrollment, Question, Topic
    from test_manager.models import QuestionAnswer, Result, Section, Test, TestSubmission
    from test_manager.topic_insights import build_student_topic_insights

    role_student, _ = Role.objects.get_or_create(name="student", defaults={"description": "Student"})
    role_admin, _ = Role.objects.get_or_create(name="admin", defaults={"description": "Admin"})
    student = User.objects.create_user(
        email="target_stu@example.com", phone_number="+919000000811", name="Target Student", role=role_student
    )
    admin = User.objects.create_user(
        email="target_admin@example.com", phone_number="+919000000812", name="Target Admin", role=role_admin
    )

    course, _ = Course.objects.get_or_create(name="SAT Target")
    CourseEnrollment.objects.create(student=student, course=course)
    math_subj, _ = Subject.objects.get_or_create(name="Math")
    eng_subj, _ = Subject.objects.get_or_create(name="English")
    sec_meta = {
        "sections": [
            {"id": 1, "name": "Sec 1", "time_limit": 30, "no_of_questions": 2},
            {"id": 2, "name": "Sec 2", "time_limit": 30, "no_of_questions": 2},
        ]
    }
    cs_math, _ = CourseSubjects.objects.get_or_create(
        course=course, subject=math_subj, defaults={"order": 1, "metadata": sec_meta}
    )
    cs_eng, _ = CourseSubjects.objects.get_or_create(
        course=course, subject=eng_subj, defaults={"order": 2, "metadata": sec_meta}
    )

    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=2, section2_correct=2, defaults={"total_score": 800}
    )
    CombinedScore.objects.update_or_create(
        subject_name="Math", section1_correct=2, section2_correct=2, defaults={"total_score": 800}
    )
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=1, section2_correct=1, defaults={"total_score": 580}
    )
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=2, section2_correct=1, defaults={"total_score": 660}
    )
    CombinedScore.objects.update_or_create(
        subject_name="Math", section1_correct=1, section2_correct=1, defaults={"total_score": 580}
    )

    t_flat = Topic.objects.create(name="Flat Ratios", course_subject=cs_math)
    t_other = Topic.objects.create(name="Linear", course_subject=cs_math)
    qs_flat = [
        Question.objects.create(
            course_subject=cs_math, topic=t_flat, description=f"MR{i}", options={"A": "1"},
            created_by=admin, updated_by=admin, is_active=True
        )
        for i in range(6)
    ]
    q_extra1 = Question.objects.create(
        course_subject=cs_math, topic=t_other, description="LM1", options={"A": "1"},
        created_by=admin, updated_by=admin, is_active=True
    )
    q_extra2 = Question.objects.create(
        course_subject=cs_math, topic=t_other, description="LM2", options={"A": "1"},
        created_by=admin, updated_by=admin, is_active=True
    )
    t_eng = Topic.objects.create(name="Eng Vocab", course_subject=cs_eng)
    qs_eng = [
        Question.objects.create(
            course_subject=cs_eng, topic=t_eng, description=f"EV{i}", options={"A": "1"},
            created_by=admin, updated_by=admin, is_active=True
        )
        for i in range(4)
    ]

    def _make_exam(name, days_ago, eng_s1_flags, m_q_slice):
        now = timezone.now()
        test = Test.objects.create(
            course=course, name=name, test_type=Test.EXAM, format_type=Test.LINEAR,
            created_by=admin, updated_by=admin,
        )
        for sec in Section.objects.filter(test=test):
            qids = [q.id for q in (qs_eng if sec.course_subject_id == cs_eng.id else m_q_slice)]
            sec.sub_sections = [
                {"id": 1, "name": "Sec 1", "duration": 30, "no_of_questions": 2, "questions": qids[:2]},
                {"id": 2, "name": "Sec 2", "duration": 30, "no_of_questions": 2, "questions": qids[2:4]},
            ]
            sec.save()
        sub = TestSubmission.objects.create(
            test=test, student=student, assigned_date=now - timedelta(days=days_ago + 1),
            expiration_date=now + timedelta(days=5), completion_date=now - timedelta(days=days_ago),
            status=TestSubmission.COMPLETED,
        )
        res = Result.objects.create(test_submission=sub, correct_answer_count=0, incorrect_answer_count=0)
        for idx, q in enumerate(qs_eng[:2]):
            QuestionAnswer.objects.create(
                result=res, course_subject=cs_eng, section_id=1, question=q,
                is_correct=eng_s1_flags[idx], is_skipped=False, time_taken=30,
                times_visited=1, first_time_taken=30, is_marked_for_review=False,
            )
        for idx, q in enumerate(qs_eng[2:4]):
            QuestionAnswer.objects.create(
                result=res, course_subject=cs_eng, section_id=2, question=q,
                is_correct=(idx < 1), is_skipped=False, time_taken=30,
                times_visited=1, first_time_taken=30, is_marked_for_review=False,
            )
        # Math: 1+1 = 580; qs_flat[0..2] has 1/3 correct = 33.3%
        for idx, q in enumerate(m_q_slice[:2]):
            QuestionAnswer.objects.create(
                result=res, course_subject=cs_math, section_id=1, question=q,
                is_correct=(idx == 0), is_skipped=False, time_taken=30,
                times_visited=1, first_time_taken=30, is_marked_for_review=False,
            )
        for idx, q in enumerate(m_q_slice[2:4]):
            QuestionAnswer.objects.create(
                result=res, course_subject=cs_math, section_id=2, question=q,
                is_correct=(idx == 1), is_skipped=False, time_taken=30,
                times_visited=1, first_time_taken=30, is_marked_for_review=False,
            )

    # Test 1: 580 Eng (1+1) + 580 Math (1+1) = 1160; Flat Ratios 1/3 = 33.3%
    _make_exam("Target Exam 1", 6, [True, False], [qs_flat[0], qs_flat[1], qs_flat[2], q_extra1])
    # Test 2: 660 Eng (2+1) + 580 Math (1+1) = 1240; Flat Ratios 1/3 = 33.3% (flat!)
    _make_exam("Target Exam 2", 1, [True, True], [qs_flat[3], qs_flat[4], qs_flat[5], q_extra2])

    insights = build_student_topic_insights(student=student, course_id=course.id)
    # Eng Vocab went from 2/4 (50%) in Test 1 to 3/4 (75%) in Test 2 -> continuously improving!
    improving_names = [i["topic_name"] for i in insights["improving_topics"]]
    assert "Eng Vocab" in improving_names
    assert insights["summary"]["improving_topics_count"] == 1
    assert insights["summary"]["declining_topics_count"] == 0
    assert insights["summary"]["latest_tests_analyzed"] == 2
    assert insights["stagnant_topics"] == []

    # Direct verification of continuous declining / improving progression with missing tests
    from datetime import datetime, timezone as dt_tz
    from test_manager.topic_insights import _analyze_topic_test_progression

    def _mk_ev(day, ak, flags):
        dt = datetime(2026, 12, day, 10, 0, tzinfo=dt_tz.utc)
        return [
            {
                "attempt_key": ak,
                "test_name": f"Test {day}",
                "source": "FULL_LENGTH",
                "attempted_at": dt,
                "question_id": idx + day * 100,
                "is_correct": flag,
            }
            for idx, flag in enumerate(flags)
        ]

    # 2 tests: Test 2 (40%) - Test 1 (100%) = -60% declining
    res2_t = _analyze_topic_test_progression(
        _mk_ev(1, "FL-1", [True, True]) + _mk_ev(2, "FL-2", [True, True, False, False, False])
    )
    assert res2_t["trend_status"] == "declining"
    assert res2_t["baseline_accuracy"] == 100.0
    assert res2_t["recent_accuracy"] == 40.0
    assert res2_t["delta"] == -60.0

    # 3 tests: Test 3 (50%) - avg(Test 1: 100%, Test 2: 0%) = 50% - 50% = 0% (no change)
    res3_t = _analyze_topic_test_progression(
        _mk_ev(1, "FL-1", [True]) + _mk_ev(2, "FL-2", [False]) + _mk_ev(3, "FL-3", [True, False])
    )
    assert res3_t["trend_status"] is None
    assert res3_t["baseline_accuracy"] == 50.0
    assert res3_t["recent_accuracy"] == 50.0
    assert res3_t["delta"] == 0.0

    # 4 tests: avg(Test 3: 25%, Test 4: 0%) - avg(Test 1: 100%, Test 2: 50%) = 12.5% - 75.0% = -62.5%
    dec_events = (
        _mk_ev(1, "FL-1", [True, True])
        + _mk_ev(3, "FL-3", [True, False])
        + _mk_ev(5, "FL-5", [True, False, False, False])
        + _mk_ev(7, "FL-7", [False, False])
    )
    dec_res = _analyze_topic_test_progression(dec_events)
    assert dec_res["trend_status"] == "declining"
    assert dec_res["tests_tracked"] == 4
    assert dec_res["baseline_accuracy"] == 75.0
    assert dec_res["recent_accuracy"] == 12.5
    assert dec_res["delta"] == -62.5

    # 5 tests: 80% -> 65% -> 80% -> 90% -> 50%
    # avg(50, 90) = 70.0%, avg(80, 65, 80) = 75.0% -> -5.0% declining
    res5_t = _analyze_topic_test_progression(
        _mk_ev(1, "FL-1", [True] * 8 + [False] * 2)
        + _mk_ev(2, "FL-2", [True] * 13 + [False] * 7)
        + _mk_ev(3, "FL-3", [True] * 8 + [False] * 2)
        + _mk_ev(4, "FL-4", [True] * 9 + [False] * 1)
        + _mk_ev(5, "FL-5", [True] * 5 + [False] * 5)
    )
    assert res5_t["trend_status"] == "declining"
    assert res5_t["baseline_accuracy"] == 75.0
    assert res5_t["recent_accuracy"] == 70.0
    assert res5_t["delta"] == -5.0

    # Only 1 test appearance (missing data in others) is NOT classified as declining/improving
    assert _analyze_topic_test_progression(_mk_ev(1, "FL-1", [False, False])) is None

    tsa = insights["target_score_analysis"]
    assert tsa is not None
    assert tsa["latest_score"] == 1240
    assert tsa["recent_average"] == 1200
    assert tsa["suggested_target"] == 1340  # 1000..1399 -> fixed +100 step
    assert tsa["points_to_target"] == 100
    assert tsa["recent_trend_delta"] == 80
    assert tsa["subjects_label"] == "English + Math"
    assert len(tsa["latest_subject_scores"]) == 2

    # Breakdown checks: English (Eng Vocab: 3/4 distinct Qs = 75% >= 70 -> Mastered),
    # Math (Linear: 2/2 = 100% -> Mastered; Flat Ratios: 2/6 = 33.33% -> Weak)
    mb = insights["summary"]["mastered_breakdown"]
    wb = insights["summary"]["weak_breakdown"]
    assert mb["overall"]["count"] == 2
    assert mb["overall"]["average"] == 87.5
    assert wb["overall"]["count"] == 1
    assert wb["overall"]["average"] == 33.3
    eng_m = next(s for s in mb["subjects"] if s["subject_name"] == "English")
    math_m = next(s for s in mb["subjects"] if s["subject_name"] == "Math")
    math_w = next(s for s in wb["subjects"] if s["subject_name"] == "Math")
    assert eng_m["count"] == 1 and eng_m["average"] == 75.0
    assert math_m["count"] == 1 and math_m["average"] == 100.0
    assert math_w["count"] == 1 and math_w["average"] == 33.3

    # DEFAULT course selection picks SAT course when enrolled in multiple courses
    sat_exact, _ = Course.objects.get_or_create(name="SAT")
    CourseEnrollment.objects.create(student=student, course=sat_exact)
    default_insights = build_student_topic_insights(student=student, course_id="DEFAULT")
    assert default_insights["course_id"] == sat_exact.id
    all_insights = build_student_topic_insights(student=student, course_id="ALL")
    assert all_insights["target_score_analysis"] is None
    practice_insights = build_student_topic_insights(student=student, course_id=course.id, test_type="PRACTICE")
    assert practice_insights["target_score_analysis"] is None


@pytest.mark.django_db
def test_student_improvement_does_not_count_unattempted_topics():
    from course_manager.models import Topic

    role_student, _ = Role.objects.get_or_create(name="student", defaults={"description": "Student"})
    student = User.objects.create_user(
        email="improvement_unattempted@example.com",
        phone_number="+919000000899",
        name="Unattempted Student",
        role=role_student,
    )
    course, _ = Course.objects.get_or_create(name="SAT Unattempted Topics")
    math_subject, _ = Subject.objects.get_or_create(name="Math")
    english_subject, _ = Subject.objects.get_or_create(name="English")
    math_course_subject = CourseSubjects.objects.create(
        course=course, subject=math_subject, order=1, metadata={}
    )
    english_course_subject = CourseSubjects.objects.create(
        course=course, subject=english_subject, order=2, metadata={}
    )
    for course_subject in (math_course_subject, english_course_subject):
        for index in range(4):
            Topic.objects.create(
                name=f"{course_subject.subject.name} Topic {index + 1}",
                course_subject=course_subject,
            )

    client = APIClient()
    client.force_authenticate(user=student)
    response = client.get(
        "/api/result/student-improvement/",
        {"student_id": student.id, "course_id": course.id, "test_type": "fullLength"},
    )

    assert response.status_code == 200
    for subject in response.data["subjects"]:
        assert len(subject["topics"]) == 4
        assert subject["average_score"] == 0
        assert subject["good_at"] == []
        assert subject["needs_improvement"] == []
        assert all(topic["status"] == "not_attempted" for topic in subject["topics"])


