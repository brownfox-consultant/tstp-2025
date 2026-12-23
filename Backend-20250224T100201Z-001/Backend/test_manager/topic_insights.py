import re
from collections import defaultdict

from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils.html import strip_tags
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from course_manager.models import Course, CourseEnrollment, CourseSubjects, Question
from test_manager.models import (
    PracticeQuestionAnswer,
    QuestionAnswer,
    Test,
    TestSubmission,
)
from user_manager.models import StudentMetadata, User


IMPROVEMENT_THRESHOLD = 70.0
WEAK_ACCURACY_THRESHOLD = IMPROVEMENT_THRESHOLD
CRITICAL_ACCURACY_THRESHOLD = 40.0
MIN_WEAK_ATTEMPTS = 1

DECLINE_DELTA_THRESHOLD = -10.0
STAGNANT_DELTA_MAX = 5.0
STAGNANT_ACCURACY_THRESHOLD = 70.0
MIN_TREND_WINDOW_QUESTIONS = 3

MASTERY_ACCURACY_THRESHOLD = IMPROVEMENT_THRESHOLD
MIN_MASTERY_ATTEMPTS = 1
MIN_MASTERY_TESTS = 1


def _pick_default_sat_course_id(enrolled_courses):
    """Prefer exact 'SAT' course, then any course containing 'SAT', else first enrolled."""
    if not enrolled_courses:
        return None
    for c in enrolled_courses:
        if (c.get("name") or "").strip().lower() == "sat":
            return c["id"]
    for c in enrolled_courses:
        if "sat" in (c.get("name") or "").strip().lower():
            return c["id"]
    return enrolled_courses[0]["id"]


def _subject_sort_key(name):
    low = (name or "").strip().lower()
    if "english" in low:
        return (0, low)
    if "math" in low:
        return (1, low)
    return (2, low)


def _clean_question_preview(raw_html, limit=140):
    text = strip_tags(raw_html or "")
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) <= limit:
        return text
    return f"{text[: limit - 3].rstrip()}..."


def _build_improvement_guidance(
    accuracy,
    avg_time,
    fl_acc=None,
    pt_acc=None,
    hard_acc=None,
    hard_total=0,
    repeated_count=0,
    topic_name=None,
):
    """Generate concise, metric-grounded improvement guidance without generic filler."""
    tips = []

    if fl_acc is not None and pt_acc is not None and (pt_acc - fl_acc) >= 15 and fl_acc < 65:
        tips.append(
            f"Practice accuracy ({pt_acc:.0f}%) is higher than Full-Length ({fl_acc:.0f}%): drill timed mixed sets to bridge exam-pacing pressure."
        )
    elif accuracy < 45 and avg_time < 30:
        tips.append(
            "Low accuracy with fast response time suggests rushed mistakes: slow down, read all choices carefully, and review core concepts before timed drills."
        )
    elif accuracy < 60 and avg_time > 80:
        tips.append(
            f"Spending {avg_time}s per question with low accuracy: break the topic down using untimed Easy/Moderate practice before attempting timed questions."
        )
    elif accuracy < 70 and avg_time > 75:
        tips.append(
            f"Average time ({avg_time}s) is above target: practice recognizing problem patterns faster to reduce time per question."
        )

    if hard_total >= 2 and hard_acc is not None and hard_acc < 45 and accuracy >= 50:
        tips.append(
            f"Hard-difficulty accuracy is {hard_acc:.0f}%: review step-by-step solutions on missed Hard questions."
        )

    if repeated_count >= 2:
        label = f"in {topic_name}" if topic_name else "in this topic"
        tips.append(
            f"Re-attempt your missed questions {label} (Incorrect mode) to fix recurring errors."
        )

    if not tips:
        if accuracy < 60:
            tips.append(
                "Review foundational rules for this topic and complete a focused 10-question practice set."
            )
        elif accuracy < 75:
            tips.append(
                "Accuracy is close to strong mastery: target missed sub-topics with medium-difficulty practice."
            )
        else:
            tips.append(
                "Maintain consistency with periodic mixed-topic review sets."
            )

    return " ".join(tips[:2])


LATEST_TESTS_LIMIT = 5
MIN_PROGRESSION_TESTS = 2


def _analyze_topic_test_progression(events):
    """
    Track a topic's chronological accuracy across the latest tests in which the topic appeared.
    Returns dict with trend_status ('declining' | 'improving' | None), test_progression list,
    baseline_accuracy, recent_accuracy, delta, baseline_count, recent_count, tests_tracked.
    Requires at least MIN_PROGRESSION_TESTS distinct tests containing the topic so missing
    test data never causes false declining/improving classifications.
    """
    if not events:
        return None

    ordered = sorted(events, key=lambda e: (e["attempted_at"], e["attempt_key"], e["question_id"]))
    by_test = {}
    test_order = []
    for ev in ordered:
        ak = ev["attempt_key"]
        if ak not in by_test:
            by_test[ak] = {
                "attempt_key": ak,
                "test_name": ev["test_name"],
                "source": ev["source"],
                "attempted_at": ev["attempted_at"],
                "correct": 0,
                "attempted": 0,
            }
            test_order.append(ak)
        by_test[ak]["attempted"] += 1
        if ev["is_correct"]:
            by_test[ak]["correct"] += 1
        if ev["attempted_at"] > by_test[ak]["attempted_at"]:
            by_test[ak]["attempted_at"] = ev["attempted_at"]

    # Order tests strictly chronologically (oldest -> newest)
    sorted_keys = sorted(test_order, key=lambda k: (by_test[k]["attempted_at"], k))
    test_points = []
    for ak in sorted_keys:
        tp = by_test[ak]
        att = tp["attempted"]
        if att <= 0:
            continue
        acc = round(tp["correct"] / att * 100, 1)
        test_points.append(
            {
                "attempt_key": tp["attempt_key"],
                "test_name": tp["test_name"],
                "source": tp["source"],
                "attempted_at": tp["attempted_at"].isoformat() if tp["attempted_at"] else None,
                "correct": tp["correct"],
                "attempted": att,
                "accuracy": acc,
            }
        )

    n = len(test_points)
    if n < MIN_PROGRESSION_TESTS:
        return None

    # Split earlier vs recent based on exact count of tests containing the topic:
    # - 2 tests: Test 2 - Test 1
    # - 3 tests: Test 3 - avg(Test 1, Test 2)
    # - 4 tests: avg(Test 3, Test 4) - avg(Test 1, Test 2)
    # - 5 tests: avg(Test 4, Test 5) - avg(Test 1, Test 2, Test 3)
    if n == 2:
        earlier_pts = test_points[:1]
        recent_pts = test_points[1:]
    elif n == 3:
        earlier_pts = test_points[:2]
        recent_pts = test_points[2:]
    elif n == 4:
        earlier_pts = test_points[:2]
        recent_pts = test_points[2:]
    else:
        recent_pts = test_points[-2:]
        earlier_pts = test_points[:-2]

    baseline_accuracy = round(sum(p["accuracy"] for p in earlier_pts) / len(earlier_pts), 1)
    recent_accuracy = round(sum(p["accuracy"] for p in recent_pts) / len(recent_pts), 1)
    delta = round(recent_accuracy - baseline_accuracy, 1)

    if delta < 0:
        trend_status = "declining"
    elif delta > 0:
        trend_status = "improving"
    else:
        trend_status = None

    return {
        "trend_status": trend_status,
        "baseline_accuracy": baseline_accuracy,
        "recent_accuracy": recent_accuracy,
        "delta": delta,
        "baseline_count": sum(p["attempted"] for p in earlier_pts),
        "recent_count": sum(p["attempted"] for p in recent_pts),
        "tests_tracked": n,
        "test_progression": test_points,
    }


def _mistake_pattern_label(avg_time):
    if avg_time < 25:
        return "Rushed answers"
    if avg_time > 90:
        return "Time drain"
    return "Concept gap"


def _round_to_step(val, step=10):
    if step <= 1:
        return round(val)
    return int(round(val / step) * step)


def _compute_submission_subject_scores(sub):
    """Return subject-wise {subject_name: {score, max_score}} for a completed Full-Length test."""
    from django.db.models import Max
    from course_manager.models import CombinedScore, Question
    from test_manager.models import Section
    from test_manager.scoring import (
        get_submission_section_question_ids,
        lookup_combined_subject_score,
    )

    if not getattr(sub, "result", None):
        return {}

    sections = list(
        Section.objects.filter(test=sub.test)
        .select_related("course_subject", "course_subject__subject")
        .order_by("order")
    )
    subjects_map = {}
    for sec in sections:
        if not sec.course_subject_id or not sec.course_subject or not sec.course_subject.subject:
            continue
        subjects_map.setdefault(
            sec.course_subject_id,
            {"cs": sec.course_subject, "secs": []},
        )["secs"].append(sec)

    breakdown = {}
    for subj_id, info in subjects_map.items():
        cs = info["cs"]
        subj_name = cs.subject.name
        s1 = 0
        s2 = 0
        sub_secs = []
        for sec in info["secs"]:
            for ss in sec.sub_sections or []:
                if ss.get("id") is None:
                    continue
                sub_secs.append(ss)
                qids = get_submission_section_question_ids(sub, subj_id, ss)
                if not qids:
                    continue
                valid_qids = set(
                    Question.objects.filter(id__in=qids).values_list("id", flat=True)
                )
                q_ans = {
                    qa.question_id: qa
                    for qa in QuestionAnswer.objects.filter(
                        result=sub.result,
                        course_subject_id=subj_id,
                        section_id=ss["id"],
                        question_id__in=qids,
                    )
                }
                cnt = sum(
                    1
                    for qid in qids
                    if qid in valid_qids and q_ans.get(qid) and q_ans[qid].is_correct
                )
                if ss.get("id") == 1:
                    s1 = cnt
                else:
                    s2 = cnt

        sc_rec = lookup_combined_subject_score(subj_name, s1, s2)
        score_val = int(sc_rec.total_score) if sc_rec else 0

        meta_sections = (cs.metadata or {}).get("sections") or []
        meta_by_id = {m.get("id"): m for m in meta_sections if m.get("id") is not None}
        sec1_ss = next((ss for ss in sub_secs if ss.get("id") == 1), None)
        sec2_ss = next((ss for ss in sub_secs if ss.get("id") != 1), None)
        qs = CombinedScore.objects.filter(subject_name=subj_name)
        if sec1_ss is not None:
            q1_ids = get_submission_section_question_ids(sub, subj_id, sec1_ss)
            q1_limit = len(q1_ids) if q1_ids else (meta_by_id.get(1) or {}).get("no_of_questions")
            if q1_limit:
                qs = qs.filter(section1_correct__lte=q1_limit)
        else:
            qs = qs.filter(section1_correct=0)
        if sec2_ss is not None:
            q2_ids = get_submission_section_question_ids(sub, subj_id, sec2_ss)
            q2_limit = len(q2_ids) if q2_ids else (meta_by_id.get(sec2_ss.get("id")) or {}).get("no_of_questions")
            if q2_limit:
                qs = qs.filter(section2_correct__lte=q2_limit)
        else:
            qs = qs.filter(section2_correct=0)

        max_s = qs.aggregate(max_s=Max("total_score"))["max_s"]
        breakdown[subj_name] = {
            "score": score_val,
            "max_score": int(max_s or 800),
        }

    return breakdown


def _build_next_target_score_analysis(student, course_id=None):
    """
    Analyze the student's recent completed Full-Length Test.EXAM scores within a consistent
    scoring scale (course + test category) and suggest a realistic marginal target score.
    """
    from gamification.services import (
        _compute_result_page_full_length_score,
        _get_submission_combined_bounds,
        classify_full_length_test,
    )

    qs = (
        TestSubmission.objects.filter(
            student=student,
            status=TestSubmission.COMPLETED,
            test__test_type=Test.EXAM,
            result__isnull=False,
        )
        .select_related("test", "test__course", "result")
        .order_by("-completion_date", "-id")
    )
    if course_id is not None:
        qs = qs.filter(test__course_id=course_id)

    submissions = list(qs[:15])
    if not submissions:
        return None

    latest_sub = submissions[0]
    target_course_id = latest_sub.test.course_id
    target_course_name = latest_sub.test.course.name if latest_sub.test.course else ""
    target_category = classify_full_length_test(latest_sub.test)

    # Keep only tests from the same course & same structural category so scales never mix
    comparable = []
    for sub in submissions:
        if sub.test.course_id != target_course_id:
            continue
        if target_category and classify_full_length_test(sub.test) != target_category:
            continue
        comparable.append(sub)
        if len(comparable) >= 5:
            break

    if not comparable:
        return None

    # Chronological oldest -> newest for trend analysis
    comparable.reverse()
    scored_tests = []
    subj_history = defaultdict(list)
    subj_max_map = {}

    for sub in comparable:
        score_val = _compute_result_page_full_length_score(sub)
        _, max_possible = _get_submission_combined_bounds(sub)
        if not max_possible or max_possible <= 0:
            if target_category == "BOTH_SUBJECTS":
                max_possible = 1600
            elif target_category == "SINGLE_SUBJECT":
                max_possible = 800
            elif target_category == "SINGLE_SUBJECT_SINGLE_SECTION":
                max_possible = 400
            else:
                q_cnt = QuestionAnswer.objects.filter(result=sub.result).count()
                max_possible = max(q_cnt, 100)
                if score_val == 0:
                    score_val = QuestionAnswer.objects.filter(result=sub.result, is_correct=True).count()
        dt_val = sub.completion_date or sub.result.created_at
        sub_subjects = _compute_submission_subject_scores(sub)
        for s_name, s_info in sub_subjects.items():
            subj_history[s_name].append(s_info["score"])
            subj_max_map[s_name] = max(subj_max_map.get(s_name, 0), s_info["max_score"])

        scored_tests.append(
            {
                "submission_id": sub.id,
                "test_name": sub.test.name if sub.test else "Full Length Test",
                "attempted_at": dt_val.isoformat() if dt_val else None,
                "score": int(score_val or 0),
                "max_score": int(max_possible),
                "subject_scores": [
                    {
                        "subject_name": sn,
                        "score": sub_subjects[sn]["score"],
                        "max_score": sub_subjects[sn]["max_score"],
                    }
                    for sn in sorted(sub_subjects.keys(), key=_subject_sort_key)
                ],
            }
        )

    latest_entry = scored_tests[-1]
    latest_score = latest_entry["score"]
    scale_max = max(s["max_score"] for s in scored_tests)
    recent_avg = round(sum(s["score"] for s in scored_tests) / len(scored_tests))
    recent_trend_delta = (
        latest_score - scored_tests[0]["score"] if len(scored_tests) >= 2 else 0
    )

    # Fixed Aim step rules based on latest score:
    # - Below 1000: Aim +250
    # - 1000 to 1399: Aim +100
    # - 1400 and above: Aim +50 (capped at scale_max / 1600)
    if scale_max >= 1000:
        if latest_score < 1000:
            marginal_step = 250
        elif latest_score < 1400:
            marginal_step = 100
        else:
            marginal_step = 50
        suggested_target = min(scale_max, latest_score + marginal_step)
    else:
        step_unit = 10 if scale_max >= 300 else 1
        pct = (latest_score / scale_max) if scale_max > 0 else 0
        if scale_max >= 300:
            marginal_step = 30 if pct < 0.60 else (20 if pct < 0.90 else 10)
        else:
            marginal_step = max(2, round(scale_max * 0.05))
        baseline = max(latest_score, _round_to_step(recent_avg, step=step_unit))
        suggested_target = min(scale_max, _round_to_step(baseline + marginal_step, step=step_unit))
        if suggested_target <= latest_score and latest_score < scale_max:
            suggested_target = min(scale_max, latest_score + step_unit)

    ordered_subject_names = sorted(subj_history.keys(), key=_subject_sort_key)
    latest_subject_scores = [
        {
            "subject_name": sn,
            "latest_score": subj_history[sn][-1],
            "recent_average": round(sum(subj_history[sn]) / len(subj_history[sn])),
            "max_score": subj_max_map.get(sn, 800),
        }
        for sn in ordered_subject_names
    ]
    subjects_label = (
        " + ".join(ordered_subject_names)
        if ordered_subject_names
        else "Overall Score"
    )

    return {
        "course_id": target_course_id,
        "course_name": target_course_name,
        "category": target_category,
        "subject_names": ordered_subject_names,
        "subjects_label": subjects_label,
        "latest_subject_scores": latest_subject_scores,
        "scale_max": scale_max,
        "tests_analyzed": len(scored_tests),
        "latest_score": latest_score,
        "recent_average": recent_avg,
        "suggested_target": suggested_target,
        "points_to_target": max(0, suggested_target - latest_score),
        "marginal_step": marginal_step,
        "recent_trend_delta": recent_trend_delta,
        "tests": scored_tests,
    }


def _can_view_student_insights(viewer, student):
    if viewer.id == student.id:
        return True
    role_name = (getattr(getattr(viewer, "role", None), "name", "") or "").lower()
    if role_name == "admin":
        return True
    if role_name == "parent":
        return StudentMetadata.objects.filter(
            Q(father=viewer) | Q(mother=viewer), student=student
        ).exists()
    if role_name == "faculty":
        return StudentMetadata.objects.filter(faculties=viewer, student=student).exists()
    if role_name == "mentor":
        return StudentMetadata.objects.filter(mentor=viewer, student=student).exists()
    return False


def build_student_topic_insights(student, course_id=None, test_type="ALL"):
    """
    Aggregate completed Full-Length and Practice question attempts for `student`
    into 6 structured dashboard analytics sections:
      1. weak_topics
      2. recommended_practice
      3. repeated_mistakes (question-level + sub-topic-level)
      4. declining_topics
      5. mastered_topics
      6. test_performance_analysis (subject_summary, lowest_subject, recent_tests)
    """
    norm_test_type = (test_type or "ALL").upper()
    if norm_test_type not in {"ALL", "FULL_LENGTH", "PRACTICE"}:
        norm_test_type = "ALL"

    enrolled_courses = list(
        Course.objects.filter(enrollments__student=student)
        .distinct()
        .order_by("id")
        .values("id", "name")
    )

    default_course_id = _pick_default_sat_course_id(enrolled_courses)

    parsed_course_id = None
    if isinstance(course_id, str) and course_id.strip().upper() in {"DEFAULT", "AUTO"}:
        parsed_course_id = default_course_id
    elif course_id not in (None, "", "ALL", "all"):
        try:
            parsed_course_id = int(course_id)
        except (TypeError, ValueError):
            parsed_course_id = None

    events = []

    if norm_test_type in {"ALL", "FULL_LENGTH"}:
        fl_qs = QuestionAnswer.objects.filter(
            result__test_submission__student=student,
            result__test_submission__status=TestSubmission.COMPLETED,
            is_skipped=False,
            question__is_active=True,
            question__topic__isnull=False,
        ).select_related(
            "question",
            "question__topic",
            "question__sub_topic",
            "course_subject",
            "course_subject__course",
            "course_subject__subject",
            "result",
            "result__test_submission",
            "result__test_submission__test",
        )
        if parsed_course_id is not None:
            fl_qs = fl_qs.filter(course_subject__course_id=parsed_course_id)

        for ans in fl_qs:
            q = ans.question
            cs = ans.course_subject or q.course_subject
            sub = ans.result.test_submission
            events.append(
                {
                    "source": "FULL_LENGTH",
                    "attempt_key": f"FL-{sub.id}",
                    "test_id": sub.test_id,
                    "submission_id": sub.id,
                    "test_name": sub.test.name if sub.test else "Full Length Test",
                    "attempted_at": sub.completion_date or ans.result.created_at,
                    "course_id": cs.course_id if cs else None,
                    "course_name": cs.course.name if cs and cs.course else "",
                    "course_subject_id": cs.id if cs else None,
                    "subject_name": cs.subject.name if cs and cs.subject else "",
                    "topic_id": q.topic_id,
                    "topic_name": q.topic.name,
                    "sub_topic_id": q.sub_topic_id,
                    "sub_topic_name": q.sub_topic.name if q.sub_topic else "General",
                    "question_id": q.id,
                    "question_description": q.description,
                    "difficulty": q.difficulty,
                    "is_correct": bool(ans.is_correct),
                    "time_taken": int(ans.time_taken or 0),
                }
            )

    if norm_test_type in {"ALL", "PRACTICE"}:
        pt_qs = PracticeQuestionAnswer.objects.filter(
            practice_test_result__practice_test__student=student,
            practice_test_result__status="COMPLETED",
            is_skipped=False,
            question__is_active=True,
            question__topic__isnull=False,
        ).select_related(
            "question",
            "question__topic",
            "question__sub_topic",
            "practice_test_result",
            "practice_test_result__practice_test",
            "practice_test_result__practice_test__course_subject",
            "practice_test_result__practice_test__course_subject__course",
            "practice_test_result__practice_test__course_subject__subject",
        )
        if parsed_course_id is not None:
            pt_qs = pt_qs.filter(
                practice_test_result__practice_test__course_subject__course_id=parsed_course_id
            )

        for ans in pt_qs:
            q = ans.question
            pt = ans.practice_test_result.practice_test
            cs = pt.course_subject or q.course_subject
            subj_name = cs.subject.name if cs and cs.subject else "Practice"
            events.append(
                {
                    "source": "PRACTICE",
                    "attempt_key": f"PT-{pt.id}",
                    "test_id": pt.id,
                    "submission_id": pt.id,
                    "test_name": f"Practice: {subj_name}",
                    "attempted_at": ans.practice_test_result.created_at,
                    "course_id": cs.course_id if cs else None,
                    "course_name": cs.course.name if cs and cs.course else "",
                    "course_subject_id": cs.id if cs else None,
                    "subject_name": subj_name,
                    "topic_id": q.topic_id,
                    "topic_name": q.topic.name,
                    "sub_topic_id": q.sub_topic_id,
                    "sub_topic_name": q.sub_topic.name if q.sub_topic else "General",
                    "question_id": q.id,
                    "question_description": q.description,
                    "difficulty": q.difficulty,
                    "is_correct": bool(ans.is_correct),
                    "time_taken": int(ans.time_taken or 0),
                }
            )

    # Restrict all performance analysis strictly to the student's latest 5 completed tests
    # within the selected course and test type.
    test_latest_dt = {}
    for ev in events:
        ak = ev["attempt_key"]
        dt = ev["attempted_at"]
        if ak not in test_latest_dt or (dt and dt > test_latest_dt[ak]):
            test_latest_dt[ak] = dt
    latest_attempt_keys = {
        ak
        for ak, _ in sorted(
            test_latest_dt.items(),
            key=lambda item: (item[1], item[0]),
            reverse=True,
        )[:LATEST_TESTS_LIMIT]
    }
    if events:
        events = [ev for ev in events if ev["attempt_key"] in latest_attempt_keys]
    latest_tests_analyzed = len(latest_attempt_keys)

    # Accumulators
    topic_stats = {}
    question_misses = defaultdict(
        lambda: {
            "question_id": None,
            "preview": "",
            "course_subject_id": None,
            "subject_name": "",
            "topic_id": None,
            "topic_name": "",
            "sub_topic_name": "",
            "difficulty": "",
            "miss_count": 0,
            "attempt_count": 0,
            "total_time": 0,
            "attempt_keys": set(),
            "last_missed_at": None,
        }
    )
    subtopic_misses = defaultdict(
        lambda: {
            "course_subject_id": None,
            "subject_name": "",
            "topic_id": None,
            "topic_name": "",
            "sub_topic_id": None,
            "sub_topic_name": "",
            "attempted": 0,
            "incorrect": 0,
            "total_missed_time": 0,
            "missed_attempt_keys": set(),
        }
    )
    subject_acc = defaultdict(
        lambda: {
            "subject_name": "",
            "attempted": 0,
            "correct": 0,
            "total_time": 0,
            "fl_attempted": 0,
            "fl_correct": 0,
            "pt_attempted": 0,
            "pt_correct": 0,
            "topics": {},
        }
    )
    test_sessions = {}

    for ev in events:
        t_key = (ev["course_subject_id"], ev["topic_id"])
        rec = topic_stats.get(t_key)
        if rec is None:
            rec = {
                "course_id": ev["course_id"],
                "course_name": ev["course_name"],
                "course_subject_id": ev["course_subject_id"],
                "subject_name": ev["subject_name"],
                "topic_id": ev["topic_id"],
                "topic_name": ev["topic_name"],
                "attempted": 0,
                "correct": 0,
                "incorrect": 0,
                "total_time": 0,
                "fl_attempted": 0,
                "fl_correct": 0,
                "pt_attempted": 0,
                "pt_correct": 0,
                "hard_attempted": 0,
                "hard_correct": 0,
                "attempted_qids": set(),
                "correct_qids": set(),
                "fl_attempted_qids": set(),
                "fl_correct_qids": set(),
                "pt_attempted_qids": set(),
                "pt_correct_qids": set(),
                "attempt_keys": set(),
                "events": [],
            }
            topic_stats[t_key] = rec

        rec["attempted"] += 1
        rec["total_time"] += ev["time_taken"]
        rec["attempt_keys"].add(ev["attempt_key"])
        rec["events"].append(ev)
        rec["attempted_qids"].add(ev["question_id"])

        if ev["is_correct"]:
            rec["correct"] += 1
            rec["correct_qids"].add(ev["question_id"])
        else:
            rec["incorrect"] += 1

        if ev["source"] == "FULL_LENGTH":
            rec["fl_attempted"] += 1
            rec["fl_attempted_qids"].add(ev["question_id"])
            if ev["is_correct"]:
                rec["fl_correct"] += 1
                rec["fl_correct_qids"].add(ev["question_id"])
        else:
            rec["pt_attempted"] += 1
            rec["pt_attempted_qids"].add(ev["question_id"])
            if ev["is_correct"]:
                rec["pt_correct"] += 1
                rec["pt_correct_qids"].add(ev["question_id"])

        if ev["difficulty"] in {"HARD", "VERY_HARD"}:
            rec["hard_attempted"] += 1
            if ev["is_correct"]:
                rec["hard_correct"] += 1

        # Question-level repeated misses
        qm = question_misses[ev["question_id"]]
        qm["question_id"] = ev["question_id"]
        if not qm["preview"]:
            qm["preview"] = _clean_question_preview(ev["question_description"])
        qm["course_subject_id"] = ev["course_subject_id"]
        qm["subject_name"] = ev["subject_name"]
        qm["topic_id"] = ev["topic_id"]
        qm["topic_name"] = ev["topic_name"]
        qm["sub_topic_name"] = ev["sub_topic_name"]
        qm["difficulty"] = ev["difficulty"]
        qm["attempt_count"] += 1
        if not ev["is_correct"]:
            qm["miss_count"] += 1
            qm["total_time"] += ev["time_taken"]
            qm["attempt_keys"].add(ev["attempt_key"])
            if qm["last_missed_at"] is None or ev["attempted_at"] > qm["last_missed_at"]:
                qm["last_missed_at"] = ev["attempted_at"]

        # Subtopic-level repeated misses
        st_key = (ev["course_subject_id"], ev["topic_id"], ev["sub_topic_id"])
        stm = subtopic_misses[st_key]
        stm["course_subject_id"] = ev["course_subject_id"]
        stm["subject_name"] = ev["subject_name"]
        stm["topic_id"] = ev["topic_id"]
        stm["topic_name"] = ev["topic_name"]
        stm["sub_topic_id"] = ev["sub_topic_id"]
        stm["sub_topic_name"] = ev["sub_topic_name"]
        stm["attempted"] += 1
        if not ev["is_correct"]:
            stm["incorrect"] += 1
            stm["total_missed_time"] += ev["time_taken"]
            stm["missed_attempt_keys"].add(ev["attempt_key"])

        # Subject summary
        sa = subject_acc[ev["subject_name"]]
        sa["subject_name"] = ev["subject_name"]
        sa["attempted"] += 1
        sa["total_time"] += ev["time_taken"]
        if ev["is_correct"]:
            sa["correct"] += 1
        if ev["source"] == "FULL_LENGTH":
            sa["fl_attempted"] += 1
            if ev["is_correct"]:
                sa["fl_correct"] += 1
        else:
            sa["pt_attempted"] += 1
            if ev["is_correct"]:
                sa["pt_correct"] += 1
        sa["topics"][t_key] = rec

        # Test-by-test session accumulation
        ak = ev["attempt_key"]
        ts = test_sessions.get(ak)
        if ts is None:
            ts = {
                "attempt_key": ak,
                "source": ev["source"],
                "test_id": ev["test_id"],
                "submission_id": ev["submission_id"],
                "test_name": ev["test_name"],
                "course_name": ev["course_name"],
                "attempted_at": ev["attempted_at"],
                "attempted": 0,
                "correct": 0,
                "total_time": 0,
                "subjects": defaultdict(lambda: {"attempted": 0, "correct": 0}),
                "topics": {},
            }
            test_sessions[ak] = ts

        if ev["attempted_at"] > ts["attempted_at"]:
            ts["attempted_at"] = ev["attempted_at"]
        ts["attempted"] += 1
        ts["total_time"] += ev["time_taken"]
        if ev["is_correct"]:
            ts["correct"] += 1
        ts["subjects"][ev["subject_name"]]["attempted"] += 1
        if ev["is_correct"]:
            ts["subjects"][ev["subject_name"]]["correct"] += 1

        tt = ts["topics"].get(t_key)
        if tt is None:
            tt = {
                "course_subject_id": ev["course_subject_id"],
                "topic_id": ev["topic_id"],
                "topic_name": ev["topic_name"],
                "subject_name": ev["subject_name"],
                "attempted": 0,
                "correct": 0,
                "total_time": 0,
            }
            ts["topics"][t_key] = tt
        tt["attempted"] += 1
        tt["total_time"] += ev["time_taken"]
        if ev["is_correct"]:
            tt["correct"] += 1

    # Count repeated misses per topic for cross-referencing guidance
    topic_repeat_counts = defaultdict(int)
    repeated_questions = []
    for qm in question_misses.values():
        if qm["miss_count"] >= 2:
            topic_repeat_counts[(qm["course_subject_id"], qm["topic_id"])] += 1
            avg_t = round(qm["total_time"] / qm["miss_count"]) if qm["miss_count"] else 0
            repeated_questions.append(
                {
                    "question_id": qm["question_id"],
                    "preview": qm["preview"],
                    "course_subject_id": qm["course_subject_id"],
                    "subject_name": qm["subject_name"],
                    "topic_id": qm["topic_id"],
                    "topic_name": qm["topic_name"],
                    "sub_topic_name": qm["sub_topic_name"],
                    "difficulty": qm["difficulty"],
                    "miss_count": qm["miss_count"],
                    "attempt_count": qm["attempt_count"],
                    "tests_affected": len(qm["attempt_keys"]),
                    "avg_time": avg_t,
                    "pattern": _mistake_pattern_label(avg_t),
                    "last_missed_at": qm["last_missed_at"].isoformat() if qm["last_missed_at"] else None,
                }
            )
    repeated_questions.sort(key=lambda r: (-r["miss_count"], -r["tests_affected"], r["question_id"]))

    repeated_subtopics = []
    for stm in subtopic_misses.values():
        if stm["incorrect"] >= 3 and len(stm["missed_attempt_keys"]) >= 2:
            avg_t = round(stm["total_missed_time"] / stm["incorrect"]) if stm["incorrect"] else 0
            acc = round((stm["attempted"] - stm["incorrect"]) / stm["attempted"] * 100, 1) if stm["attempted"] else 0.0
            repeated_subtopics.append(
                {
                    "course_subject_id": stm["course_subject_id"],
                    "subject_name": stm["subject_name"],
                    "topic_id": stm["topic_id"],
                    "topic_name": stm["topic_name"],
                    "sub_topic_id": stm["sub_topic_id"],
                    "sub_topic_name": stm["sub_topic_name"],
                    "attempted": stm["attempted"],
                    "miss_count": stm["incorrect"],
                    "tests_affected": len(stm["missed_attempt_keys"]),
                    "accuracy": acc,
                    "avg_time": avg_t,
                    "pattern": _mistake_pattern_label(avg_t),
                }
            )
    repeated_subtopics.sort(key=lambda r: (-r["miss_count"], -r["tests_affected"], r["accuracy"]))

    # Compute finalized topic classifications from the latest 5 tests:
    # distinct question_id deduplication per topic and 70% mastery/weak threshold.
    weak_topics = []
    declining_topics = []
    improving_topics = []
    stagnant_topics = []
    mastered_topics = []

    for t_key, rec in topic_stats.items():
        u_attempted = len(rec["attempted_qids"])
        u_correct = len(rec["correct_qids"])
        u_incorrect = max(u_attempted - u_correct, 0)
        acc = round(u_correct / u_attempted * 100, 2) if u_attempted else 0.0
        avg_time = round(rec["total_time"] / rec["attempted"]) if rec["attempted"] else 0
        fl_att = len(rec["fl_attempted_qids"])
        fl_corr = len(rec["fl_correct_qids"])
        pt_att = len(rec["pt_attempted_qids"])
        pt_corr = len(rec["pt_correct_qids"])
        fl_acc = round(fl_corr / fl_att * 100, 1) if fl_att else None
        pt_acc = round(pt_corr / pt_att * 100, 1) if pt_att else None
        hard_acc = round(rec["hard_correct"] / rec["hard_attempted"] * 100, 1) if rec["hard_attempted"] else None
        progression = _analyze_topic_test_progression(rec["events"])
        rep_cnt = topic_repeat_counts.get(t_key, 0)

        guidance = _build_improvement_guidance(
            accuracy=acc,
            avg_time=avg_time,
            fl_acc=fl_acc,
            pt_acc=pt_acc,
            hard_acc=hard_acc,
            hard_total=rec["hard_attempted"],
            repeated_count=rep_cnt,
            topic_name=rec["topic_name"],
        )

        # 1. Weak Topic Identification (< 70% accuracy matching Areas of Improvement)
        if u_attempted >= MIN_WEAK_ATTEMPTS and acc < WEAK_ACCURACY_THRESHOLD:
            weak_topics.append(
                {
                    "course_id": rec["course_id"],
                    "course_name": rec["course_name"],
                    "course_subject_id": rec["course_subject_id"],
                    "subject_name": rec["subject_name"],
                    "topic_id": rec["topic_id"],
                    "topic_name": rec["topic_name"],
                    "attempted": u_attempted,
                    "correct": u_correct,
                    "incorrect": u_incorrect,
                    "accuracy": acc,
                    "avg_time": avg_time,
                    "full_length_accuracy": fl_acc,
                    "practice_accuracy": pt_acc,
                    "severity": "Critical" if acc < CRITICAL_ACCURACY_THRESHOLD else "Low",
                    "trend_delta": progression["delta"] if progression else None,
                    "how_to_improve": guidance,
                }
            )

        # 4. Continuously Declining or Improving across the latest 5 tests
        if progression is not None:
            if progression["trend_status"] == "declining":
                declining_topics.append(
                    {
                        "course_id": rec["course_id"],
                        "course_name": rec["course_name"],
                        "course_subject_id": rec["course_subject_id"],
                        "subject_name": rec["subject_name"],
                        "topic_id": rec["topic_id"],
                        "topic_name": rec["topic_name"],
                        "trend_status": "declining",
                        "baseline_accuracy": progression["baseline_accuracy"],
                        "recent_accuracy": progression["recent_accuracy"],
                        "delta": progression["delta"],
                        "baseline_count": progression["baseline_count"],
                        "recent_count": progression["recent_count"],
                        "tests_tracked": progression["tests_tracked"],
                        "test_progression": progression["test_progression"],
                        "overall_accuracy": acc,
                        "avg_time": avg_time,
                        "how_to_improve": guidance,
                    }
                )
            elif progression["trend_status"] == "improving":
                improving_topics.append(
                    {
                        "course_id": rec["course_id"],
                        "course_name": rec["course_name"],
                        "course_subject_id": rec["course_subject_id"],
                        "subject_name": rec["subject_name"],
                        "topic_id": rec["topic_id"],
                        "topic_name": rec["topic_name"],
                        "trend_status": "improving",
                        "baseline_accuracy": progression["baseline_accuracy"],
                        "recent_accuracy": progression["recent_accuracy"],
                        "delta": progression["delta"],
                        "baseline_count": progression["baseline_count"],
                        "recent_count": progression["recent_count"],
                        "tests_tracked": progression["tests_tracked"],
                        "test_progression": progression["test_progression"],
                        "overall_accuracy": acc,
                        "avg_time": avg_time,
                        "how_to_improve": (
                            "Performance is steadily improving across recent tests. "
                            "Continue periodic mixed review to maintain this upward trend."
                        ),
                    }
                )

        # 5. Mastered Topics (>= 70% accuracy matching Areas of Improvement Strong Topics)
        distinct_tests = len(rec["attempt_keys"])
        if u_attempted >= MIN_MASTERY_ATTEMPTS and acc >= MASTERY_ACCURACY_THRESHOLD:
            mastered_topics.append(
                {
                    "course_id": rec["course_id"],
                    "course_name": rec["course_name"],
                    "course_subject_id": rec["course_subject_id"],
                    "subject_name": rec["subject_name"],
                    "topic_id": rec["topic_id"],
                    "topic_name": rec["topic_name"],
                    "accuracy": acc,
                    "recent_accuracy": progression["recent_accuracy"] if progression else acc,
                    "attempted": u_attempted,
                    "correct": u_correct,
                    "tests_covered": distinct_tests,
                    "avg_time": avg_time,
                }
            )

    weak_topics.sort(key=lambda t: (t["accuracy"], -t["incorrect"], t["topic_name"]))
    declining_topics.sort(key=lambda t: (t["delta"], -t["tests_tracked"], t["recent_accuracy"], t["topic_name"]))
    improving_topics.sort(key=lambda t: (-t["delta"], -t["tests_tracked"], -t["recent_accuracy"], t["topic_name"]))
    stagnant_topics.sort(key=lambda t: (t["overall_accuracy"], t["delta"], t["topic_name"]))
    mastered_topics.sort(key=lambda t: (-t["accuracy"], -t["attempted"], t["topic_name"]))

    # 2. Recommended Practice Questions
    # Pull actual SELF_PRACTICE_TEST question pools so every Launch button matches start_practice_test!
    priority_topics = {}
    for w in weak_topics:
        priority_topics[(w["course_subject_id"], w["topic_id"])] = {
            **w,
            "reason": f"{w['severity']} ({w['accuracy']:.0f}% accuracy)",
            "priority": 0 if w["accuracy"] < CRITICAL_ACCURACY_THRESHOLD else 1,
        }
    for d in declining_topics:
        key = (d["course_subject_id"], d["topic_id"])
        if key not in priority_topics:
            priority_topics[key] = {
                "course_id": d["course_id"],
                "course_name": d["course_name"],
                "course_subject_id": d["course_subject_id"],
                "subject_name": d["subject_name"],
                "topic_id": d["topic_id"],
                "topic_name": d["topic_name"],
                "accuracy": d["recent_accuracy"],
                "avg_time": d["avg_time"],
                "reason": f"Declining ({d['delta']:+.0f}%)",
                "priority": 2,
            }

    recommended_practice = []
    if priority_topics:
        cs_ids = {k[0] for k in priority_topics if k[0]}
        t_ids = {k[1] for k in priority_topics if k[1]}

        pool_rows = list(
            Question.objects.filter(
                course_subject_id__in=cs_ids,
                topic_id__in=t_ids,
                test_type=Question.SELF_PRACTICE_TEST_TYPE,
                is_active=True,
            ).values_list("id", "course_subject_id", "topic_id")
        )
        pool_by_topic = defaultdict(set)
        for qid, csid, tid in pool_rows:
            pool_by_topic[(csid, tid)].add(qid)

        answered_pt_ids = set(
            PracticeQuestionAnswer.objects.filter(
                practice_test_result__practice_test__student=student
            ).values_list("question_id", flat=True)
        )
        incorrect_pt_ids = set(
            PracticeQuestionAnswer.objects.filter(
                practice_test_result__practice_test__student=student,
                is_correct=False,
                is_skipped=False,
            ).values_list("question_id", flat=True)
        )

        ordered_priority = sorted(
            priority_topics.values(),
            key=lambda x: (x["priority"], x["accuracy"], x["topic_name"]),
        )
        for item in ordered_priority:
            key = (item["course_subject_id"], item["topic_id"])
            q_pool = pool_by_topic.get(key, set())
            if not q_pool:
                continue
            unanswered_cnt = len(q_pool - answered_pt_ids)
            incorrect_cnt = len(q_pool & incorrect_pt_ids)
            available_for_both = unanswered_cnt + incorrect_cnt

            if available_for_both == 0:
                continue

            if incorrect_cnt >= 5 and unanswered_cnt == 0:
                q_mode = "INCORRECT"
                rec_cnt = min(10, incorrect_cnt)
            else:
                q_mode = "BOTH"
                rec_cnt = min(10, available_for_both)

            recommended_practice.append(
                {
                    "course_id": item["course_id"],
                    "course_name": item["course_name"],
                    "course_subject_id": item["course_subject_id"],
                    "subject_name": item["subject_name"],
                    "topic_id": item["topic_id"],
                    "topic_name": item["topic_name"],
                    "accuracy": item["accuracy"],
                    "reason": item["reason"],
                    "unanswered_available": unanswered_cnt,
                    "incorrect_available": incorrect_cnt,
                    "total_available": available_for_both,
                    "recommended_question_count": rec_cnt,
                    "question_mode": q_mode,
                    "launch_payload": {
                        "course_subject_id": item["course_subject_id"],
                        "topic": str(item["topic_id"]),
                        "sub_topic": "",
                        "difficulty": "",
                        "question_mode": q_mode,
                        "no_of_questions": rec_cnt,
                        "timer": max(5, rec_cnt),
                    },
                }
            )

    # 6. Test Performance-Wise Analysis (Subjects + Recent Tests)
    subject_summary = []
    for sa in subject_acc.values():
        acc = round(sa["correct"] / sa["attempted"] * 100, 1) if sa["attempted"] else 0.0
        avg_t = round(sa["total_time"] / sa["attempted"]) if sa["attempted"] else 0
        fl_acc = round(sa["fl_correct"] / sa["fl_attempted"] * 100, 1) if sa["fl_attempted"] else None
        pt_acc = round(sa["pt_correct"] / sa["pt_attempted"] * 100, 1) if sa["pt_attempted"] else None

        weak_in_subj = []
        for t_rec in sa["topics"].values():
            t_acc = round(t_rec["correct"] / t_rec["attempted"] * 100, 1) if t_rec["attempted"] else 0.0
            if t_acc < 70:
                weak_in_subj.append(
                    {
                        "topic_id": t_rec["topic_id"],
                        "topic_name": t_rec["topic_name"],
                        "accuracy": t_acc,
                        "attempted": t_rec["attempted"],
                    }
                )
        weak_in_subj.sort(key=lambda x: (x["accuracy"], -x["attempted"]))

        subject_summary.append(
            {
                "subject_name": sa["subject_name"],
                "attempted": sa["attempted"],
                "correct": sa["correct"],
                "accuracy": acc,
                "avg_time": avg_t,
                "full_length_accuracy": fl_acc,
                "practice_accuracy": pt_acc,
                "status": "Low" if acc < 60 else ("Developing" if acc < 75 else "Strong"),
                "weakest_topics": weak_in_subj[:3],
                "how_to_improve": _build_improvement_guidance(
                    accuracy=acc,
                    avg_time=avg_t,
                    fl_acc=fl_acc,
                    pt_acc=pt_acc,
                ),
            }
        )
    subject_summary.sort(key=lambda s: (s["accuracy"], s["subject_name"]))

    lowest_subject = subject_summary[0] if subject_summary else None

    recent_tests = []
    ordered_sessions = sorted(
        test_sessions.values(),
        key=lambda x: x["attempted_at"],
        reverse=True,
    )[:6]

    for sess in ordered_sessions:
        overall_acc = round(sess["correct"] / sess["attempted"] * 100, 1) if sess["attempted"] else 0.0
        avg_t = round(sess["total_time"] / sess["attempted"]) if sess["attempted"] else 0

        subj_scores = []
        for s_name, s_counts in sess["subjects"].items():
            s_acc = round(s_counts["correct"] / s_counts["attempted"] * 100, 1) if s_counts["attempted"] else 0.0
            subj_scores.append(
                {
                    "subject_name": s_name,
                    "accuracy": s_acc,
                    "correct": s_counts["correct"],
                    "attempted": s_counts["attempted"],
                }
            )
        subj_scores.sort(key=lambda s: s["accuracy"])

        low_topics = []
        for tt in sess["topics"].values():
            t_acc = round(tt["correct"] / tt["attempted"] * 100, 1) if tt["attempted"] else 0.0
            if t_acc < 70:
                low_topics.append(
                    {
                        "topic_id": tt["topic_id"],
                        "topic_name": tt["topic_name"],
                        "subject_name": tt["subject_name"],
                        "accuracy": t_acc,
                        "correct": tt["correct"],
                        "attempted": tt["attempted"],
                    }
                )
        low_topics.sort(key=lambda x: (x["accuracy"], -x["attempted"]))

        top_low_topic = low_topics[0]["topic_name"] if low_topics else None
        recent_tests.append(
            {
                "attempt_key": sess["attempt_key"],
                "source": sess["source"],
                "test_name": sess["test_name"],
                "course_name": sess["course_name"],
                "attempted_at": sess["attempted_at"].isoformat() if sess["attempted_at"] else None,
                "attempted": sess["attempted"],
                "correct": sess["correct"],
                "accuracy": overall_acc,
                "avg_time": avg_t,
                "subject_scores": subj_scores,
                "low_topics": low_topics[:4],
                "how_to_improve": _build_improvement_guidance(
                    accuracy=overall_acc,
                    avg_time=avg_t,
                    topic_name=top_low_topic,
                ),
            }
        )

    # Full-Length score target does not apply to Practice Tests tab or mixed multi-course ALL scope.
    if norm_test_type == "PRACTICE" or (parsed_course_id is None and len(enrolled_courses) > 1):
        target_score_analysis = None
    else:
        target_score_analysis = _build_next_target_score_analysis(
            student=student, course_id=parsed_course_id
        )

    # Subject-wise KPI breakdown (English, Math, Overall) matching Areas of Improvement logic
    known_subject_names = set()
    if parsed_course_id is not None:
        known_subject_names.update(
            CourseSubjects.objects.filter(course_id=parsed_course_id)
            .select_related("subject")
            .values_list("subject__name", flat=True)
        )
    for rec in topic_stats.values():
        if rec.get("subject_name"):
            known_subject_names.add(rec["subject_name"])
    ordered_kpi_subjects = sorted(
        {s for s in known_subject_names if s},
        key=_subject_sort_key,
    )

    def _build_kpi_breakdown(bucket_items):
        rows = []
        for s_name in ordered_kpi_subjects:
            sub_items = [t for t in bucket_items if t.get("subject_name") == s_name]
            avg_val = (
                round(sum(t["accuracy"] for t in sub_items) / len(sub_items), 1)
                if sub_items
                else None
            )
            rows.append(
                {
                    "subject_name": s_name,
                    "count": len(sub_items),
                    "average": avg_val,
                }
            )
        overall_avg = (
            round(sum(t["accuracy"] for t in bucket_items) / len(bucket_items), 1)
            if bucket_items
            else None
        )
        return {
            "subjects": rows,
            "overall": {
                "count": len(bucket_items),
                "average": overall_avg,
            },
        }

    return {
        "student_id": student.id,
        "course_id": parsed_course_id,
        "default_course_id": default_course_id,
        "test_type": norm_test_type,
        "courses": enrolled_courses,
        "summary": {
            "latest_tests_analyzed": latest_tests_analyzed,
            "total_questions_analyzed": len(events),
            "mastered_topics_count": len(mastered_topics),
            "weak_topics_count": len(weak_topics),
            "declining_topics_count": len(declining_topics),
            "improving_topics_count": len(improving_topics),
            "stagnant_topics_count": len(stagnant_topics),
            "repeated_mistakes_count": len(repeated_questions) + len(repeated_subtopics),
            "recommended_practice_topics_count": len(recommended_practice),
            "mastered_breakdown": _build_kpi_breakdown(mastered_topics),
            "weak_breakdown": _build_kpi_breakdown(weak_topics),
        },
        "target_score_analysis": target_score_analysis,
        "weak_topics": weak_topics,
        "recommended_practice": recommended_practice,
        "repeated_mistakes": {
            "questions": repeated_questions[:15],
            "subtopics": repeated_subtopics[:15],
        },
        "declining_topics": declining_topics,
        "improving_topics": improving_topics,
        "stagnant_topics": stagnant_topics,
        "mastered_topics": mastered_topics,
        "test_performance_analysis": {
            "lowest_subject": lowest_subject,
            "subject_summary": subject_summary,
            "recent_tests": recent_tests,
        },
    }


class StudentDashboardTopicInsightsAPIView(APIView):
    """Return comprehensive topic-level and test-wise insights for a student."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        student_id_param = request.query_params.get("student_id")
        if student_id_param:
            student = get_object_or_404(User, id=student_id_param)
        else:
            student = request.user

        if not _can_view_student_insights(request.user, student):
            return Response(
                {"detail": "You do not have permission to view this student's insights."},
                status=status.HTTP_403_FORBIDDEN,
            )

        course_id = request.query_params.get("course_id")
        test_type = request.query_params.get("test_type", "ALL")

        payload = build_student_topic_insights(
            student=student,
            course_id=course_id,
            test_type=test_type,
        )
        return Response(payload, status=status.HTTP_200_OK)
