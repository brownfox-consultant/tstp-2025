import html
import logging
from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.utils import timezone

from notification_manager.models import Notification, UserNotification
from user_manager.models import StudentMetadata

logger = logging.getLogger(__name__)


def _fmt_local_dt(dt):
    if not dt:
        return "No deadline"
    local_dt = timezone.localtime(dt)
    return local_dt.strftime("%b %d, %Y %I:%M %p")


def _get_linked_parents(student):
    parents = []
    meta = StudentMetadata.objects.filter(student=student).select_related("father", "mother").first()
    if meta:
        if meta.father and meta.father.is_active:
            parents.append(meta.father)
        if meta.mother and meta.mother.is_active and (not meta.father or meta.mother_id != meta.father_id):
            parents.append(meta.mother)
    return parents


def _portal_homework_url(user):
    frontend_url = (getattr(settings, "FRONTEND_URL", "http://localhost:3000") or "http://localhost:3000").rstrip("/")
    role_name = (getattr(getattr(user, "role", None), "name", "") or "student").strip().lower()
    if role_name not in ("admin", "faculty", "student", "parent"):
        role_name = "student"
    return f"{frontend_url}/tstp/{role_name}/{user.id}/homework"


def _build_homework_email_html(
    recipient_name,
    heading_subtitle,
    intro_html,
    detail_rows,
    note_label=None,
    note_text=None,
    cta_label="Open Homework",
    cta_url="http://localhost:3000",
):
    """Matches TSTP's existing branded HTML email template (same layout as payouts/notifications.py)."""
    rows_html = ""
    for idx, (label, value, highlight) in enumerate(detail_rows):
        border = "border-bottom: 2px solid #f7941d; background: #fff8f0;" if highlight else "border-bottom: 1px solid #eee;"
        val_style = "padding: 9px 8px; font-weight: bold; color: #0071BC;" if highlight else "padding: 9px 8px; font-weight: 600; color: #1f2937;"
        rows_html += f"""
        <tr style="{border}">
            <td style="padding: 9px 8px; color: #666; width: 36%;">{html.escape(str(label))}:</td>
            <td style="{val_style}">{html.escape(str(value))}</td>
        </tr>
        """

    note_block = ""
    if note_text:
        note_block = (
            f'<div style="background: #f8fafc; border-left: 3px solid #f7941d; padding: 10px 14px; '
            f'margin: 16px 0; border-radius: 4px; font-size: 13px; color: #334155;">'
            f'<strong>{html.escape(note_label or "Note")}:</strong> {html.escape(str(note_text))}</div>'
        )

    return f"""
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden;">
        <div style="background-color: #f7941d; padding: 20px; text-align: center; color: white;">
            <h2 style="margin: 0;">The Smart Test Prep</h2>
            <p style="margin: 5px 0 0 0; font-size: 14px;">{html.escape(heading_subtitle)}</p>
        </div>
        <div style="padding: 24px;">
            <p style="margin-top: 0;">Dear <strong>{html.escape(recipient_name)}</strong>,</p>
            <p>{intro_html}</p>
            <table style="width: 100%; border-collapse: collapse; margin: 18px 0;">
                {rows_html}
            </table>
            {note_block}
            <div style="text-align: center; margin: 26px 0 18px 0;">
                <a href="{html.escape(cta_url)}" style="background-color: #f7941d; color: white; padding: 12px 24px; text-decoration: none; border-radius: 4px; font-weight: bold; display: inline-block;">
                    {html.escape(cta_label)}
                </a>
            </div>
            <p style="font-size: 13px; color: #777; margin-bottom: 0;">
                You can also log in directly to your TSTP portal and open the <strong>Homework</strong> tab.
            </p>
        </div>
        <div style="background: #f5f5f5; padding: 12px; text-align: center; font-size: 12px; color: #888;">
            &copy; {timezone.now().year} The Smart Test Prep. All rights reserved.
        </div>
    </div>
    """


def _send_in_app_and_email(
    user,
    subject,
    plain_description,
    reference_id,
    html_content=None,
    send_email=True,
):
    if not user or not user.is_active:
        return
    try:
        UserNotification.objects.create(
            user=user,
            status=UserNotification.UNREAD,
            subject=subject[:255],
            description=plain_description,
            category=Notification.ASSIGNMENT,
            reference_id=reference_id,
        )
    except Exception as exc:
        logger.warning("Homework in-app notification failed for user %s: %s", getattr(user, "id", None), exc)

    if send_email and getattr(user, "email", None):
        try:
            from_email = getattr(settings, "DEFAULT_FROM_EMAIL", None) or getattr(settings, "EMAIL_HOST_USER", None)
            if from_email:
                msg = EmailMultiAlternatives(
                    subject=f"[TSTP] {subject}"[:255],
                    body=plain_description,
                    from_email=from_email,
                    to=[user.email],
                )
                if html_content:
                    msg.attach_alternative(html_content, "text/html")
                msg.send(fail_silently=True)
        except Exception as exc:
            logger.warning("Homework email notification failed for %s: %s", user.email, exc)


def notify_homework_published(homework, submissions):
    due_text = _fmt_local_dt(homework.due_at)
    start_text = _fmt_local_dt(homework.start_at) if homework.start_at else "Immediately"
    cs_name = f"{homework.course_subject.course.name} — {homework.course_subject.subject.name}"
    faculty_name = homework.faculty.name or homework.faculty.email
    subject = f"New Homework Assigned: {homework.title}"
    rows = [
        ("Homework", homework.title, False),
        ("Course & Subject", cs_name, False),
        ("Faculty", faculty_name, False),
        ("Start Date", start_text, False),
        ("Due Date", due_text, True),
    ]
    if homework.grading_mode == homework.GRADING_GRADED and homework.max_marks is not None:
        rows.append(("Maximum Marks", str(homework.max_marks), False))

    notified_ids = set()
    for sub in submissions:
        stu = sub.student
        stu_name = stu.name or stu.email
        if stu.id not in notified_ids:
            plain_body = (
                f"Dear {stu_name},\n\n"
                f"New homework has been assigned in {cs_name}.\n"
                f"Title: {homework.title}\n"
                f"Start Date: {start_text}\n"
                f"Due Date: {due_text}\n"
                f"{('Instructions: ' + homework.description) if homework.description else ''}\n\n"
                f"Open the Homework tab in your TSTP portal to view details."
            )
            html_body = _build_homework_email_html(
                recipient_name=stu_name,
                heading_subtitle="Homework Notification",
                intro_html=f"New homework has been assigned to you in <strong>{html.escape(cs_name)}</strong>.",
                detail_rows=rows,
                note_label="Instructions",
                note_text=homework.description or None,
                cta_label="View Homework",
                cta_url=_portal_homework_url(stu),
            )
            _send_in_app_and_email(stu, subject, plain_body, homework.id, html_content=html_body)
            notified_ids.add(stu.id)

        for parent in _get_linked_parents(stu):
            if parent.id not in notified_ids:
                p_name = parent.name or parent.email
                parent_plain = (
                    f"Dear {p_name},\n\n"
                    f"New homework has been assigned to {stu_name} in {cs_name}.\n"
                    f"Title: {homework.title}\n"
                    f"Due Date: {due_text}"
                )
                parent_html = _build_homework_email_html(
                    recipient_name=p_name,
                    heading_subtitle="Homework Notification (Parent Update)",
                    intro_html=f"New homework has been assigned to <strong>{html.escape(stu_name)}</strong> in <strong>{html.escape(cs_name)}</strong>.",
                    detail_rows=rows,
                    note_label="Instructions",
                    note_text=homework.description or None,
                    cta_label="Track Homework",
                    cta_url=_portal_homework_url(parent),
                )
                _send_in_app_and_email(parent, subject, parent_plain, homework.id, html_content=parent_html)
                notified_ids.add(parent.id)


def notify_homework_submitted(submission, is_resubmit=False):
    hw = submission.homework
    student_name = submission.student.name or submission.student.email
    verb = "resubmitted" if is_resubmit else ("submitted late" if submission.is_late else "submitted")
    subject = f"Homework {verb.title()}: {hw.title}"
    rows = [
        ("Homework", hw.title, False),
        ("Student", student_name, False),
        ("Status", verb.title(), True),
        ("Submitted On", _fmt_local_dt(submission.submitted_at), False),
    ]
    plain_body = f"{student_name} has {verb} the homework '{hw.title}' on {_fmt_local_dt(submission.submitted_at)}."
    html_body = _build_homework_email_html(
        recipient_name=hw.faculty.name or hw.faculty.email,
        heading_subtitle="Homework Submission Received",
        intro_html=f"<strong>{html.escape(student_name)}</strong> has {verb} the homework below.",
        detail_rows=rows,
        note_label="Student Note",
        note_text=submission.student_note or None,
        cta_label="Review & Grade",
        cta_url=_portal_homework_url(hw.faculty),
    )
    _send_in_app_and_email(hw.faculty, subject, plain_body, hw.id, html_content=html_body)


def notify_homework_graded(submission):
    hw = submission.homework
    subject = f"Homework Graded: {hw.title}"
    marks_value = (
        f"{submission.marks_obtained} / {hw.max_marks}"
        if hw.grading_mode == hw.GRADING_GRADED and hw.max_marks is not None and submission.marks_obtained is not None
        else "Complete"
    )
    rows = [
        ("Homework", hw.title, False),
        ("Course & Subject", f"{hw.course_subject.course.name} — {hw.course_subject.subject.name}", False),
        ("Result / Marks", marks_value, True),
        ("Evaluated On", _fmt_local_dt(submission.evaluated_at), False),
    ]
    stu = submission.student
    stu_name = stu.name or stu.email
    plain_body = f"Your homework '{hw.title}' has been graded. Result: {marks_value}."
    html_body = _build_homework_email_html(
        recipient_name=stu_name,
        heading_subtitle="Homework Evaluated",
        intro_html=f"Your homework <strong>{html.escape(hw.title)}</strong> has been reviewed and graded.",
        detail_rows=rows,
        note_label="Faculty Feedback",
        note_text=submission.evaluation_feedback or None,
        cta_label="View Evaluation",
        cta_url=_portal_homework_url(stu),
    )
    _send_in_app_and_email(stu, subject, plain_body, hw.id, html_content=html_body)
    for parent in _get_linked_parents(stu):
        p_name = parent.name or parent.email
        p_html = _build_homework_email_html(
            recipient_name=p_name,
            heading_subtitle="Homework Evaluated (Parent Update)",
            intro_html=f"<strong>{html.escape(stu_name)}</strong>'s homework <strong>{html.escape(hw.title)}</strong> has been graded.",
            detail_rows=rows,
            note_label="Faculty Feedback",
            note_text=submission.evaluation_feedback or None,
            cta_label="View Evaluation",
            cta_url=_portal_homework_url(parent),
        )
        _send_in_app_and_email(parent, subject, plain_body, hw.id, html_content=p_html)


def notify_resubmission_requested(submission):
    hw = submission.homework
    subject = f"Resubmission Requested: {hw.title}"
    rows = [
        ("Homework", hw.title, False),
        ("Status", "Resubmission Requested", True),
        ("Due Date", _fmt_local_dt(hw.due_at), False),
    ]
    stu = submission.student
    stu_name = stu.name or stu.email
    plain_body = f"Resubmission was requested for '{hw.title}'. Please review feedback and upload updated work."
    html_body = _build_homework_email_html(
        recipient_name=stu_name,
        heading_subtitle="Resubmission Requested",
        intro_html=f"Your faculty has requested an updated submission for <strong>{html.escape(hw.title)}</strong>.",
        detail_rows=rows,
        note_label="Faculty Feedback",
        note_text=submission.evaluation_feedback or "Please review and upload your updated work.",
        cta_label="Resubmit Homework",
        cta_url=_portal_homework_url(stu),
    )
    _send_in_app_and_email(stu, subject, plain_body, hw.id, html_content=html_body)
    for parent in _get_linked_parents(stu):
        p_name = parent.name or parent.email
        p_html = _build_homework_email_html(
            recipient_name=p_name,
            heading_subtitle="Resubmission Requested (Parent Update)",
            intro_html=f"Faculty requested an updated submission for <strong>{html.escape(stu_name)}</strong>'s homework <strong>{html.escape(hw.title)}</strong>.",
            detail_rows=rows,
            note_label="Faculty Feedback",
            note_text=submission.evaluation_feedback or "Please review and upload updated work.",
            cta_label="View Homework",
            cta_url=_portal_homework_url(parent),
        )
        _send_in_app_and_email(parent, subject, plain_body, hw.id, html_content=p_html)


def notify_homework_reminder(submission, include_parents=False):
    hw = submission.homework
    due_text = _fmt_local_dt(hw.due_at)
    status_label = "Overdue" if submission.is_overdue else "Pending"
    subject = f"Reminder ({status_label}): {hw.title}"
    rows = [
        ("Homework", hw.title, False),
        ("Course & Subject", f"{hw.course_subject.course.name} — {hw.course_subject.subject.name}", False),
        ("Current Status", status_label, True),
        ("Due Date", due_text, False),
    ]
    stu = submission.student
    stu_name = stu.name or stu.email
    plain_body = f"Reminder: your homework '{hw.title}' is currently {status_label}. Due Date: {due_text}."
    html_body = _build_homework_email_html(
        recipient_name=stu_name,
        heading_subtitle="Homework Reminder",
        intro_html=f"This is a friendly reminder that your homework <strong>{html.escape(hw.title)}</strong> is currently <strong>{status_label}</strong>.",
        detail_rows=rows,
        cta_label="Complete Homework",
        cta_url=_portal_homework_url(stu),
    )
    _send_in_app_and_email(stu, subject, plain_body, hw.id, html_content=html_body)
    if include_parents:
        for parent in _get_linked_parents(stu):
            p_name = parent.name or parent.email
            p_html = _build_homework_email_html(
                recipient_name=p_name,
                heading_subtitle="Homework Reminder (Parent Update)",
                intro_html=f"Reminder: <strong>{html.escape(stu_name)}</strong>'s homework <strong>{html.escape(hw.title)}</strong> is currently <strong>{status_label}</strong>.",
                detail_rows=rows,
                cta_label="View Homework",
                cta_url=_portal_homework_url(parent),
            )
            _send_in_app_and_email(parent, subject, plain_body, hw.id, html_content=p_html)
