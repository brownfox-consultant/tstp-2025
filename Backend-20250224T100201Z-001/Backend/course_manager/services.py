from django.db import transaction
from django.core.exceptions import ValidationError
from .models import CourseEnrollment, CourseSubjects, FacultyCourseSubject


def set_session_types(enrollment, is_one_to_one, is_group, opening_credits=None):
    """
    Sets session types for a student's course enrollment.
    Only permitted for enrollments whose student has the student role.
    Saves both flags atomically.
    This function is the single source of truth for changing these flags.
    """
    student = enrollment.student
    if not student or not hasattr(student, 'role') or not student.role or student.role.name != 'student':
        raise ValidationError("Session types can only be set for students.")

    was_one_to_one = bool(enrollment.is_one_to_one)
    will_be_one_to_one = bool(is_one_to_one)
    enrollment.is_one_to_one = will_be_one_to_one
    enrollment.is_group = bool(is_group)
    enrollment.save(update_fields=['is_one_to_one', 'is_group'])

    if not was_one_to_one and will_be_one_to_one:
        from .signals import one_to_one_enabled
        one_to_one_enabled.send(
            sender=enrollment.__class__,
            student=student,
            enrollment=enrollment,
            opening_credits=opening_credits
        )

    return enrollment


def set_faculty_assignments(faculty, course_subject_ids):
    """
    Assigns course-subjects to a faculty member with replace-set semantics.
    The user must have the faculty role and be active.
    Every course_subject must exist.
    Idempotent.
    """
    if not faculty or not hasattr(faculty, 'role') or not faculty.role or faculty.role.name != 'faculty':
        raise ValidationError("Assignments can only be set for faculty users.")
    if not faculty.is_active:
        raise ValidationError("Assignments can only be set for active faculty.")

    # Normalize course_subject_ids: support list of ints, or list of dicts with 'course_subject_id'
    normalized_ids = set()
    for item in (course_subject_ids or []):
        if isinstance(item, dict):
            cs_id = item.get('course_subject_id')
            if cs_id is not None:
                normalized_ids.add(int(cs_id))
            elif 'course_id' in item and 'subject_id' in item:
                cs = CourseSubjects.objects.filter(course_id=item['course_id'], subject_id=item['subject_id']).first()
                if not cs:
                    raise ValidationError(f"CourseSubject mapping not found for course {item['course_id']} and subject {item['subject_id']}.")
                normalized_ids.add(cs.id)
            else:
                raise ValidationError(f"Invalid course_subject item: {item}")
        else:
            normalized_ids.add(int(item))

    # Validate that every course_subject exists
    if normalized_ids:
        existing_cs_ids = set(CourseSubjects.objects.filter(id__in=normalized_ids).values_list('id', flat=True))
        missing_ids = normalized_ids - existing_cs_ids
        if missing_ids:
            raise ValidationError(f"CourseSubjects do not exist for IDs: {list(missing_ids)}")

    with transaction.atomic():
        # Get current assignments
        current_cs_ids = set(
            FacultyCourseSubject.objects.filter(faculty=faculty).values_list('course_subject_id', flat=True)
        )

        # Remove missing
        to_remove = current_cs_ids - normalized_ids
        if to_remove:
            FacultyCourseSubject.objects.filter(faculty=faculty, course_subject_id__in=to_remove).delete()

        # Add missing
        to_add = normalized_ids - current_cs_ids
        new_assignments = [
            FacultyCourseSubject(faculty=faculty, course_subject_id=cs_id)
            for cs_id in to_add
        ]
        if new_assignments:
            FacultyCourseSubject.objects.bulk_create(new_assignments)

    return FacultyCourseSubject.objects.filter(faculty=faculty).select_related('course_subject__course', 'course_subject__subject')
