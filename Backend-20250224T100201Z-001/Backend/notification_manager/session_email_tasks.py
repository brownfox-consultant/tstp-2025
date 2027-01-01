import os
import re
import html
import logging
from smtplib import SMTPException
from celery import shared_task
from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.db import IntegrityError, transaction
from django.utils import timezone

from .models import EmailDeliveryLog, NotificationTemplate, UserNotification
from .session_email_rules import (
    build_idempotency_key,
    build_location_block,
    build_changes_block,
    build_credits_block,
    format_series_dates_block,
    format_series_pattern,
    format_session_time,
    get_deep_link,
    get_location_details,
    get_user_display_name,
    resolve_recipients,
)

logger = logging.getLogger(__name__)


def html_to_plain_text(html_content):
    """Simple plain-text alternative generator from HTML."""
    if not html_content:
        return ""
    # Strip <head>, <style>, and <script> blocks completely
    text = re.sub(r'<(head|style|script)[^>]*>.*?</\1>', '', html_content, flags=re.DOTALL | re.IGNORECASE)
    # Replace breaks and table rows with newlines
    text = re.sub(r'<(br|/tr|/p|/div|/h1|/h2|/h3)[^>]*>', '\n', text, flags=re.IGNORECASE)
    text = re.sub(r'<td[^>]*>', '  ', text, flags=re.IGNORECASE)
    text = re.sub(r'<li[^>]*>', '• ', text, flags=re.IGNORECASE)
    text = re.sub(r'</li>', '\n', text, flags=re.IGNORECASE)
    # Strip remaining tags
    text = re.sub(r'<[^>]+>', '', text)
    # Clean multiple spaces / newlines
    lines = [line.strip() for line in text.splitlines()]
    clean_text = '\n'.join(line for line in lines if line)
    return clean_text


@shared_task(name="notification_manager.dispatch_session_event_task")
def dispatch_session_event_task(event_type, event_id, actor_id=None, session_id=None, student_id=None, request_id=None, source=None, changes=None, reason=None, decision=None):
    """
    Main dispatcher task:
    1. Checks SESSION_EMAILS_ENABLED and SESSION_EMAIL_EVENTS.
    2. Builds immutable context snapshot per recipient.
    3. Creates PENDING EmailDeliveryLog rows with idempotency key.
    4. Enqueues send_session_email_task for each recipient.
    """
    enabled = getattr(settings, 'SESSION_EMAILS_ENABLED', False)
    if not enabled:
        return f"SESSION_EMAILS_ENABLED is False; skipped {event_type} ({event_id})"

    events_map = getattr(settings, 'SESSION_EMAIL_EVENTS', {})
    if not events_map.get(event_type, True):
        return f"Event {event_type} is disabled in SESSION_EMAIL_EVENTS; skipped ({event_id})"

    from user_manager.models import User
    actor = User.objects.filter(id=actor_id).first() if actor_id else None

    session = None
    if session_id:
        from tutoring.models import Session
        session = Session.objects.select_related('course_subject__course', 'course_subject__subject', 'faculty').filter(id=session_id).first()

    student = None
    if student_id:
        student = User.objects.filter(id=student_id).first()

    request_obj = None
    if request_id:
        from tutoring.models import SessionRequest
        request_obj = SessionRequest.objects.select_related('student', 'course_subject__course', 'course_subject__subject', 'session').filter(id=request_id).first()

    # Resolve recipients
    recipients = resolve_recipients(
        event_type=event_type,
        actor=actor,
        session=session,
        student=student,
        request_obj=request_obj,
        source=source,
    )

    if not recipients:
        return f"No recipients resolved for {event_type} ({event_id})"

    ref_type = EmailDeliveryLog.SESSION_REQUEST if request_obj else EmailDeliveryLog.SESSION
    ref_id = request_id if request_obj else (session_id or 0)

    # Actor display info (only display name, e.g. "Super Admin" without "(admin)")
    if actor:
        actor_name = get_user_display_name(actor)
        actor_info = html.escape(actor_name)
    else:
        actor_info = "Super Admin"

    # Base details
    session_type_str = ""
    if session:
        session_type_str = "1 on 1 Session" if getattr(session, 'session_type', '') == "ONE_TO_ONE" else "Group Session"
        cs = session.course_subject
        course_name = cs.course.name if cs and cs.course else "Course"
        subject_name = cs.subject.name if cs and cs.subject else "Subject"
        course_subject = f"{course_name} - {subject_name}"
        session_time = format_session_time(session.start_at, session.end_at)
        if session.start_at and session.end_at:
            dur_mins = int(round((session.end_at - session.start_at).total_seconds() / 60))
            duration_str = f"{dur_mins} minutes"
        elif getattr(session, 'duration_minutes', None):
            duration_str = f"{session.duration_minutes} minutes"
        else:
            duration_str = "60 minutes"
        mode_str = session.get_mode_display() if hasattr(session, 'get_mode_display') else session.mode
    elif request_obj:
        cs = request_obj.course_subject
        course_name = cs.course.name if cs and cs.course else "Course"
        subject_name = cs.subject.name if cs and cs.subject else "Subject"
        course_subject = f"{course_name} - {subject_name}"
        session_time = "N/A"
        duration_str = "N/A"
        mode_str = "N/A"
    else:
        course_subject = "Tutoring Session"
        session_time = "N/A"
        duration_str = "N/A"
        mode_str = "N/A"

    changes_block = build_changes_block(changes)

    # Template name
    template_name = f"{event_type}_EMAIL"
    template = NotificationTemplate.objects.filter(name=template_name).first()
    if event_type == "RECURRING_SESSION_REMINDER" and not template:
        raw_subject = "[TSTP] Reminder: Upcoming Session Tomorrow — %COURSE_SUBJECT% (%SESSION_TIME%)"
    else:
        raw_subject = template.subject if template else f"[TSTP] {event_type.replace('_', ' ').capitalize()}"

    queued_count = 0

    for r in recipients:
        recip_user = r.get("user")
        recip_email = r["email"]
        recip_role = r["role"]
        recip_name = r.get("name", "Student")

        recipient_key = recip_user.id if recip_user else recip_email.lower()
        idempotency_key = build_idempotency_key(event_id, recipient_key)

        # Build role-specific blocks
        greeting = f"Dear {html.escape(recip_name)},"
        portal_link = get_deep_link(recip_role, recip_user.id if recip_user else None)
        location_label, location_block = get_location_details(session, recip_role)

        # Show Session Title (without exposing internal session IDs)
        sess_title = (getattr(session, 'title', '') or '').strip() if session else ''
        if sess_title:
            session_id_row = f'<tr><td class="label">Session Title:</td><td class="val">{html.escape(sess_title)}</td></tr>'
        else:
            session_id_row = ""

        # Intro line & credit block
        credits_charged = r.get("credits_charged", 0)
        credits_block = build_credits_block(event_type, recip_role, credits_charged=credits_charged, changes=changes)

        note_block = ""
        request_status = decision or (request_obj.status if request_obj else "PENDING")

        if event_type == "SESSION_BOOKED_ONE_TO_ONE":
            if recip_role == "student":
                intro_line = "A new 1 on 1 tutoring session has been scheduled for you."
            elif recip_role == "faculty":
                intro_line = "A new 1 on 1 tutoring session has been booked with you."
            else:
                intro_line = "A 1 on 1 tutoring session has been booked on TSTP."

        elif event_type == "SESSION_GROUP_SCHEDULED":
            if recip_role == "student":
                intro_line = "You have been enrolled in a scheduled group session."
            elif recip_role == "faculty":
                intro_line = "A new group session has been scheduled for you to conduct."
            else:
                intro_line = "A new group session has been scheduled on TSTP."

        elif event_type == "SESSION_UPDATED":
            if recip_role == "student":
                intro_line = "Your tutoring session details have been updated."
            elif recip_role == "faculty":
                intro_line = "Details for your assigned tutoring session have been updated."
            else:
                intro_line = "A tutoring session has been updated on TSTP."

        elif event_type == "SESSION_CANCELLED":
            is_faculty_leave = reason and ("faculty leave" in str(reason).lower())
            is_holiday = reason and ("holiday" in str(reason).lower())

            if recip_role == "student":
                if is_faculty_leave:
                    intro_line = "Your tutoring session has been cancelled because the faculty is on leave. Any credits charged have been refunded to your account."
                elif is_holiday:
                    intro_line = "Your tutoring session has been cancelled due to an institute holiday. Any credits charged have been refunded to your account."
                else:
                    intro_line = "Your tutoring session has been cancelled."
            elif recip_role == "faculty":
                if is_holiday:
                    intro_line = "Your scheduled tutoring session has been cancelled due to an institute holiday."
                elif is_faculty_leave:
                    intro_line = "Your scheduled tutoring session has been cancelled due to your leave."
                else:
                    intro_line = "Your scheduled tutoring session has been cancelled."
            else:
                intro_line = "A tutoring session has been cancelled on TSTP."

            if reason:
                note_block = f'<div class="notes-box"><strong>Cancellation Reason:</strong> {html.escape(str(reason))}</div>'

        elif event_type == "GROUP_PARTICIPANT_ADDED":
            intro_line = "You have been added as a participant to the following group session."

        elif event_type == "GROUP_PARTICIPANT_REMOVED":
            intro_line = "You have been removed from the following group session."

        elif event_type == "SESSION_REQUEST_RAISED":
            intro_line = "A new session access request has been submitted and is awaiting your review."
            if request_obj and request_obj.note:
                note_block = f'<div class="notes-box"><strong>Student Note:</strong> {html.escape(request_obj.note)}</div>'

        elif event_type == "SESSION_REQUEST_DECIDED":
            if decision == "APPROVED":
                if request_obj and request_obj.request_type == "GROUP_JOIN":
                    intro_line = "Great news! Your request to join the group session has been approved, and you have been added to the session."
                else:
                    intro_line = "Great news! Your request for 1 on 1 session access has been approved."
            else:
                intro_line = "Your session request has been reviewed and declined."
            if request_obj and request_obj.admin_note:
                note_block = f'<div class="notes-box"><strong>Admin Note:</strong> {html.escape(request_obj.admin_note)}</div>'

        elif event_type == "RECURRING_SESSION_REMINDER":
            intro_line = "This is a friendly reminder that your upcoming recurring tutoring session is scheduled within the next 24 hours (tomorrow)."

        else:
            intro_line = "Notification regarding your TSTP session."

        if session:
            try:
                series_link = session.series_link
                total_occ = series_link.series.occurrences.count()
                series_note = f'<div class="notes-box"><strong>Recurring Series:</strong> This session is occurrence {series_link.sequence} of {total_occ} in a recurring series.</div>'
                note_block = f"{note_block}{series_note}"
            except Exception:
                pass

        # Substitute subject wildcards
        subject = raw_subject.replace("%COURSE_SUBJECT%", course_subject)
        subject = subject.replace("%SESSION_TIME%", session_time)
        subject = subject.replace("%REQUEST_STATUS%", request_status)

        # Context snapshot for wildcards
        context_snapshot = {
            "%GREETING%": greeting,
            "%INTRO_LINE%": intro_line,
            "%COURSE_SUBJECT%": html.escape(course_subject),
            "%SESSION_TYPE%": session_type_str,
            "%SESSION_ID_ROW%": session_id_row,
            "%SESSION_TIME%": session_time,
            "%DURATION%": duration_str,
            "%MODE%": mode_str,
            "%LOCATION_LABEL%": location_label,
            "%LOCATION_BLOCK%": location_block,
            "%ACTOR_INFO%": actor_info,
            "%CHANGES_BLOCK%": changes_block,
            "%CREDITS_BLOCK%": credits_block,
            "%NOTE_BLOCK%": note_block,
            "%PORTAL_LINK%": portal_link,
            "%REQUEST_STATUS%": request_status,
        }

        # Idempotent database record creation
        try:
            with transaction.atomic():
                delivery_log, created = EmailDeliveryLog.objects.get_or_create(
                    idempotency_key=idempotency_key,
                    defaults={
                        "event_type": event_type,
                        "reference_type": ref_type,
                        "reference_id": ref_id,
                        "recipient": recip_user,
                        "recipient_email": recip_email,
                        "subject": subject,
                        "status": EmailDeliveryLog.PENDING,
                    }
                )
        except IntegrityError:
            # Race condition or already exists
            delivery_log = EmailDeliveryLog.objects.filter(idempotency_key=idempotency_key).first()
            created = False

        if not created and delivery_log and delivery_log.status != EmailDeliveryLog.PENDING:
            # Already processed or sent
            continue

        if delivery_log:
            send_session_email_task.delay(
                delivery_log_id=delivery_log.id,
                context_snapshot=context_snapshot,
            )
            queued_count += 1

    return f"Dispatched {queued_count} emails for {event_type} ({event_id})"


@shared_task(
    name="notification_manager.send_session_email_task",
    rate_limit=getattr(settings, 'SESSION_EMAIL_RATE', '30/m'),
    autoretry_for=(SMTPException, ConnectionError, OSError, TimeoutError),
    retry_backoff=True,
    retry_jitter=True,
    max_retries=5,
)
def send_session_email_task(delivery_log_id, context_snapshot):
    """
    Sends one transactional email for the delivery log row.
    - Staging safety: SESSION_EMAILS_ALLOWLIST check.
    - Idempotency guard: skips if already SENT or SKIPPED.
    - Plain-text alternative attached.
    - Transitions EmailDeliveryLog status (SENT / FAILED / SKIPPED).
    """
    delivery_log = EmailDeliveryLog.objects.filter(id=delivery_log_id).first()
    if not delivery_log:
        return f"Log row {delivery_log_id} not found"

    if delivery_log.status in (EmailDeliveryLog.SENT, EmailDeliveryLog.SKIPPED):
        return f"Log row {delivery_log_id} already in status {delivery_log.status}; skipping"

    recipient_email = delivery_log.recipient_email.strip().lower()

    # Staging safety check
    allowlist = getattr(settings, 'SESSION_EMAILS_ALLOWLIST', [])
    if allowlist:
        clean_allowlist = [a.strip().lower() for a in allowlist if a.strip()]
        if clean_allowlist and recipient_email not in clean_allowlist:
            delivery_log.status = EmailDeliveryLog.SKIPPED
            delivery_log.skip_reason = "ALLOWLIST"
            delivery_log.save(update_fields=['status', 'skip_reason'])
            logger.info(f"Skipped session email to {recipient_email} (not in allowlist)")
            return f"Skipped {recipient_email} (reason ALLOWLIST)"

    # Resolve template
    template_name = f"{delivery_log.event_type}_EMAIL"
    template = NotificationTemplate.objects.filter(name=template_name).first()
    if not template and delivery_log.event_type == "RECURRING_SESSION_REMINDER":
        template = NotificationTemplate.objects.filter(name="SESSION_BOOKED_ONE_TO_ONE_EMAIL").first()

    html_body = template.description if template else "<p>%INTRO_LINE%</p>"
    subject = delivery_log.subject

    # Substitute wildcards
    for placeholder, val in context_snapshot.items():
        html_body = html_body.replace(placeholder, str(val))
        subject = subject.replace(placeholder, str(val))

    # Condition: if Location / Link exists in older templates, replace with dynamic label
    location_label = context_snapshot.get("%LOCATION_LABEL%", "Online")
    html_body = html_body.replace("Location / Link:", f"{location_label}:")
    html_body = html_body.replace("Location / Link", location_label)

    # Strip any legacy inline CID logo image references so no logo image is attached/broken
    html_body = re.sub(r'<img[^>]*cid:tstp_logo[^>]*>', '', html_body, flags=re.IGNORECASE)

    plain_body = html_to_plain_text(html_body)

    try:
        delivery_log.attempts += 1
        msg = EmailMultiAlternatives(
            subject=subject,
            body=plain_body,
            from_email=getattr(settings, 'EMAIL_HOST_USER', 'noreply@thesmarttestprep.com'),
            to=[delivery_log.recipient_email],
        )
        msg.attach_alternative(html_body, "text/html")

        msg.send(fail_silently=False)

        delivery_log.status = EmailDeliveryLog.SENT
        delivery_log.sent_at = timezone.now()
        delivery_log.last_error = ""
        delivery_log.save(update_fields=['status', 'sent_at', 'attempts', 'last_error'])
        return f"Sent session email to {delivery_log.recipient_email}"

    except (SMTPException, ConnectionError, OSError, TimeoutError) as exc:
        # Transient error: update last_error and reraise for celery retry
        delivery_log.last_error = f"{type(exc).__name__}: {str(exc)}"[:255]
        delivery_log.save(update_fields=['last_error', 'attempts'])
        raise

    except Exception as exc:
        # Permanent error: mark FAILED without retry
        delivery_log.status = EmailDeliveryLog.FAILED
        delivery_log.last_error = f"{type(exc).__name__}: {str(exc)}"[:255]
        delivery_log.save(update_fields=['status', 'last_error', 'attempts'])
        logger.error(f"Permanent failure sending session email to {delivery_log.recipient_email}: {exc}")
        return f"Permanent failure: {exc}"


@shared_task(name="notification_manager.dispatch_series_event_task")
def dispatch_series_event_task(
    event_type,
    event_id,
    series_id,
    actor_id=None,
    changes=None,
    reason=None,
    affected_session_ids=None,
    total_refunded=None,
):
    """
    Dispatches ONE summary email + ONE in-app UserNotification per recipient for a
    recurring series action (SERIES_SCHEDULED, SERIES_UPDATED, SERIES_CANCELLED).
    """
    from tutoring.models import SessionSeries, SessionSeriesOccurrence
    from user_manager.models import User

    series = SessionSeries.objects.select_related(
        'course_subject__course',
        'course_subject__subject',
        'faculty',
    ).filter(id=series_id).first()
    if not series:
        return f"SessionSeries #{series_id} not found"

    actor = User.objects.filter(id=actor_id).first() if actor_id else None
    recipients = resolve_recipients(
        event_type=event_type,
        actor=actor,
        series=series,
        affected_session_ids=affected_session_ids,
    )
    if not recipients:
        return f"No recipients resolved for {event_type} ({event_id})"

    occ_qs = SessionSeriesOccurrence.objects.filter(series=series).select_related('session').order_by('sequence')
    if affected_session_ids:
        occ_qs = occ_qs.filter(session_id__in=affected_session_ids)
    occurrences = list(occ_qs)

    cs = series.course_subject
    course_name = cs.course.name if cs and cs.course else "Course"
    subject_name = cs.subject.name if cs and cs.subject else "Subject"
    course_subject = f"{course_name} - {subject_name}"
    session_type_str = "1 on 1 Session" if series.session_type == "ONE_TO_ONE" else "Group Session"
    series_pattern = format_series_pattern(series)

    tz_name = getattr(settings, 'TIME_ZONE', 'Asia/Kolkata')
    try:
        import zoneinfo
        disp_tz = zoneinfo.ZoneInfo(tz_name)
    except Exception:
        disp_tz = timezone.get_current_timezone()

    if occurrences:
        first_dt = occurrences[0].session.start_at
        last_dt = occurrences[-1].session.start_at
        first_local = first_dt.astimezone(disp_tz) if timezone.is_aware(first_dt) else first_dt
        last_local = last_dt.astimezone(disp_tz) if timezone.is_aware(last_dt) else last_dt
        series_start_date_str = first_local.strftime("%a, %d %b %Y")
        series_end_date_str = last_local.strftime("%a, %d %b %Y")
    else:
        series_start_date_str = series.start_date.strftime("%a, %d %b %Y") if series.start_date else "N/A"
        series_end_date_str = series.end_date.strftime("%a, %d %b %Y") if series.end_date else "N/A"

    total_sessions_str = f"{len(occurrences)} session{'s' if len(occurrences) != 1 else ''}"
    dates_block = f"{series_start_date_str} to {series_end_date_str} ({total_sessions_str})"
    duration_str = f"{series.duration_minutes} minutes"
    mode_str = series.get_mode_display() if hasattr(series, 'get_mode_display') else series.mode
    if series.mode == "OFFLINE":
        location_label = "Location"
        location_block = html.escape(series.location.strip()) if series.location and series.location.strip() else "Location to be announced"
    else:
        location_label = "Online"
        location_block = "Log in to TSTP portal to join sessions"

    actor_info = html.escape(get_user_display_name(actor)) if actor else "Super Admin"
    changes_block = build_changes_block(changes)

    template_name = f"{event_type}_EMAIL"
    template = NotificationTemplate.objects.filter(name=template_name).first()
    raw_subject = template.subject if template else f"[TSTP] {event_type.replace('_', ' ').title()}: %COURSE_SUBJECT%"

    emails_enabled = getattr(settings, 'SESSION_EMAILS_ENABLED', False) and getattr(settings, 'SESSION_EMAIL_EVENTS', {}).get(event_type, True)
    queued_count = 0
    total_student_credits = sum((r.get("credits_charged") or 0) for r in recipients if r.get("role") == "student")

    for r in recipients:
        recip_user = r.get("user")
        recip_email = r["email"]
        recip_role = r["role"]
        recip_name = r.get("name", "Student")

        if event_type == "SERIES_SCHEDULED":
            intro_line = f"A recurring {session_type_str.lower()} schedule ({len(occurrences)} sessions) has been scheduled."
            in_app_subject = f"Recurring Sessions Scheduled: {course_subject}"
        elif event_type == "SERIES_UPDATED":
            intro_line = f"Your recurring {session_type_str.lower()} schedule ({len(occurrences)} upcoming sessions) has been updated."
            in_app_subject = f"Recurring Sessions Updated: {course_subject}"
        else:
            intro_line = f"Your recurring {session_type_str.lower()} schedule ({len(occurrences)} sessions) has been cancelled."
            in_app_subject = f"Recurring Sessions Cancelled: {course_subject}"

        in_app_desc = f"{course_subject} — {series_pattern} ({len(occurrences)} occurrences)"

        if recip_user:
            try:
                UserNotification.objects.create(
                    user_id=recip_user.id,
                    subject=in_app_subject[:255],
                    description=in_app_desc,
                    category="SESSION",
                    reference_id=series.id,
                )
            except Exception as exc:
                logger.warning(f"Failed creating in-app notification for user {recip_user.id}: {exc}")

        if not emails_enabled:
            continue

        # Credits block (student & admin only; hidden for faculty/parent)
        credits_block = ""
        if recip_role == "student":
            stu_credits = r.get("credits_charged") or 0
            if event_type == "SERIES_SCHEDULED" and stu_credits > 0:
                credits_block = f'<div class="credits-box">Total credits charged: {stu_credits} credits</div>'
            elif event_type == "SERIES_CANCELLED":
                ref_amt = total_refunded if total_refunded is not None else stu_credits
                if ref_amt and ref_amt > 0:
                    credits_block = f'<div class="credits-box">Total credits refunded: {ref_amt} credits</div>'
        elif recip_role == "admin":
            if event_type == "SERIES_SCHEDULED" and total_student_credits > 0:
                credits_block = f'<div class="credits-box">Total student credits charged: {total_student_credits} credits</div>'
            elif event_type == "SERIES_CANCELLED" and total_refunded and total_refunded > 0:
                credits_block = f'<div class="credits-box">Total student credits refunded: {total_refunded} credits</div>'

        note_block = ""
        if reason and event_type == "SERIES_CANCELLED":
            note_block = f'<div class="notes-box"><strong>Cancellation Reason:</strong> {html.escape(str(reason))}</div>'

        subject = (
            raw_subject
            .replace("%COURSE_SUBJECT%", course_subject)
            .replace("%SERIES_PATTERN%", series_pattern)
        )
        portal_link = get_deep_link(recip_role, recip_user.id if recip_user else None)
        context_snapshot = {
            "%GREETING%": f"Dear {html.escape(recip_name)},",
            "%INTRO_LINE%": intro_line,
            "%COURSE_SUBJECT%": html.escape(course_subject),
            "%SESSION_TYPE%": session_type_str,
            "%SERIES_PATTERN%": html.escape(series_pattern),
            "%SERIES_START_DATE%": html.escape(series_start_date_str),
            "%SERIES_END_DATE%": html.escape(series_end_date_str),
            "%SERIES_TOTAL_SESSIONS%": html.escape(total_sessions_str),
            "%OCCURRENCE_DATES%": dates_block,
            "%DURATION%": duration_str,
            "%MODE%": mode_str,
            "%LOCATION_LABEL%": location_label,
            "%LOCATION_BLOCK%": location_block,
            "%ACTOR_INFO%": actor_info,
            "%CHANGES_BLOCK%": changes_block,
            "%CREDITS_BLOCK%": credits_block,
            "%NOTE_BLOCK%": note_block,
            "%PORTAL_LINK%": portal_link,
        }

        recipient_key = recip_user.id if recip_user else recip_email.lower()
        idempotency_key = build_idempotency_key(event_id, recipient_key)
        try:
            with transaction.atomic():
                delivery_log, created = EmailDeliveryLog.objects.get_or_create(
                    idempotency_key=idempotency_key,
                    defaults={
                        "event_type": event_type,
                        "reference_type": EmailDeliveryLog.SESSION,
                        "reference_id": series.id,
                        "recipient": recip_user,
                        "recipient_email": recip_email,
                        "subject": subject,
                        "status": EmailDeliveryLog.PENDING,
                    }
                )
        except IntegrityError:
            delivery_log = EmailDeliveryLog.objects.filter(idempotency_key=idempotency_key).first()
            created = False

        if not created and delivery_log and delivery_log.status != EmailDeliveryLog.PENDING:
            continue

        if delivery_log:
            send_session_email_task.delay(
                delivery_log_id=delivery_log.id,
                context_snapshot=context_snapshot,
            )
            queued_count += 1

    return f"Dispatched {queued_count} series emails for {event_type} ({event_id})"


@shared_task(
    name="notification_manager.send_credit_transaction_email_task",
    rate_limit=getattr(settings, 'SESSION_EMAIL_RATE', '30/m'),
    autoretry_for=(SMTPException, ConnectionError, OSError, TimeoutError),
    retry_backoff=True,
    retry_jitter=True,
    max_retries=5,
)
def send_credit_transaction_email_task(
    event_id,
    student_id,
    admin_id,
    action_type,
    amount_delta,
    previous_balance,
    new_balance,
    reason,
    ledger_id=None,
):
    """
    Sends an email and in-app notification to the student whenever credits are
    purchased/added, deducted, or updated via Set Exact Balance.
    Uses the existing TSTP email card format with no logo attachment.
    """
    from user_manager.models import User
    from .models import Notification

    student = User.objects.filter(id=student_id).first()
    if not student or not student.email:
        return f"Student {student_id} not found or has no email"

    admin = User.objects.filter(id=admin_id).first() if admin_id else None
    actor_name = get_user_display_name(admin) if admin else "Administrator"
    student_name = get_user_display_name(student)

    action_meta = {
        "PURCHASE": {
            "header": "Credits Added (Purchase)",
            "subject": f"[TSTP] Credits Added (+{abs(amount_delta)} min)",
            "intro": "Your tutoring credit balance has been credited with a new purchase.",
            "change_label": "Credits Added",
            "change_value": f"+{abs(amount_delta)} min",
        },
        "BONUS": {
            "header": "Bonus Credits Added",
            "subject": f"[TSTP] Bonus Credits Added (+{abs(amount_delta)} min)",
            "intro": "Bonus tutoring credits have been added to your account.",
            "change_label": "Bonus Credits Added",
            "change_value": f"+{abs(amount_delta)} min",
        },
        "DEDUCT": {
            "header": "Credits Deducted",
            "subject": f"[TSTP] Credits Deducted (-{abs(amount_delta)} min)",
            "intro": "Credits have been deducted from your tutoring credit balance.",
            "change_label": "Credits Deducted",
            "change_value": f"-{abs(amount_delta)} min",
        },
        "SET_BALANCE": {
            "header": "Credit Balance Updated",
            "subject": f"[TSTP] Credit Balance Updated (New Balance: {new_balance} min)",
            "intro": "Your tutoring credit balance has been updated by an administrator.",
            "change_label": "Balance Change",
            "change_value": f"+{amount_delta} min" if amount_delta > 0 else f"{amount_delta} min",
        },
    }
    meta = action_meta.get(action_type, action_meta["SET_BALANCE"])

    # In-app notification
    try:
        UserNotification.objects.create(
            user_id=student.id,
            subject=meta["header"][:255],
            description=f"{meta['change_value']} (New balance: {new_balance} min) — Reason: {reason}",
            category=Notification.SESSION,
            reference_id=ledger_id or student.id,
        )
    except Exception as exc:
        logger.warning(f"Failed creating in-app credit notification for user {student.id}: {exc}")

    if not getattr(settings, 'SESSION_EMAILS_ENABLED', False):
        return f"SESSION_EMAILS_ENABLED is False; skipped credit email ({event_id})"

    recipient_email = student.email.strip()
    recipient_lower = recipient_email.lower()
    idempotency_key = build_idempotency_key(event_id, student.id)
    event_key = f"CREDIT_{action_type}"

    try:
        with transaction.atomic():
            delivery_log, created = EmailDeliveryLog.objects.get_or_create(
                idempotency_key=idempotency_key,
                defaults={
                    "event_type": event_key,
                    "reference_type": EmailDeliveryLog.SESSION,
                    "reference_id": ledger_id or student.id,
                    "recipient": student,
                    "recipient_email": recipient_email,
                    "subject": meta["subject"],
                    "status": EmailDeliveryLog.PENDING,
                }
            )
    except IntegrityError:
        delivery_log = EmailDeliveryLog.objects.filter(idempotency_key=idempotency_key).first()
        created = False

    if not created and delivery_log and delivery_log.status in (EmailDeliveryLog.SENT, EmailDeliveryLog.SKIPPED):
        return f"Credit email {delivery_log.id} already {delivery_log.status}; skipping"

    allowlist = getattr(settings, 'SESSION_EMAILS_ALLOWLIST', [])
    if allowlist:
        clean_allowlist = [a.strip().lower() for a in allowlist if a.strip()]
        if clean_allowlist and recipient_lower not in clean_allowlist:
            delivery_log.status = EmailDeliveryLog.SKIPPED
            delivery_log.skip_reason = "ALLOWLIST"
            delivery_log.save(update_fields=['status', 'skip_reason'])
            return f"Skipped credit email {recipient_email} (reason ALLOWLIST)"

    base_url = (getattr(settings, 'FRONTEND_URL', None) or 'http://localhost:3000').rstrip('/')
    credits_portal_link = f"{base_url}/tstp/student/{student.id}/credits"

    html_body = f"""<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{html.escape(meta['header'])}</title>
<style>
  body {{ margin:0; padding:0; background-color:#f4f6f8; font-family:Arial, Helvetica, sans-serif; color:#333333; }}
  .details-table {{ width:100%; border-collapse:collapse; margin:20px 0; border:1px solid #e5e7eb; border-radius:5px; }}
  .details-table td {{ padding:10px 12px; border-bottom:1px solid #e5e7eb; font-size:14px; line-height:1.5; vertical-align:top; }}
  .details-table tr:last-child td {{ border-bottom:none; }}
  .details-table .label {{ background-color:#f9fafb; width:160px; font-weight:700; color:#1f2937; }}
  .details-table .val {{ color:#333333; font-weight:500; }}
  .credits-box {{ background-color:#f9fafb; border:1px solid #e5e7eb; border-left:3px solid #f59403; border-radius:5px; padding:12px 16px; margin:16px 0; font-size:14px; color:#1f2937; }}
  .btn-wrapper {{ text-align:center; margin:24px 0 10px 0; }}
  .btn {{ display:inline-block; background-color:#f59403; color:#ffffff !important; text-decoration:none; padding:11px 26px; border-radius:6px; font-weight:700; font-size:14px; }}
</style>
</head>
<body style="margin:0; padding:0; background:#f4f6f8; font-family:Arial, Helvetica, sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f6f8; padding:30px 0;">
  <tr>
    <td align="center">
      <table width="650" cellpadding="0" cellspacing="0" border="0" style="background:#ffffff; border-radius:8px; overflow:hidden; max-width:100%;">
        <tr>
          <td style="background:#1f2937; padding:25px 30px; color:#ffffff;">
            <h2 style="margin:0; font-size:22px; font-weight:700; color:#ffffff;">
              {html.escape(meta['header'])}
            </h2>
          </td>
        </tr>
        <tr>
          <td style="padding:30px; color:#333333;">
            <p style="font-size:16px; margin:0 0 12px 0;">
              Dear {html.escape(student_name)},
            </p>
            <p style="font-size:15px; line-height:1.6; margin:0 0 20px 0;">
              {html.escape(meta['intro'])}
            </p>

            <h3 style="margin:24px 0 10px 0; color:#1f2937; font-size:16px;">
              Credit Details
            </h3>
            <table class="details-table" width="100%" cellpadding="8" cellspacing="0" border="0">
              <tr><td class="label">Transaction Type:</td><td class="val">{html.escape(meta['header'])}</td></tr>
              <tr><td class="label">Previous Balance:</td><td class="val">{previous_balance} minutes</td></tr>
              <tr><td class="label">{html.escape(meta['change_label'])}:</td><td class="val"><strong>{html.escape(meta['change_value'])}</strong></td></tr>
              <tr><td class="label">New Balance:</td><td class="val"><strong>{new_balance} minutes</strong></td></tr>
              <tr><td class="label">Action by:</td><td class="val">{html.escape(actor_name)}</td></tr>
            </table>

            <div class="credits-box">
              <strong>Reason:</strong> {html.escape(str(reason or 'Credit Adjustment'))}
            </div>

            <div class="btn-wrapper" style="text-align:center; margin:24px 0 10px 0;">
              <a href="{credits_portal_link}" class="btn" target="_blank" rel="noopener noreferrer">View Credits in TSTP Portal</a>
            </div>

            <p style="font-size:15px; margin:25px 0 0 0; color:#333333;">
              Regards,<br>
              <strong>TSTP Team</strong>
            </p>
          </td>
        </tr>
        <tr>
          <td style="background:#f9fafb; padding:15px 30px; text-align:center; color:#777777; font-size:12px;">
            This is an automated notification from TSTP.
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>"""

    plain_body = html_to_plain_text(html_body)

    try:
        delivery_log.attempts += 1
        msg = EmailMultiAlternatives(
            subject=meta["subject"],
            body=plain_body,
            from_email=getattr(settings, 'EMAIL_HOST_USER', 'noreply@thesmarttestprep.com'),
            to=[recipient_email],
        )
        msg.attach_alternative(html_body, "text/html")
        msg.send(fail_silently=False)

        delivery_log.status = EmailDeliveryLog.SENT
        delivery_log.sent_at = timezone.now()
        delivery_log.last_error = ""
        delivery_log.save(update_fields=['status', 'sent_at', 'attempts', 'last_error'])
        return f"Sent credit email to {recipient_email}"

    except (SMTPException, ConnectionError, OSError, TimeoutError) as exc:
        delivery_log.last_error = f"{type(exc).__name__}: {str(exc)}"[:255]
        delivery_log.save(update_fields=['last_error', 'attempts'])
        raise

    except Exception as exc:
        delivery_log.status = EmailDeliveryLog.FAILED
        delivery_log.last_error = f"{type(exc).__name__}: {str(exc)}"[:255]
        delivery_log.save(update_fields=['status', 'last_error', 'attempts'])
        logger.error(f"Permanent failure sending credit email to {recipient_email}: {exc}")
        return f"Permanent failure: {exc}"
