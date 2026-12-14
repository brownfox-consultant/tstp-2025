import uuid
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Q, Sum
from django.db.models.functions import Coalesce

from course_manager.models import Course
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


def _is_course_eligible(course, settings_obj):
    excluded_ids = list(getattr(settings_obj, "excluded_course_ids", None) or [])
    if not excluded_ids or not course:
        return True
    return course.id not in excluded_ids


def stars_for_score(course, score, settings_obj=None):
    """
    Map a full-length score to (stars, rule_label) using inclusive bounds.
    Below the lowest range uses the lowest range; above the highest uses the highest range.
    Returns (0, None) if the course is ineligible or no ranges exist.
    """
    settings_obj = settings_obj or StarSettings.get_solo()
    if not _is_course_eligible(course, settings_obj):
        return 0, None

    ranges = list(FullLengthStarRange.objects.order_by("min_score"))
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

    return matched.stars, f"Full Length {matched.min_score}-{matched.max_score}"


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
    ranges = list(FullLengthStarRange.objects.order_by("min_score"))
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
        "practice_min_questions": settings_obj.practice_min_questions,
        "excluded_course_ids": excluded_ids,
        "excluded_courses": excluded_courses,
        "full_length_ranges": [
            {
                "id": r.id,
                "min_score": r.min_score,
                "max_score": r.max_score,
                "stars": r.stars,
            }
            for r in ranges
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
    Requires EXAM, non-sectional, status COMPLETED, not exited mid-exam,
    and every Section sub-section must have SectionStats or all its QuestionAnswers.
    """
    test = test_submission.test
    if test.test_type != Test.EXAM or test.is_sectional_test:
        return False
    if test_submission.status != TestSubmission.COMPLETED:
        return False
    if _was_exited_mid_exam(test_submission):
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


def award_full_length(submission_id):
    """
    Idempotently award Full Length Test stars for a truly finished EXAM submission.
    Returns the created StarLedgerEntry, or None when no award applies.
    """
    submission = (
        TestSubmission.objects.select_related("test", "test__course", "student")
        .filter(pk=submission_id)
        .first()
    )
    if not submission or not _is_full_length_truly_complete(submission):
        return None

    settings_obj = StarSettings.get_solo()
    final_score = compute_full_length_test_score(submission)
    tier_stars, rule_label = stars_for_score(
        submission.test.course, final_score, settings_obj=settings_obj
    )
    if tier_stars <= 0 or not rule_label:
        return None

    idem_key = f"FL:{submission.test_id}:{submission.id}"

    with transaction.atomic():
        student = User.objects.select_for_update().get(pk=submission.student_id)
        if StarLedgerEntry.objects.filter(idempotency_key=idem_key).exists():
            return None

        prior_awarded = (
            StarLedgerEntry.objects.filter(
                student=student,
                test=submission.test,
                entry_type=StarLedgerEntry.EARN,
                source_type=StarLedgerEntry.FULL_LENGTH,
            ).aggregate(total=Coalesce(Sum("stars"), 0))["total"]
            or 0
        )

        delta_before_cap = tier_stars - prior_awarded
        if delta_before_cap <= 0:
            return None

        current_bal = balance(student)
        headroom = max(0, settings_obj.max_stars - current_bal)
        awarded = min(delta_before_cap, headroom)
        if awarded <= 0:
            return None

        reason = (
            f"Best-score upgrade (previous awarded: {prior_awarded})"
            if prior_awarded > 0
            else ""
        )

        try:
            return StarLedgerEntry.objects.create(
                student=student,
                entry_type=StarLedgerEntry.EARN,
                source_type=StarLedgerEntry.FULL_LENGTH,
                stars=awarded,
                stars_before_cap=delta_before_cap,
                test=submission.test,
                test_submission=submission,
                score=final_score,
                rule_label=rule_label,
                idempotency_key=idem_key,
                reason=reason,
            )
        except IntegrityError:
            return None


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


def validate_and_save_rules(admin_user, payload):
    """
    Atomically validate and save StarSettings, FullLengthStarRange rows, and PracticeStarRule rows.
    Returns (rules_summary_dict, warnings_list).
    Raises ValidationError on invalid bounds, gaps, overlaps, or non-zero start.
    """
    settings_data = payload.get("settings") or {}
    ranges_data = payload.get("full_length_ranges")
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

    if not isinstance(ranges_data, list) or not ranges_data:
        raise ValidationError("At least one Full Length star range is required.")

    parsed_ranges = []
    for idx, item in enumerate(ranges_data):
        try:
            min_s = int(item.get("min_score"))
            max_s = int(item.get("max_score"))
            stars_val = int(item.get("stars"))
        except (TypeError, ValueError):
            raise ValidationError(f"Range #{idx + 1} must have integer min_score, max_score, and stars.")
        if min_s < 0 or max_s < 0 or stars_val < 0:
            raise ValidationError(f"Range #{idx + 1} cannot have negative values.")
        if min_s > max_s:
            raise ValidationError(f"Range #{idx + 1} has min_score ({min_s}) > max_score ({max_s}).")
        parsed_ranges.append({"min_score": min_s, "max_score": max_s, "stars": stars_val})

    parsed_ranges.sort(key=lambda r: (r["min_score"], r["max_score"]))

    if parsed_ranges[0]["min_score"] != 0:
        raise ValidationError("The first Full Length score range must start at 0.")

    warnings = []
    for i in range(1, len(parsed_ranges)):
        prev_r = parsed_ranges[i - 1]
        curr_r = parsed_ranges[i]
        expected_min = prev_r["max_score"] + 1
        if curr_r["min_score"] < expected_min:
            raise ValidationError(
                f"Overlapping ranges: {prev_r['min_score']}-{prev_r['max_score']} and {curr_r['min_score']}-{curr_r['max_score']}."
            )
        if curr_r["min_score"] > expected_min:
            raise ValidationError(
                f"Gap between ranges: {prev_r['min_score']}-{prev_r['max_score']} and {curr_r['min_score']}-{curr_r['max_score']}."
            )
        if curr_r["stars"] < prev_r["stars"]:
            warnings.append(
                f"Stars decrease from {prev_r['stars']} ({prev_r['min_score']}-{prev_r['max_score']}) to {curr_r['stars']} ({curr_r['min_score']}-{curr_r['max_score']})."
            )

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

        FullLengthStarRange.objects.all().delete()
        FullLengthStarRange.objects.bulk_create([
            FullLengthStarRange(
                min_score=r["min_score"],
                max_score=r["max_score"],
                stars=r["stars"],
                updated_by=admin_user,
            )
            for r in parsed_ranges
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
