import logging
from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.utils import timezone

from notification_manager.models import UserNotification, Notification
from user_manager.models import User

logger = logging.getLogger(__name__)


def get_admin_users():
    """
    Returns QuerySet of active administrators.
    """
    return User.objects.filter(
        is_active=True
    ).filter(
        role__name__in=['Admin', 'Super Admin', 'SUPER_ADMIN', 'ADMIN']
    ).distinct()


def send_email_safe(subject, body_text, body_html, recipient_email):
    """
    Safely sends an email without breaking the calling workflow if SMTP fails.
    """
    if not recipient_email:
        return False
    try:
        from_email = getattr(settings, 'DEFAULT_FROM_EMAIL', 'no-reply@tstp.in')
        msg = EmailMultiAlternatives(
            subject=subject,
            body=body_text,
            from_email=from_email,
            to=[recipient_email]
        )
        if body_html:
            msg.attach_alternative(body_html, "text/html")
        msg.send(fail_silently=True)
        return True
    except Exception as e:
        logger.warning(f"[PayoutNotification] Failed to send email to {recipient_email}: {e}")
        return False


def notify_faculty_payout_paid(payout):
    """
    Called when Admin marks a payout as PAID.
    Creates an in-app UserNotification and sends an email to the faculty.
    """
    faculty = payout.faculty
    faculty_name = faculty.name or faculty.email
    frontend_url = getattr(settings, 'FRONTEND_URL', 'http://localhost:3000') or 'http://localhost:3000'
    deep_link = f"{frontend_url.rstrip('/')}/tstp/faculty/{faculty.id}/payouts"

    subject = f"Payout Processed: {payout.month} (₹{payout.amount})"
    description = (
        f"Your tutoring payout for {payout.month} of ₹{payout.amount} "
        f"({payout.payable_minutes} payable minutes) has been marked as paid. "
        f"Please view the calculation, download payment proof, and approve."
    )

    # 1. In-app Notification
    try:
        UserNotification.objects.create(
            user=faculty,
            status=UserNotification.UNREAD,
            subject=subject,
            description=description,
            category='SESSION',
            reference_id=payout.id
        )
    except Exception as e:
        logger.error(f"[PayoutNotification] Failed to create in-app notification for faculty {faculty.id}: {e}")

    # 2. Email Notification
    html_content = f"""
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; border: 1px solid #e0e0e0; border-radius: 8px; overflow: hidden;">
        <div style="background-color: #f7941d; padding: 20px; text-align: center; color: white;">
            <h2 style="margin: 0;">The Smart Test Prep</h2>
            <p style="margin: 5px 0 0 0; font-size: 14px;">Faculty Payout Notification</p>
        </div>
        <div style="padding: 24px;">
            <p>Dear <strong>{faculty_name}</strong>,</p>
            <p>Your tutoring payout for the month of <strong>{payout.month}</strong> has been processed by Admin.</p>
            <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
                <tr style="border-bottom: 1px solid #eee;">
                    <td style="padding: 8px; color: #666;">Month:</td>
                    <td style="padding: 8px; font-weight: bold;">{payout.month}</td>
                </tr>
                <tr style="border-bottom: 1px solid #eee;">
                    <td style="padding: 8px; color: #666;">Total Minutes Taught:</td>
                    <td style="padding: 8px;">{payout.total_minutes} mins</td>
                </tr>
                <tr style="border-bottom: 1px solid #eee;">
                    <td style="padding: 8px; color: #666;">Refund Deductions:</td>
                    <td style="padding: 8px; color: #d32f2f;">-{payout.deduction_minutes} mins</td>
                </tr>
                <tr style="border-bottom: 1px solid #eee;">
                    <td style="padding: 8px; color: #666;">Payable Minutes:</td>
                    <td style="padding: 8px; font-weight: bold;">{payout.payable_minutes} mins</td>
                </tr>
                <tr style="border-bottom: 1px solid #eee;">
                    <td style="padding: 8px; color: #666;">Hourly Rate:</td>
                    <td style="padding: 8px;">₹{payout.hourly_rate_snapshot}/hr (₹{payout.per_minute_rate_snapshot}/min)</td>
                </tr>
                <tr style="border-bottom: 2px solid #f7941d; background: #fff8f0;">
                    <td style="padding: 10px; font-weight: bold; color: #333;">Total Paid Amount:</td>
                    <td style="padding: 10px; font-size: 18px; font-weight: bold; color: #2e7d32;">₹{payout.amount}</td>
                </tr>
            </table>
            {f'<p><strong>Payment Reference / UTR:</strong> {payout.payment_reference}</p>' if payout.payment_reference else ''}
            {f'<p><strong>Admin Note:</strong> {payout.payment_note}</p>' if payout.payment_note else ''}
            <div style="text-align: center; margin: 30px 0;">
                <a href="{deep_link}" style="background-color: #f7941d; color: white; padding: 12px 24px; text-decoration: none; border-radius: 4px; font-weight: bold; display: inline-block;">
                    View Calculation & Approve Payout
                </a>
            </div>
            <p style="font-size: 13px; color: #777;">Please log in to review your session breakdown, download your payment proof receipt, and click <strong>Approve</strong>.</p>
        </div>
        <div style="background: #f5f5f5; padding: 12px; text-align: center; font-size: 12px; color: #888;">
            © {timezone.now().year} The Smart Test Prep. All rights reserved.
        </div>
    </div>
    """
    send_email_safe(subject=f"[TSTP] {subject}", body_text=description, body_html=html_content, recipient_email=faculty.email)


def notify_admin_payout_approved(payout):
    """
    Called when Faculty approves a payout.
    Notifies Admins via in-app and email.
    """
    faculty = payout.faculty
    faculty_name = faculty.name or faculty.email
    subject = f"Payout Approved: {faculty_name} ({payout.month})"
    remarks_text = f"Remarks: \"{payout.faculty_remarks}\"" if payout.faculty_remarks else "No remarks provided."
    description = f"Faculty {faculty_name} has reviewed and approved payout for {payout.month} (₹{payout.amount}). {remarks_text}"

    admins = get_admin_users()
    for admin in admins:
        try:
            UserNotification.objects.create(
                user=admin,
                status=UserNotification.UNREAD,
                subject=subject,
                description=description,
                category='SESSION',
                reference_id=payout.id
            )
        except Exception as e:
            logger.error(f"[PayoutNotification] Failed to create admin notification for user {admin.id}: {e}")

        if admin.email:
            send_email_safe(
                subject=f"[TSTP Admin] {subject}",
                body_text=description,
                body_html=f"<p>{description}</p><p>Status: <strong>APPROVED (Frozen)</strong></p>",
                recipient_email=admin.email
            )


def notify_admin_unpaid_payouts_alert(unpaid_payouts_count, total_pending_amount, month_str):
    """
    Daily alert from the 6th of the month sent to Admins if previous-month payouts are still READY/unpaid.
    """
    subject = f"Alert: {unpaid_payouts_count} Unpaid Faculty Payouts for {month_str}"
    description = (
        f"Reminder: There are {unpaid_payouts_count} faculty payouts totaling ₹{total_pending_amount} "
        f"for {month_str} that are READY but have not been marked as paid yet. "
        f"Please review and process faculty payments."
    )

    admins = get_admin_users()
    for admin in admins:
        try:
            UserNotification.objects.create(
                user=admin,
                status=UserNotification.UNREAD,
                subject=subject,
                description=description,
                category='SESSION',
                reference_id=0
            )
        except Exception as e:
            logger.error(f"[PayoutNotification] Failed to notify admin {admin.id} of unpaid payouts: {e}")

        if admin.email:
            send_email_safe(
                subject=f"[TSTP Admin Alert] {subject}",
                body_text=description,
                body_html=f"<div style='font-family: Arial, sans-serif;'><h3>Faculty Payouts Action Required</h3><p>{description}</p></div>",
                recipient_email=admin.email
            )

