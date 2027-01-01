import html
import hashlib
from datetime import datetime
import zoneinfo
from django.conf import settings
from django.utils import timezone
from user_manager.models import User, StudentMetadata, Role

# Declarative recipient rules: (event_type, actor_role) -> [target_roles]
RECIPIENT_RULES = {
    # 1. SESSION_BOOKED_ONE_TO_ONE
    ("SESSION_BOOKED_ONE_TO_ONE", "student"): ["faculty", "admin"],
    ("SESSION_BOOKED_ONE_TO_ONE", "admin"):   ["student", "faculty"],
    ("SESSION_BOOKED_ONE_TO_ONE", "faculty"): ["student", "admin"],

    # 2. SESSION_GROUP_SCHEDULED
    ("SESSION_GROUP_SCHEDULED", "admin"):   ["faculty", "roster_students"],
    ("SESSION_GROUP_SCHEDULED", "faculty"): ["admin", "roster_students"],

    # 3. SESSION_UPDATED
    ("SESSION_UPDATED", "student"): ["faculty", "admin"],
    ("SESSION_UPDATED", "admin"):   ["faculty", "students"],
    ("SESSION_UPDATED", "faculty"): ["admin", "students"],

    # 4. SESSION_CANCELLED
    ("SESSION_CANCELLED", "student"): ["faculty", "admin"],
    ("SESSION_CANCELLED", "admin"):   ["faculty", "students"],
    ("SESSION_CANCELLED", "faculty"): ["admin", "students"],

    # 5. GROUP_PARTICIPANT_ADDED & GROUP_PARTICIPANT_REMOVED
    ("GROUP_PARTICIPANT_ADDED", "admin"):   ["affected_student"],
    ("GROUP_PARTICIPANT_ADDED", "faculty"): ["affected_student"],
    ("GROUP_PARTICIPANT_ADDED", "student"): ["affected_student"],

    ("GROUP_PARTICIPANT_REMOVED", "admin"):   ["affected_student"],
    ("GROUP_PARTICIPANT_REMOVED", "faculty"): ["affected_student"],
    ("GROUP_PARTICIPANT_REMOVED", "student"): ["affected_student"],

    # 6. SESSION_REQUEST_RAISED
    ("SESSION_REQUEST_RAISED", "student"): ["admin"],

    # 7. SESSION_REQUEST_DECIDED
    ("SESSION_REQUEST_DECIDED", "admin"):   ["requesting_student"],

    # 8. SERIES_SCHEDULED
    ("SERIES_SCHEDULED", "admin"):   ["faculty", "series_students"],
    ("SERIES_SCHEDULED", "faculty"): ["admin", "series_students"],
    ("SERIES_SCHEDULED", "student"): ["faculty", "admin"],

    # 9. SERIES_UPDATED
    ("SERIES_UPDATED", "admin"):   ["faculty", "series_students"],
    ("SERIES_UPDATED", "faculty"): ["admin", "series_students"],
    ("SERIES_UPDATED", "student"): ["faculty", "admin"],

    # 10. SERIES_CANCELLED
    ("SERIES_CANCELLED", "admin"):   ["faculty", "series_students"],
    ("SERIES_CANCELLED", "faculty"): ["admin", "series_students"],
    ("SERIES_CANCELLED", "student"): ["faculty", "admin"],

    # 11. RECURRING_SESSION_REMINDER (1 day before occurrence)
    ("RECURRING_SESSION_REMINDER", "admin"): ["faculty", "students"],
}


def get_actor_role(actor):
    if not actor:
        return "admin"
    role_obj = getattr(actor, 'role', None)
    if role_obj and hasattr(role_obj, 'name'):
        return role_obj.name.lower()
    if getattr(actor, 'is_superuser', False) or getattr(actor, 'is_staff', False):
        return "admin"
    return "student"


def get_user_display_name(user):
    """Safely extracts a display name from User or fallback."""
    if not user:
        return ""
    name = getattr(user, 'name', None)
    if name:
        return name
    if hasattr(user, 'get_full_name'):
        try:
            fn = user.get_full_name()
            if fn:
                return fn
        except Exception:
            pass
    username = getattr(user, 'username', None)
    if username:
        return username
    email = getattr(user, 'email', None)
    if email:
        return email.split('@')[0]
    return "User"


def resolve_admin_recipients():
    """Resolves admin recipients: NOTIFY_ADMIN_EMAILS if configured, else all active admin users."""
    configured_emails = getattr(settings, 'NOTIFY_ADMIN_EMAILS', [])
    if configured_emails:
        admins = []
        for email in configured_emails:
            clean_email = email.strip()
            if not clean_email:
                continue
            u = User.objects.filter(email__iexact=clean_email, is_active=True).first()
            admins.append({
                "user": u,
                "email": clean_email,
                "role": "admin",
                "name": get_user_display_name(u) if u else clean_email.split('@')[0],
            })
        return admins

    # Default to all active admin users
    admin_users = User.objects.filter(role__name='admin', is_active=True).exclude(email='').exclude(email__isnull=True)
    return [{
        "user": u,
        "email": u.email,
        "role": "admin",
        "name": get_user_display_name(u),
    } for u in admin_users]


def resolve_recipients(event_type, actor, session=None, student=None, request_obj=None, source=None, series=None, affected_session_ids=None):
    """
    Resolves the exact recipient list according to RECIPIENT_RULES.
    Returns a list of dicts:
    [{'user': User or None, 'email': str, 'role': str, 'student_id': int or None, 'name': str}]
    """
    # Source-based suppression for participant events
    if event_type == "GROUP_PARTICIPANT_ADDED" and source in ("GROUP_CREATION", "SESSION_REQUEST_APPROVAL"):
        return []

    actor_role = get_actor_role(actor)
    target_roles = RECIPIENT_RULES.get((event_type, actor_role), [])
    notify_parents = getattr(settings, 'EMAIL_NOTIFY_PARENTS', False)
    notify_actor = getattr(settings, 'EMAIL_NOTIFY_ACTOR', False)

    recipients = []

    for role in target_roles:
        if role == "admin":
            recipients.extend(resolve_admin_recipients())

        elif role == "faculty":
            fac = session.faculty if session else (series.faculty if series else None)
            if fac and fac.is_active and fac.email:
                recipients.append({
                    "user": fac,
                    "email": fac.email,
                    "role": "faculty",
                    "student_id": None,
                    "name": get_user_display_name(fac),
                })

        elif role == "series_students":
            if series:
                from tutoring.models import SessionParticipant
                p_qs = SessionParticipant.objects.filter(
                    session__series_link__series=series
                ).select_related('student')
                if affected_session_ids:
                    p_qs = p_qs.filter(session_id__in=affected_session_ids)
                if event_type != "SERIES_CANCELLED":
                    p_qs = p_qs.filter(status=SessionParticipant.BOOKED)

                by_student = {}
                for p in p_qs:
                    s = p.student
                    if not s or not s.is_active or not s.email:
                        continue
                    entry = by_student.setdefault(s.id, {"user": s, "credits": 0})
                    entry["credits"] += (p.credits_charged or 0)

                for sid, info in by_student.items():
                    s = info["user"]
                    recipients.append({
                        "user": s,
                        "email": s.email,
                        "role": "student",
                        "student_id": s.id,
                        "credits_charged": info["credits"],
                        "name": get_user_display_name(s),
                    })
                    if notify_parents:
                        recipients.extend(resolve_parents_for_student(s))

        elif role in ("student", "roster_students", "students"):
            if session:
                # Get participants
                from tutoring.models import SessionParticipant
                participants = SessionParticipant.objects.filter(
                    session=session,
                    status=SessionParticipant.BOOKED
                ).select_related('student')
                
                # If session was cancelled, participants might be CANCELLED or BOOKED
                if not participants.exists() and event_type == "SESSION_CANCELLED":
                    participants = SessionParticipant.objects.filter(
                        session=session
                    ).select_related('student')

                for p in participants:
                    s = p.student
                    if s and s.is_active and s.email:
                        recipients.append({
                            "user": s,
                            "email": s.email,
                            "role": "student",
                            "student_id": s.id,
                            "credits_charged": p.credits_charged,
                            "name": get_user_display_name(s),
                        })

                        # Optional parents
                        if notify_parents:
                            parents = resolve_parents_for_student(s)
                            recipients.extend(parents)

        elif role == "affected_student":
            target_student = student
            if target_student and target_student.is_active and target_student.email:
                recipients.append({
                    "user": target_student,
                    "email": target_student.email,
                    "role": "student",
                    "student_id": target_student.id,
                    "name": get_user_display_name(target_student),
                })
                if notify_parents:
                    recipients.extend(resolve_parents_for_student(target_student))

        elif role == "requesting_student":
            if request_obj and request_obj.student and request_obj.student.is_active and request_obj.student.email:
                s = request_obj.student
                recipients.append({
                    "user": s,
                    "email": s.email,
                    "role": "student",
                    "student_id": s.id,
                    "name": get_user_display_name(s),
                })
                if notify_parents:
                    recipients.extend(resolve_parents_for_student(s))

    # De-duplicate recipients by email and filter actor
    actor_email = (getattr(actor, 'email', '') or '').strip().lower()
    actor_id = getattr(actor, 'id', None)

    deduped = []
    seen_emails = set()

    for r in recipients:
        email = (r.get("email") or "").strip().lower()
        if not email or "@" not in email:
            continue
        if not notify_actor:
            if actor_email and email == actor_email:
                continue
            if actor_id and r.get("user") and r["user"].id == actor_id:
                continue
        if email in seen_emails:
            continue
        seen_emails.add(email)
        deduped.append(r)

    return deduped


def resolve_parents_for_student(student_user):
    """Returns active parents for a student with role='parent'."""
    parents = []
    try:
        meta = StudentMetadata.objects.filter(student_id=student_user.id).select_related('father', 'mother').first()
        if meta:
            for p in (meta.father, meta.mother):
                if p and p.is_active and p.email:
                    parents.append({
                        "user": p,
                        "email": p.email,
                        "role": "parent",
                        "student_id": student_user.id,
                        "name": get_user_display_name(p),
                    })
    except Exception:
        pass
    return parents


def format_session_time(start_at, end_at):
    """
    Formats start_at and end_at in settings.TIME_ZONE (no IST label):
    e.g., 'Wed, 25 Nov 2026, 10:00 AM - 10:15 AM'
    """
    if not start_at:
        return "N/A"

    tz_name = getattr(settings, 'TIME_ZONE', 'Asia/Kolkata')
    try:
        tz = zoneinfo.ZoneInfo(tz_name)
    except Exception:
        tz = timezone.get_current_timezone()

    local_start = start_at.astimezone(tz) if timezone.is_aware(start_at) else start_at
    date_part = local_start.strftime("%a, %d %b %Y")
    start_time_part = local_start.strftime("%I:%M %p")

    if end_at:
        local_end = end_at.astimezone(tz) if timezone.is_aware(end_at) else end_at
        end_time_part = local_end.strftime("%I:%M %p")
        return f"{date_part}, {start_time_part} - {end_time_part}"

    return f"{date_part}, {start_time_part}"


def get_deep_link(role, user_id=None):
    """Generates deep link to recipient's Sessions page: /tstp/<role>/[id]/sessions."""
    base_url = (getattr(settings, 'FRONTEND_URL', None) or 'http://localhost:3000').rstrip('/')
    clean_role = role.lower() if role else "student"
    uid = user_id if user_id is not None else "me"
    return f"{base_url}/tstp/{clean_role}/{uid}/sessions"


def get_location_details(session, recipient_role=None):
    """
    Returns (label, block):
    - Offline / In-Person mode: label is 'Location', block is physical location or 'Location to be announced'.
    - Online mode: label is 'Online', block is 'Log in to TSTP portal to join session'.
    """
    if not session:
        return "Location", "N/A"

    mode = getattr(session, 'mode', None)
    is_offline = (mode in ("OFFLINE", "IN_PERSON")) or (not mode and session.location and session.location.strip())

    if is_offline:
        label = "Location"
        if session.location and session.location.strip():
            block = html.escape(session.location.strip())
        else:
            block = "Location to be announced"
    else:
        label = "Online"
        block = "Log in to TSTP portal to join session"

    return label, block


def build_location_block(session, recipient_role=None):
    """Backward compatibility helper returning just the block."""
    _, block = get_location_details(session, recipient_role)
    return block


def build_changes_block(changes):
    """Builds the HTML snippet listing modified fields (old -> new)."""
    if not changes or not isinstance(changes, dict):
        return ""

    rows = []
    for field, vals in changes.items():
        if isinstance(vals, (list, tuple)) and len(vals) == 2:
            old_val, new_val = vals
            # Format dates if datetime
            if isinstance(old_val, datetime):
                old_val = format_session_time(old_val, None)
            if isinstance(new_val, datetime):
                new_val = format_session_time(new_val, None)

            field_label = field.replace('_', ' ').capitalize()
            old_str = str(old_val)
            new_str = str(new_val)
            if "session_time" in field or "time" in field or "date" in field or "start_at" in field or "end_at" in field:
                old_str = old_str.replace(" IST", "").replace("IST", "").strip()
                new_str = new_str.replace(" IST", "").replace("IST", "").strip()
            rows.append(
                f"<li><strong>{html.escape(field_label)}:</strong> {html.escape(old_str)} &rarr; <strong>{html.escape(new_str)}</strong></li>"
            )

    if not rows:
        return ""

    return (
        '<div class="changes-box">'
        '<div class="changes-title">Updates to this session:</div>'
        f'<ul style="margin: 0; padding-left: 20px;">{"".join(rows)}</ul>'
        '</div>'
    )


def build_credits_block(event_type, recipient_role, credits_charged=None, credits_movement=None, changes=None):
    """
    Builds credit movement text.
    - Suppressed for faculty and parents.
    - SESSION_CANCELLED: shows refund.
    - SESSION_BOOKED_ONE_TO_ONE, SESSION_GROUP_SCHEDULED, GROUP_PARTICIPANT_ADDED: shows credits charged if > 0.
    - SESSION_UPDATED: ONLY shows adjusted credits if duration was changed. If duration was not changed (e.g. only rescheduled time), credits block is suppressed.
    """
    if recipient_role in ("faculty", "parent"):
        return ""

    if event_type == "SESSION_UPDATED":
        # Check if duration changed
        has_duration_change = False
        if changes and isinstance(changes, dict):
            if "duration" in changes or "duration_minutes" in changes:
                has_duration_change = True

        if not has_duration_change and (credits_movement is None or credits_movement == 0):
            return ""

        # Duration changed -> show adjustment amount
        if credits_movement is not None and credits_movement != 0:
            if credits_movement > 0:
                return f'<div class="credits-box">Additional credits charged: {abs(credits_movement)} credits</div>'
            else:
                return f'<div class="credits-box">Credits refunded for duration adjustment: {abs(credits_movement)} credits</div>'
        elif changes and "duration" in changes:
            return '<div class="credits-box">Credit balance adjusted according to new session duration.</div>'
        return ""

    if recipient_role == "student":
        if credits_charged is not None and credits_charged > 0:
            if event_type == "SESSION_CANCELLED":
                return f'<div class="credits-box">Credits refunded: {credits_charged} credits</div>'
            elif event_type in ("SESSION_BOOKED_ONE_TO_ONE", "SESSION_GROUP_SCHEDULED", "GROUP_PARTICIPANT_ADDED"):
                return f'<div class="credits-box">Credits charged: {credits_charged} credits</div>'
        return ""

    if recipient_role == "admin":
        if credits_movement is not None and credits_movement != 0:
            action = "refunded" if credits_movement < 0 or event_type == "SESSION_CANCELLED" else "charged"
            abs_credits = abs(credits_movement)
            return f'<div class="credits-box">Student credits: {abs_credits} credits {action}</div>'
        elif credits_charged is not None and credits_charged > 0:
            action = "refunded" if event_type == "SESSION_CANCELLED" else "charged"
            return f'<div class="credits-box">Student credits: {credits_charged} credits {action}</div>'

    return ""


def build_idempotency_key(event_id, recipient_key):
    """Generates sha256(event_id + recipient_key)."""
    raw = f"{event_id}:{recipient_key}"
    return hashlib.sha256(raw.encode('utf-8')).hexdigest()


def format_series_pattern(series):
    """Formats a recurring SessionSeries rule in human-readable words, e.g. 'Every Tue and Thu, 05:00 PM - 06:00 PM'."""
    if not series:
        return "Recurring Series"
    tz_name = getattr(settings, 'TIME_ZONE', 'Asia/Kolkata')
    try:
        tz = zoneinfo.ZoneInfo(tz_name)
    except Exception:
        tz = timezone.get_current_timezone()

    # Format time window from start_time + duration_minutes
    from datetime import timedelta
    dummy_dt = datetime.combine(series.start_date, series.start_time, tzinfo=tz)
    end_dt = dummy_dt + timedelta(minutes=series.duration_minutes)
    time_range = f"{dummy_dt.strftime('%I:%M %p')} - {end_dt.strftime('%I:%M %p')}"

    day_names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    if series.frequency == "WEEKLY":
        sorted_days = sorted({d for d in (series.weekdays or []) if 0 <= d < 7})
        if sorted_days == [0, 1, 2, 3, 4, 5, 6]:
            iv = getattr(series, 'interval', 1) or 1
            if iv > 1:
                return f"Daily — Every {iv} days, {time_range}"
            return f"Daily — Every day, {time_range}"
        days = [day_names[d] for d in sorted_days]
        if len(days) > 1:
            days_str = ", ".join(days[:-1]) + f" and {days[-1]}"
        elif days:
            days_str = days[0]
        else:
            days_str = "Weekly"
        return f"Weekly — Every {days_str}, {time_range}"
    else:
        ord_val = getattr(series, "month_week_ordinal", None)
        if ord_val is not None:
            ord_labels = {1: "First", 2: "Second", 3: "Third", 4: "Fourth", -1: "Last"}
            days = [day_names[d] for d in sorted(series.weekdays or []) if 0 <= d < 7]
            return f"Monthly (Days of Week) — On {ord_labels.get(ord_val, str(ord_val))} {', '.join(days)} of every month, {time_range}"
        if getattr(series, "month_day_mode", "SPECIFIC_DATES") == "LAST_DAY":
            return f"Monthly — On the last day of every month, {time_range}"

        def ordinal_day(day):
            last_two_digits = day % 100
            suffix = "th" if 11 <= last_two_digits <= 13 else {
                1: "st", 2: "nd", 3: "rd"
            }.get(day % 10, "th")
            return f"{day}{suffix}"

        intended_days = getattr(series, "month_days", None) or [series.month_day or series.start_date.day]
        days = sorted({int(day) for day in intended_days})
        if len(days) == 1:
            day_text = f"the {ordinal_day(days[0])}"
        elif len(days) == 2:
            day_text = f"the {ordinal_day(days[0])} and {ordinal_day(days[1])}"
        else:
            day_text = f"the {', '.join(ordinal_day(day) for day in days[:-1])}, and {ordinal_day(days[-1])}"

        if any(day >= 29 for day in days):
            if getattr(series, "monthly_day_policy", "LAST_DAY") == "SKIP":
                return f"Monthly (Specific Dates) — On {day_text}, skip missing days, {time_range}"
            return f"Monthly (Specific Dates) — On {day_text}, last day in shorter months, {time_range}"
        return f"Monthly (Specific Dates) — On {day_text} of every month, {time_range}"


def format_series_dates_block(occurrences, max_show=10):
    """Formats up to max_show occurrence dates, appending 'and N more' if truncated."""
    if not occurrences:
        return "No dates"
    tz_name = getattr(settings, 'TIME_ZONE', 'Asia/Kolkata')
    try:
        tz = zoneinfo.ZoneInfo(tz_name)
    except Exception:
        tz = timezone.get_current_timezone()

    lines = []
    for occ in occurrences[:max_show]:
        sess = getattr(occ, 'session', occ)
        start_at = getattr(sess, 'start_at', None)
        if start_at:
            local_dt = start_at.astimezone(tz) if timezone.is_aware(start_at) else start_at
            lines.append(local_dt.strftime("%a, %d %b %Y"))
    extra = len(occurrences) - max_show
    if extra > 0:
        lines.append(f"and {extra} more")
    return "<br>".join(html.escape(line) for line in lines)
