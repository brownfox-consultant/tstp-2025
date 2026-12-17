import uuid
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Max, Min, Q, Sum
from django.db.models.functions import Coalesce

from course_manager.models import CombinedScore, Course
from test_manager.models import (
    PracticeQuestionAnswer,
    PracticeTest,
    PracticeTestResult,
    QuestionAnswer,
    Section,
    SectionStats,
    Test,
    TestNavigationHistory,
    TestSubmission,
)
from test_manager.scoring import compute_full_length_test_score, get_submission_section_question_ids
from user_manager.models import StudentMetadata, User

from .models import (
    FullLengthStarRange,
    PracticeStarRule,
    StarLedgerEntry,
    StarSettings,
)


MILESTONE_TARGETS = [500, 1000, 2500, 5000]
FULL_LENGTH_COMPLETION_BONUS = 100

FULL_LENGTH_CATEGORY_ORDER = [
    FullLengthStarRange.BOTH_SUBJECTS,
    FullLengthStarRange.SINGLE_SUBJECT,
    FullLengthStarRange.SINGLE_SUBJECT_SINGLE_SECTION,
]

FULL_LENGTH_CATEGORY_LABELS = {
    FullLengthStarRange.BOTH_SUBJECTS: "Both Subjects",
    FullLengthStarRange.SINGLE_SUBJECT: "Single Subject",
    FullLengthStarRange.SINGLE_SUBJECT_SINGLE_SECTION: "Single Subject + Single Section",
}


def classify_full_length_test(test):
    """
    Automatically categorize a Full Length Test from its Section / sub_sections:
    - BOTH_SUBJECTS (max 1600): 2+ distinct subjects
    - SINGLE_SUBJECT (max 800): 1 subject with 2+ sub-sections
    - SINGLE_SUBJECT_SINGLE_SECTION (max 400): 1 subject with 1 sub-section
    Returns None if no valid sections exist.
    """
    if not test:
        return None
    sections = list(Section.objects.filter(test=test).order_by("order"))
    if not sections:
        return None

    distinct_subject_ids = {s.course_subject_id for s in sections}
    valid_sub_sections = 0
    for sec in sections:
        for sub_sec in sec.sub_sections or []:
            if sub_sec.get("id") is not None:
                valid_sub_sections += 1

    if valid_sub_sections == 0:
        return None
    if len(distinct_subject_ids) >= 2:
        return FullLengthStarRange.BOTH_SUBJECTS
    if valid_sub_sections == 1:
        return FullLengthStarRange.SINGLE_SUBJECT_SINGLE_SECTION
    return FullLengthStarRange.SINGLE_SUBJECT


def _get_submission_combined_bounds(submission):
    """
    Compute (min_possible, max_possible) total_score for the submission's sections
    using CombinedScore and each sub-section's question limits.
    Returns (None, None) if no CombinedScore records exist for any subject.
    """
    sections = list(
        Section.objects.filter(test=submission.test)
        .select_related("course_subject", "course_subject__subject")
        .order_by("order")
    )
    subjects_map = {}
    for sec in sections:
        subjects_map.setdefault(sec.course_subject_id, {"cs": sec.course_subject, "secs": []})
        subjects_map[sec.course_subject_id]["secs"].append(sec)

    total_min = 0
    total_max = 0
    found_any = False

    for subj_id, info in subjects_map.items():
        subj_name = info["cs"].subject.name
        sub_secs = []
        for sec in info["secs"]:
            for ss in sec.sub_sections or []:
                if ss.get("id") is not None:
                    sub_secs.append(ss)
        if not sub_secs:
            continue

        meta_sections = (info["cs"].metadata or {}).get("sections") or []
        meta_by_id = {m.get("id"): m for m in meta_sections if m.get("id") is not None}

        sec1_ss = next((ss for ss in sub_secs if ss.get("id") == 1), None)
        sec2_ss = next((ss for ss in sub_secs if ss.get("id") != 1), None)

        qs = CombinedScore.objects.filter(subject_name=subj_name)
        if sec1_ss is not None:
            q1_ids = get_submission_section_question_ids(submission, subj_id, sec1_ss)
            q1_limit = len(q1_ids) if q1_ids else (meta_by_id.get(1) or {}).get("no_of_questions")
            if q1_limit:
                qs = qs.filter(section1_correct__lte=q1_limit)
        else:
            qs = qs.filter(section1_correct=0)

        if sec2_ss is not None:
            q2_ids = get_submission_section_question_ids(submission, subj_id, sec2_ss)
            q2_limit = len(q2_ids) if q2_ids else (meta_by_id.get(sec2_ss.get("id")) or {}).get("no_of_questions")
            if q2_limit:
                qs = qs.filter(section2_correct__lte=q2_limit)
        else:
            qs = qs.filter(section2_correct=0)

        agg = qs.aggregate(min_s=Min("total_score"), max_s=Max("total_score"))
        if agg["max_s"] is not None:
            found_any = True
            total_min += agg["min_s"] or 0
            total_max += agg["max_s"]

    if not found_any or total_max <= 0:
        return None, None
    return total_min, total_max


def _normalize_score_to_target(raw_score, min_possible, max_possible, target_max):
    """Scale raw_score from [min_possible, max_possible] onto [min_possible, target_max]."""
    if max_possible is None or max_possible <= 0 or max_possible >= target_max:
        return raw_score
    if raw_score <= 0:
        return 0
    floor = min(min_possible or 0, target_max)
    if raw_score <= floor:
        return floor
    if max_possible <= floor:
        return min(target_max, raw_score)
    scaled = floor + ((raw_score - floor) / (max_possible - floor)) * (target_max - floor)
    return max(0, min(target_max, round(scaled)))


def compute_effective_full_length_score(submission, category):
    """
    Return (raw_score, evaluation_score, target_max):
    - BOTH_SUBJECTS: normalizes to 1600 only if the course/test max score < 1600.
    - SINGLE_SUBJECT: uses raw CombinedScore unchanged (max 800).
    - SINGLE_SUBJECT_SINGLE_SECTION: normalizes single-section CombinedScore onto 400 scale.
    """
    raw_score = compute_full_length_test_score(submission)
    target_max = FullLengthStarRange.CATEGORY_MAX_SCORES.get(category, 1600)

    if category == FullLengthStarRange.BOTH_SUBJECTS:
        min_p, max_p = _get_submission_combined_bounds(submission)
        eval_score = _normalize_score_to_target(raw_score, min_p, max_p, 1600)
        return raw_score, eval_score, target_max

    if category == FullLengthStarRange.SINGLE_SUBJECT_SINGLE_SECTION:
        min_p, max_p = _get_submission_combined_bounds(submission)
        eval_score = _normalize_score_to_target(raw_score, min_p, max_p, 400)
        return raw_score, eval_score, target_max

    # SINGLE_SUBJECT remains unchanged
    return raw_score, raw_score, target_max


def _is_course_eligible(course, settings_obj):
    excluded_ids = list(getattr(settings_obj, "excluded_course_ids", None) or [])
    if not excluded_ids or not course:
        return True
    return course.id not in excluded_ids


def stars_for_score(
    course,
    score,
    settings_obj=None,
    category=FullLengthStarRange.BOTH_SUBJECTS,
):
    """
    Map a full-length score to (stars, rule_label) using inclusive bounds for the given category.
    Below the lowest range uses the lowest range; above the highest uses the highest range.
    Returns (0, None) if the course is ineligible or no ranges exist.
    """
    settings_obj = settings_obj or StarSettings.get_solo()
    if not _is_course_eligible(course, settings_obj):
        return 0, None

    ranges = list(FullLengthStarRange.objects.filter(category=category).order_by("min_score"))
    if not ranges:
        return 0, None

    matched = None
    if score < ranges[0].min_score:
        matched = ranges[0]
    elif score > ranges[-1].max_score:
        matched = ranges[-1]
    else:
        for r in ranges:
            if r.min_score <= score <= r.max_score:
                matched = r
                break

    if not matched:
        return 0, None

    if category == FullLengthStarRange.BOTH_SUBJECTS:
        label = f"Full Length {matched.min_score}-{matched.max_score}"
    else:
        cat_label = FULL_LENGTH_CATEGORY_LABELS.get(category, category)
        label = f"Full Length ({cat_label}) {matched.min_score}-{matched.max_score}"

    return matched.stars, label


def balance(student):
    """Compute a student's current star balance directly from the append-only ledger."""
    return (
        StarLedgerEntry.objects.filter(student=student).aggregate(
            total=Coalesce(Sum("stars"), 0)
        )["total"]
        or 0
    )


def get_milestone_targets(max_stars):
    targets = [m for m in MILESTONE_TARGETS if m < max_stars]
    if max_stars not in targets:
        targets.append(max_stars)
    return sorted(set(targets))


def build_rules_summary(settings_obj=None):
    settings_obj = settings_obj or StarSettings.get_solo()
    all_ranges = list(FullLengthStarRange.objects.order_by("category", "min_score"))
    ranges_by_category = {cat: [] for cat in FULL_LENGTH_CATEGORY_ORDER}
    for r in all_ranges:
        ranges_by_category.setdefault(r.category, []).append(
            {
                "id": r.id,
                "category": r.category,
                "min_score": r.min_score,
                "max_score": r.max_score,
                "stars": r.stars,
            }
        )

    practice_rules = list(PracticeStarRule.objects.order_by("id"))

    excluded_ids = list(settings_obj.excluded_course_ids or [])
    excluded_courses = []
    if excluded_ids:
        excluded_courses = list(
            Course.objects.filter(id__in=excluded_ids)
            .order_by("name")
            .values("id", "name")
        )

    return {
        "max_stars": settings_obj.max_stars,
        "full_length_completion_bonus": FULL_LENGTH_COMPLETION_BONUS,
        "practice_min_questions": settings_obj.practice_min_questions,
        "excluded_course_ids": excluded_ids,
        "excluded_courses": excluded_courses,
        "full_length_ranges": ranges_by_category[FullLengthStarRange.BOTH_SUBJECTS],
        "full_length_ranges_by_category": ranges_by_category,
        "full_length_category_meta": [
            {
                "key": cat,
                "label": FULL_LENGTH_CATEGORY_LABELS[cat],
                "max_score": FullLengthStarRange.CATEGORY_MAX_SCORES[cat],
            }
            for cat in FULL_LENGTH_CATEGORY_ORDER
        ],
        "practice_rules": [
            {
                "id": pr.id,
                "mode_key": pr.mode_key,
                "label": pr.label,
                "award_type": pr.award_type,
                "bonus_stars": pr.bonus_stars,
                "stars": pr.stars,
                "is_active": pr.is_active,
            }
            for pr in practice_rules
        ],
    }


def summary(student):
    """Return complete read-only star progress summary for a student."""
    settings_obj = StarSettings.get_solo()
    entries_qs = StarLedgerEntry.objects.filter(student=student)

    agg = entries_qs.aggregate(
        total_balance=Coalesce(Sum("stars"), 0),
        full_length_stars=Coalesce(
            Sum("stars", filter=Q(source_type=StarLedgerEntry.FULL_LENGTH)), 0
        ),
        practice_stars=Coalesce(
            Sum("stars", filter=Q(source_type=StarLedgerEntry.PRACTICE)), 0
        ),
        manual_stars=Coalesce(
            Sum("stars", filter=Q(source_type=StarLedgerEntry.MANUAL)), 0
        ),
    )

    current_balance = agg["total_balance"] or 0
    max_stars = max(1, settings_obj.max_stars)
    progress_percent = round(min(100.0, max(0.0, (current_balance / max_stars) * 100.0)), 1)
    stars_to_go = max(0, max_stars - current_balance)

    last_entry = entries_qs.order_by("-created_at", "-id").values_list("created_at", flat=True).first()
    milestones = [
        {
            "target": target,
            "unlocked": current_balance >= target,
            "remaining": max(0, target - current_balance),
        }
        for target in get_milestone_targets(max_stars)
    ]

    return {
        "student_id": student.id,
        "student_name": student.name or student.email,
        "student_email": student.email,
        "balance": current_balance,
        "max_stars": max_stars,
        "progress_percent": progress_percent,
        "stars_to_go": stars_to_go,
        "redeem_enabled": current_balance >= max_stars,
        "totals_by_source": {
            "FULL_LENGTH": agg["full_length_stars"] or 0,
            "PRACTICE": agg["practice_stars"] or 0,
            "MANUAL": agg["manual_stars"] or 0,
        },
        "last_earned_at": last_entry,
        "milestones": milestones,
        "rules_summary": build_rules_summary(settings_obj),
    }


def _was_exited_mid_exam(test_submission):
    return TestNavigationHistory.objects.filter(
        test_submission=test_submission,
        action_type="EXIT",
    ).exists()


def _is_full_length_truly_complete(test_submission):
    """
    Guard against premature TestSubmission.COMPLETED after Module 1.
    Requires EXAM, non-sectional, status COMPLETED,
    and every Section sub-section must have SectionStats or all its QuestionAnswers.
    Mid-exam exits via exit_test also populate SectionStats for all sub-sections.
    """
    test = test_submission.test
    if test.test_type != Test.EXAM or test.is_sectional_test:
        return False
    if test_submission.status != TestSubmission.COMPLETED:
        return False

    result = getattr(test_submission, "result", None)
    if not result:
        return False

    sections = list(Section.objects.filter(test=test).order_by("order"))
    expected_pairs = []
    sub_section_qids = {}
    for sec in sections:
        for sub_sec in sec.sub_sections or []:
            sub_id = sub_sec.get("id")
            if sub_id is None:
                continue
            pair = (sec.course_subject_id, int(sub_id))
            expected_pairs.append(pair)
            sub_section_qids[pair] = get_submission_section_question_ids(
                test_submission, sec.course_subject_id, sub_sec
            )

    if not expected_pairs:
        return False

    existing_stats = set(
        SectionStats.objects.filter(result=result).values_list("course_subject_id", "section_id")
    )

    for cs_id, sec_id in expected_pairs:
        if (cs_id, sec_id) in existing_stats:
            continue
        qids = sub_section_qids.get((cs_id, sec_id), [])
        if not qids:
            return False
        answered = QuestionAnswer.objects.filter(
            result=result,
            course_subject_id=cs_id,
            section_id=sec_id,
            question_id__in=qids,
        ).count()
        if answered < len(qids):
            return False

    return True


def _award_full_length_completion_bonus(student, submission, category, raw_score, settings_obj):
    """
    Award a one-time 100-star completion bonus per student + Full Length Test,
    handled separately from score-based stars to prevent duplicate awards.
    Applies to all Full Length categories upon successful completion (not mid-exit).
    """
    if _was_exited_mid_exam(submission):
        return None

    bonus_idem_key = f"FL_BONUS:{student.id}:{submission.test_id}"
    if StarLedgerEntry.objects.filter(idempotency_key=bonus_idem_key).exists():
        return None

    current_bal = balance(student)
    headroom = max(0, settings_obj.max_stars - current_bal)
    awarded = min(FULL_LENGTH_COMPLETION_BONUS, headroom)
    if awarded <= 0:
        return None

    cat_label = FULL_LENGTH_CATEGORY_LABELS.get(category, category)
    try:
        return StarLedgerEntry.objects.create(
            student=student,
            entry_type=StarLedgerEntry.EARN,
            source_type=StarLedgerEntry.FULL_LENGTH,
            stars=awarded,
            stars_before_cap=FULL_LENGTH_COMPLETION_BONUS,
            test=submission.test,
            test_submission=submission,
            score=raw_score,
            rule_label="Full Length Completion Bonus",
            idempotency_key=bonus_idem_key,
            reason=f"Completion bonus ({cat_label})",
        )
    except IntegrityError:
        return None


def award_full_length(submission_id):
    """
    Idempotently award Full Length Test score-based stars and a separate one-time
    100-star completion bonus for a truly finished EXAM submission.
    Returns the created score StarLedgerEntry (or bonus entry if score delta is 0),
    or None when no award applies.
    """
    submission = (
        TestSubmission.objects.select_related("test", "test__course", "student")
        .filter(pk=submission_id)
        .first()
    )
    if not submission or not _is_full_length_truly_complete(submission):
        return None

    settings_obj = StarSettings.get_solo()
    category = classify_full_length_test(submission.test)
    if not category:
        return None

    raw_score, eval_score, target_max = compute_effective_full_length_score(
        submission, category
    )
    tier_stars, rule_label = stars_for_score(
        submission.test.course,
        eval_score,
        settings_obj=settings_obj,
        category=category,
    )
    if not rule_label:
        return None

    idem_key = f"FL:{submission.test_id}:{submission.id}"

    with transaction.atomic():
        student = User.objects.select_for_update().get(pk=submission.student_id)
        score_entry = None

        if not StarLedgerEntry.objects.filter(idempotency_key=idem_key).exists():
            # Exclude completion bonus rows so score-based upgrades/adjustments remain isolated
            prior_awarded = (
                StarLedgerEntry.objects.filter(
                    student=student,
                    test=submission.test,
                    source_type=StarLedgerEntry.FULL_LENGTH,
                )
                .exclude(idempotency_key__startswith="FL_BONUS:")
                .aggregate(total=Coalesce(Sum("stars"), 0))["total"]
                or 0
            )

            delta_before_cap = tier_stars - prior_awarded
            if delta_before_cap != 0:
                current_bal = balance(student)
                if delta_before_cap > 0:
                    headroom = max(0, settings_obj.max_stars - current_bal)
                    awarded = min(delta_before_cap, headroom)
                    entry_type = StarLedgerEntry.EARN
                else:
                    awarded = max(delta_before_cap, -current_bal)
                    entry_type = StarLedgerEntry.ADJUSTMENT

                if (delta_before_cap > 0 and awarded > 0) or (delta_before_cap < 0 and awarded < 0):
                    reason_parts = []
                    if eval_score != raw_score:
                        reason_parts.append(f"Normalized score: {eval_score}/{target_max}")
                    if prior_awarded > 0:
                        if delta_before_cap > 0:
                            reason_parts.append(f"Score upgrade (previous awarded: {prior_awarded})")
                        else:
                            reason_parts.append(f"Latest score adjustment (previous awarded: {prior_awarded})")
                    reason = " | ".join(reason_parts)[:255]

                    try:
                        score_entry = StarLedgerEntry.objects.create(
                            student=student,
                            entry_type=entry_type,
                            source_type=StarLedgerEntry.FULL_LENGTH,
                            stars=awarded,
                            stars_before_cap=delta_before_cap,
                            test=submission.test,
                            test_submission=submission,
                            score=raw_score,
                            rule_label=rule_label,
                            idempotency_key=idem_key,
                            reason=reason,
                        )
                    except IntegrityError:
                        score_entry = None

        bonus_entry = _award_full_length_completion_bonus(
            student=student,
            submission=submission,
            category=category,
            raw_score=raw_score,
            settings_obj=settings_obj,
        )

        return score_entry or bonus_entry


def _count_first_time_correct_practice_questions(practice_test, result):
    current_correct_qids = set(
        PracticeQuestionAnswer.objects.filter(
            practice_test_result=result,
            is_correct=True,
            is_skipped=False,
        ).values_list("question_id", flat=True)
    )
    if not current_correct_qids:
        return 0

    student = practice_test.student
    prior_pt_correct = set(
        PracticeQuestionAnswer.objects.filter(
            practice_test_result__practice_test__student=student,
            question_id__in=current_correct_qids,
            is_correct=True,
            is_skipped=False,
        )
        .filter(
            Q(practice_test_result__practice_test__created_at__lt=practice_test.created_at)
            | Q(
                practice_test_result__practice_test__created_at=practice_test.created_at,
                practice_test_result__practice_test_id__lt=practice_test.id,
            )
        )
        .values_list("question_id", flat=True)
    )

    prior_fl_correct = set(
        QuestionAnswer.objects.filter(
            result__test_submission__student=student,
            question_id__in=current_correct_qids,
            is_correct=True,
            is_skipped=False,
        )
        .filter(
            Q(result__test_submission__completion_date__lt=practice_test.created_at)
            | Q(result__created_at__lt=practice_test.created_at)
        )
        .values_list("question_id", flat=True)
    )

    return len(current_correct_qids - prior_pt_correct - prior_fl_correct)


def award_practice(practice_test_id):
    """
    Idempotently award Practice Test stars for a COMPLETED PracticeTest.
    Eligibility requires starting with >= practice_min_questions and attempting >= practice_min_questions.
    Unknown or inactive modes award 0 stars.
    """
    practice_test = (
        PracticeTest.objects.select_related(
            "student", "course_subject", "course_subject__course"
        )
        .filter(pk=practice_test_id)
        .first()
    )
    if not practice_test or not practice_test.question_mode:
        return None

    result = PracticeTestResult.objects.filter(practice_test=practice_test).first()
    if not result or result.status != "COMPLETED":
        return None

    settings_obj = StarSettings.get_solo()
    course = practice_test.course_subject.course if practice_test.course_subject else None
    if not _is_course_eligible(course, settings_obj):
        return None

    rule = PracticeStarRule.objects.filter(
        mode_key=practice_test.question_mode,
        is_active=True,
    ).first()
    if not rule:
        return None

    idem_key = f"PT:{practice_test.id}"

    with transaction.atomic():
        student = User.objects.select_for_update().get(pk=practice_test.student_id)
        if StarLedgerEntry.objects.filter(idempotency_key=idem_key).exists():
            return None

        total_started_questions = PracticeQuestionAnswer.objects.filter(
            practice_test_result=result,
        ).count()
        answered_count = PracticeQuestionAnswer.objects.filter(
            practice_test_result=result,
            is_skipped=False,
        ).count()

        min_questions = settings_obj.practice_min_questions
        if total_started_questions < min_questions or answered_count < min_questions:
            return None

        correct_count_val = None
        if rule.award_type == PracticeStarRule.BONUS_PER_CORRECT:
            correct_count = PracticeQuestionAnswer.objects.filter(
                practice_test_result=result,
                is_correct=True,
                is_skipped=False,
            ).count()
            raw_stars = rule.bonus_stars + (correct_count * rule.stars)
            if raw_stars <= 0:
                return None
            correct_count_val = correct_count
            rule_label = (
                f"Practice: {rule.label} "
                f"({rule.bonus_stars} bonus + {rule.stars}/correct x {correct_count})"
            )
        elif rule.award_type == PracticeStarRule.FLAT:
            if rule.stars <= 0:
                return None

            raw_stars = rule.stars
            rule_label = f"Practice: {rule.label} ({rule.stars} flat)"
        else:
            if rule.stars <= 0:
                return None
            first_time_correct = _count_first_time_correct_practice_questions(
                practice_test, result
            )
            if first_time_correct <= 0:
                return None
            raw_stars = first_time_correct * rule.stars
            correct_count_val = first_time_correct
            rule_label = f"Practice: {rule.label} ({rule.stars}/correct x {first_time_correct})"

        current_bal = balance(student)
        headroom = max(0, settings_obj.max_stars - current_bal)
        awarded = min(raw_stars, headroom)
        if awarded <= 0:
            return None

        try:
            return StarLedgerEntry.objects.create(
                student=student,
                entry_type=StarLedgerEntry.EARN,
                source_type=StarLedgerEntry.PRACTICE,
                stars=awarded,
                stars_before_cap=raw_stars,
                practice_test=practice_test,
                correct_count=correct_count_val,
                rule_label=rule_label,
                idempotency_key=idem_key,
            )
        except IntegrityError:
            return None


def adjust(admin_user, student, stars, reason):
    """Manually add or subtract stars for a student (append-only ADJUSTMENT row)."""
    reason_clean = (reason or "").strip()
    if not reason_clean:
        raise ValidationError("A reason is required for manual star adjustments.")

    try:
        stars_int = int(stars)
    except (TypeError, ValueError):
        raise ValidationError("stars must be an integer.")
    if stars_int == 0:
        raise ValidationError("stars cannot be 0.")

    settings_obj = StarSettings.get_solo()
    with transaction.atomic():
        locked_student = User.objects.select_for_update().get(pk=student.pk)
        current_bal = balance(locked_student)

        if stars_int > 0:
            headroom = max(0, settings_obj.max_stars - current_bal)
            effective = min(stars_int, headroom)
            if effective <= 0:
                raise ValidationError("Student is already at the maximum star cap.")
        else:
            effective = max(stars_int, -current_bal)
            if effective == 0:
                raise ValidationError("Student balance is already 0 and cannot go negative.")

        return StarLedgerEntry.objects.create(
            student=locked_student,
            entry_type=StarLedgerEntry.ADJUSTMENT,
            source_type=StarLedgerEntry.MANUAL,
            stars=effective,
            stars_before_cap=stars_int,
            rule_label="Manual Adjustment",
            idempotency_key=f"ADJ:{uuid.uuid4().hex[:24]}",
            reason=reason_clean[:255],
            created_by=admin_user,
        )


def _validate_category_ranges(category, raw_ranges):
    cat_label = FULL_LENGTH_CATEGORY_LABELS.get(category, category)
    cat_max = FullLengthStarRange.CATEGORY_MAX_SCORES[category]
    if not isinstance(raw_ranges, list) or not raw_ranges:
        raise ValidationError(f"{cat_label}: At least one Full Length star range is required.")

    parsed = []
    for idx, item in enumerate(raw_ranges):
        try:
            min_s = int(item.get("min_score"))
            max_s = int(item.get("max_score"))
            stars_val = int(item.get("stars"))
        except (TypeError, ValueError):
            raise ValidationError(
                f"{cat_label} range #{idx + 1} must have integer min_score, max_score, and stars."
            )
        if min_s < 0 or max_s < 0 or stars_val < 0:
            raise ValidationError(f"{cat_label} range #{idx + 1} cannot have negative values.")
        if min_s > max_s:
            raise ValidationError(
                f"{cat_label} range #{idx + 1} has min_score ({min_s}) > max_score ({max_s})."
            )
        if max_s > cat_max:
            raise ValidationError(
                f"{cat_label} range #{idx + 1} max_score ({max_s}) cannot exceed {cat_max}."
            )
        parsed.append({"min_score": min_s, "max_score": max_s, "stars": stars_val})

    parsed.sort(key=lambda r: (r["min_score"], r["max_score"]))

    if parsed[0]["min_score"] != 0:
        raise ValidationError(f"{cat_label}: The first Full Length score range must start at 0.")

    warnings = []
    for i in range(1, len(parsed)):
        prev_r = parsed[i - 1]
        curr_r = parsed[i]
        expected_min = prev_r["max_score"] + 1
        if curr_r["min_score"] < expected_min:
            raise ValidationError(
                f"{cat_label}: Overlapping ranges {prev_r['min_score']}-{prev_r['max_score']} and {curr_r['min_score']}-{curr_r['max_score']}."
            )
        if curr_r["min_score"] > expected_min:
            raise ValidationError(
                f"{cat_label}: Gap between ranges {prev_r['min_score']}-{prev_r['max_score']} and {curr_r['min_score']}-{curr_r['max_score']}."
            )
        if curr_r["stars"] < prev_r["stars"]:
            warnings.append(
                f"{cat_label}: Stars decrease from {prev_r['stars']} ({prev_r['min_score']}-{prev_r['max_score']}) to {curr_r['stars']} ({curr_r['min_score']}-{curr_r['max_score']})."
            )

    return parsed, warnings


def validate_and_save_rules(admin_user, payload):
    """
    Atomically validate and save StarSettings, FullLengthStarRange rows (by category),
    and PracticeStarRule rows.
    Returns (rules_summary_dict, warnings_list).
    Raises ValidationError on invalid bounds, gaps, overlaps, exceeding max, or non-zero start.
    """
    settings_data = payload.get("settings") or {}
    ranges_by_cat_payload = payload.get("full_length_ranges_by_category")
    legacy_ranges_data = payload.get("full_length_ranges")
    practice_data = payload.get("practice_rules")

    try:
        max_stars = int(settings_data.get("max_stars", 5000))
        practice_min_questions = int(settings_data.get("practice_min_questions", 10))
    except (TypeError, ValueError):
        raise ValidationError("Settings fields must be valid integers.")

    if max_stars < 1:
        raise ValidationError("max_stars must be at least 1.")
    if practice_min_questions < 0:
        raise ValidationError("practice_min_questions must be >= 0.")

    raw_course_ids = settings_data.get("excluded_course_ids", [])
    if not isinstance(raw_course_ids, list):
        raise ValidationError("excluded_course_ids must be a list.")
    try:
        excluded_course_ids = sorted({int(cid) for cid in raw_course_ids})
    except (TypeError, ValueError):
        raise ValidationError("excluded_course_ids must contain integer course IDs.")

    parsed_by_category = {}
    warnings = []

    if ranges_by_cat_payload is not None:
        if not isinstance(ranges_by_cat_payload, dict):
            raise ValidationError("full_length_ranges_by_category must be an object.")
        for cat_key, raw_list in ranges_by_cat_payload.items():
            if cat_key not in FULL_LENGTH_CATEGORY_ORDER:
                raise ValidationError(f"Unknown Full Length category: {cat_key}.")
            parsed_list, cat_warnings = _validate_category_ranges(cat_key, raw_list)
            parsed_by_category[cat_key] = parsed_list
            warnings.extend(cat_warnings)
    else:
        parsed_list, cat_warnings = _validate_category_ranges(
            FullLengthStarRange.BOTH_SUBJECTS, legacy_ranges_data
        )
        parsed_by_category[FullLengthStarRange.BOTH_SUBJECTS] = parsed_list
        warnings.extend(cat_warnings)

    if not parsed_by_category:
        raise ValidationError("At least one Full Length star range is required.")

    parsed_practice = []
    if practice_data is not None:
        if not isinstance(practice_data, list):
            raise ValidationError("practice_rules must be a list.")
        seen_modes = set()
        for item in practice_data:
            mode_key = (item.get("mode_key") or "").strip().upper()
            label = (item.get("label") or mode_key).strip()
            award_type = (item.get("award_type") or PracticeStarRule.BONUS_PER_CORRECT).strip().upper()
            is_active = bool(item.get("is_active", True))
            try:
                bonus_stars_val = int(item.get("bonus_stars", 0))
            except (TypeError, ValueError):
                raise ValidationError(f"Practice rule {mode_key} bonus_stars must be an integer.")
            try:
                stars_val = int(item.get("stars", 0))
            except (TypeError, ValueError):
                raise ValidationError(f"Practice rule {mode_key} stars must be an integer.")
            if not mode_key:
                raise ValidationError("Practice rule mode_key is required.")
            if mode_key in seen_modes:
                raise ValidationError(f"Duplicate practice rule mode_key: {mode_key}.")
            seen_modes.add(mode_key)
            if award_type not in (
                PracticeStarRule.FLAT,
                PracticeStarRule.PER_CORRECT,
                PracticeStarRule.BONUS_PER_CORRECT,
            ):
                raise ValidationError(f"Invalid award_type '{award_type}' for {mode_key}.")
            if bonus_stars_val < 0 or stars_val < 0:
                raise ValidationError(f"Practice rule {mode_key} stars and bonus_stars must be >= 0.")
            parsed_practice.append({
                "mode_key": mode_key,
                "label": label[:80],
                "award_type": award_type,
                "bonus_stars": bonus_stars_val,
                "stars": stars_val,
                "is_active": is_active,
            })

    with transaction.atomic():
        settings_obj = StarSettings.get_solo()
        settings_obj.max_stars = max_stars
        settings_obj.practice_min_questions = practice_min_questions
        settings_obj.excluded_course_ids = excluded_course_ids
        settings_obj.updated_by = admin_user
        settings_obj.save()

        for cat_key, cat_ranges in parsed_by_category.items():
            FullLengthStarRange.objects.filter(category=cat_key).delete()
            FullLengthStarRange.objects.bulk_create([
                FullLengthStarRange(
                    category=cat_key,
                    min_score=r["min_score"],
                    max_score=r["max_score"],
                    stars=r["stars"],
                    updated_by=admin_user,
                )
                for r in cat_ranges
            ])

        for pr in parsed_practice:
            PracticeStarRule.objects.update_or_create(
                mode_key=pr["mode_key"],
                defaults={
                    "label": pr["label"],
                    "award_type": pr["award_type"],
                    "bonus_stars": pr["bonus_stars"],
                    "stars": pr["stars"],
                    "is_active": pr["is_active"],
                    "updated_by": admin_user,
                },
            )

    return build_rules_summary(StarSettings.get_solo()), warnings


def is_parent_of_student(parent_user, student_id):
    return StudentMetadata.objects.filter(
        Q(father=parent_user) | Q(mother=parent_user),
        student_id=student_id,
    ).exists()
