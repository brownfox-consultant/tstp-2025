import uuid
from datetime import timedelta
from zoneinfo import ZoneInfo

from django.conf import settings as django_settings
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Count, Max, Min, Q, Sum
from django.db.models.functions import Coalesce
from django.utils import timezone

from course_manager.models import CombinedScore, Course, CourseEnrollment, Question
from test_manager.models import (
    PracticeQuestionAnswer,
    PracticeTest,
    PracticeTestResult,
    QuestionAnswer,
    Result,
    Section,
    SectionStats,
    Test,
    TestNavigationHistory,
    TestSubmission,
)
from test_manager.scoring import (
    get_submission_section_question_ids,
    lookup_combined_subject_score,
)
from user_manager.models import StudentMetadata, User

from .models import (
    FullLengthStarRange,
    PracticeStarRule,
    StarLedgerEntry,
    StarRedemption,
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


def _compute_result_page_full_length_score(test_submission):
    """
    Compute the exact final scaled total_score displayed on the Full Length Test result page
    (ResultViewSet.get_details): counts correct answers per slot in question_ids and performs
    the same CombinedScore lookup per subject.
    """
    try:
        result = test_submission.result
    except Result.DoesNotExist:
        return 0

    if not result:
        return 0

    test = test_submission.test
    sections = (
        Section.objects.filter(test=test)
        .select_related("course_subject", "course_subject__subject")
        .order_by("order")
    )

    subjects_map = {}
    for section in sections:
        subj_id = section.course_subject_id
        if subj_id not in subjects_map:
            subjects_map[subj_id] = {
                "course_subject": section.course_subject,
                "sections": [],
            }
        subjects_map[subj_id]["sections"].append(section)

    total_score = 0
    for subj_id, subject_info in subjects_map.items():
        course_subject = subject_info["course_subject"]
        section_1_score = 0
        section_2_score = 0

        for section in subject_info["sections"]:
            for sub_section in section.sub_sections or []:
                question_ids = get_submission_section_question_ids(
                    test_submission, subj_id, sub_section
                )
                if not question_ids:
                    continue

                valid_qids = set(
                    Question.objects.filter(id__in=question_ids).values_list(
                        "id", flat=True
                    )
                )
                question_answers = {
                    qa.question_id: qa
                    for qa in QuestionAnswer.objects.filter(
                        result=result,
                        course_subject_id=subj_id,
                        section_id=sub_section["id"],
                        question_id__in=question_ids,
                    )
                }

                section_correct_count = 0
                for qid in question_ids:
                    if qid not in valid_qids:
                        continue
                    qa = question_answers.get(qid)
                    if qa and qa.is_correct:
                        section_correct_count += 1

                if sub_section.get("id") == 1:
                    section_1_score = section_correct_count
                else:
                    section_2_score = section_correct_count

        score_record = lookup_combined_subject_score(
            course_subject.subject.name,
            section_1_score,
            section_2_score,
        )
        if score_record:
            total_score += score_record.total_score

    return total_score


def compute_effective_full_length_score(submission, category):
    """
    Return (raw_score, evaluation_score, target_max):
    - BOTH_SUBJECTS: normalizes to 1600 only if the course/test max score < 1600.
    - SINGLE_SUBJECT: uses raw CombinedScore unchanged (max 800).
    - SINGLE_SUBJECT_SINGLE_SECTION: normalizes single-section CombinedScore onto 400 scale.
    """
    raw_score = _compute_result_page_full_length_score(submission)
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

    earned_filter = Q(entry_type__in=[StarLedgerEntry.EARN, StarLedgerEntry.ADJUSTMENT])
    agg = entries_qs.aggregate(
        total_balance=Coalesce(Sum("stars"), 0),
        lifetime_earned_stars=Coalesce(Sum("stars", filter=earned_filter), 0),
        redeemed_signed=Coalesce(Sum("stars", filter=Q(entry_type=StarLedgerEntry.REDEEM)), 0),
        full_length_stars=Coalesce(
            Sum("stars", filter=earned_filter & Q(source_type=StarLedgerEntry.FULL_LENGTH)), 0
        ),
        practice_stars=Coalesce(
            Sum("stars", filter=earned_filter & Q(source_type=StarLedgerEntry.PRACTICE)), 0
        ),
        manual_stars=Coalesce(
            Sum("stars", filter=earned_filter & Q(source_type=StarLedgerEntry.MANUAL)), 0
        ),
    )

    redeem_agg = StarRedemption.objects.filter(student=student).aggregate(
        pending_stars=Coalesce(
            Sum("stars_requested", filter=Q(status=StarRedemption.PENDING)), 0
        ),
        pending_count=Count("id", filter=Q(status=StarRedemption.PENDING)),
        approved_count=Count("id", filter=Q(status=StarRedemption.APPROVED)),
    )

    current_balance = agg["total_balance"] or 0
    lifetime_earned_stars = agg["lifetime_earned_stars"] or 0
    total_redeemed_stars = abs(agg["redeemed_signed"] or 0)
    pending_redeem_stars = redeem_agg["pending_stars"] or 0
    pending_redemptions_count = redeem_agg["pending_count"] or 0
    redemptions_count = redeem_agg["approved_count"] or 0
    available_to_redeem = max(0, current_balance - pending_redeem_stars)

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
        "lifetime_earned_stars": lifetime_earned_stars,
        "total_redeemed_stars": total_redeemed_stars,
        "redemptions_count": redemptions_count,
        "pending_redeem_stars": pending_redeem_stars,
        "pending_redemptions_count": pending_redemptions_count,
        "available_to_redeem": available_to_redeem,
        "available_rewards_count": available_to_redeem // max_stars,
        "max_stars": max_stars,
        "progress_percent": progress_percent,
        "stars_to_go": stars_to_go,
        "redeem_enabled": available_to_redeem >= max_stars,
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
        has_existing_ledger = StarLedgerEntry.objects.filter(
            test_submission=test_submission,
            source_type=StarLedgerEntry.FULL_LENGTH,
        ).exists()
        if not has_existing_ledger:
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
    Uncapped per Option A: students continue earning above the redemption threshold.
    """
    if _was_exited_mid_exam(submission):
        return None

    bonus_idem_key = f"FL_BONUS:{student.id}:{submission.test_id}"
    if StarLedgerEntry.objects.filter(idempotency_key=bonus_idem_key).exists():
        return None

    awarded = FULL_LENGTH_COMPLETION_BONUS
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


def _compute_delta_award(delta_before_cap, current_bal, max_stars=None):
    """Return (awarded_stars, entry_type) without capping positive earnings above threshold, while keeping balance >= 0."""
    if delta_before_cap > 0:
        return delta_before_cap, StarLedgerEntry.EARN
    return max(delta_before_cap, -current_bal), StarLedgerEntry.ADJUSTMENT


def format_full_length_breakdown_label(rule_label, is_bonus=False):
    """Format a Full Length rule_label into a clear student-facing breakdown label."""
    if is_bonus or rule_label == "Full Length Completion Bonus":
        return "Full Length Test Completion Bonus"
    if not rule_label:
        return "Full Length Test"
    if rule_label.startswith("Full Length (") and ") " in rule_label:
        cat_end = rule_label.index(") ")
        cat_name = rule_label[len("Full Length ("):cat_end]
        range_part = rule_label[cat_end + 2 :].replace("-", "\u2013")
        return f"Full Length Test ({cat_name}, {range_part} score range)"
    if rule_label.startswith("Full Length "):
        range_part = rule_label[len("Full Length "):].replace("-", "\u2013")
        return f"Full Length Test ({range_part} score range)"
    return rule_label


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
        existing_base_score = StarLedgerEntry.objects.filter(idempotency_key=idem_key).exists()

        if not existing_base_score:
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
                awarded, entry_type = _compute_delta_award(
                    delta_before_cap, balance(student), settings_obj.max_stars
                )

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
                        # Anchor retroactive answer-key awards (when original score was 0) to submission's period
                        anchor_dt = None
                        prior_sub_entry = (
                            StarLedgerEntry.objects.filter(
                                student=student,
                                test=submission.test,
                                test_submission=submission,
                                source_type=StarLedgerEntry.FULL_LENGTH,
                            )
                            .order_by("id")
                            .first()
                        )
                        if prior_sub_entry:
                            anchor_dt = prior_sub_entry.period_anchor_at or prior_sub_entry.created_at
                        elif (
                            submission.completion_date
                            and (timezone.now() - submission.completion_date).total_seconds() > 3600
                        ):
                            anchor_dt = submission.completion_date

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
                            period_anchor_at=anchor_dt,
                        )
                    except IntegrityError:
                        score_entry = None
        else:
            # Reconcile only if the submission's settled final result score differs from what was stored earlier
            # (e.g., race where award_full_length ran before the final take-test write committed)
            sub_entries = list(
                StarLedgerEntry.objects.filter(
                    student=student,
                    test=submission.test,
                    test_submission=submission,
                    source_type=StarLedgerEntry.FULL_LENGTH,
                ).order_by("id")
            )
            if sub_entries:
                max_sub_entry_id = sub_entries[-1].id
                superseded_by_later_attempt = StarLedgerEntry.objects.filter(
                    student=student,
                    test=submission.test,
                    source_type=StarLedgerEntry.FULL_LENGTH,
                    id__gt=max_sub_entry_id,
                ).exists()

                if not superseded_by_later_attempt:
                    score_rows = [
                        e for e in sub_entries if not (e.idempotency_key or "").startswith("FL_BONUS:")
                    ]
                    recorded_score = (
                        score_rows[-1].score if score_rows else sub_entries[-1].score
                    )
                    if recorded_score is not None and recorded_score != raw_score:
                        StarLedgerEntry.objects.filter(
                            id__in=[e.id for e in sub_entries if e.score != raw_score]
                        ).update(score=raw_score)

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
                        if raw_score < recorded_score and delta_before_cap > 0:
                            delta_before_cap = 0

                        sync_seq = (
                            sum(
                                1
                                for e in sub_entries
                                if (e.idempotency_key or "").startswith("FL_SYNC:")
                            )
                            + 1
                        )
                        sync_idem_key = (
                            f"FL_SYNC:{submission.test_id}:{submission.id}:{sync_seq}:{raw_score}"
                        )
                        if delta_before_cap != 0 and not StarLedgerEntry.objects.filter(
                            idempotency_key=sync_idem_key
                        ).exists():
                            awarded, entry_type = _compute_delta_award(
                                delta_before_cap, balance(student), settings_obj.max_stars
                            )

                            if (delta_before_cap > 0 and awarded > 0) or (
                                delta_before_cap < 0 and awarded < 0
                            ):
                                reason = (
                                    f"Final result score sync ({recorded_score} to {raw_score})"
                                )
                                if eval_score != raw_score:
                                    reason = (
                                        f"Normalized score: {eval_score}/{target_max} | {reason}"
                                    )
                                try:
                                    origin_entry = score_rows[0] if score_rows else sub_entries[0]
                                    anchor_dt = (
                                        origin_entry.period_anchor_at or origin_entry.created_at
                                    )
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
                                        idempotency_key=sync_idem_key,
                                        reason=reason[:255],
                                        period_anchor_at=anchor_dt,
                                    )
                                except IntegrityError:
                                    score_entry = None

        # Keep existing bonus entry score synced if a 0-star tier initially created only FL_BONUS with a stale score
        StarLedgerEntry.objects.filter(
            student=student,
            test=submission.test,
            test_submission=submission,
            idempotency_key=f"FL_BONUS:{student.id}:{submission.test_id}",
        ).exclude(score=raw_score).update(score=raw_score)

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


def _evaluate_practice_stars(practice_test, result, rule, settings_obj):
    """Compute (raw_stars, correct_count_val, rule_label) for a completed eligible PracticeTest."""
    total_started_questions = PracticeQuestionAnswer.objects.filter(
        practice_test_result=result,
    ).count()
    answered_count = PracticeQuestionAnswer.objects.filter(
        practice_test_result=result,
        is_skipped=False,
    ).count()

    min_questions = settings_obj.practice_min_questions
    if total_started_questions < min_questions or answered_count < min_questions:
        return None, None, None

    correct_count_val = None
    if rule.award_type == PracticeStarRule.BONUS_PER_CORRECT:
        correct_count = PracticeQuestionAnswer.objects.filter(
            practice_test_result=result,
            is_correct=True,
            is_skipped=False,
        ).count()
        raw_stars = rule.bonus_stars + (correct_count * rule.stars)
        if raw_stars <= 0:
            return None, None, None
        correct_count_val = correct_count
        rule_label = (
            f"Practice: {rule.label} "
            f"({rule.bonus_stars} bonus + {rule.stars}/correct x {correct_count})"
        )
    elif rule.award_type == PracticeStarRule.FLAT:
        if rule.stars <= 0:
            return None, None, None
        raw_stars = rule.stars
        rule_label = f"Practice: {rule.label} ({rule.stars} flat)"
    else:
        if rule.stars <= 0:
            return None, None, None
        first_time_correct = _count_first_time_correct_practice_questions(
            practice_test, result
        )
        if first_time_correct <= 0:
            return None, None, None
        raw_stars = first_time_correct * rule.stars
        correct_count_val = first_time_correct
        rule_label = f"Practice: {rule.label} ({rule.stars}/correct x {first_time_correct})"

    return raw_stars, correct_count_val, rule_label


def award_practice(practice_test_id, anchor_to_completion=False):
    """
    Idempotently award Practice Test stars for a COMPLETED PracticeTest.
    Eligibility requires starting with >= practice_min_questions and attempting >= practice_min_questions.
    Unknown or inactive modes award 0 stars. Uncapped per Option A.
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

        raw_stars, correct_count_val, rule_label = _evaluate_practice_stars(
            practice_test, result, rule, settings_obj
        )
        if not raw_stars or raw_stars <= 0:
            return None

        awarded = raw_stars
        anchor_dt = None
        if anchor_to_completion:
            anchor_dt = (
                getattr(result, "updated_at", None)
                or practice_test.updated_at
                or practice_test.created_at
            )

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
                period_anchor_at=anchor_dt,
            )
        except IntegrityError:
            return None


def sync_practice_after_question_edit(practice_test_id):
    """
    Reconcile Practice Test stars & correct_count after a question's answer key is updated.
    Adjusts only the delta via an append-only ledger entry without duplicating prior awards.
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

    with transaction.atomic():
        student = User.objects.select_for_update().get(pk=practice_test.student_id)
        existing_entries = list(
            StarLedgerEntry.objects.filter(
                student=student,
                practice_test=practice_test,
                source_type=StarLedgerEntry.PRACTICE,
            ).order_by("id")
        )
        if not existing_entries:
            return award_practice(practice_test.id, anchor_to_completion=True)

        raw_stars, correct_count_val, rule_label = _evaluate_practice_stars(
            practice_test, result, rule, settings_obj
        )
        if raw_stars is None:
            return None

        recorded_correct = existing_entries[-1].correct_count
        prior_awarded = sum(e.stars for e in existing_entries)

        if recorded_correct == correct_count_val and raw_stars == prior_awarded:
            return None

        if correct_count_val is not None:
            StarLedgerEntry.objects.filter(
                id__in=[e.id for e in existing_entries if e.correct_count != correct_count_val]
            ).update(correct_count=correct_count_val)

        delta_before_cap = raw_stars - prior_awarded
        if (
            correct_count_val is not None
            and recorded_correct is not None
            and correct_count_val < recorded_correct
            and delta_before_cap > 0
        ):
            delta_before_cap = 0

        if delta_before_cap == 0:
            return None

        sync_seq = (
            sum(
                1
                for e in existing_entries
                if (e.idempotency_key or "").startswith("PT_SYNC:")
            )
            + 1
        )
        sync_idem_key = f"PT_SYNC:{practice_test.id}:{sync_seq}:{raw_stars}"
        if StarLedgerEntry.objects.filter(idempotency_key=sync_idem_key).exists():
            return None

        awarded, entry_type = _compute_delta_award(
            delta_before_cap, balance(student), settings_obj.max_stars
        )
        if (delta_before_cap > 0 and awarded <= 0) or (delta_before_cap < 0 and awarded >= 0):
            return None

        reason = (
            f"Question answer key updated: correct answers {recorded_correct} to {correct_count_val}"
            if recorded_correct is not None and correct_count_val is not None
            else "Question answer key updated: practice score synced"
        )
        try:
            anchor_dt = existing_entries[0].period_anchor_at or existing_entries[0].created_at
            return StarLedgerEntry.objects.create(
                student=student,
                entry_type=entry_type,
                source_type=StarLedgerEntry.PRACTICE,
                stars=awarded,
                stars_before_cap=delta_before_cap,
                practice_test=practice_test,
                correct_count=correct_count_val,
                rule_label=rule_label,
                idempotency_key=sync_idem_key,
                reason=reason[:255],
                period_anchor_at=anchor_dt,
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

    with transaction.atomic():
        locked_student = User.objects.select_for_update().get(pk=student.pk)
        current_bal = balance(locked_student)

        if stars_int > 0:
            effective = stars_int
            entry_type = StarLedgerEntry.ADJUSTMENT
        else:
            effective = max(stars_int, -current_bal)
            entry_type = StarLedgerEntry.ADJUSTMENT
            if effective == 0:
                raise ValidationError("Student balance is already 0 and cannot go negative.")

        return StarLedgerEntry.objects.create(
            student=locked_student,
            entry_type=entry_type,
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


DEFAULT_PRACTICE_MIN_QUESTIONS = 5

DEFAULT_FULL_LENGTH_RANGES_BY_CATEGORY = {
    FullLengthStarRange.BOTH_SUBJECTS: [
        {"min_score": 0, "max_score": 800, "stars": 0},
        {"min_score": 801, "max_score": 1000, "stars": 200},
        {"min_score": 1001, "max_score": 1200, "stars": 400},
        {"min_score": 1201, "max_score": 1300, "stars": 600},
        {"min_score": 1301, "max_score": 1400, "stars": 800},
        {"min_score": 1401, "max_score": 1500, "stars": 900},
        {"min_score": 1501, "max_score": 1600, "stars": 1000},
    ],
    FullLengthStarRange.SINGLE_SUBJECT: [
        {"min_score": 0, "max_score": 400, "stars": 0},
        {"min_score": 401, "max_score": 500, "stars": 50},
        {"min_score": 501, "max_score": 600, "stars": 100},
        {"min_score": 601, "max_score": 650, "stars": 150},
        {"min_score": 651, "max_score": 700, "stars": 200},
        {"min_score": 701, "max_score": 750, "stars": 225},
        {"min_score": 751, "max_score": 800, "stars": 250},
    ],
    FullLengthStarRange.SINGLE_SUBJECT_SINGLE_SECTION: [
        {"min_score": 0, "max_score": 200, "stars": 0},
        {"min_score": 201, "max_score": 250, "stars": 25},
        {"min_score": 251, "max_score": 300, "stars": 50},
        {"min_score": 301, "max_score": 325, "stars": 75},
        {"min_score": 326, "max_score": 350, "stars": 100},
        {"min_score": 351, "max_score": 375, "stars": 113},
        {"min_score": 376, "max_score": 400, "stars": 125},
    ],
}

DEFAULT_PRACTICE_RULES = [
    {
        "mode_key": "UNANSWERED",
        "label": "Unanswered Only",
        "award_type": PracticeStarRule.BONUS_PER_CORRECT,
        "bonus_stars": 5,
        "stars": 1,
        "is_active": True,
    },
    {
        "mode_key": "INCORRECT",
        "label": "Reattempt (Incorrectly Answered Only)",
        "award_type": PracticeStarRule.BONUS_PER_CORRECT,
        "bonus_stars": 5,
        "stars": 1,
        "is_active": True,
    },
    {
        "mode_key": "BOTH",
        "label": "Answered + Unanswered",
        "award_type": PracticeStarRule.BONUS_PER_CORRECT,
        "bonus_stars": 5,
        "stars": 1,
        "is_active": True,
    },
]


def get_rules_customized_flags(settings_obj=None):
    """Return per-section flags indicating which saved rules differ from system defaults."""
    settings_obj = settings_obj or StarSettings.get_solo()
    fl_flags = {}
    for cat_key, default_list in DEFAULT_FULL_LENGTH_RANGES_BY_CATEGORY.items():
        current_rows = list(
            FullLengthStarRange.objects.filter(category=cat_key)
            .order_by("min_score", "max_score")
            .values("min_score", "max_score", "stars")
        )
        fl_flags[cat_key] = current_rows != default_list

    practice_customized = int(settings_obj.practice_min_questions or 0) != DEFAULT_PRACTICE_MIN_QUESTIONS
    if not practice_customized:
        current_practice = {
            row["mode_key"]: row
            for row in PracticeStarRule.objects.all().values(
                "mode_key", "label", "award_type", "bonus_stars", "stars", "is_active"
            )
        }
        if len(current_practice) != len(DEFAULT_PRACTICE_RULES):
            practice_customized = True
        else:
            for default_pr in DEFAULT_PRACTICE_RULES:
                if current_practice.get(default_pr["mode_key"]) != default_pr:
                    practice_customized = True
                    break

    return {
        "full_length_by_category": fl_flags,
        "practice": practice_customized,
        "any": any(fl_flags.values()) or practice_customized,
    }


def is_rules_customized(settings_obj=None):
    """Return True if current saved Full Length ranges or Practice rules differ from system defaults."""
    return get_rules_customized_flags(settings_obj)["any"]


def reset_rules_to_default(admin_user, scope="all", category=None):
    """Restore Full Length Score Ranges (all or single category) and/or Practice Test Rules to system defaults."""
    scope_clean = (scope or "all").strip().lower()
    if scope_clean not in ("all", "full_length", "practice"):
        raise ValidationError("Invalid reset scope. Use 'all', 'full_length', or 'practice'.")

    if scope_clean == "full_length":
        if not category or category not in DEFAULT_FULL_LENGTH_RANGES_BY_CATEGORY:
            raise ValidationError("Invalid Full Length category for reset.")
        categories_to_reset = [category]
        reset_practice = False
    elif scope_clean == "practice":
        categories_to_reset = []
        reset_practice = True
    else:
        categories_to_reset = list(DEFAULT_FULL_LENGTH_RANGES_BY_CATEGORY.keys())
        reset_practice = True

    with transaction.atomic():
        if reset_practice:
            settings_obj = StarSettings.get_solo()
            settings_obj.practice_min_questions = DEFAULT_PRACTICE_MIN_QUESTIONS
            settings_obj.updated_by = admin_user
            settings_obj.save(update_fields=["practice_min_questions", "updated_by", "updated_at"])

            valid_modes = {pr["mode_key"] for pr in DEFAULT_PRACTICE_RULES}
            PracticeStarRule.objects.exclude(mode_key__in=valid_modes).delete()
            for pr in DEFAULT_PRACTICE_RULES:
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

        for cat_key in categories_to_reset:
            default_ranges = DEFAULT_FULL_LENGTH_RANGES_BY_CATEGORY[cat_key]
            FullLengthStarRange.objects.filter(category=cat_key).delete()
            FullLengthStarRange.objects.bulk_create([
                FullLengthStarRange(
                    category=cat_key,
                    min_score=r["min_score"],
                    max_score=r["max_score"],
                    stars=r["stars"],
                    updated_by=admin_user,
                )
                for r in default_ranges
            ])

    return build_rules_summary(StarSettings.get_solo())


def is_parent_of_student(parent_user, student_id):
    return StudentMetadata.objects.filter(
        Q(father=parent_user) | Q(mother=parent_user),
        student_id=student_id,
    ).exists()


def request_redemption(student, reward_note=""):
    """
    Immediately redeem `settings.max_stars` (default 5,000) stars for a student
    without waiting for admin approval.
    Deducts `-cost` via an append-only REDEEM ledger entry while preserving lifetime earned stars.
    """
    note_clean = (reward_note or "").strip()[:255]
    with transaction.atomic():
        locked_student = User.objects.select_for_update().get(pk=student.pk)
        settings_obj = StarSettings.get_solo()
        cost = max(1, settings_obj.max_stars)

        curr_bal = balance(locked_student)
        if curr_bal < cost:
            raise ValidationError(
                f"You need at least {cost:,} stars to redeem a reward "
                f"(current balance: {curr_bal:,})."
            )

        now = timezone.now()
        redemption = StarRedemption.objects.create(
            student=locked_student,
            stars_requested=cost,
            status=StarRedemption.APPROVED,
            reward_note=note_clean,
            reviewed_at=now,
        )

        reason_text = (note_clean or "Reward redeemed")[:255]
        ledger_entry = StarLedgerEntry.objects.create(
            student=locked_student,
            entry_type=StarLedgerEntry.REDEEM,
            source_type=StarLedgerEntry.MANUAL,
            stars=-cost,
            stars_before_cap=-cost,
            rule_label=f"Reward Redemption ({cost:,} stars)",
            idempotency_key=f"REDEEM:{redemption.id}",
            reason=reason_text,
            created_by=locked_student,
        )

        redemption.ledger_entry = ledger_entry
        redemption.save(update_fields=["ledger_entry", "updated_at"])
        return redemption


def review_redemption(admin_user, redemption_id, action, admin_note=""):
    raise ValidationError(
        "Admin approval is not required; students redeem stars directly."
    )


def _institute_tz():
    tz_name = getattr(django_settings, "TIME_ZONE", "Asia/Kolkata") or "Asia/Kolkata"
    return ZoneInfo(tz_name)


WEEK_START_WEEKDAY = 2  # Wednesday (Monday=0 .. Sunday=6)


def _format_day_short(dt):
    return f"{dt.strftime('%b')} {dt.day}"


def _wed_week_start_dt(dt_local):
    """Return Wednesday 00:00:00 of the Wednesday-Tuesday week containing dt_local."""
    day_start = dt_local.replace(hour=0, minute=0, second=0, microsecond=0)
    offset = (day_start.weekday() - WEEK_START_WEEKDAY) % 7
    return day_start - timedelta(days=offset)


def _get_period_bounds(period, reference_dt=None):
    tz = _institute_tz()
    now_local = timezone.localtime(reference_dt or timezone.now(), tz)
    day_start = now_local.replace(hour=0, minute=0, second=0, microsecond=0)

    if period == "monthly":
        curr_start = day_start.replace(day=1)
        curr_end = (curr_start + timedelta(days=32)).replace(day=1)
        prev_end = curr_start
        prev_start = (curr_start - timedelta(days=1)).replace(day=1)
        curr_label = f"This Month ({curr_start.strftime('%B %Y')})"
        prev_label = f"Last Month ({prev_start.strftime('%B %Y')})"
        reset_hint = "Resets on the 1st of every month"
    else:
        curr_start = _wed_week_start_dt(now_local)
        curr_end = curr_start + timedelta(days=7)
        prev_end = curr_start
        prev_start = curr_start - timedelta(days=7)
        curr_end_disp = curr_end - timedelta(seconds=1)
        prev_end_disp = prev_end - timedelta(seconds=1)
        curr_label = f"This Week ({_format_day_short(curr_start)} – {_format_day_short(curr_end_disp)})"
        prev_label = f"Last Week ({_format_day_short(prev_start)} – {_format_day_short(prev_end_disp)})"
        reset_hint = "Resets every Wednesday at 12:00 AM"

    return {
        "curr_start": curr_start,
        "curr_end": curr_end,
        "curr_label": curr_label,
        "prev_start": prev_start,
        "prev_end": prev_end,
        "prev_label": prev_label,
        "reset_hint": reset_hint,
        "now_local": now_local,
    }


def _aggregate_period_rankings(start_dt, end_dt, course_id=None):
    """
    Aggregate active students' net earned test stars within [start_dt, end_dt),
    honoring period_anchor_at so late answer-key syncs count in the test's original period.
    Excludes REDEEM and MANUAL entries. Deterministic tie-breaking:
      1. period_stars DESC
      2. tests_count DESC
      3. achieved_at ASC (earlier achiever wins tie)
      4. student_id ASC
    """
    qs = (
        StarLedgerEntry.objects.filter(
            entry_type__in=[StarLedgerEntry.EARN, StarLedgerEntry.ADJUSTMENT],
            source_type__in=[StarLedgerEntry.FULL_LENGTH, StarLedgerEntry.PRACTICE],
            student__is_active=True,
            student__role__name__iexact="student",
        )
        .annotate(effective_at=Coalesce("period_anchor_at", "created_at"))
        .filter(effective_at__gte=start_dt, effective_at__lt=end_dt)
    )

    if course_id is not None:
        enrolled_ids = CourseEnrollment.objects.filter(course_id=course_id).values_list(
            "student_id", flat=True
        )
        qs = qs.filter(student_id__in=enrolled_ids)

    rows = list(
        qs.values("student_id").annotate(
            period_stars=Coalesce(Sum("stars"), 0),
            fl_stars=Coalesce(
                Sum("stars", filter=Q(source_type=StarLedgerEntry.FULL_LENGTH)), 0
            ),
            practice_stars=Coalesce(
                Sum("stars", filter=Q(source_type=StarLedgerEntry.PRACTICE)), 0
            ),
            fl_tests=Count(
                "test_submission_id",
                distinct=True,
                filter=Q(source_type=StarLedgerEntry.FULL_LENGTH, test_submission__isnull=False),
            ),
            pt_tests=Count(
                "practice_test_id",
                distinct=True,
                filter=Q(source_type=StarLedgerEntry.PRACTICE, practice_test__isnull=False),
            ),
            achieved_at=Max("effective_at"),
        )
    )

    positive_rows = [r for r in rows if (r.get("period_stars") or 0) > 0]
    for r in positive_rows:
        r["tests_count"] = (r.get("fl_tests") or 0) + (r.get("pt_tests") or 0)

    positive_rows.sort(
        key=lambda r: (
            -(r["period_stars"] or 0),
            -(r["tests_count"] or 0),
            r["achieved_at"],
            r["student_id"],
        )
    )
    return positive_rows


def _student_streak_weeks_map(student_ids, reference_dt=None):
    """
    Compute consecutive weekly participation streaks (weeks with net > 0 test stars)
    for a list of student IDs in one DB query.
    Graceful on a brand-new week: if a student hasn't scored in the current week yet,
    streak starts counting backwards from last week so active streaks stay alive mid-week.
    """
    if not student_ids:
        return {}

    tz = _institute_tz()
    now_local = timezone.localtime(reference_dt or timezone.now(), tz)
    curr_week_start = _wed_week_start_dt(now_local)
    lookback_start = curr_week_start - timedelta(weeks=26)

    entries = (
        StarLedgerEntry.objects.filter(
            student_id__in=student_ids,
            entry_type__in=[StarLedgerEntry.EARN, StarLedgerEntry.ADJUSTMENT],
            source_type__in=[StarLedgerEntry.FULL_LENGTH, StarLedgerEntry.PRACTICE],
        )
        .annotate(effective_at=Coalesce("period_anchor_at", "created_at"))
        .filter(effective_at__gte=lookback_start, effective_at__lt=curr_week_start + timedelta(days=7))
        .values_list("student_id", "effective_at", "stars")
    )

    week_totals = {sid: {} for sid in student_ids}
    for sid, eff_dt, stars_val in entries:
        local_dt = timezone.localtime(eff_dt, tz)
        wk_start = _wed_week_start_dt(local_dt).date()
        week_totals.setdefault(sid, {})
        week_totals[sid][wk_start] = week_totals[sid].get(wk_start, 0) + (stars_val or 0)

    curr_wk_date = curr_week_start.date()
    prev_wk_date = (curr_week_start - timedelta(weeks=1)).date()
    streaks = {}
    for sid in student_ids:
        totals = week_totals.get(sid, {})
        if totals.get(curr_wk_date, 0) > 0:
            cursor = curr_wk_date
        elif totals.get(prev_wk_date, 0) > 0:
            cursor = prev_wk_date
        else:
            streaks[sid] = 0
            continue

        count = 0
        while totals.get(cursor, 0) > 0 and count < 27:
            count += 1
            cursor = cursor - timedelta(weeks=1)
        streaks[sid] = count
    return streaks


def _format_board_display_name(user):
    raw_name = (getattr(user, "name", None) or "").strip()
    if raw_name:
        return raw_name
    return f"Student #{user.id}"


def _initials_from_name(name):
    parts = [p for p in (name or "").strip().split() if p]
    if not parts:
        return "ST"
    if len(parts) == 1:
        return parts[0][:2].upper()
    return (parts[0][0] + parts[-1][0]).upper()


def get_top_scorer_board(viewer, period="weekly", course_id=None, reference_dt=None):
    """
    Build the Top 3 Scorer Board payload for Student, Parent, Faculty, and Admin viewers.
    Privacy-safe: exposes Top 3 only (never emails, phones, or ranks #4+ of peers).
    Students see their own rank/gap; Parents see linked children's standing; Staff see active scorer count.
    """
    from .permissions import (
        is_stars_admin,
        is_stars_faculty,
        is_stars_parent,
        is_stars_student,
    )

    period_key = "monthly" if (period or "").strip().lower() == "monthly" else "weekly"
    bounds = _get_period_bounds(period_key, reference_dt=reference_dt)

    rankings = _aggregate_period_rankings(
        bounds["curr_start"], bounds["curr_end"], course_id=course_id
    )
    prev_rankings = _aggregate_period_rankings(
        bounds["prev_start"], bounds["prev_end"], course_id=course_id
    )

    viewer_is_student = is_stars_student(viewer)
    viewer_is_parent = is_stars_parent(viewer)
    viewer_is_staff = is_stars_admin(viewer) or is_stars_faculty(viewer)

    linked_child_ids = []
    if viewer_is_parent:
        linked_child_ids = list(
            StudentMetadata.objects.filter(
                Q(father=viewer) | Q(mother=viewer),
                student__is_active=True,
            )
            .values_list("student_id", flat=True)
            .distinct()
        )
    linked_child_set = set(linked_child_ids)

    top_rows = rankings[:3]
    top_ids = [r["student_id"] for r in top_rows]

    user_ids_to_load = set(top_ids)
    if prev_rankings:
        user_ids_to_load.add(prev_rankings[0]["student_id"])
    if linked_child_ids:
        user_ids_to_load.update(linked_child_ids)

    users_map = {
        u.id: u
        for u in User.objects.filter(id__in=user_ids_to_load, is_active=True)
    }

    enrollments = (
        CourseEnrollment.objects.filter(student_id__in=top_ids)
        .select_related("course")
        .order_by("course__name")
    )
    courses_map = {}
    for enr in enrollments:
        courses_map.setdefault(enr.student_id, []).append(
            {"id": enr.course_id, "name": enr.course.name}
        )

    top_3 = []
    for idx, row in enumerate(top_rows, start=1):
        sid = row["student_id"]
        stu = users_map.get(sid)
        display_name = _format_board_display_name(stu) if stu else f"Student #{sid}"
        top_3.append(
            {
                "rank": idx,
                "student_id": sid,
                "display_name": display_name,
                "initials": _initials_from_name(display_name),
                "courses": courses_map.get(sid, []),
                "stars": row["period_stars"],
                "full_length_stars": row["fl_stars"],
                "practice_stars": row["practice_stars"],
                "tests_count": row["tests_count"],
                "is_self": bool(viewer_is_student and sid == viewer.id),
                "is_linked_child": bool(viewer_is_parent and sid in linked_child_set),
            }
        )

    previous_winner = None
    if prev_rankings:
        prev_row = prev_rankings[0]
        prev_stu = users_map.get(prev_row["student_id"])
        if prev_stu:
            previous_winner = {
                "period_label": bounds["prev_label"],
                "display_name": _format_board_display_name(prev_stu),
                "stars": prev_row["period_stars"],
            }

    rank_lookup = {
        row["student_id"]: (idx, row)
        for idx, row in enumerate(rankings, start=1)
    }
    prev_rank_lookup = {
        row["student_id"]: idx
        for idx, row in enumerate(prev_rankings, start=1)
    }
    third_stars = top_3[2]["stars"] if len(top_3) >= 3 else 0

    def _build_standing(student_id):
        hit = rank_lookup.get(student_id)
        if hit:
            r_num, r_data = hit
            p_stars = r_data["period_stars"]
            t_count = r_data["tests_count"]
        else:
            r_num = None
            p_stars = 0
            t_count = 0

        prev_rank = prev_rank_lookup.get(student_id)
        if r_num is not None and prev_rank is not None:
            rank_change = prev_rank - r_num
            if rank_change > 0:
                rank_direction = "up"
            elif rank_change < 0:
                rank_direction = "down"
            else:
                rank_direction = "same"
        elif r_num is not None and prev_rank is None:
            rank_change = None
            rank_direction = "new"
        elif r_num is None and prev_rank is not None:
            rank_change = None
            rank_direction = "down"
        else:
            rank_change = None
            rank_direction = "none"

        in_top_3 = bool(r_num is not None and r_num <= 3)
        if in_top_3:
            stars_to_top_3 = 0
        elif len(top_3) < 3:
            stars_to_top_3 = 1 if p_stars == 0 else 0
        else:
            stars_to_top_3 = max(1, (third_stars - p_stars) + 1)

        return {
            "student_id": student_id,
            "rank": r_num,
            "previous_rank": prev_rank,
            "rank_change": rank_change,
            "rank_direction": rank_direction,
            "stars": p_stars,
            "tests_count": t_count,
            "in_top_3": in_top_3,
            "stars_to_top_3": stars_to_top_3,
        }

    my_standing = None
    children_standing = []

    if viewer_is_student:
        streaks = _student_streak_weeks_map([viewer.id], reference_dt=reference_dt)
        st = _build_standing(viewer.id)
        st["streak_weeks"] = streaks.get(viewer.id, 0)
        my_standing = st
    elif viewer_is_parent and linked_child_ids:
        streaks = _student_streak_weeks_map(linked_child_ids, reference_dt=reference_dt)
        for cid in linked_child_ids:
            child_user = users_map.get(cid)
            if not child_user:
                continue
            st = _build_standing(cid)
            st["student_name"] = _format_board_display_name(child_user)
            st["streak_weeks"] = streaks.get(cid, 0)
            children_standing.append(st)
        children_standing.sort(key=lambda c: (c["rank"] is None, c["rank"] or 999999, c["student_name"]))

    return {
        "period": period_key,
        "period_label": bounds["curr_label"],
        "period_start": bounds["curr_start"].isoformat(),
        "period_end": bounds["curr_end"].isoformat(),
        "resets_at": bounds["curr_end"].isoformat(),
        "reset_hint": bounds["reset_hint"],
        "top_3": top_3,
        "previous_winner": previous_winner,
        "my_standing": my_standing,
        "children_standing": children_standing,
        "active_scorers_count": len(rankings) if (viewer_is_staff or len(rankings) > 0) else 0,
        "viewer_role": "staff" if viewer_is_staff else ("parent" if viewer_is_parent else "student"),
    }


def _build_weekly_history(months=6, student_id=None, reference_dt=None):
    """
    Compute the last `months` calendar months of completed Wednesday-Tuesday
    Top 3 Scorer Board results in one aggregation pass.
    Each week is uniquely assigned to the calendar month of its Wednesday start date
    (preventing duplicate weeks across month boundaries) and strictly filters within
    [week_start, week_end) prior to the current live week so later star awards never
    alter finalized historical weeks.
    When `student_id` is provided, global Top 3 ranks are computed first and then
    filtered to keep only that student's Top 3 placements.
    """
    months_count = max(1, min(12, int(months or 6)))
    tz = _institute_tz()
    now_local = timezone.localtime(reference_dt or timezone.now(), tz)
    curr_week_start = _wed_week_start_dt(now_local)

    # Generate last `months_count` calendar months newest -> oldest
    month_buckets = []
    cursor_month = now_local.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    for _ in range(months_count):
        month_buckets.append((cursor_month.year, cursor_month.month, cursor_month))
        cursor_month = (cursor_month - timedelta(days=1)).replace(day=1)

    allowed_months = {(y, m) for y, m, _ in month_buckets}
    oldest_month_start = month_buckets[-1][2]
    query_end = curr_week_start

    # Enumerate every Wednesday in [oldest_month_start, curr_week_start)
    wed_offset = (WEEK_START_WEEKDAY - oldest_month_start.weekday()) % 7
    first_wed = oldest_month_start + timedelta(days=wed_offset)
    query_start = first_wed

    if query_start >= query_end:
        return {
            "months": [
                {
                    "month_key": f"{y:04d}-{m:02d}",
                    "month_label": dt.strftime("%B %Y"),
                    "rows": [],
                }
                for y, m, dt in month_buckets
            ],
            "week_schedule": "Wednesday – Tuesday",
        }

    entries = (
        StarLedgerEntry.objects.filter(
            entry_type__in=[StarLedgerEntry.EARN, StarLedgerEntry.ADJUSTMENT],
            source_type__in=[StarLedgerEntry.FULL_LENGTH, StarLedgerEntry.PRACTICE],
            student__is_active=True,
            student__role__name__iexact="student",
        )
        .annotate(effective_at=Coalesce("period_anchor_at", "created_at"))
        .filter(effective_at__gte=query_start, effective_at__lt=query_end)
        .values_list(
            "student_id",
            "effective_at",
            "stars",
            "entry_type",
            "source_type",
            "test_submission_id",
            "practice_test_id",
        )
    )

    # Aggregate in memory by (wk_start_date, student_id)
    weekly_agg = {}
    for sid, eff_dt, stars_val, e_type, src_type, sub_id, pt_id in entries:
        local_dt = timezone.localtime(eff_dt, tz)
        wk_start_date = _wed_week_start_dt(local_dt).date()
        if (wk_start_date.year, wk_start_date.month) not in allowed_months:
            continue

        stu_map = weekly_agg.setdefault(wk_start_date, {})
        rec = stu_map.get(sid)
        if rec is None:
            rec = {
                "student_id": sid,
                "period_stars": 0,
                "fl_subs": set(),
                "pt_ids": set(),
                "unlinked_tests": 0,
                "achieved_at": eff_dt,
            }
            stu_map[sid] = rec

        rec["period_stars"] += stars_val or 0
        if src_type == StarLedgerEntry.FULL_LENGTH and sub_id:
            rec["fl_subs"].add(sub_id)
        elif src_type == StarLedgerEntry.PRACTICE and pt_id:
            rec["pt_ids"].add(pt_id)
        elif e_type == StarLedgerEntry.EARN and (stars_val or 0) > 0:
            rec["unlinked_tests"] += 1
        if eff_dt > rec["achieved_at"]:
            rec["achieved_at"] = eff_dt

    # Compute global top 3 per completed week first, then filter if scoped to one student
    week_top3_map = {}
    needed_user_ids = set()
    for wk_start_date, stu_map in weekly_agg.items():
        positive = [
            {
                "student_id": r["student_id"],
                "period_stars": r["period_stars"],
                "tests_count": len(r["fl_subs"]) + len(r["pt_ids"]) + r["unlinked_tests"],
                "achieved_at": r["achieved_at"],
            }
            for r in stu_map.values()
            if r["period_stars"] > 0
        ]
        if not positive:
            continue
        positive.sort(
            key=lambda r: (
                -r["period_stars"],
                -r["tests_count"],
                r["achieved_at"],
                r["student_id"],
            )
        )
        top_slice = [
            (rank_idx, item)
            for rank_idx, item in enumerate(positive[:3], start=1)
            if student_id is None or item["student_id"] == student_id
        ]
        if not top_slice:
            continue
        week_top3_map[wk_start_date] = top_slice
        for _, r in top_slice:
            needed_user_ids.add(r["student_id"])

    users_map = {
        u.id: u
        for u in User.objects.filter(id__in=needed_user_ids, is_active=True)
    }

    # Build month -> week -> top 3 rows (newest month first, newest week first)
    weeks_by_month = {(y, m): [] for y, m, _ in month_buckets}
    for wk_start_date in sorted(week_top3_map.keys(), reverse=True):
        ym = (wk_start_date.year, wk_start_date.month)
        if ym in weeks_by_month:
            weeks_by_month[ym].append(wk_start_date)

    months_payload = []
    for y, m, m_dt in month_buckets:
        flat_rows = []
        for wk_start_date in weeks_by_month[(y, m)]:
            wk_end_date = wk_start_date + timedelta(days=6)
            if wk_start_date.year != wk_end_date.year:
                wk_label = (
                    f"{_format_day_short(wk_start_date)}, {wk_start_date.year} – "
                    f"{_format_day_short(wk_end_date)}, {wk_end_date.year}"
                )
            else:
                wk_label = f"{_format_day_short(wk_start_date)} – {_format_day_short(wk_end_date)}"

            for rank_idx, item in week_top3_map[wk_start_date]:
                sid = item["student_id"]
                stu = users_map.get(sid)
                flat_rows.append(
                    {
                        "row_key": f"{wk_start_date.isoformat()}-{rank_idx}-{sid}",
                        "week_start": wk_start_date.isoformat(),
                        "week_end": wk_end_date.isoformat(),
                        "week_label": wk_label,
                        "rank": rank_idx,
                        "student_id": sid,
                        "student_name": _format_board_display_name(stu) if stu else f"Student #{sid}",
                        "tests_count": item["tests_count"],
                        "stars_earned": item["period_stars"],
                    }
                )

        months_payload.append(
            {
                "month_key": f"{y:04d}-{m:02d}",
                "month_label": m_dt.strftime("%B %Y"),
                "rows": flat_rows,
            }
        )

    return {
        "months": months_payload,
        "week_schedule": "Wednesday – Tuesday",
    }


def get_admin_weekly_history(months=6, reference_dt=None):
    return _build_weekly_history(months=months, student_id=None, reference_dt=reference_dt)


def get_student_weekly_history(student, months=6, reference_dt=None):
    if not student:
        return _build_weekly_history(months=months, student_id=-1, reference_dt=reference_dt)
    return _build_weekly_history(months=months, student_id=student.id, reference_dt=reference_dt)
