import hashlib
import json
from django.conf import settings
from .constants import DEFAULT_REMINDER_MINUTES


def get_first_name(full_name: str) -> str:
    if not full_name:
        return "Student"
    parts = full_name.strip().split()
    return parts[0] if parts else "Student"


def compute_content_hash(payload: dict) -> str:
    """
    Computes a deterministic SHA-256 hash over the event payload.
    """
    # Exclude dynamic or volatile fields if any; sort keys for deterministic serialization
    canonical_json = json.dumps(payload, sort_keys=True, separators=(',', ':'))
    return hashlib.sha256(canonical_json.encode('utf-8')).hexdigest()


def build_calendar_event_payload(session, recipient_role, recipient_user, zoom_link=None, child_user=None) -> dict:
    """
    Pure function that constructs the Google Calendar Event resource.
    Guarantees privacy:
      - Student event never contains names of other students.
      - Faculty group event shows count only (e.g. 'Group session (3 students)').
      - No attendees list.
      - 30-min popup reminder only (no email).
    """
    course_name = getattr(session.course_subject.course, 'name', 'Course')
    subject_name = getattr(session.course_subject.subject, 'name', 'Subject')
    is_1to1 = session.session_type == 'ONE_TO_ONE'
    faculty_name = session.faculty.name or session.faculty.email if session.faculty else "Faculty"

    # Build Title
    if recipient_role == 'student':
        if is_1to1:
            title = f"{course_name} - {subject_name} - 1 on 1 session with {faculty_name}"
        else:
            title = f"{course_name} - {subject_name} - Group session"
    elif recipient_role == 'faculty':
        if is_1to1:
            # For 1 on 1, student first name
            booked_p = session.participants.filter(status='BOOKED').first()
            s_name = booked_p.student.name if (booked_p and booked_p.student) else "Student"
            student_first = get_first_name(s_name)
            title = f"{course_name} - {subject_name} - 1 on 1 with {student_first}"
        else:
            # For group, show count only, NEVER other students' names
            count = session.participants.filter(status='BOOKED').count()
            title = f"{course_name} - {subject_name} - Group session ({count} students)"
    elif recipient_role == 'parent':
        child_name = child_user.name if child_user else "Child"
        child_first = get_first_name(child_name)
        title = f"{course_name} - {subject_name} - {child_first}'s session with {faculty_name}"
    else:
        title = f"{course_name} - {subject_name} - Session"

    # Location
    # Zoom link commented out from google calendar event (do not remove code)
    # if session.mode == 'ONLINE':
    #     location = zoom_link if zoom_link else "Online (link will be added)"
    # else:
    #     location = session.location if session.location else "In-Person"
    if session.mode == 'ONLINE':
        location = "Online"
    else:
        location = session.location if session.location else "In-Person"

    # TimeZone & Start/End
    tz_str = str(getattr(settings, 'TIME_ZONE', 'Asia/Kolkata'))
    start_iso = session.start_at.isoformat()
    end_iso = session.end_at.isoformat()

    # Deep Link URL
    frontend_base = getattr(settings, 'FRONTEND_URL', 'http://localhost:3000')
    user_id = recipient_user.id if recipient_user else "1"
    deep_link = f"{frontend_base}/tstp/{recipient_role}/{user_id}/sessions?sessionId={session.id}"

    # Description
    session_type_str = "1 on 1 Session" if is_1to1 else "Group Class"
    mode_str = "Online" if session.mode == 'ONLINE' else "In-Person"
    description = (
        f"Course: {course_name}\n"
        f"Subject: {subject_name}\n"
        f"Mode: {mode_str}\n"
        f"Type: {session_type_str}\n"
        f"Session Link: {deep_link}\n\n"
        f"Managed by TSTP: changes made here may be overwritten."
    )

    # Reminder Override
    reminder_minutes = int(getattr(settings, 'CALENDARSYNC_REMINDER_MINUTES', DEFAULT_REMINDER_MINUTES))

    payload = {
        "summary": title,
        "description": description,
        "location": location,
        "start": {
            "dateTime": start_iso,
            "timeZone": tz_str,
        },
        "end": {
            "dateTime": end_iso,
            "timeZone": tz_str,
        },
        "reminders": {
            "useDefault": False,
            "overrides": [
                {
                    "method": "popup",
                    "minutes": reminder_minutes,
                }
            ],
        },
        "extendedProperties": {
            "private": {
                "tstp_session_id": str(session.id),
                "tstp_managed": "true",
            }
        },
    }

    return payload
