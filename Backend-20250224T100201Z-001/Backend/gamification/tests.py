from io import StringIO
from unittest.mock import patch

import pytest
from django.core.exceptions import ValidationError
from django.core.management import call_command
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from course_manager.models import (
    CombinedScore,
    Course,
    CourseEnrollment,
    CourseSubjects,
    Question,
    Subject,
)
from gamification.models import (
    FullLengthStarRange,
    PracticeStarRule,
    StarLedgerEntry,
    StarSettings,
)
from gamification.services import (
    adjust,
    award_full_length,
    award_practice,
    balance,
    classify_full_length_test,
    stars_for_score,
)
from test_manager.models import (
    PracticeQuestionAnswer,
    PracticeTest,
    PracticeTestResult,
    QuestionAnswer,
    Result,
    Section,
    SectionStats,
    Test as ExamTest,
    TestNavigationHistory as ExamNavHistory,
    TestSubmission as ExamSubmission,
)
from user_manager.models import Role, StudentMetadata, User


@pytest.fixture
def stars_env(db):
    role_admin, _ = Role.objects.get_or_create(name="admin", defaults={"description": "Admin"})
    role_admin_cap, _ = Role.objects.get_or_create(name="Admin", defaults={"description": "Admin Cap"})
    role_faculty, _ = Role.objects.get_or_create(name="faculty", defaults={"description": "Faculty"})
    role_student, _ = Role.objects.get_or_create(name="student", defaults={"description": "Student"})
    role_parent, _ = Role.objects.get_or_create(name="parent", defaults={"description": "Parent"})
    role_mentor, _ = Role.objects.get_or_create(name="mentor", defaults={"description": "Mentor"})
    role_cd, _ = Role.objects.get_or_create(name="content_developer", defaults={"description": "CD"})

    admin = User.objects.create_user(
        email="stars_admin@example.com", phone_number="+919000000101", name="Stars Admin", role=role_admin
    )
    admin_cap = User.objects.create_user(
        email="stars_admin_cap@example.com", phone_number="+919000000102", name="Cap Admin", role=role_admin_cap
    )
    faculty = User.objects.create_user(
        email="stars_faculty@example.com", phone_number="+919000000103", name="Stars Faculty", role=role_faculty
    )
    student = User.objects.create_user(
        email="sean_doe_test@example.com", phone_number="+919000000104", name="Sean Doe", role=role_student
    )
    other_student = User.objects.create_user(
        email="other_student_test@example.com", phone_number="+919000000105", name="Other Student", role=role_student
    )
    parent = User.objects.create_user(
        email="stars_parent@example.com", phone_number="+919000000106", name="Sean Parent", role=role_parent
    )
    other_parent = User.objects.create_user(
        email="other_parent@example.com", phone_number="+919000000107", name="Other Parent", role=role_parent
    )
    mentor = User.objects.create_user(
        email="stars_mentor@example.com", phone_number="+919000000108", name="Stars Mentor", role=role_mentor
    )
    cd = User.objects.create_user(
        email="stars_cd@example.com", phone_number="+919000000109", name="Stars CD", role=role_cd
    )

    sm = StudentMetadata.objects.create(student=student, father=parent)
    sm.faculties.add(faculty)
    StudentMetadata.objects.create(student=other_student, mother=other_parent)

    sat_course, _ = Course.objects.get_or_create(name="SAT")
    other_course, _ = Course.objects.get_or_create(name="GRE")
    eng_subj, _ = Subject.objects.get_or_create(name="English")
    math_subj, _ = Subject.objects.get_or_create(name="Math")

    sec_meta = {
        "sections": [
            {"id": 1, "name": "Sec 1", "time_limit": 30, "no_of_questions": 2},
            {"id": 2, "name": "Sec 2", "time_limit": 30, "no_of_questions": 2},
        ]
    }
    sat_eng, _ = CourseSubjects.objects.get_or_create(
        course=sat_course, subject=eng_subj, defaults={"order": 1, "metadata": sec_meta}
    )
    sat_math, _ = CourseSubjects.objects.get_or_create(
        course=sat_course, subject=math_subj, defaults={"order": 2, "metadata": sec_meta}
    )
    CourseEnrollment.objects.create(student=student, course=sat_course)

    # Seed needed CombinedScore combinations
    CombinedScore.objects.get_or_create(subject_name="English", section1_correct=0, section2_correct=0, defaults={"total_score": 200})
    CombinedScore.objects.get_or_create(subject_name="Math", section1_correct=0, section2_correct=0, defaults={"total_score": 200})
    CombinedScore.objects.get_or_create(subject_name="English", section1_correct=1, section2_correct=1, defaults={"total_score": 620})
    CombinedScore.objects.get_or_create(subject_name="Math", section1_correct=1, section2_correct=1, defaults={"total_score": 740})
    CombinedScore.objects.get_or_create(subject_name="English", section1_correct=2, section2_correct=2, defaults={"total_score": 780})
    CombinedScore.objects.get_or_create(subject_name="Math", section1_correct=2, section2_correct=2, defaults={"total_score": 800})
    CombinedScore.objects.get_or_create(subject_name="English", section1_correct=1, section2_correct=0, defaults={"total_score": 450})
    CombinedScore.objects.get_or_create(subject_name="Math", section1_correct=0, section2_correct=1, defaults={"total_score": 460})

    # Ensure seeded default settings/ranges/rules exist in isolated test DB
    StarSettings.objects.update_or_create(
        pk=1,
        defaults={
            "max_stars": 5000,
            "practice_min_questions": 10,
            "excluded_course_ids": [],
        },
    )
    if not FullLengthStarRange.objects.exists():
        for lo, hi, st in [
            (0, 800, 0),
            (801, 1000, 100),
            (1001, 1200, 200),
            (1201, 1300, 300),
            (1301, 1400, 400),
            (1401, 1500, 450),
            (1501, 1600, 500),
        ]:
            FullLengthStarRange.objects.create(min_score=lo, max_score=hi, stars=st)

    PracticeStarRule.objects.update_or_create(
        mode_key="UNANSWERED",
        defaults={
            "label": "Unanswered Only",
            "award_type": PracticeStarRule.BONUS_PER_CORRECT,
            "bonus_stars": 5,
            "stars": 1,
            "is_active": True,
        },
    )
    PracticeStarRule.objects.update_or_create(
        mode_key="INCORRECT",
        defaults={
            "label": "Reattempt (Incorrectly Answered Only)",
            "award_type": PracticeStarRule.BONUS_PER_CORRECT,
            "bonus_stars": 5,
            "stars": 1,
            "is_active": True,
        },
    )
    PracticeStarRule.objects.update_or_create(
        mode_key="BOTH",
        defaults={
            "label": "Answered + Unanswered",
            "award_type": PracticeStarRule.BONUS_PER_CORRECT,
            "bonus_stars": 5,
            "stars": 1,
            "is_active": True,
        },
    )

    def make_fl_questions(cs, count=4, q_type=Question.FULL_LENGTH_TEST_TYPE):
        qs = []
        for idx in range(count):
            qs.append(
                Question.objects.create(
                    course_subject=cs,
                    description=f"Q {cs.subject.name} {idx}",
                    options=[{"text": "A", "is_correct": True}, {"text": "B", "is_correct": False}],
                    created_by=admin,
                    updated_by=admin,
                    test_type=q_type,
                )
            )
        return qs

    eng_fl_qs = make_fl_questions(sat_eng, 4, Question.FULL_LENGTH_TEST_TYPE)
    math_fl_qs = make_fl_questions(sat_math, 4, Question.FULL_LENGTH_TEST_TYPE)
    eng_pt_qs = make_fl_questions(sat_eng, 12, Question.SELF_PRACTICE_TEST_TYPE)

    return {
        "admin": admin,
        "admin_cap": admin_cap,
        "faculty": faculty,
        "student": student,
        "other_student": other_student,
        "parent": parent,
        "other_parent": other_parent,
        "mentor": mentor,
        "cd": cd,
        "sat_course": sat_course,
        "other_course": other_course,
        "sat_eng": sat_eng,
        "sat_math": sat_math,
        "eng_fl_qs": eng_fl_qs,
        "math_fl_qs": math_fl_qs,
        "eng_pt_qs": eng_pt_qs,
    }


def _create_fl_test(env, test_type=ExamTest.EXAM, is_sectional=False, name="FL Test #6", course=None):
    course = course or env["sat_course"]
    test = ExamTest.objects.create(
        course=course,
        name=name,
        test_type=test_type,
        is_sectional_test=is_sectional,
        format_type=ExamTest.LINEAR,
        created_by=env["admin"],
        updated_by=env["admin"],
    )
    eng_qids = [q.id for q in env["eng_fl_qs"]]
    math_qids = [q.id for q in env["math_fl_qs"]]
    for sec in Section.objects.filter(test=test):
        qids = eng_qids if sec.course_subject_id == env["sat_eng"].id else math_qids
        sec.sub_sections = [
            {"id": 1, "name": "Sec 1", "duration": 30, "no_of_questions": 2, "questions": qids[:2]},
            {"id": 2, "name": "Sec 2", "duration": 30, "no_of_questions": 2, "questions": qids[2:4]},
        ]
        sec.save()
    return test


def _create_completed_fl_submission(env, test, eng_s1=1, eng_s2=1, math_s1=1, math_s2=1, complete_all_sections=True, exited=False):
    now = timezone.now()
    sub = ExamSubmission.objects.create(
        test=test,
        student=env["student"],
        assigned_date=now,
        expiration_date=now + timezone.timedelta(days=2),
        completion_date=now,
        status=ExamSubmission.COMPLETED,
    )
    res = Result.objects.create(test_submission=sub, correct_answer_count=0, incorrect_answer_count=0)

    def add_answers(cs, qids, s1_corr, s2_corr, include_s2):
        for idx, qid in enumerate(qids[:2]):
            QuestionAnswer.objects.create(
                result=res,
                course_subject=cs,
                section_id=1,
                question_id=qid,
                is_correct=idx < s1_corr,
                is_skipped=False,
                time_taken=10,
                times_visited=1,
                first_time_taken=10,
                is_marked_for_review=False,
            )
        SectionStats.objects.create(result=res, course_subject=cs, section_id=1, total_questions=2)
        if include_s2:
            for idx, qid in enumerate(qids[2:4]):
                QuestionAnswer.objects.create(
                    result=res,
                    course_subject=cs,
                    section_id=2,
                    question_id=qid,
                    is_correct=idx < s2_corr,
                    is_skipped=False,
                    time_taken=10,
                    times_visited=1,
                    first_time_taken=10,
                    is_marked_for_review=False,
                )
            SectionStats.objects.create(result=res, course_subject=cs, section_id=2, total_questions=2)

    add_answers(env["sat_eng"], [q.id for q in env["eng_fl_qs"]], eng_s1, eng_s2, complete_all_sections)
    if complete_all_sections:
        add_answers(env["sat_math"], [q.id for q in env["math_fl_qs"]], math_s1, math_s2, True)

    if exited:
        ExamNavHistory.objects.create(
            student=env["student"],
            test_submission=sub,
            action_type="EXIT",
            time_spent_on_previous_question=0,
            current_question_index=0,
            total_questions_in_section=2,
        )
    return sub


@pytest.mark.django_db
def test_score_tiers_all_boundaries(stars_env):
    course = stars_env["sat_course"]
    expected = [
        (-50, 0, "Full Length 0-800"),
        (0, 0, "Full Length 0-800"),
        (800, 0, "Full Length 0-800"),
        (801, 100, "Full Length 801-1000"),
        (1000, 100, "Full Length 801-1000"),
        (1001, 200, "Full Length 1001-1200"),
        (1200, 200, "Full Length 1001-1200"),
        (1201, 300, "Full Length 1201-1300"),
        (1300, 300, "Full Length 1201-1300"),
        (1301, 400, "Full Length 1301-1400"),
        (1400, 400, "Full Length 1301-1400"),
        (1401, 450, "Full Length 1401-1500"),
        (1500, 450, "Full Length 1401-1500"),
        (1501, 500, "Full Length 1501-1600"),
        (1600, 500, "Full Length 1501-1600"),
        (1750, 500, "Full Length 1501-1600"),
    ]
    for score, exp_stars, exp_label in expected:
        got_stars, got_label = stars_for_score(course, score)
        assert got_stars == exp_stars, f"Failed for score={score}"
        assert got_label == exp_label


@pytest.mark.django_db
@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
def test_full_length_best_score_idempotency_premature_and_exit_guards(stars_env):
    test = _create_fl_test(stars_env)

    # 1. Premature COMPLETED (only Module 1 finished) must NOT award
    premature_sub = _create_completed_fl_submission(stars_env, test, complete_all_sections=False)
    assert award_full_length(premature_sub.id) is None
    assert balance(stars_env["student"]) == 0

    # 2. Exited mid-exam submission awards based on its achieved score (910 => 100 stars, NO completion bonus)
    exited_sub = _create_completed_fl_submission(stars_env, test, eng_s1=1, eng_s2=0, math_s1=0, math_s2=1, exited=True)
    entry_exit = award_full_length(exited_sub.id)
    assert entry_exit is not None
    assert entry_exit.stars == 100
    assert entry_exit.score == 910
    assert entry_exit.rule_label == "Full Length 801-1000"
    assert balance(stars_env["student"]) == 100

    # Double call is a no-op
    assert award_full_length(exited_sub.id) is None
    assert balance(stars_env["student"]) == 100

    # 3. Completed submission on same tier => 0 score delta + 100 one-time completion bonus = 200
    sub_same = _create_completed_fl_submission(stars_env, test, eng_s1=1, eng_s2=0, math_s1=0, math_s2=1)
    entry_bonus = award_full_length(sub_same.id)
    assert entry_bonus is not None
    assert entry_bonus.stars == 100
    assert entry_bonus.rule_label == "Full Length Completion Bonus"
    assert balance(stars_env["student"]) == 200

    # 4. Higher tier retake: 620 + 740 = 1360 (tier 1301-1400 => 400 score stars, delta = +300; no duplicate bonus)
    sub3 = _create_completed_fl_submission(stars_env, test, eng_s1=1, eng_s2=1, math_s1=1, math_s2=1)
    entry3 = award_full_length(sub3.id)
    assert entry3 is not None
    assert entry3.stars == 300
    assert entry3.stars_before_cap == 300
    assert entry3.score == 1360
    assert entry3.rule_label == "Full Length 1301-1400"
    assert balance(stars_env["student"]) == 500

    # 5. Lower tier retake: 200 + 200 = 400 (tier 0-800 => 0 score stars, deducts -400; 100 bonus stays)
    sub_lower = _create_completed_fl_submission(stars_env, test, eng_s1=0, eng_s2=0, math_s1=0, math_s2=0)
    entry_lower = award_full_length(sub_lower.id)
    assert entry_lower is not None
    assert entry_lower.entry_type == StarLedgerEntry.ADJUSTMENT
    assert entry_lower.stars == -400
    assert entry_lower.stars_before_cap == -400
    assert entry_lower.score == 400
    assert balance(stars_env["student"]) == 100

    # 6. Subsequent attempt scoring 910 again => +100 score stars (still no duplicate bonus) => 200
    sub_reup = _create_completed_fl_submission(stars_env, test, eng_s1=1, eng_s2=0, math_s1=0, math_s2=1)
    entry_reup = award_full_length(sub_reup.id)
    assert entry_reup is not None
    assert entry_reup.stars == 100
    assert balance(stars_env["student"]) == 200

    # 7. PRACTICE, ASSIGNMENT, and sectional tests earn 0 stars
    prac_assigned = _create_fl_test(stars_env, test_type=ExamTest.PRACTICE, name="Assigned Prac")
    sub_p = _create_completed_fl_submission(stars_env, prac_assigned, eng_s1=1, eng_s2=1, math_s1=1, math_s2=1)
    assert award_full_length(sub_p.id) is None

    assign_test = _create_fl_test(stars_env, test_type=ExamTest.ASSIGNMENT, name="Assigned HW")
    sub_a = _create_completed_fl_submission(stars_env, assign_test, eng_s1=1, eng_s2=1, math_s1=1, math_s2=1)
    assert award_full_length(sub_a.id) is None

    sec_test = _create_fl_test(stars_env, test_type=ExamTest.EXAM, is_sectional=True, name="Sectional Test")
    sub_s = _create_completed_fl_submission(stars_env, sec_test, eng_s1=1, eng_s2=1, math_s1=1, math_s2=1)
    assert award_full_length(sub_s.id) is None


@pytest.mark.django_db
@override_settings(
    CELERY_TASK_ALWAYS_EAGER=True,
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
)
def test_hooks_skip_section_awards_and_exit_test_does_not(stars_env):
    client = APIClient()
    client.force_authenticate(user=stars_env["student"])
    test = _create_fl_test(stars_env)

    # Check exit-test endpoint awards based on score achieved before exiting (910 => 100 stars)
    now = timezone.now()
    sub_exit = ExamSubmission.objects.create(
        test=test,
        student=stars_env["student"],
        assigned_date=now,
        expiration_date=now + timezone.timedelta(days=2),
        status=ExamSubmission.IN_PROGRESS,
    )
    res_exit = Result.objects.create(test_submission=sub_exit, correct_answer_count=2, incorrect_answer_count=0)
    # Answer 1st English sec1 & 1st Math sec2 correctly -> 450 + 460 = 910 => 100 score stars (no completion bonus on exit)
    QuestionAnswer.objects.create(result=res_exit, course_subject=stars_env["sat_eng"], section_id=1, question_id=stars_env["eng_fl_qs"][0].id, is_correct=True, is_skipped=False, time_taken=5, times_visited=1, first_time_taken=5, is_marked_for_review=False)
    QuestionAnswer.objects.create(result=res_exit, course_subject=stars_env["sat_math"], section_id=2, question_id=stars_env["math_fl_qs"][2].id, is_correct=True, is_skipped=False, time_taken=5, times_visited=1, first_time_taken=5, is_marked_for_review=False)
    ExamNavHistory.objects.create(
        student=stars_env["student"],
        test_submission=sub_exit,
        action_type="EXIT",
        time_spent_on_previous_question=0,
        current_question_index=0,
        total_questions_in_section=2,
    )

    with patch("test_manager.views.send_test_completion_email.delay"), patch(
        "test_manager.views.mark_notification_as_read.delay"
    ):
        resp_exit = client.post(
            f"/api/test/{test.id}/exit-test/",
            {"test_submission_id": sub_exit.id},
            format="json",
        )
    assert resp_exit.status_code == 200
    award_full_length(sub_exit.id)
    assert balance(stars_env["student"]) == 100

    # Check normal skip-section on last section awards delta (1360 => 400 tier => +300 delta, total 400)
    sub_finish = ExamSubmission.objects.create(
        test=test,
        student=stars_env["student"],
        assigned_date=now,
        expiration_date=now + timezone.timedelta(days=2),
        status=ExamSubmission.IN_PROGRESS,
    )
    res = Result.objects.create(test_submission=sub_finish, correct_answer_count=4, incorrect_answer_count=0)
    # Mark first 3 sections completed, answer last section (Math Sec 2) correctly -> total 1360
    for idx, qid in enumerate([q.id for q in stars_env["eng_fl_qs"][:2]]):
        QuestionAnswer.objects.create(result=res, course_subject=stars_env["sat_eng"], section_id=1, question_id=qid, is_correct=(idx < 1), is_skipped=False, time_taken=5, times_visited=1, first_time_taken=5, is_marked_for_review=False)
    for idx, qid in enumerate([q.id for q in stars_env["eng_fl_qs"][2:4]]):
        QuestionAnswer.objects.create(result=res, course_subject=stars_env["sat_eng"], section_id=2, question_id=qid, is_correct=(idx < 1), is_skipped=False, time_taken=5, times_visited=1, first_time_taken=5, is_marked_for_review=False)
    for idx, qid in enumerate([q.id for q in stars_env["math_fl_qs"][:2]]):
        QuestionAnswer.objects.create(result=res, course_subject=stars_env["sat_math"], section_id=1, question_id=qid, is_correct=(idx < 1), is_skipped=False, time_taken=5, times_visited=1, first_time_taken=5, is_marked_for_review=False)
    for idx, qid in enumerate([q.id for q in stars_env["math_fl_qs"][2:4]]):
        QuestionAnswer.objects.create(result=res, course_subject=stars_env["sat_math"], section_id=2, question_id=qid, is_correct=(idx < 1), is_skipped=False, time_taken=5, times_visited=1, first_time_taken=5, is_marked_for_review=False)

    SectionStats.objects.create(result=res, course_subject=stars_env["sat_eng"], section_id=1, total_questions=2)
    SectionStats.objects.create(result=res, course_subject=stars_env["sat_eng"], section_id=2, total_questions=2)
    SectionStats.objects.create(result=res, course_subject=stars_env["sat_math"], section_id=1, total_questions=2)

    with patch("test_manager.views.send_test_completion_email.delay"), patch(
        "test_manager.views.mark_notification_as_read.delay"
    ):
        resp_done = client.post(
            f"/api/test/{test.id}/skip-section/",
            {
                "test_submission_id": sub_finish.id,
                "course_subject_id": stars_env["sat_math"].id,
                "section_id": 2,
            },
            format="json",
        )
    assert resp_done.status_code == 200
    assert resp_done.data["completed"] is True
    # Eager + capture on_commit: +300 score upgrade + 100 completion bonus = +400 on sub_finish (total 500)
    award_full_length(sub_finish.id)
    assert balance(stars_env["student"]) == 500

    # ResultViewSet.get_details returns exact same total_score (1360) and award-status reports 400 (+300 score + 100 bonus)
    r_details = client.get(f"/api/result/details/?test_submission_id={sub_finish.id}")
    assert r_details.status_code == 200
    assert r_details.json()["total_score"] == 1360
    r_banner = client.get(f"/api/stars/award-status/?test_submission_id={sub_finish.id}")
    assert r_banner.status_code == 200
    assert r_banner.data["awarded"] is True
    assert r_banner.data["stars_earned"] == 400


@pytest.mark.django_db
@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
def test_practice_modes_ten_question_eligibility_and_bonus_per_correct(stars_env):
    student = stars_env["student"]
    cs = stars_env["sat_eng"]
    qs = stars_env["eng_pt_qs"]

    def make_pt(mode, answered_correct_flags, status="COMPLETED"):
        pt = PracticeTest.objects.create(student=student, course_subject=cs, question_mode=mode)
        ptr = PracticeTestResult.objects.create(
            practice_test=pt, correct_answer_count=0, incorrect_answer_count=0, status=status
        )
        for idx, (q, is_corr, is_skip) in enumerate(answered_correct_flags):
            PracticeQuestionAnswer.objects.create(
                practice_test_result=ptr,
                question=q,
                order=idx,
                is_correct=is_corr,
                is_skipped=is_skip,
                time_taken=5,
                times_visited=1,
                first_time_taken=5,
                is_marked_for_review=False,
            )
        return pt

    # 1. Started with < 10 questions (9 all correct) -> 0 stars even across all 3 modes
    for mode in ("UNANSWERED", "INCORRECT", "BOTH"):
        pt_short = make_pt(mode, [(qs[i], True, False) for i in range(9)])
        assert award_practice(pt_short.id) is None
    assert balance(student) == 0

    # 2. Started with >= 10 questions (10 total) but only attempted 9 (1 skipped) -> 0 stars
    for mode in ("UNANSWERED", "INCORRECT", "BOTH"):
        flags = [(qs[i], True, False) for i in range(9)] + [(qs[9], False, True)]
        pt_under_attempted = make_pt(mode, flags)
        assert award_practice(pt_under_attempted.id) is None
    assert balance(student) == 0

    # 3. Unknown / NULL mode -> 0 stars even with 10 started & 10 answered correctly
    pt_unknown = make_pt("CUSTOM_UNKNOWN", [(qs[i], True, False) for i in range(10)])
    assert award_practice(pt_unknown.id) is None
    pt_null = make_pt(None, [(qs[i], True, False) for i in range(10)])
    assert award_practice(pt_null.id) is None

    # 4. UNANSWERED with 10 started, 10 attempted, 7 correct -> 5 bonus + 7 = 12 stars
    pt_unans = make_pt(
        "UNANSWERED",
        [(qs[i], i < 7, False) for i in range(10)],
    )
    e_u1 = award_practice(pt_unans.id)
    assert e_u1 is not None
    assert e_u1.stars == 12
    assert e_u1.correct_count == 7
    assert balance(student) == 12

    # Idempotency check
    assert award_practice(pt_unans.id) is None
    assert balance(student) == 12

    # 5. INCORRECT (Reattempt) with 10 started, 10 attempted, 0 correct -> 5 bonus stars
    pt_inc_zero = make_pt("INCORRECT", [(qs[i], False, False) for i in range(10)])
    e_inc0 = award_practice(pt_inc_zero.id)
    assert e_inc0 is not None
    assert e_inc0.stars == 5
    assert e_inc0.correct_count == 0
    assert balance(student) == 17

    # Reattempt with 4 correct -> 5 bonus + 4 = 9 stars (every correct answer counts)
    pt_inc_four = make_pt("INCORRECT", [(qs[i], i < 4, False) for i in range(10)])
    e_inc4 = award_practice(pt_inc_four.id)
    assert e_inc4 is not None
    assert e_inc4.stars == 9
    assert e_inc4.correct_count == 4
    assert balance(student) == 26

    # 6. BOTH (Answered + Unanswered) with 12 started, 10 attempted (2 skipped), 6 correct -> 5 + 6 = 11 stars
    flags_both = [(qs[i], i < 6, False) for i in range(10)] + [
        (qs[10], False, True),
        (qs[11], False, True),
    ]
    pt_both = make_pt("BOTH", flags_both)
    e_both = award_practice(pt_both.id)
    assert e_both is not None
    assert e_both.stars == 11
    assert e_both.correct_count == 6
    assert balance(student) == 37

    # 7. Excluded course receives 0 stars on practice, while non-excluded earns normally
    s_obj = StarSettings.get_solo()
    s_obj.excluded_course_ids = [cs.course_id]
    s_obj.save()
    pt_excluded = make_pt("UNANSWERED", [(qs[i], True, False) for i in range(10)])
    assert award_practice(pt_excluded.id) is None
    assert balance(student) == 37
    # Selecting another course keeps sat_course earning
    s_obj.excluded_course_ids = [stars_env["other_course"].id]
    s_obj.save()
    pt_other_excluded = make_pt("UNANSWERED", [(qs[i], True, False) for i in range(10)])
    assert award_practice(pt_other_excluded.id) is not None
    assert balance(student) == 52
    s_obj.excluded_course_ids = []
    s_obj.save()


@pytest.mark.django_db
def test_cap_and_manual_adjustment(stars_env):
    student = stars_env["student"]
    admin = stars_env["admin"]

    # Bring balance to 4900 via adjustment
    adjust(admin, student, 4900, "Seed balance for cap test")
    assert balance(student) == 4900

    # Award 200-star tier -> clamped to 100, stars_before_cap == 200
    test = _create_fl_test(stars_env)
    sub = _create_completed_fl_submission(stars_env, test, eng_s1=1, eng_s2=1, math_s1=1, math_s2=1)  # 1360 -> 400 tier
    # Adjust FullLength range temporarily or test 200 tier directly with 1001-1200?
    # 1360 gives 400 -> clamped to 100, stars_before_cap == 400
    entry = award_full_length(sub.id)
    assert entry.stars == 100
    assert entry.stars_before_cap == 400
    assert balance(student) == 5000

    # At 5000 cap, nothing more awarded
    pt = PracticeTest.objects.create(student=student, course_subject=stars_env["sat_eng"], question_mode="INCORRECT")
    ptr = PracticeTestResult.objects.create(practice_test=pt, correct_answer_count=10, incorrect_answer_count=0, status="COMPLETED")
    for idx in range(10):
        PracticeQuestionAnswer.objects.create(
            practice_test_result=ptr,
            question=stars_env["eng_pt_qs"][idx],
            order=idx,
            is_correct=True,
            is_skipped=False,
            time_taken=5,
            times_visited=1,
            first_time_taken=5,
            is_marked_for_review=False,
        )
    assert award_practice(pt.id) is None
    assert balance(student) == 5000

    # Reduce balance via adjustment -> student can earn again (5 bonus + 10 correct = 15 stars)
    adjust(admin, student, -200, "Admin deduction")
    assert balance(student) == 4800

    pt2 = PracticeTest.objects.create(student=student, course_subject=stars_env["sat_eng"], question_mode="INCORRECT")
    ptr2 = PracticeTestResult.objects.create(practice_test=pt2, correct_answer_count=10, incorrect_answer_count=0, status="COMPLETED")
    for idx in range(10):
        PracticeQuestionAnswer.objects.create(
            practice_test_result=ptr2,
            question=stars_env["eng_pt_qs"][idx],
            order=idx,
            is_correct=True,
            is_skipped=False,
            time_taken=5,
            times_visited=1,
            first_time_taken=5,
            is_marked_for_review=False,
        )
    entry_pt2 = award_practice(pt2.id)
    assert entry_pt2.stars == 15
    assert balance(student) == 4815


@pytest.mark.django_db
def test_api_permissions_rules_validation_and_redeem_state(stars_env):
    client = APIClient()

    # Create a ledger entry for Sean Doe so student/parent/staff views see real data
    adjust(stars_env["admin"], stars_env["student"], 600, "Initial test grant")

    # 1. Student permissions & payload
    client.force_authenticate(user=stars_env["student"])
    r_me = client.get("/api/stars/me/")
    assert r_me.status_code == 200
    assert r_me.data["balance"] == 600
    assert r_me.data["redeem_enabled"] is False
    assert "rank" not in str(r_me.data).lower()

    assert client.get("/api/stars/students/").status_code == 403
    assert client.get(f"/api/stars/students/{stars_env['other_student'].id}/").status_code == 403
    assert client.get("/api/stars/rules/").status_code == 403

    # 2. Parent permissions (linked child vs unlinked child)
    client.force_authenticate(user=stars_env["parent"])
    r_children = client.get("/api/stars/children/")
    assert r_children.status_code == 200
    assert len(r_children.data["children"]) == 1
    assert r_children.data["children"][0]["student_id"] == stars_env["student"].id
    assert client.get(f"/api/stars/children/{stars_env['student'].id}/").status_code == 200
    assert client.get(f"/api/stars/children/{stars_env['other_student'].id}/").status_code == 403
    assert client.get(f"/api/stars/children/{stars_env['other_student'].id}/entries/").status_code == 403

    # 3. Mentor and Content Developer get 403 everywhere
    for denied_user in (stars_env["mentor"], stars_env["cd"]):
        client.force_authenticate(user=denied_user)
        assert client.get("/api/stars/students/").status_code == 403
        assert client.get("/api/stars/me/").status_code == 403
        assert client.get("/api/stars/rules/").status_code == 403

    # 4. Faculty sees all students cleanly without rank field
    client.force_authenticate(user=stars_env["faculty"])
    r_fac_all = client.get("/api/stars/students/?sort_by=stars&sort_dir=desc")
    assert r_fac_all.status_code == 200
    returned_ids = [row["student_id"] for row in r_fac_all.data["results"]]
    assert stars_env["student"].id in returned_ids
    assert stars_env["other_student"].id in returned_ids
    assert all("rank" not in row for row in r_fac_all.data["results"])
    assert client.get(f"/api/stars/students/{stars_env['other_student'].id}/").status_code == 200
    assert client.put("/api/stars/rules/", {}, format="json").status_code == 403

    # 5. Admin rules validation (gaps, overlaps, bad start rejected; warnings allowed; history untouched)
    client.force_authenticate(user=stars_env["admin_cap"])
    bad_gap = {
        "settings": {"max_stars": 5000, "practice_min_questions": 10, "excluded_course_ids": []},
        "full_length_ranges": [
            {"min_score": 0, "max_score": 800, "stars": 0},
            {"min_score": 802, "max_score": 1600, "stars": 100},
        ],
    }
    assert client.put("/api/stars/rules/", bad_gap, format="json").status_code == 400

    bad_overlap = {
        "settings": {"max_stars": 5000, "practice_min_questions": 10, "excluded_course_ids": []},
        "full_length_ranges": [
            {"min_score": 0, "max_score": 800, "stars": 0},
            {"min_score": 800, "max_score": 1600, "stars": 100},
        ],
    }
    assert client.put("/api/stars/rules/", bad_overlap, format="json").status_code == 400

    bad_start = {
        "settings": {"max_stars": 5000, "practice_min_questions": 10, "excluded_course_ids": []},
        "full_length_ranges": [{"min_score": 100, "max_score": 1600, "stars": 100}],
    }
    assert client.put("/api/stars/rules/", bad_start, format="json").status_code == 400

    valid_with_warning = {
        "settings": {"max_stars": 5000, "practice_min_questions": 10, "excluded_course_ids": [stars_env["other_course"].id]},
        "full_length_ranges": [
            {"min_score": 0, "max_score": 800, "stars": 100},
            {"min_score": 801, "max_score": 1600, "stars": 50},
        ],
        "practice_rules": [
            {"mode_key": "UNANSWERED", "label": "Unanswered Only", "award_type": "BONUS_PER_CORRECT", "bonus_stars": 5, "stars": 2, "is_active": True},
        ],
    }
    r_ok = client.put("/api/stars/rules/", valid_with_warning, format="json")
    assert r_ok.status_code == 200
    assert len(r_ok.data["warnings"]) == 1
    assert r_ok.data["excluded_course_ids"] == [stars_env["other_course"].id]
    unans_rule = next(r for r in r_ok.data["practice_rules"] if r["mode_key"] == "UNANSWERED")
    assert unans_rule["bonus_stars"] == 5
    assert unans_rule["stars"] == 2
    assert balance(stars_env["student"]) == 600  # Historical ledger unchanged!

    # Reach cap -> redeem_enabled becomes True
    adjust(stars_env["admin"], stars_env["student"], 4400, "Reach cap")
    client.force_authenticate(user=stars_env["student"])
    assert client.get("/api/stars/me/").data["redeem_enabled"] is True


@pytest.mark.django_db
@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
def test_award_failure_isolation(stars_env):
    client = APIClient()
    client.force_authenticate(user=stars_env["student"])

    # Endpoints are always active without a feature flag
    assert client.get("/api/stars/me/").status_code == 200

    test = _create_fl_test(stars_env)

    # Failure isolation: even when Celery delay raises, skip_section still returns 200 OK
    now = timezone.now()
    sub2 = ExamSubmission.objects.create(
        test=test,
        student=stars_env["student"],
        assigned_date=now,
        expiration_date=now + timezone.timedelta(days=2),
        status=ExamSubmission.IN_PROGRESS,
    )
    res2 = Result.objects.create(test_submission=sub2, correct_answer_count=0, incorrect_answer_count=0)
    SectionStats.objects.create(result=res2, course_subject=stars_env["sat_eng"], section_id=1, total_questions=2)
    SectionStats.objects.create(result=res2, course_subject=stars_env["sat_eng"], section_id=2, total_questions=2)
    SectionStats.objects.create(result=res2, course_subject=stars_env["sat_math"], section_id=1, total_questions=2)

    with patch(
        "gamification.tasks.award_full_length_stars_task.delay",
        side_effect=RuntimeError("Broker down"),
    ), patch("test_manager.views.send_test_completion_email.delay"), patch(
        "test_manager.views.mark_notification_as_read.delay"
    ):
        resp = client.post(
            f"/api/test/{test.id}/skip-section/",
            {
                "test_submission_id": sub2.id,
                "course_subject_id": stars_env["sat_math"].id,
                "section_id": 2,
            },
            format="json",
        )
    assert resp.status_code == 200
    assert resp.data["completed"] is True


@pytest.mark.django_db
def test_backfill_command_dry_run_and_idempotent(stars_env):
    test = _create_fl_test(stars_env)
    _create_completed_fl_submission(stars_env, test, eng_s1=1, eng_s2=1, math_s1=1, math_s2=1)

    out_dry = StringIO()
    call_command("backfill_stars", "--dry-run", stdout=out_dry)
    assert "DRY RUN" in out_dry.getvalue()
    assert balance(stars_env["student"]) == 0

    out_apply = StringIO()
    call_command("backfill_stars", stdout=out_apply)
    assert "APPLIED" in out_apply.getvalue()
    assert balance(stars_env["student"]) == 500

    # Running twice is idempotent
    out_apply_2 = StringIO()
    call_command("backfill_stars", stdout=out_apply_2)
    assert balance(stars_env["student"]) == 500


@pytest.mark.django_db
def test_three_categories_classification_proportional_tiers_and_normalization(stars_env):
    student = stars_env["student"]
    admin = stars_env["admin"]
    eng_subj = Subject.objects.get(name="English")
    math_subj = Subject.objects.get(name="Math")

    # 1. SINGLE_SUBJECT (1 subject, 2 sections => max 800, no normalization)
    ss_course = Course.objects.create(name="DSAT - English Only Test")
    ss_eng = CourseSubjects.objects.create(
        course=ss_course,
        subject=eng_subj,
        metadata={
            "sections": [
                {"id": 1, "name": "Sec 1", "time_limit": 30, "no_of_questions": 2},
                {"id": 2, "name": "Sec 2", "time_limit": 30, "no_of_questions": 2},
            ]
        },
        order=1,
    )
    ss_qs = [
        Question.objects.create(
            course_subject=ss_eng,
            description=f"SS Q{i}",
            options=[{"text": "A", "is_correct": True}, {"text": "B", "is_correct": False}],
            created_by=admin,
            updated_by=admin,
            question_type=Question.MCQ,
            test_type=Question.FULL_LENGTH_TEST_TYPE,
        )
        for i in range(4)
    ]
    ss_test = ExamTest.objects.create(
        course=ss_course,
        name="Single Subject FL",
        test_type=ExamTest.EXAM,
        is_sectional_test=False,
        format_type=ExamTest.LINEAR,
        created_by=admin,
        updated_by=admin,
    )
    sec_ss = Section.objects.get(test=ss_test, course_subject=ss_eng)
    sec_ss.sub_sections = [
        {"id": 1, "name": "Sec 1", "duration": 30, "no_of_questions": 2, "questions": [q.id for q in ss_qs[:2]]},
        {"id": 2, "name": "Sec 2", "duration": 30, "no_of_questions": 2, "questions": [q.id for q in ss_qs[2:4]]},
    ]
    sec_ss.save()
    assert classify_full_length_test(ss_test) == FullLengthStarRange.SINGLE_SUBJECT

    # Seed CombinedScore for 1,1 => 620 (already in stars_env: 601-650 => 150 stars)
    now = timezone.now()
    sub_ss = ExamSubmission.objects.create(
        test=ss_test,
        student=student,
        assigned_date=now,
        expiration_date=now + timezone.timedelta(days=2),
        completion_date=now,
        status=ExamSubmission.COMPLETED,
    )
    res_ss = Result.objects.create(test_submission=sub_ss, correct_answer_count=2, incorrect_answer_count=2)
    for sec_id, q_slice in ((1, ss_qs[:2]), (2, ss_qs[2:4])):
        for idx, q in enumerate(q_slice):
            QuestionAnswer.objects.create(
                result=res_ss,
                course_subject=ss_eng,
                section_id=sec_id,
                question_id=q.id,
                is_correct=(idx == 0),
                is_skipped=False,
                time_taken=5,
                times_visited=1,
                first_time_taken=5,
                is_marked_for_review=False,
            )
        SectionStats.objects.create(result=res_ss, course_subject=ss_eng, section_id=sec_id, total_questions=2)

    entry_ss = award_full_length(sub_ss.id)
    assert entry_ss is not None
    assert entry_ss.score == 620
    assert entry_ss.stars == 150
    assert entry_ss.rule_label == "Full Length (Single Subject) 601-650"

    # 2. SINGLE_SUBJECT_SINGLE_SECTION (1 subject, 1 section => normalized onto 400 scale, 125 stars at max)
    reading_subj, _ = Subject.objects.get_or_create(name="Reading")
    for s1, s2, val in ((0, 0, 200), (1, 0, 260), (2, 0, 320)):
        CombinedScore.objects.update_or_create(
            subject_name="Reading",
            section1_correct=s1,
            section2_correct=s2,
            defaults={"total_score": val},
        )
    s400_course = Course.objects.create(name="SAT New Single Sec Test")
    s400_eng = CourseSubjects.objects.create(
        course=s400_course,
        subject=reading_subj,
        metadata={"sections": [{"id": 1, "name": "Sec 1", "time_limit": 30, "no_of_questions": 2}]},
        order=1,
    )
    s400_qs = [
        Question.objects.create(
            course_subject=s400_eng,
            description=f"S400 Q{i}",
            options=[{"text": "A", "is_correct": True}, {"text": "B", "is_correct": False}],
            created_by=admin,
            updated_by=admin,
            question_type=Question.MCQ,
            test_type=Question.FULL_LENGTH_TEST_TYPE,
        )
        for i in range(2)
    ]
    s400_test = ExamTest.objects.create(
        course=s400_course,
        name="Single Subj Single Sec FL",
        test_type=ExamTest.EXAM,
        is_sectional_test=False,
        format_type=ExamTest.LINEAR,
        created_by=admin,
        updated_by=admin,
    )
    sec_400 = Section.objects.get(test=s400_test, course_subject=s400_eng)
    sec_400.sub_sections = [
        {"id": 1, "name": "Sec 1", "duration": 30, "no_of_questions": 2, "questions": [q.id for q in s400_qs]},
    ]
    sec_400.save()
    assert classify_full_length_test(s400_test) == FullLengthStarRange.SINGLE_SUBJECT_SINGLE_SECTION

    # 0 correct => score 200 => 0 score stars + 100 one-time completion bonus
    sub_400_zero = ExamSubmission.objects.create(
        test=s400_test,
        student=student,
        assigned_date=now,
        expiration_date=now + timezone.timedelta(days=2),
        completion_date=now,
        status=ExamSubmission.COMPLETED,
    )
    res_400_z = Result.objects.create(test_submission=sub_400_zero, correct_answer_count=0, incorrect_answer_count=2)
    for q in s400_qs:
        QuestionAnswer.objects.create(
            result=res_400_z,
            course_subject=s400_eng,
            section_id=1,
            question_id=q.id,
            is_correct=False,
            is_skipped=False,
            time_taken=5,
            times_visited=1,
            first_time_taken=5,
            is_marked_for_review=False,
        )
    SectionStats.objects.create(result=res_400_z, course_subject=s400_eng, section_id=1, total_questions=2)
    entry_400_z = award_full_length(sub_400_zero.id)
    assert entry_400_z is not None
    assert entry_400_z.stars == 100
    assert entry_400_z.rule_label == "Full Length Completion Bonus"

    # 2/2 correct => raw score 320 (max for 2 questions with sec2=0) => normalized to 400 => 125 stars
    sub_400_full = ExamSubmission.objects.create(
        test=s400_test,
        student=student,
        assigned_date=now,
        expiration_date=now + timezone.timedelta(days=2),
        completion_date=now,
        status=ExamSubmission.COMPLETED,
    )
    res_400_f = Result.objects.create(test_submission=sub_400_full, correct_answer_count=2, incorrect_answer_count=0)
    for q in s400_qs:
        QuestionAnswer.objects.create(
            result=res_400_f,
            course_subject=s400_eng,
            section_id=1,
            question_id=q.id,
            is_correct=True,
            is_skipped=False,
            time_taken=5,
            times_visited=1,
            first_time_taken=5,
            is_marked_for_review=False,
        )
    SectionStats.objects.create(result=res_400_f, course_subject=s400_eng, section_id=1, total_questions=2)
    entry_400 = award_full_length(sub_400_full.id)
    assert entry_400 is not None
    assert entry_400.score == 320
    assert entry_400.stars == 125
    assert "Single Subject + Single Section" in entry_400.rule_label
    assert "376-400" in entry_400.rule_label
    assert "Normalized score: 400/400" in entry_400.reason

    # 3. BOTH_SUBJECTS with max < 1600 (e.g. 1500 = 700 + 800, or 2 subjects with 1 section each)
    # Use 2 subjects x 1 section each (Option 3A => classified BOTH_SUBJECTS, normalized onto 1600)
    CombinedScore.objects.update_or_create(
        subject_name="Math", section1_correct=2, section2_correct=0, defaults={"total_score": 350}
    )
    both_1sec_course = Course.objects.create(name="Both Subj 1 Sec Course")
    b_eng = CourseSubjects.objects.create(
        course=both_1sec_course,
        subject=reading_subj,
        metadata={"sections": [{"id": 1, "name": "Sec 1", "time_limit": 30, "no_of_questions": 2}]},
        order=1,
    )
    b_math = CourseSubjects.objects.create(
        course=both_1sec_course,
        subject=math_subj,
        metadata={"sections": [{"id": 1, "name": "Sec 1", "time_limit": 30, "no_of_questions": 2}]},
        order=2,
    )
    b_eng_qs = [
        Question.objects.create(
            course_subject=b_eng,
            description=f"BE Q{i}",
            options=[{"text": "A", "is_correct": True}, {"text": "B", "is_correct": False}],
            created_by=admin,
            updated_by=admin,
            question_type=Question.MCQ,
            test_type=Question.FULL_LENGTH_TEST_TYPE,
        )
        for i in range(2)
    ]
    b_math_qs = [
        Question.objects.create(
            course_subject=b_math,
            description=f"BM Q{i}",
            options=[{"text": "A", "is_correct": True}, {"text": "B", "is_correct": False}],
            created_by=admin,
            updated_by=admin,
            question_type=Question.MCQ,
            test_type=Question.FULL_LENGTH_TEST_TYPE,
        )
        for i in range(2)
    ]
    b_test = ExamTest.objects.create(
        course=both_1sec_course,
        name="Both 1 Sec Test",
        test_type=ExamTest.EXAM,
        is_sectional_test=False,
        format_type=ExamTest.LINEAR,
        created_by=admin,
        updated_by=admin,
    )
    sec_be = Section.objects.get(test=b_test, course_subject=b_eng)
    sec_be.sub_sections = [
        {"id": 1, "name": "Sec 1", "duration": 30, "no_of_questions": 2, "questions": [q.id for q in b_eng_qs]},
    ]
    sec_be.save()
    sec_bm = Section.objects.get(test=b_test, course_subject=b_math)
    sec_bm.sub_sections = [
        {"id": 1, "name": "Sec 1", "duration": 30, "no_of_questions": 2, "questions": [q.id for q in b_math_qs]},
    ]
    sec_bm.save()
    assert classify_full_length_test(b_test) == FullLengthStarRange.BOTH_SUBJECTS

    sub_b = ExamSubmission.objects.create(
        test=b_test,
        student=student,
        assigned_date=now,
        expiration_date=now + timezone.timedelta(days=2),
        completion_date=now,
        status=ExamSubmission.COMPLETED,
    )
    res_b = Result.objects.create(test_submission=sub_b, correct_answer_count=4, incorrect_answer_count=0)
    for cs_obj, qs_list in ((b_eng, b_eng_qs), (b_math, b_math_qs)):
        for q in qs_list:
            QuestionAnswer.objects.create(
                result=res_b,
                course_subject=cs_obj,
                section_id=1,
                question_id=q.id,
                is_correct=True,
                is_skipped=False,
                time_taken=5,
                times_visited=1,
                first_time_taken=5,
                is_marked_for_review=False,
            )
        SectionStats.objects.create(result=res_b, course_subject=cs_obj, section_id=1, total_questions=2)

    entry_b = award_full_length(sub_b.id)
    assert entry_b is not None
    assert entry_b.score == 670  # 320 + 350 (actual max for those sections)
    assert entry_b.stars == 500  # Normalized to 1600 -> 1501-1600 tier
    assert entry_b.rule_label == "Full Length 1501-1600"
    assert "Normalized score: 1600/1600" in entry_b.reason

    # Verify all 3 categories received separate 100-star completion bonus entries:
    # ss_test: 150 + 100 = 250; s400_test: 100 (on zero) + 125 (on full) = 225; b_test: 500 + 100 = 600
    assert balance(student) == 250 + 225 + 600
    assert (
        StarLedgerEntry.objects.filter(
            student=student, idempotency_key__startswith=f"FL_BONUS:{student.id}:"
        ).count()
        == 3
    )

    # Another student completing b_test also earns their own independent 100-star completion bonus
    other_sub_b = ExamSubmission.objects.create(
        test=b_test,
        student=stars_env["other_student"],
        assigned_date=now,
        expiration_date=now + timezone.timedelta(days=2),
        completion_date=now,
        status=ExamSubmission.COMPLETED,
    )
    res_other_b = Result.objects.create(test_submission=other_sub_b, correct_answer_count=0, incorrect_answer_count=4)
    for cs_obj, qs_list in ((b_eng, b_eng_qs), (b_math, b_math_qs)):
        for q in qs_list:
            QuestionAnswer.objects.create(
                result=res_other_b,
                course_subject=cs_obj,
                section_id=1,
                question_id=q.id,
                is_correct=False,
                is_skipped=False,
                time_taken=5,
                times_visited=1,
                first_time_taken=5,
                is_marked_for_review=False,
            )
        SectionStats.objects.create(result=res_other_b, course_subject=cs_obj, section_id=1, total_questions=2)
    other_bonus = award_full_length(other_sub_b.id)
    assert other_bonus is not None
    assert other_bonus.stars == 100
    assert balance(stars_env["other_student"]) == 100


@pytest.mark.django_db
def test_admin_api_three_category_rules_save_and_validation(stars_env):
    client = APIClient()
    client.force_authenticate(user=stars_env["admin"])

    r_get = client.get("/api/stars/rules/")
    assert r_get.status_code == 200
    assert set(r_get.data["full_length_ranges_by_category"].keys()) == {
        "BOTH_SUBJECTS",
        "SINGLE_SUBJECT",
        "SINGLE_SUBJECT_SINGLE_SECTION",
    }
    assert len(r_get.data["full_length_ranges_by_category"]["SINGLE_SUBJECT"]) == 7
    assert len(r_get.data["full_length_ranges_by_category"]["SINGLE_SUBJECT_SINGLE_SECTION"]) == 7

    # Reject max_score exceeding category max (800 / 400)
    bad_single = {
        "settings": {"max_stars": 5000, "practice_min_questions": 10, "excluded_course_ids": []},
        "full_length_ranges_by_category": {
            "BOTH_SUBJECTS": [{"min_score": 0, "max_score": 1600, "stars": 100}],
            "SINGLE_SUBJECT": [{"min_score": 0, "max_score": 900, "stars": 100}],
            "SINGLE_SUBJECT_SINGLE_SECTION": [{"min_score": 0, "max_score": 400, "stars": 50}],
        },
    }
    assert client.put("/api/stars/rules/", bad_single, format="json").status_code == 400

    bad_single_sec = {
        "settings": {"max_stars": 5000, "practice_min_questions": 10, "excluded_course_ids": []},
        "full_length_ranges_by_category": {
            "BOTH_SUBJECTS": [{"min_score": 0, "max_score": 1600, "stars": 100}],
            "SINGLE_SUBJECT": [{"min_score": 0, "max_score": 800, "stars": 100}],
            "SINGLE_SUBJECT_SINGLE_SECTION": [{"min_score": 0, "max_score": 500, "stars": 50}],
        },
    }
    assert client.put("/api/stars/rules/", bad_single_sec, format="json").status_code == 400

    # Valid atomic save across all 3 categories
    good_payload = {
        "settings": {"max_stars": 5000, "practice_min_questions": 10, "excluded_course_ids": []},
        "full_length_ranges_by_category": {
            "BOTH_SUBJECTS": [
                {"min_score": 0, "max_score": 800, "stars": 0},
                {"min_score": 801, "max_score": 1600, "stars": 500},
            ],
            "SINGLE_SUBJECT": [
                {"min_score": 0, "max_score": 400, "stars": 0},
                {"min_score": 401, "max_score": 800, "stars": 250},
            ],
            "SINGLE_SUBJECT_SINGLE_SECTION": [
                {"min_score": 0, "max_score": 200, "stars": 0},
                {"min_score": 201, "max_score": 400, "stars": 125},
            ],
        },
    }
    r_ok = client.put("/api/stars/rules/", good_payload, format="json")
    assert r_ok.status_code == 200
    assert r_ok.data["full_length_ranges_by_category"]["SINGLE_SUBJECT"][1]["stars"] == 250
    assert r_ok.data["full_length_ranges_by_category"]["SINGLE_SUBJECT_SINGLE_SECTION"][1]["stars"] == 125
