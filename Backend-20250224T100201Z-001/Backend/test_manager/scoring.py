"""Shared Full Length Test scoring helpers matching ResultViewSet.get_details."""
from course_manager.models import CombinedScore, Question
from test_manager.models import QuestionAnswer, Result, Section


def lookup_combined_subject_score(subject_name, section1_correct, section2_correct):
    """Return the CombinedScore record for a subject and its two module correct counts."""
    return CombinedScore.objects.filter(
        section1_correct=section1_correct,
        section2_correct=section2_correct,
        subject_name=subject_name,
    ).first()


def get_submission_section_question_ids(test_submission, subj_id, sub_section):
    """Resolve question IDs for a sub-section using the exact order of ResultViewSet.get_details."""
    selected_ids = getattr(test_submission, "selected_question_ids", None) or {}
    sub_id = sub_section.get("id")
    section_key = f"{subj_id}_{sub_id}"
    if section_key in selected_ids:
        return selected_ids[section_key]
    if str(sub_id) in selected_ids:
        return selected_ids[str(sub_id)]
    return sub_section.get("questions", [])


def compute_full_length_test_score(test_submission):
    """
    Compute the final scaled total_score shown on the student's Full Length Test result page.
    Reuses the exact CombinedScore lookup used by ResultViewSet.get_details.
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
                question_ids = get_submission_section_question_ids(test_submission, subj_id, sub_section)
                if not question_ids:
                    continue

                valid_qids = set(
                    Question.objects.filter(id__in=question_ids).values_list("id", flat=True)
                )
                section_correct_count = QuestionAnswer.objects.filter(
                    result=result,
                    course_subject_id=subj_id,
                    section_id=sub_section["id"],
                    question_id__in=valid_qids,
                    is_correct=True,
                ).count()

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
