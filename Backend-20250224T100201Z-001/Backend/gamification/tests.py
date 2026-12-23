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
    StarRedemption,
    StarSettings,
)
from gamification.services import (
    adjust,
    award_full_length,
    award_practice,
    balance,
    classify_full_length_test,
    get_admin_weekly_history,
    get_student_weekly_history,
    get_top_scorer_board,
    request_redemption,
    review_redemption,
    stars_for_score,
    summary,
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
def test_uncapped_earning_above_threshold_and_manual_adjustment(stars_env):
    student = stars_env["student"]
    admin = stars_env["admin"]

    # Bring balance to 4900 via adjustment
    adjust(admin, student, 4900, "Seed balance for threshold test")
    assert balance(student) == 4900

    # Award 400-star tier + 100 completion bonus -> uncapped past 5000 threshold (Point 1 Option A)
    test = _create_fl_test(stars_env)
    sub = _create_completed_fl_submission(stars_env, test, eng_s1=1, eng_s2=1, math_s1=1, math_s2=1)  # 1360 -> 400 tier + 100 bonus
    entry = award_full_length(sub.id)
    assert entry.stars == 400
    assert entry.stars_before_cap == 400
    assert balance(student) == 5400

    # Above 5000 threshold, student still earns practice stars cleanly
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
    entry_pt = award_practice(pt.id)
    assert entry_pt.stars == 15
    assert balance(student) == 5415

    # Reduce balance via manual adjustment -> reflected immediately while negative adjustment floors at 0
    adjust(admin, student, -200, "Admin deduction")
    assert balance(student) == 5215

    s_data = summary(student)
    assert s_data["balance"] == 5215
    assert s_data["lifetime_earned_stars"] == 5215
    assert s_data["total_redeemed_stars"] == 0
    assert s_data["redeem_enabled"] is True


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


@pytest.mark.django_db
def test_gamification_matches_result_page_score_with_duplicate_dynamic_slot_and_breakdown(stars_env):
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=2, section2_correct=2, defaults={"total_score": 800}
    )
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=2, section2_correct=1, defaults={"total_score": 560}
    )
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=1, section2_correct=1, defaults={"total_score": 550}
    )
    CombinedScore.objects.update_or_create(
        subject_name="Math", section1_correct=1, section2_correct=1, defaults={"total_score": 740}
    )

    test = ExamTest.objects.create(
        course=stars_env["sat_course"],
        name="Dynamic Dup Slot Test",
        test_type=ExamTest.EXAM,
        is_sectional_test=False,
        format_type=ExamTest.DYNAMIC,
        created_by=stars_env["admin"],
        updated_by=stars_env["admin"],
    )
    eng_qids = [q.id for q in stars_env["eng_fl_qs"]]
    math_qids = [q.id for q in stars_env["math_fl_qs"]]
    for sec in Section.objects.filter(test=test):
        sec.sub_sections = [
            {"id": 1, "name": "Sec 1", "duration": 30, "no_of_questions": 2, "questions": []},
            {"id": 2, "name": "Sec 2", "duration": 30, "no_of_questions": 2, "questions": []},
        ]
        sec.save()

    now = timezone.now()
    # English Sec 1 contains a duplicated question_id [eng_qids[0], eng_qids[0]] -> UI counts 2 correct (560 + 740 = 1300)
    sub = ExamSubmission.objects.create(
        test=test,
        student=stars_env["student"],
        assigned_date=now,
        expiration_date=now + timezone.timedelta(days=2),
        completion_date=now,
        status=ExamSubmission.COMPLETED,
        selected_question_ids={
            f"{stars_env['sat_eng'].id}_1": [eng_qids[0], eng_qids[0]],
            f"{stars_env['sat_eng'].id}_2": eng_qids[2:4],
            f"{stars_env['sat_math'].id}_1": math_qids[:2],
            f"{stars_env['sat_math'].id}_2": math_qids[2:4],
        },
    )
    result = Result.objects.create(test_submission=sub, correct_answer_count=0, incorrect_answer_count=0)

    # Answer eng_qids[0] correctly (counted twice by ResultViewSet.get_details), eng_qids[2] correctly, eng_qids[3] wrong
    QuestionAnswer.objects.create(
        result=result, course_subject=stars_env["sat_eng"], section_id=1, question_id=eng_qids[0],
        is_correct=True, is_skipped=False, time_taken=5, times_visited=1, first_time_taken=5, is_marked_for_review=False, order=0
    )
    QuestionAnswer.objects.create(
        result=result, course_subject=stars_env["sat_eng"], section_id=2, question_id=eng_qids[2],
        is_correct=True, is_skipped=False, time_taken=5, times_visited=1, first_time_taken=5, is_marked_for_review=False, order=0
    )
    QuestionAnswer.objects.create(
        result=result, course_subject=stars_env["sat_eng"], section_id=2, question_id=eng_qids[3],
        is_correct=False, is_skipped=False, time_taken=5, times_visited=1, first_time_taken=5, is_marked_for_review=False, order=1
    )
    for sec_id, qs_pair in [(1, math_qids[:2]), (2, math_qids[2:4])]:
        QuestionAnswer.objects.create(
            result=result, course_subject=stars_env["sat_math"], section_id=sec_id, question_id=qs_pair[0],
            is_correct=True, is_skipped=False, time_taken=5, times_visited=1, first_time_taken=5, is_marked_for_review=False, order=0
        )
        QuestionAnswer.objects.create(
            result=result, course_subject=stars_env["sat_math"], section_id=sec_id, question_id=qs_pair[1],
            is_correct=False, is_skipped=False, time_taken=5, times_visited=1, first_time_taken=5, is_marked_for_review=False, order=1
        )
    for cs in (stars_env["sat_eng"], stars_env["sat_math"]):
        for sid in (1, 2):
            SectionStats.objects.create(result=result, course_subject=cs, section_id=sid, total_questions=2)

    client = APIClient()
    client.force_authenticate(user=stars_env["student"])
    r_details = client.get(f"/api/result/details/?test_submission_id={sub.id}")
    assert r_details.status_code == 200
    assert r_details.json()["total_score"] == 1300

    award_full_length(sub.id)
    assert balance(stars_env["student"]) == 400
    sub_entries = list(StarLedgerEntry.objects.filter(test_submission=sub).order_by("id"))
    assert len(sub_entries) == 2
    assert all(e.score == 1300 for e in sub_entries)

    r_banner = client.get(f"/api/stars/award-status/?test_submission_id={sub.id}")
    assert r_banner.status_code == 200
    assert r_banner.data["awarded"] is True
    assert r_banner.data["stars_earned"] == 400
    assert r_banner.data["breakdown"] == [
        {
            "component": "SCORE",
            "label": "Full Length Test (1201\u20131300 score range)",
            "stars": 300,
            "stars_before_cap": 300,
            "score": 1300,
        },
        {
            "component": "COMPLETION_BONUS",
            "label": "Full Length Test Completion Bonus",
            "stars": 100,
            "stars_before_cap": 100,
            "score": 1300,
        },
    ]


@pytest.mark.django_db
def test_stale_score_reconciliation_syncs_to_final_result_score(stars_env):
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=2, section2_correct=2, defaults={"total_score": 800}
    )
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=1, section2_correct=0, defaults={"total_score": 460}
    )
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=1, section2_correct=1, defaults={"total_score": 560}
    )
    CombinedScore.objects.update_or_create(
        subject_name="Math", section1_correct=1, section2_correct=1, defaults={"total_score": 740}
    )

    test = _create_fl_test(stars_env, name="Race Sync Test")
    # Initially Eng Sec 2 is wrong -> 460 + 740 = 1200 (200 score stars + 100 bonus = 300)
    sub = _create_completed_fl_submission(stars_env, test, eng_s1=1, eng_s2=0, math_s1=1, math_s2=1)
    award_full_length(sub.id)
    assert balance(stars_env["student"]) == 300
    assert StarLedgerEntry.objects.filter(test_submission=sub).first().score == 1200

    # Late take-test commits Eng Sec 2 answer -> final score becomes 560 + 740 = 1300 (tier 1201-1300 => 300 stars)
    # Also verify reconciliation succeeds even if a trailing take-test resets status to IN_PROGRESS.
    qa_late = QuestionAnswer.objects.filter(
        result=sub.result, course_subject=stars_env["sat_eng"], section_id=2, is_correct=False
    ).first()
    qa_late.is_correct = True
    qa_late.is_skipped = False
    qa_late.save()
    sub.status = ExamSubmission.IN_PROGRESS
    sub.save(update_fields=["status"])

    client = APIClient()
    client.force_authenticate(user=stars_env["student"])
    r_banner = client.get(f"/api/stars/award-status/?test_submission_id={sub.id}")
    assert r_banner.status_code == 200
    assert r_banner.data["stars_earned"] == 400
    assert balance(stars_env["student"]) == 400
    assert all(e.score == 1300 for e in StarLedgerEntry.objects.filter(test_submission=sub))
    assert [b["component"] for b in r_banner.data["breakdown"]] == ["SCORE", "COMPLETION_BONUS"]
    assert r_banner.data["breakdown"][0]["stars"] == 300
    assert r_banner.data["breakdown"][0]["label"] == "Full Length Test (1201\u20131300 score range)"
    assert r_banner.data["breakdown"][1]["stars"] == 100

    # Calling award_full_length again is idempotent
    assert award_full_length(sub.id) is None
    assert balance(stars_env["student"]) == 400


@pytest.mark.django_db
def test_stale_score_same_tier_1290_to_1300_updates_recorded_score_idempotently(stars_env):
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=2, section2_correct=2, defaults={"total_score": 800}
    )
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=1, section2_correct=0, defaults={"total_score": 550}
    )
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=1, section2_correct=1, defaults={"total_score": 560}
    )
    CombinedScore.objects.update_or_create(
        subject_name="Math", section1_correct=1, section2_correct=1, defaults={"total_score": 740}
    )

    test = _create_fl_test(stars_env, name="Same Tier Sync Test")
    sub = _create_completed_fl_submission(stars_env, test, eng_s1=1, eng_s2=0, math_s1=1, math_s2=1)
    award_full_length(sub.id)
    assert balance(stars_env["student"]) == 400
    assert all(e.score == 1290 for e in StarLedgerEntry.objects.filter(test_submission=sub))

    # Final answer saves -> 1300 (same 1201-1300 tier)
    qa_late = QuestionAnswer.objects.filter(
        result=sub.result, course_subject=stars_env["sat_eng"], section_id=2, is_correct=False
    ).first()
    qa_late.is_correct = True
    qa_late.is_skipped = False
    qa_late.save()

    award_full_length(sub.id)
    assert balance(stars_env["student"]) == 400
    entries = list(StarLedgerEntry.objects.filter(test_submission=sub))
    assert len(entries) == 2
    assert all(e.score == 1300 for e in entries)


@pytest.mark.django_db
@override_settings(
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
    CELERY_TASK_ALWAYS_EAGER=True,
)
def test_question_answer_change_syncs_full_length_and_practice_stars(
    stars_env, django_capture_on_commit_callbacks
):
    from gamification.services import award_practice

    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=2, section2_correct=2, defaults={"total_score": 800}
    )
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=1, section2_correct=0, defaults={"total_score": 460}
    )
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=1, section2_correct=1, defaults={"total_score": 560}
    )
    CombinedScore.objects.update_or_create(
        subject_name="Math", section1_correct=1, section2_correct=1, defaults={"total_score": 740}
    )

    test = _create_fl_test(stars_env, name="Reeval FL Test")
    # Eng Sec 1 q0=[0] right, q1=[1] wrong; Eng Sec 2 q2=[0] right, q3=[1] wrong -> 460 + 740 = 1200 (200 + 100 = 300 stars)
    sub = _create_completed_fl_submission(stars_env, test, eng_s1=1, eng_s2=0, math_s1=1, math_s2=1)
    for qa in QuestionAnswer.objects.filter(result=sub.result):
        qa.selected_options = [0] if qa.is_correct else [1]
        qa.save(update_fields=["selected_options"])

    award_full_length(sub.id)
    assert balance(stars_env["student"]) == 300
    assert all(e.score == 1200 for e in StarLedgerEntry.objects.filter(test_submission=sub))

    # Also create an eligible Practice Test (UNANSWERED: 10 Qs, 7 right -> 5 + 7 = 12 stars) with unique descriptions
    pt_qs = [
        Question.objects.create(
            course_subject=stars_env["sat_eng"],
            description=f"Unique PT Reeval Q {idx}",
            options=[{"text": "A", "is_correct": True}, {"text": "B", "is_correct": False}],
            created_by=stars_env["admin"],
            updated_by=stars_env["admin"],
            test_type=Question.SELF_PRACTICE_TEST_TYPE,
        )
        for idx in range(10)
    ]
    pt = PracticeTest.objects.create(
        student=stars_env["student"],
        course_subject=stars_env["sat_eng"],
        question_mode="UNANSWERED",
    )
    pt_res = PracticeTestResult.objects.create(
        practice_test=pt, correct_answer_count=7, incorrect_answer_count=3, status="COMPLETED"
    )
    for idx, q in enumerate(pt_qs[:10]):
        is_right = idx < 7
        PracticeQuestionAnswer.objects.create(
            practice_test_result=pt_res,
            question=q,
            order=idx,
            is_correct=is_right,
            is_skipped=False,
            selected_options=[0] if is_right else [1],
            time_taken=5,
            times_visited=1,
            first_time_taken=5,
            is_marked_for_review=False,
        )
    award_practice(pt.id)
    assert balance(stars_env["student"]) == 312  # 300 FL + 12 Practice

    # Also create an ineligible Test.PRACTICE submission -> must remain 0 stars even after re-eval
    prac_exam = _create_fl_test(stars_env, test_type=ExamTest.PRACTICE, name="Admin Practice Type")
    sub_prac = _create_completed_fl_submission(stars_env, prac_exam, eng_s1=1, eng_s2=0, math_s1=1, math_s2=1)
    for qa in QuestionAnswer.objects.filter(result=sub_prac.result):
        qa.selected_options = [0] if qa.is_correct else [1]
        qa.save(update_fields=["selected_options"])

    admin_client = APIClient()
    admin_client.force_authenticate(user=stars_env["admin"])
    student_client = APIClient()
    student_client.force_authenticate(user=stars_env["student"])

    target_fl_q = stars_env["eng_fl_qs"][3]  # Eng Sec 2 wrong Q (selected_options=[1])
    target_pt_q = pt_qs[8]  # Practice wrong Q (selected_options=[1])

    with patch("course_manager.views.send_question_update_email.delay"):
        # 1) Admin changes FL question answer key from option 0 -> option 1 (score increases 1200 -> 1300)
        with django_capture_on_commit_callbacks(execute=True):
            r_up = admin_client.put(
                f"/api/question/{target_fl_q.id}/",
                {
                    "question_type": target_fl_q.question_type,
                    "question_subtype": target_fl_q.question_subtype,
                    "options": [{"text": "A", "is_correct": False}, {"text": "B", "is_correct": True}],
                    "course_updates": [{"course_subject_id": stars_env["sat_eng"].id, "is_active": True}],
                },
                format="json",
            )
        assert r_up.status_code == 200
        assert balance(stars_env["student"]) == 412  # +100 score upgrade (300 -> 400 FL, +12 PT), bonus preserved once
        assert StarLedgerEntry.objects.filter(idempotency_key__startswith="FL_BONUS:").count() == 1
        assert all(e.score == 1300 for e in StarLedgerEntry.objects.filter(test_submission=sub))
        assert StarLedgerEntry.objects.filter(test_submission=sub_prac).count() == 0

        # 2) Admin reverts FL question answer key back to option 0 (score decreases 1300 -> 1200)
        with django_capture_on_commit_callbacks(execute=True):
            r_down = admin_client.put(
                f"/api/question/{target_fl_q.id}/",
                {
                    "question_type": target_fl_q.question_type,
                    "question_subtype": target_fl_q.question_subtype,
                    "options": [{"text": "A", "is_correct": True}, {"text": "B", "is_correct": False}],
                    "course_updates": [{"course_subject_id": stars_env["sat_eng"].id, "is_active": True}],
                },
                format="json",
            )
        assert r_down.status_code == 200
        assert balance(stars_env["student"]) == 312  # -100 deduction, +100 bonus preserved
        assert all(e.score == 1200 for e in StarLedgerEntry.objects.filter(test_submission=sub))

        # 3) Admin flips FL question again 1200 -> 1300 (must work cleanly without colliding on key)
        with django_capture_on_commit_callbacks(execute=True):
            r_up2 = admin_client.put(
                f"/api/question/{target_fl_q.id}/",
                {
                    "question_type": target_fl_q.question_type,
                    "question_subtype": target_fl_q.question_subtype,
                    "options": [{"text": "A", "is_correct": False}, {"text": "B", "is_correct": True}],
                    "course_updates": [{"course_subject_id": stars_env["sat_eng"].id, "is_active": True}],
                },
                format="json",
            )
        assert r_up2.status_code == 200
        assert balance(stars_env["student"]) == 412
        assert all(e.score == 1300 for e in StarLedgerEntry.objects.filter(test_submission=sub))

        # 4) Admin updates Practice question answer key (7 -> 8 correct => +1 star, then 8 -> 7 => -1 star)
        with django_capture_on_commit_callbacks(execute=True):
            r_pt_up = admin_client.put(
                f"/api/question/{target_pt_q.id}/",
                {
                    "question_type": target_pt_q.question_type,
                    "question_subtype": target_pt_q.question_subtype,
                    "options": [{"text": "A", "is_correct": False}, {"text": "B", "is_correct": True}],
                    "course_updates": [{"course_subject_id": stars_env["sat_eng"].id, "is_active": True}],
                },
                format="json",
            )
        assert r_pt_up.status_code == 200
        assert balance(stars_env["student"]) == 413
        assert all(e.correct_count == 8 for e in StarLedgerEntry.objects.filter(practice_test=pt))

        with django_capture_on_commit_callbacks(execute=True):
            r_pt_down = admin_client.put(
                f"/api/question/{target_pt_q.id}/",
                {
                    "question_type": target_pt_q.question_type,
                    "question_subtype": target_pt_q.question_subtype,
                    "options": [{"text": "A", "is_correct": True}, {"text": "B", "is_correct": False}],
                    "course_updates": [{"course_subject_id": stars_env["sat_eng"].id, "is_active": True}],
                },
                format="json",
            )
        assert r_pt_down.status_code == 200
        assert balance(stars_env["student"]) == 412
        assert all(e.correct_count == 7 for e in StarLedgerEntry.objects.filter(practice_test=pt))

        r_pt_banner = student_client.get(f"/api/stars/award-status/?practice_test_id={pt.id}")
        assert r_pt_banner.status_code == 200
        assert r_pt_banner.data["stars_earned"] == 12


@pytest.mark.django_db
def test_score_decrease_after_capped_award_never_adds_stars(stars_env):
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=2, section2_correct=2, defaults={"total_score": 800}
    )
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=1, section2_correct=0, defaults={"total_score": 550}
    )
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=1, section2_correct=1, defaults={"total_score": 600}
    )
    CombinedScore.objects.update_or_create(
        subject_name="Math", section1_correct=1, section2_correct=1, defaults={"total_score": 740}
    )

    from gamification.services import adjust

    # Put student near threshold: 4900 stars
    adjust(stars_env["admin"], stars_env["student"], 4900, "Near threshold setup")

    test = _create_fl_test(stars_env, name="Score Decrease Guard Test")
    # 600 + 740 = 1340 (400 tier, uncapped -> 5300; mid-exited so FL_BONUS never applies)
    sub = _create_completed_fl_submission(
        stars_env, test, eng_s1=1, eng_s2=1, math_s1=1, math_s2=1, exited=True
    )
    award_full_length(sub.id)
    assert balance(stars_env["student"]) == 5300

    # Score drops 1340 -> 1290 (400 tier -> 300 tier) -> must deduct -100, never add stars
    qa_drop = QuestionAnswer.objects.filter(
        result=sub.result, course_subject=stars_env["sat_eng"], section_id=2, is_correct=True
    ).first()
    qa_drop.is_correct = False
    qa_drop.save(update_fields=["is_correct"])

    # Simulate partial redemption before sync
    StarLedgerEntry.objects.create(
        student=stars_env["student"],
        entry_type=StarLedgerEntry.REDEEM,
        source_type=StarLedgerEntry.MANUAL,
        stars=-200,
        rule_label="Test Redeem",
        idempotency_key="TEST_REDEEM_CAP_GUARD",
    )
    assert balance(stars_env["student"]) == 5100

    award_full_length(sub.id)
    assert balance(stars_env["student"]) == 5000
    assert all(e.score == 1290 for e in StarLedgerEntry.objects.filter(test_submission=sub))


@pytest.mark.django_db
def test_top_scorer_board_weekly_monthly_reset_and_previous_winner(stars_env):
    from datetime import datetime
    from zoneinfo import ZoneInfo

    tz = ZoneInfo("Asia/Kolkata")
    role_student = stars_env["student"].role
    s1 = stars_env["student"]
    s2 = stars_env["other_student"]
    s3 = User.objects.create_user(
        email="top_s3@example.com", phone_number="+919000000201", name="Student Three", role=role_student
    )
    s4 = User.objects.create_user(
        email="top_s4@example.com", phone_number="+919000000202", name="Student Four", role=role_student
    )

    ref_wed = datetime(2026, 12, 16, 14, 0, 0, tzinfo=tz)  # Wednesday Dec 16, 2026 IST (Week: Dec 16-22)
    last_wk = datetime(2026, 12, 10, 12, 0, 0, tzinfo=tz)  # Thursday Dec 10, 2026 IST (Last Week: Dec 9-15)
    last_month = datetime(2026, 11, 20, 12, 0, 0, tzinfo=tz)  # Nov 2026

    # Last week winner: s4 with 600 stars
    e_lw = StarLedgerEntry.objects.create(
        student=s4,
        entry_type=StarLedgerEntry.EARN,
        source_type=StarLedgerEntry.FULL_LENGTH,
        stars=600,
        rule_label="Last Week Test",
        idempotency_key="BOARD_LW_S4",
    )
    StarLedgerEntry.objects.filter(pk=e_lw.pk).update(created_at=last_wk)

    # Last month winner (Nov): s2 with 700 stars
    e_lm = StarLedgerEntry.objects.create(
        student=s2,
        entry_type=StarLedgerEntry.EARN,
        source_type=StarLedgerEntry.FULL_LENGTH,
        stars=700,
        rule_label="Last Month Test",
        idempotency_key="BOARD_LM_S2",
    )
    StarLedgerEntry.objects.filter(pk=e_lm.pk).update(created_at=last_month)

    # Current week (Dec 14-20): s2=450, s1=300, s3=200, s4=100
    for stu, pts, key in [
        (s2, 450, "BOARD_CW_S2"),
        (s1, 300, "BOARD_CW_S1"),
        (s3, 200, "BOARD_CW_S3"),
        (s4, 100, "BOARD_CW_S4"),
    ]:
        e = StarLedgerEntry.objects.create(
            student=stu,
            entry_type=StarLedgerEntry.EARN,
            source_type=StarLedgerEntry.FULL_LENGTH,
            stars=pts,
            rule_label="Curr Week Test",
            idempotency_key=key,
        )
        StarLedgerEntry.objects.filter(pk=e.pk).update(created_at=ref_wed)

    # Earlier in Dec (same month Dec 2, outside current week): s1 +500
    dec_early = datetime(2026, 12, 2, 10, 0, 0, tzinfo=tz)
    e_dec = StarLedgerEntry.objects.create(
        student=s1,
        entry_type=StarLedgerEntry.EARN,
        source_type=StarLedgerEntry.FULL_LENGTH,
        stars=500,
        rule_label="Dec Early Test",
        idempotency_key="BOARD_DEC_S1",
    )
    StarLedgerEntry.objects.filter(pk=e_dec.pk).update(created_at=dec_early)

    # Weekly board for s4 (#4) uses Wednesday-Tuesday bounds
    w_board = get_top_scorer_board(s4, period="weekly", reference_dt=ref_wed)
    assert "Dec 16" in w_board["period_label"] and "Dec 22" in w_board["period_label"]
    assert "Wednesday" in w_board["reset_hint"]
    assert [row["student_id"] for row in w_board["top_3"]] == [s2.id, s1.id, s3.id]
    assert [row["stars"] for row in w_board["top_3"]] == [450, 300, 200]
    assert w_board["previous_winner"]["display_name"] == "Student Four"
    assert w_board["previous_winner"]["stars"] == 600
    assert w_board["my_standing"]["rank"] == 4
    assert w_board["my_standing"]["stars"] == 100
    assert w_board["my_standing"]["in_top_3"] is False
    assert w_board["my_standing"]["stars_to_top_3"] == 101

    # Tuesday Dec 22, 2026 23:30 IST is STILL in the Dec 16 - Dec 22 week (no premature Monday reset!)
    tue_night = datetime(2026, 12, 22, 23, 30, 0, tzinfo=tz)
    tue_board = get_top_scorer_board(s1, period="weekly", reference_dt=tue_night)
    assert [row["student_id"] for row in tue_board["top_3"]] == [s2.id, s1.id, s3.id]

    # Monthly board: Dec totals -> s1=800, s2=450, s4=700 (600+100), s3=200 => Top 3: s1, s4, s2
    m_board = get_top_scorer_board(s1, period="monthly", reference_dt=ref_wed)
    assert [row["student_id"] for row in m_board["top_3"]] == [s1.id, s4.id, s2.id]
    assert [row["stars"] for row in m_board["top_3"]] == [800, 700, 450]
    assert m_board["top_3"][0]["is_self"] is True
    assert m_board["previous_winner"]["display_name"] == "Other Student"
    assert m_board["previous_winner"]["stars"] == 700

    # Automatic weekly reset on next Wednesday (Dec 23, 2026 IST): current Top 3 is empty!
    next_wed = datetime(2026, 12, 23, 9, 0, 0, tzinfo=tz)
    reset_board = get_top_scorer_board(s1, period="weekly", reference_dt=next_wed)
    assert reset_board["top_3"] == []
    assert reset_board["my_standing"]["rank"] is None
    assert reset_board["my_standing"]["stars"] == 0
    assert reset_board["my_standing"]["streak_weeks"] >= 1  # streak still active mid-week!
    assert reset_board["previous_winner"]["stars"] == 450


@pytest.mark.django_db
def test_top_scorer_board_tie_breaking_inactive_and_redeem_exclusion(stars_env):
    from datetime import datetime
    from zoneinfo import ZoneInfo

    tz = ZoneInfo("Asia/Kolkata")
    ref_dt = datetime(2026, 12, 16, 15, 0, 0, tzinfo=tz)
    earlier = datetime(2026, 12, 16, 10, 0, 0, tzinfo=tz)
    later = datetime(2026, 12, 16, 14, 0, 0, tzinfo=tz)

    s1 = stars_env["student"]
    s2 = stars_env["other_student"]
    inactive_stu = User.objects.create_user(
        email="inactive_board@example.com",
        phone_number="+919000000205",
        name="Inactive High Scorer",
        role=s1.role,
        is_active=False,
    )

    # Inactive student has 900 -> must NOT appear
    e_inact = StarLedgerEntry.objects.create(
        student=inactive_stu,
        entry_type=StarLedgerEntry.EARN,
        source_type=StarLedgerEntry.FULL_LENGTH,
        stars=900,
        rule_label="Test",
        idempotency_key="TIE_INACT",
    )
    StarLedgerEntry.objects.filter(pk=e_inact.pk).update(created_at=earlier)

    # Tie: s2 earned 300 earlier, s1 earned 300 later (same tests_count) -> s2 ranks #1!
    e_s2 = StarLedgerEntry.objects.create(
        student=s2,
        entry_type=StarLedgerEntry.EARN,
        source_type=StarLedgerEntry.PRACTICE,
        stars=300,
        rule_label="Practice Tie",
        idempotency_key="TIE_S2",
    )
    StarLedgerEntry.objects.filter(pk=e_s2.pk).update(created_at=earlier)

    e_s1 = StarLedgerEntry.objects.create(
        student=s1,
        entry_type=StarLedgerEntry.EARN,
        source_type=StarLedgerEntry.PRACTICE,
        stars=300,
        rule_label="Practice Tie",
        idempotency_key="TIE_S1",
    )
    StarLedgerEntry.objects.filter(pk=e_s1.pk).update(created_at=later)

    # REDEEM and MANUAL adjustments must NOT alter s2's weekly competition score
    adjust(stars_env["admin"], s1, 500, "Manual bonus excluded from board")
    e_redeem = StarLedgerEntry.objects.create(
        student=s2,
        entry_type=StarLedgerEntry.REDEEM,
        source_type=StarLedgerEntry.MANUAL,
        stars=-250,
        rule_label="Redeem",
        idempotency_key="TIE_REDEEM_S2",
    )
    StarLedgerEntry.objects.filter(pk=e_redeem.pk).update(created_at=later)

    board = get_top_scorer_board(s1, period="weekly", reference_dt=ref_dt)
    assert [r["student_id"] for r in board["top_3"]] == [s2.id, s1.id]
    assert [r["stars"] for r in board["top_3"]] == [300, 300]


@pytest.mark.django_db
def test_top_scorer_board_late_answer_key_sync_original_period_attribution(stars_env):
    from datetime import datetime
    from zoneinfo import ZoneInfo

    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=2, section2_correct=2, defaults={"total_score": 800}
    )
    CombinedScore.objects.update_or_create(
        subject_name="Math", section1_correct=2, section2_correct=2, defaults={"total_score": 800}
    )
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=1, section2_correct=1, defaults={"total_score": 600}
    )
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=1, section2_correct=0, defaults={"total_score": 550}
    )
    CombinedScore.objects.update_or_create(
        subject_name="Math", section1_correct=1, section2_correct=1, defaults={"total_score": 740}
    )

    tz = ZoneInfo("Asia/Kolkata")
    last_month_dt = datetime(2026, 11, 18, 12, 0, 0, tzinfo=tz)
    curr_week_dt = datetime(2026, 12, 16, 12, 0, 0, tzinfo=tz)

    test = _create_fl_test(stars_env, name="Late Key Edit Board Test")
    sub = _create_completed_fl_submission(
        stars_env, test, eng_s1=1, eng_s2=1, math_s1=1, math_s2=1, exited=True
    )  # 1340 -> 400 tier
    orig_entry = award_full_length(sub.id)
    StarLedgerEntry.objects.filter(pk=orig_entry.pk).update(created_at=last_month_dt)

    # Admin corrects answer key in Dec (now score drops 1340 -> 1290 -> -100 delta)
    qa_drop = QuestionAnswer.objects.filter(
        result=sub.result, course_subject=stars_env["sat_eng"], section_id=2, is_correct=True
    ).first()
    qa_drop.is_correct = False
    qa_drop.save(update_fields=["is_correct"])
    sync_entry = award_full_length(sub.id)
    assert sync_entry.stars == -100
    assert sync_entry.period_anchor_at is not None

    # Current week (Dec 14-20) must NOT show any negative distortion
    dec_board = get_top_scorer_board(stars_env["student"], period="weekly", reference_dt=curr_week_dt)
    assert dec_board["top_3"] == []
    assert dec_board["my_standing"]["stars"] == 0

    # November month reflects the corrected 300 stars (400 - 100)
    nov_board = get_top_scorer_board(stars_env["student"], period="monthly", reference_dt=last_month_dt)
    assert len(nov_board["top_3"]) == 1
    assert nov_board["top_3"][0]["stars"] == 300


@pytest.mark.django_db
def test_top_scorer_board_permissions_privacy_and_parent_standing(stars_env):
    student = stars_env["student"]
    other_student = stars_env["other_student"]
    StarLedgerEntry.objects.create(
        student=student,
        entry_type=StarLedgerEntry.EARN,
        source_type=StarLedgerEntry.FULL_LENGTH,
        stars=400,
        rule_label="Board API Test",
        idempotency_key="BOARD_API_S1",
    )

    client = APIClient()

    # All 4 allowed roles succeed & no email/phone leaked
    for user in (student, stars_env["parent"], stars_env["faculty"], stars_env["admin"]):
        client.force_authenticate(user=user)
        resp = client.get("/api/stars/top-scorers/?period=weekly")
        assert resp.status_code == 200
        assert len(resp.data["top_3"]) == 1
        top_row = resp.data["top_3"][0]
        assert top_row["display_name"] == "Sean Doe"
        assert "email" not in top_row
        assert "phone" not in top_row

    # Parent sees linked child's standing
    client.force_authenticate(user=stars_env["parent"])
    r_parent = client.get("/api/stars/top-scorers/?period=weekly")
    assert len(r_parent.data["children_standing"]) == 1
    assert r_parent.data["children_standing"][0]["student_id"] == student.id
    assert r_parent.data["children_standing"][0]["rank"] == 1

    # Mentor & Content Developer remain denied
    for denied in (stars_env["mentor"], stars_env["cd"]):
        client.force_authenticate(user=denied)
        assert client.get("/api/stars/top-scorers/?period=weekly").status_code == 403

    # /api/stars/me/ still contains no rank key
    client.force_authenticate(user=student)
    assert "rank" not in str(client.get("/api/stars/me/").data).lower()


@pytest.mark.django_db
def test_instant_student_redemption_and_disabled_manual_adjust(stars_env):
    student = stars_env["student"]
    admin = stars_env["admin"]
    faculty = stars_env["faculty"]
    parent = stars_env["parent"]

    # Seed 5400 stars cleanly via test helper (balance grows past 5000)
    adjust(admin, student, 5400, "Earned past threshold")
    client = APIClient()

    # Admin API manual star adjustment is strictly disabled (403)
    client.force_authenticate(user=admin)
    r_adj = client.post(
        f"/api/stars/students/{student.id}/adjust/",
        {"stars": 100, "reason": "Manual"},
        format="json",
    )
    assert r_adj.status_code == 403
    assert balance(student) == 5400

    # Student clicks Redeem -> instantly deducts 5000 without admin approval
    client.force_authenticate(user=student)
    r_req = client.post(
        "/api/stars/redemptions/",
        {"reward_note": "Amazon Gift Card"},
        format="json",
    )
    assert r_req.status_code == 201
    assert r_req.data["redemption"]["status"] == StarRedemption.APPROVED

    s_done = r_req.data["summary"]
    assert s_done["balance"] == 400
    assert s_done["lifetime_earned_stars"] == 5400
    assert s_done["total_redeemed_stars"] == 5000
    assert s_done["redemptions_count"] == 1
    assert s_done["pending_redeem_stars"] == 0
    assert s_done["available_to_redeem"] == 400
    assert s_done["redeem_enabled"] is False
    assert s_done["totals_by_source"]["MANUAL"] == 5400

    # Second redemption at 400 balance fails cleanly
    r_req2 = client.post("/api/stars/redemptions/", {"reward_note": "Second try"}, format="json")
    assert r_req2.status_code == 400

    # Parent can view linked child's redemptions, not unrelated student
    client.force_authenticate(user=parent)
    r_parent = client.get(f"/api/stars/children/{student.id}/redemptions/")
    assert r_parent.status_code == 200
    assert len(r_parent.data["results"]) == 1
    assert client.get(f"/api/stars/children/{stars_env['other_student'].id}/redemptions/").status_code == 403

    # Faculty cannot redeem on behalf of student
    client.force_authenticate(user=faculty)
    assert client.post("/api/stars/redemptions/", {}, format="json").status_code == 403


@pytest.mark.django_db
def test_admin_weekly_history_wednesday_tuesday_and_6_month_accuracy(stars_env):
    from datetime import datetime
    from zoneinfo import ZoneInfo

    tz = ZoneInfo("Asia/Kolkata")
    ref_sat = datetime(2026, 12, 19, 12, 0, 0, tzinfo=tz)  # Active week: Wed Dec 16 - Tue Dec 22

    s1 = stars_env["student"]
    s2 = stars_env["other_student"]
    s3 = User.objects.create_user(
        email="hist_s3@example.com", phone_number="+919000000301", name="History Three", role=s1.role
    )
    s4 = User.objects.create_user(
        email="hist_s4@example.com", phone_number="+919000000302", name="History Four", role=s1.role
    )

    def _seed_entry(stu, pts, dt_val, key):
        e = StarLedgerEntry.objects.create(
            student=stu,
            entry_type=StarLedgerEntry.EARN,
            source_type=StarLedgerEntry.FULL_LENGTH,
            stars=pts,
            rule_label="History Seed",
            idempotency_key=key,
        )
        StarLedgerEntry.objects.filter(pk=e.pk).update(created_at=dt_val)
        return e

    # Completed week in Dec: Dec 9 - Dec 15 (Wed..Tue) -> Top 3 should be s1(500), s2(400), s3(300); s4(100) excluded
    _seed_entry(s1, 500, datetime(2026, 12, 9, 10, 0, tzinfo=tz), "HIST_DEC9_S1")
    _seed_entry(s2, 400, datetime(2026, 12, 12, 10, 0, tzinfo=tz), "HIST_DEC9_S2")
    _seed_entry(s3, 300, datetime(2026, 12, 15, 22, 0, tzinfo=tz), "HIST_DEC9_S3")
    _seed_entry(s4, 100, datetime(2026, 12, 15, 23, 0, tzinfo=tz), "HIST_DEC9_S4")

    # Cross-month week: Wed Nov 25 - Tue Dec 1 -> must appear ONCE under November 2026 only!
    _seed_entry(s2, 450, datetime(2026, 11, 25, 11, 0, tzinfo=tz), "HIST_NOV25_S2")
    _seed_entry(s1, 250, datetime(2026, 12, 1, 20, 0, tzinfo=tz), "HIST_NOV25_S1")

    # July 2026 (within 6-month window Jul..Dec)
    _seed_entry(s3, 350, datetime(2026, 7, 15, 12, 0, tzinfo=tz), "HIST_JUL_S3")

    # June 2026 (7th month back -> outside 6-month window)
    _seed_entry(s1, 900, datetime(2026, 6, 17, 12, 0, tzinfo=tz), "HIST_JUN_S1")

    # Active current week (Dec 19 inside Dec 16 - Dec 22) -> must NOT alter closed weeks
    _seed_entry(s4, 999, ref_sat, "HIST_CURR_S4")

    history = get_admin_weekly_history(months=6, reference_dt=ref_sat)
    months = history["months"]
    assert [m["month_key"] for m in months] == [
        "2026-12",
        "2026-11",
        "2026-10",
        "2026-09",
        "2026-08",
        "2026-07",
    ]

    dec_rows = months[0]["rows"]
    assert len(dec_rows) == 3
    assert all(r["week_start"] == "2026-12-09" for r in dec_rows)
    assert [(r["rank"], r["student_id"], r["stars_earned"]) for r in dec_rows] == [
        (1, s1.id, 500),
        (2, s2.id, 400),
        (3, s3.id, 300),
    ]

    nov_rows = months[1]["rows"]
    assert len(nov_rows) == 2
    assert all(r["week_start"] == "2026-11-25" and r["week_end"] == "2026-12-01" for r in nov_rows)
    assert [(r["rank"], r["student_id"], r["stars_earned"]) for r in nov_rows] == [
        (1, s2.id, 450),
        (2, s1.id, 250),
    ]

    jul_rows = months[5]["rows"]
    assert len(jul_rows) == 1
    assert jul_rows[0]["student_id"] == s3.id

    # Verify later stars earned in the future (e.g., Dec 24) still leave Dec 9 & Nov 25 unchanged
    _seed_entry(s3, 800, datetime(2026, 12, 24, 10, 0, tzinfo=tz), "HIST_FUT_S3")
    history_after = get_admin_weekly_history(months=6, reference_dt=ref_sat)
    assert history_after["months"][0]["rows"] == dec_rows
    assert history_after["months"][1]["rows"] == nov_rows

    # API permissions: Admin succeeds (200), Student/Parent/Faculty/Mentor/CD get 403
    client = APIClient()
    client.force_authenticate(user=stars_env["admin"])
    r_adm = client.get("/api/stars/top-scorers/history/?months=6")
    assert r_adm.status_code == 200
    assert len(r_adm.data["months"]) == 6

    for non_admin in (s1, stars_env["parent"], stars_env["faculty"], stars_env["mentor"], stars_env["cd"]):
        client.force_authenticate(user=non_admin)
        assert client.get("/api/stars/top-scorers/history/?months=6").status_code == 403


@pytest.mark.django_db
def test_student_and_parent_weekly_history_scoping_and_permissions(stars_env):
    from datetime import datetime
    from zoneinfo import ZoneInfo

    tz = ZoneInfo("Asia/Kolkata")
    ref_sat = datetime(2026, 12, 19, 12, 0, 0, tzinfo=tz)

    s1 = stars_env["student"]
    s2 = stars_env["other_student"]
    s3 = User.objects.create_user(
        email="sp_hist_s3@example.com", phone_number="+919000000311", name="SP Three", role=s1.role
    )
    s4 = User.objects.create_user(
        email="sp_hist_s4@example.com", phone_number="+919000000312", name="SP Four", role=s1.role
    )

    def _seed(stu, pts, dt_val, key):
        e = StarLedgerEntry.objects.create(
            student=stu,
            entry_type=StarLedgerEntry.EARN,
            source_type=StarLedgerEntry.FULL_LENGTH,
            stars=pts,
            rule_label="SP History Seed",
            idempotency_key=key,
        )
        StarLedgerEntry.objects.filter(pk=e.pk).update(created_at=dt_val)

    # Week Dec 9 - Dec 15: s1 is Rank 2 (400), s2 is Rank 1 (600), s3 is Rank 3 (300)
    _seed(s2, 600, datetime(2026, 12, 10, 10, 0, tzinfo=tz), "SP_W1_S2")
    _seed(s1, 400, datetime(2026, 12, 11, 10, 0, tzinfo=tz), "SP_W1_S1")
    _seed(s3, 300, datetime(2026, 12, 12, 10, 0, tzinfo=tz), "SP_W1_S3")

    # Week Dec 2 - Dec 8: s1 finishes 4th (100 stars) behind s2, s3, s4 -> must NOT appear in s1's Top 3 history!
    _seed(s2, 500, datetime(2026, 12, 3, 10, 0, tzinfo=tz), "SP_W2_S2")
    _seed(s3, 400, datetime(2026, 12, 4, 10, 0, tzinfo=tz), "SP_W2_S3")
    _seed(s4, 300, datetime(2026, 12, 5, 10, 0, tzinfo=tz), "SP_W2_S4")
    _seed(s1, 100, datetime(2026, 12, 6, 10, 0, tzinfo=tz), "SP_W2_S1")

    # Week Nov 18 - Nov 24: s1 is Rank 1 (550)
    _seed(s1, 550, datetime(2026, 11, 20, 10, 0, tzinfo=tz), "SP_W3_S1")
    _seed(s2, 300, datetime(2026, 11, 21, 10, 0, tzinfo=tz), "SP_W3_S2")

    s1_hist = get_student_weekly_history(s1, months=6, reference_dt=ref_sat)
    dec_rows = s1_hist["months"][0]["rows"]
    nov_rows = s1_hist["months"][1]["rows"]

    # s1 sees ONLY their own Rank 2 in Dec 9-15 (not peers, and not Dec 2-8 where they were 4th)
    assert len(dec_rows) == 1
    assert dec_rows[0]["week_start"] == "2026-12-09"
    assert dec_rows[0]["rank"] == 2
    assert dec_rows[0]["student_id"] == s1.id
    assert dec_rows[0]["stars_earned"] == 400

    # s1 sees ONLY their own Rank 1 in Nov 18-24
    assert len(nov_rows) == 1
    assert nov_rows[0]["week_start"] == "2026-11-18"
    assert nov_rows[0]["rank"] == 1
    assert nov_rows[0]["student_id"] == s1.id

    client = APIClient()

    # Student endpoint: only s1's rows returned; non-students get 403
    client.force_authenticate(user=s1)
    r_stu = client.get("/api/stars/me/top-scorers/history/?months=6")
    assert r_stu.status_code == 200
    all_returned_sids = {
        row["student_id"]
        for m in r_stu.data["months"]
        for row in m["rows"]
    }
    assert all_returned_sids.issubset({s1.id})

    for non_stu in (stars_env["parent"], stars_env["faculty"], stars_env["admin"], stars_env["mentor"]):
        client.force_authenticate(user=non_stu)
        assert client.get("/api/stars/me/top-scorers/history/?months=6").status_code == 403

    # Parent endpoint: allowed for linked child s1, 403 for unlinked s2, 403 for non-parents
    client.force_authenticate(user=stars_env["parent"])
    r_par = client.get(f"/api/stars/children/{s1.id}/top-scorers/history/?months=6")
    assert r_par.status_code == 200
    assert r_par.data["months"] == r_stu.data["months"]
    assert client.get(f"/api/stars/children/{s2.id}/top-scorers/history/?months=6").status_code == 403

    for non_par in (s1, stars_env["faculty"], stars_env["admin"], stars_env["cd"]):
        client.force_authenticate(user=non_par)
        assert client.get(f"/api/stars/children/{s1.id}/top-scorers/history/?months=6").status_code == 403


@pytest.mark.django_db
def test_full_length_entries_combined_and_bifurcated_across_all_roles(stars_env):
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=2, section2_correct=2, defaults={"total_score": 800}
    )
    CombinedScore.objects.update_or_create(
        subject_name="Math", section1_correct=2, section2_correct=2, defaults={"total_score": 800}
    )
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=1, section2_correct=0, defaults={"total_score": 550}
    )
    CombinedScore.objects.update_or_create(
        subject_name="Math", section1_correct=1, section2_correct=1, defaults={"total_score": 740}
    )

    test = _create_fl_test(stars_env, name="Combined Entries Test")
    sub = _create_completed_fl_submission(
        stars_env, test, eng_s1=1, eng_s2=0, math_s1=1, math_s2=1
    )  # 550 + 740 = 1290 (300 tier) + 100 completion bonus = 400 total
    award_full_length(sub.id)

    client = APIClient()
    endpoints = [
        (stars_env["student"], "/api/stars/me/entries/"),
        (stars_env["parent"], f"/api/stars/children/{stars_env['student'].id}/entries/"),
        (stars_env["faculty"], f"/api/stars/students/{stars_env['student'].id}/entries/"),
        (stars_env["admin"], f"/api/stars/students/{stars_env['student'].id}/entries/"),
    ]
    for user, url in endpoints:
        client.force_authenticate(user=user)
        resp = client.get(url)
        assert resp.status_code == 200
        assert resp.data["count"] == 1
        row = resp.data["results"][0]
        assert row["test_name"] == "Combined Entries Test"
        assert row["stars"] == 400
        assert len(row["breakdown"]) == 2
        assert row["breakdown"][0]["component"] == "SCORE"
        assert row["breakdown"][0]["stars"] == 300
        assert row["breakdown"][1]["component"] == "COMPLETION_BONUS"
        assert row["breakdown"][1]["stars"] == 100


@pytest.mark.django_db
def test_weekly_history_tests_count_accuracy(stars_env):
    from datetime import datetime
    from zoneinfo import ZoneInfo

    tz = ZoneInfo("Asia/Kolkata")
    ref_sat = datetime(2026, 12, 19, 12, 0, 0, tzinfo=tz)  # Active week: Dec 16 - Dec 22

    s1 = stars_env["student"]
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=2, section2_correct=2, defaults={"total_score": 800}
    )
    CombinedScore.objects.update_or_create(
        subject_name="Math", section1_correct=2, section2_correct=2, defaults={"total_score": 800}
    )
    CombinedScore.objects.update_or_create(
        subject_name="English", section1_correct=1, section2_correct=0, defaults={"total_score": 550}
    )
    CombinedScore.objects.update_or_create(
        subject_name="Math", section1_correct=1, section2_correct=1, defaults={"total_score": 740}
    )

    test = _create_fl_test(stars_env, name="History Count FL")
    sub = _create_completed_fl_submission(
        stars_env, test, eng_s1=1, eng_s2=0, math_s1=1, math_s2=1
    )
    award_full_length(sub.id)  # Creates 2 EARN entries (score + completion bonus) sharing sub.id

    pt = PracticeTest.objects.create(
        student=s1, course_subject=stars_env["sat_eng"], question_mode="UNANSWERED"
    )
    ptr = PracticeTestResult.objects.create(
        practice_test=pt, correct_answer_count=10, incorrect_answer_count=0, status="COMPLETED"
    )
    for idx, q in enumerate(stars_env["eng_pt_qs"][:10]):
        PracticeQuestionAnswer.objects.create(
            practice_test_result=ptr,
            question=q,
            order=idx,
            is_correct=True,
            is_skipped=False,
            time_taken=5,
            times_visited=1,
            first_time_taken=5,
            is_marked_for_review=False,
        )
    award_practice(pt.id)

    completed_week_dt = datetime(2026, 12, 11, 14, 0, 0, tzinfo=tz)
    StarLedgerEntry.objects.filter(student=s1).update(
        created_at=completed_week_dt,
        period_anchor_at=completed_week_dt,
    )

    # Also test unlinked historical entry in Dec 2 - Dec 8
    s2 = stars_env["other_student"]
    e_unlinked = StarLedgerEntry.objects.create(
        student=s2,
        entry_type=StarLedgerEntry.EARN,
        source_type=StarLedgerEntry.FULL_LENGTH,
        stars=400,
        rule_label="Historical Seed",
        idempotency_key="HIST_COUNT_UNLINKED",
    )
    StarLedgerEntry.objects.filter(pk=e_unlinked.pk).update(
        created_at=datetime(2026, 12, 5, 10, 0, 0, tzinfo=tz)
    )

    admin_hist = get_admin_weekly_history(months=6, reference_dt=ref_sat)
    dec_rows = admin_hist["months"][0]["rows"]
    w1_s1 = next(r for r in dec_rows if r["week_start"] == "2026-12-09" and r["student_id"] == s1.id)
    assert w1_s1["stars_earned"] == 415  # 300 FL + 100 bonus + 15 practice
    assert w1_s1["tests_count"] == 2     # 1 unique FL submission (not 2!) + 1 practice test

    w2_s2 = next(r for r in dec_rows if r["week_start"] == "2026-12-02" and r["student_id"] == s2.id)
    assert w2_s2["tests_count"] == 1

    stu_hist = get_student_weekly_history(s1, months=6, reference_dt=ref_sat)
    stu_dec = stu_hist["months"][0]["rows"]
    assert len(stu_dec) == 1
    assert stu_dec[0]["tests_count"] == 2


@pytest.mark.django_db
def test_top_scorer_board_rank_movement_and_streak(stars_env):
    from datetime import datetime, timedelta
    from zoneinfo import ZoneInfo
    from gamification.services import get_top_scorer_board

    tz = ZoneInfo("Asia/Kolkata")
    ref_sat = datetime(2026, 12, 19, 12, 0, 0, tzinfo=tz)  # Curr week: Dec 16 - Dec 22, Prev week: Dec 9 - Dec 15

    s1 = stars_env["student"]
    s2 = stars_env["other_student"]

    def _seed(stu, pts, dt_val, key):
        e = StarLedgerEntry.objects.create(
            student=stu,
            entry_type=StarLedgerEntry.EARN,
            source_type=StarLedgerEntry.FULL_LENGTH,
            stars=pts,
            rule_label="Rank Move Seed",
            idempotency_key=key,
        )
        StarLedgerEntry.objects.filter(pk=e.pk).update(created_at=dt_val, period_anchor_at=dt_val)

    # Previous week: s2 is Rank 1 (500), s1 is Rank 2 (200)
    _seed(s2, 500, ref_sat - timedelta(days=7), "RM_PREV_S2")
    _seed(s1, 200, ref_sat - timedelta(days=7), "RM_PREV_S1")

    # Current week: s1 earns 600 (Rank 1 -> Up 1 from Rank 2!), s2 earns 300 (Rank 2 -> Down 1 from Rank 1!)
    _seed(s1, 600, ref_sat, "RM_CURR_S1")
    _seed(s2, 300, ref_sat, "RM_CURR_S2")

    b_s1 = get_top_scorer_board(s1, period="weekly", reference_dt=ref_sat)
    st_s1 = b_s1["my_standing"]
    assert st_s1["rank"] == 1
    assert st_s1["previous_rank"] == 2
    assert st_s1["rank_change"] == 1
    assert st_s1["rank_direction"] == "up"
    assert st_s1["streak_weeks"] == 2

    b_s2 = get_top_scorer_board(s2, period="weekly", reference_dt=ref_sat)
    st_s2 = b_s2["my_standing"]
    assert st_s2["rank"] == 2
    assert st_s2["previous_rank"] == 1
    assert st_s2["rank_change"] == -1
    assert st_s2["rank_direction"] == "down"


