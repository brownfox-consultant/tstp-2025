import logging
from decimal import Decimal
from celery import shared_task
from django.utils import timezone
from django.db.models import Sum

from .models import FacultyPayout
from .services import sync_all_payouts_for_month, get_previous_month_str
from .notifications import notify_admin_unpaid_payouts_alert

logger = logging.getLogger(__name__)


@shared_task
def nightly_payouts_recalculation_task():
    """
    Nightly Celery job:
    Recalculates previous month's payouts for all faculties until they are PAID.
    Transitions preview payouts to READY once the 1st of the new month arrives.
    """
    now = timezone.now()
    current_month_str = now.strftime('%Y-%m')
    prev_month_str = get_previous_month_str(current_month_str)

    logger.info(f"[PayoutTasks] Starting nightly recalculation for {prev_month_str}...")
    try:
        count = sync_all_payouts_for_month(prev_month_str)
        logger.info(f"[PayoutTasks] Nightly recalculation complete. Processed {count} faculties for {prev_month_str}.")
        return f"Processed {count} faculties for {prev_month_str}"
    except Exception as e:
        logger.error(f"[PayoutTasks] Nightly recalculation failed: {e}", exc_info=True)
        raise


@shared_task
def daily_unpaid_payouts_alert_task():
    """
    Daily Celery job:
    From 5 days after the new month starts (the 6th), if any previous-month payouts
    are READY (unpaid), send admin an alert (in-app + email) daily until all are paid.
    """
    now = timezone.now()
    day_of_month = now.day

    # Only alert from the 6th of the month onwards
    if day_of_month < 6:
        logger.info(f"[PayoutTasks] Skipping unpaid payouts alert: today is day {day_of_month} (< 6).")
        return "Skipped (before 6th of month)"

    current_month_str = now.strftime('%Y-%m')
    prev_month_str = get_previous_month_str(current_month_str)

    unpaid_payouts = FacultyPayout.objects.filter(
        month=prev_month_str,
        status=FacultyPayout.READY
    )

    count = unpaid_payouts.count()
    if count == 0:
        logger.info(f"[PayoutTasks] No unpaid payouts for {prev_month_str}. All clear.")
        return f"No unpaid payouts for {prev_month_str}"

    total_amount = unpaid_payouts.aggregate(total=Sum('amount'))['total'] or Decimal('0.00')

    logger.info(f"[PayoutTasks] Found {count} unpaid payouts for {prev_month_str} totaling ₹{total_amount}. Sending alerts...")
    notify_admin_unpaid_payouts_alert(
        unpaid_payouts_count=count,
        total_pending_amount=total_amount,
        month_str=prev_month_str
    )

    return f"Alerted admins of {count} unpaid payouts totaling ₹{total_amount}"

