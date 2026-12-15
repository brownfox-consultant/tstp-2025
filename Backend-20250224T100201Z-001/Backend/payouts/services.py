import calendar
import re
from datetime import datetime, date, time
from decimal import Decimal, ROUND_HALF_UP

from django.conf import settings
from django.db import transaction, models
from django.utils import timezone
from django.core.exceptions import ValidationError

from tutoring.models import Session, SessionRefundRequest, SessionMinutesAdjustment
from user_manager.models import User
from .models import (
    FacultyPayoutRate,
    FacultyPayout,
    FacultyPayoutLine,
    FacultyPayoutAdjustment,
    FacultyPayoutTransaction,
)


# ==============================================================================
# CLIENT FORMULA NOTE:
# 1. Price / 60 minutes * number of payouts (minutes)
# 2. Per hour work / 60 * total hours work
# Both mean: the rate is always per hour (60 minutes), and the payout is calculated per minute.
# - Per-minute rate = hourly rate / 60
# - Payout = per-minute rate * payable minutes
# - Payable minutes = total completed minutes - approved refund deduction minutes
# Note: "number of payouts" in the client's formula is read as "number of minutes".
# ==============================================================================


def get_course_subject_display_name(cs):
    if not cs:
        return ''
    parts = []
    if getattr(cs, 'course', None) and getattr(cs.course, 'name', None):
        parts.append(cs.course.name)
    if getattr(cs, 'subject', None) and getattr(cs.subject, 'name', None):
        parts.append(cs.subject.name)
    return " - ".join(parts) if parts else str(cs)


def get_month_date_range(month_str):
    """
    Returns (start_dt, end_dt) aware datetimes for a 'YYYY-MM' string.
    """
    year, month = map(int, month_str.split('-'))
    _, last_day = calendar.monthrange(year, month)
    tz = timezone.get_current_timezone()
    start_dt = timezone.make_aware(datetime.combine(date(year, month, 1), time.min), tz)
    end_dt = timezone.make_aware(datetime.combine(date(year, month, last_day), time.max), tz)
    return start_dt, end_dt


def get_previous_month_str(month_str):
    """
    Given 'YYYY-MM', returns the previous month 'YYYY-MM'.
    """
    year, month = map(int, month_str.split('-'))
    if month == 1:
        return f"{year - 1}-12"
    else:
        return f"{year}-{month - 1:02d}"


def get_next_month_str(month_str):
    """
    Given 'YYYY-MM', returns the next month 'YYYY-MM'.
    """
    year, month = map(int, month_str.split('-'))
    if month == 12:
        return f"{year + 1}-01"
    else:
        return f"{year}-{month + 1:02d}"


def recalculate_faculty_running_balances(faculty):
    """
    Recalculates running balance across all transactions for a faculty chronologically.
    CREDIT entries increase balance (+), DEBIT entries decrease balance (-).
    """
    transactions = FacultyPayoutTransaction.objects.filter(faculty=faculty).order_by('payment_date', 'created_at', 'id')
    balance = Decimal('0.00')
    for txn in transactions:
        if txn.entry_type == FacultyPayoutTransaction.ENTRY_CREDIT:
            balance += txn.amount
        else:
            balance -= txn.amount
        if txn.running_balance != balance:
            txn.running_balance = balance
            txn.save(update_fields=['running_balance'])
    return balance


def sync_payout_earning_transaction(payout):
    """
    Ensures there is an EARNING credit entry in the ledger for this payout's accrued amount.
    Keeps ledger credits synchronized with completed sessions.
    """
    if payout.amount <= Decimal('0.00'):
        FacultyPayoutTransaction.objects.filter(
            payout=payout,
            transaction_type=FacultyPayoutTransaction.TRANSACTION_EARNING
        ).delete()
        return None

    _, end_dt = get_month_date_range(payout.month)
    earning_date = end_dt.date()

    txn = FacultyPayoutTransaction.objects.filter(
        payout=payout,
        transaction_type=FacultyPayoutTransaction.TRANSACTION_EARNING
    ).first()

    if not txn:
        txn = FacultyPayoutTransaction.objects.create(
            faculty=payout.faculty,
            payout=payout,
            transaction_type=FacultyPayoutTransaction.TRANSACTION_EARNING,
            entry_type=FacultyPayoutTransaction.ENTRY_CREDIT,
            amount=payout.amount,
            payment_date=earning_date,
            payment_reference=f"EARN-{payout.month}",
            payment_mode='OTHER',
            notes=f"Completed teaching session earnings for {payout.month} ({payout.payable_minutes} payable mins)",
        )
    else:
        if txn.amount != payout.amount or txn.payment_date != earning_date:
            txn.amount = payout.amount
            txn.payment_date = earning_date
            txn.notes = f"Completed teaching session earnings for {payout.month} ({payout.payable_minutes} payable mins)"
            txn.save(update_fields=['amount', 'payment_date', 'notes'])

    return txn


def calculate_and_sync_payout(payout):
    """
    Core calculation engine:
    1. If payout is APPROVED, it is frozen and cannot be changed.
    2. Recalculates total completed session minutes.
    3. Recalculates approved refund deductions and carry-over deductions.
    4. Computes payable minutes and payable amount using per-minute rate.
    5. Syncs line items in FacultyPayoutLine.
    """
    if payout.status == FacultyPayout.APPROVED:
        # Payout is locked/frozen after faculty approval
        return payout

    faculty = payout.faculty
    month_str = payout.month
    current_month_str = timezone.now().strftime('%Y-%m')

    # Determine status if not PAID
    if payout.status != FacultyPayout.PAID:
        if month_str >= current_month_str:
            payout.status = FacultyPayout.PREVIEW
        else:
            payout.status = FacultyPayout.READY

    # Determine hourly rate
    # If already PAID or snapshot was set, preserve snapshot if desired, but if not yet paid, fetch current rate
    if payout.status in [FacultyPayout.PREVIEW, FacultyPayout.READY]:
        rate_obj = FacultyPayoutRate.objects.filter(faculty=faculty).first()
        hourly_rate = rate_obj.hourly_rate if rate_obj else Decimal('0.00')
        payout.hourly_rate_snapshot = hourly_rate
        payout.per_minute_rate_snapshot = (hourly_rate / Decimal('60.0')).quantize(Decimal('0.0001'), rounding=ROUND_HALF_UP)
    else:
        # When PAID, keep the snapshot rates
        pass

    start_dt, end_dt = get_month_date_range(month_str)

    # 1. Fetch completed sessions in this month
    # Note: A group session is 1 row in tutoring_session, so filtering by faculty counts it once.
    completed_sessions = Session.objects.filter(
        faculty=faculty,
        status='COMPLETED',
        start_at__range=(start_dt, end_dt)
    ).order_by('start_at')

    session_lines_data = []
    total_completed_minutes = 0

    for session in completed_sessions:
        duration_min = session.effective_completed_minutes
        total_completed_minutes += duration_min
        if getattr(session, 'zoom_reconciled', False) and getattr(session, 'actual_duration_minutes', None) is not None:
            adjusted_note = f" [Zoom Actual: {session.actual_duration_minutes}m]"
        elif session.is_duration_adjusted:
            adjusted_note = " [Adjusted]"
        else:
            adjusted_note = ""
        session_lines_data.append({
            'line_type': FacultyPayoutLine.SESSION,
            'session': session,
            'session_date': session.start_at.date(),
            'course_subject_name': get_course_subject_display_name(session.course_subject),
            'session_type': session.session_type,
            'minutes': duration_min,
            'student_name': '',
            'refund_reason': '',
            'is_carryover': False,
            'notes': f"Completed {session.session_type} session ({duration_min}m){adjusted_note}"
        })

    # 2. Fetch approved refund deductions for this month's sessions
    month_approved_refunds = SessionRefundRequest.objects.filter(
        faculty=faculty,
        status='APPROVED',
        session__start_at__range=(start_dt, end_dt)
    ).select_related('session', 'student', 'session__course_subject').order_by('decided_at')

    refund_lines_data = []
    deduction_minutes = 0

    for ref in month_approved_refunds:
        ded_min = ref.refund_credits  # 1 credit = 1 minute wasted
        deduction_minutes += ded_min
        refund_lines_data.append({
            'line_type': FacultyPayoutLine.REFUND_DEDUCTION,
            'session': ref.session,
            'refund_request': ref,
            'session_date': ref.session.start_at.date() if ref.session and ref.session.start_at else None,
            'course_subject_name': get_course_subject_display_name(ref.session.course_subject) if (ref.session and ref.session.course_subject) else '',
            'session_type': ref.session.session_type if ref.session else '',
            'minutes': ded_min,
            'student_name': ref.student.name or ref.student.email,
            'refund_reason': ref.reason,
            'is_carryover': False,
            'notes': f"Approved student refund deduction ({ded_min}m)"
        })

    # 3. Carry-over deductions:
    # A) Any approved refund for sessions dated BEFORE this month that was NOT deducted in any previous payout lines
    prior_deducted_refund_ids = set(
        FacultyPayoutLine.objects.filter(
            payout__faculty=faculty,
            line_type__in=[FacultyPayoutLine.REFUND_DEDUCTION, FacultyPayoutLine.CARRYOVER_DEDUCTION]
        ).exclude(payout=payout).values_list('refund_request_id', flat=True)
    )

    prior_unaccounted_refunds = SessionRefundRequest.objects.filter(
        faculty=faculty,
        status='APPROVED',
        session__start_at__lt=start_dt
    ).exclude(id__in=prior_deducted_refund_ids).select_related('session', 'student', 'session__course_subject').order_by('decided_at')

    for ref in prior_unaccounted_refunds:
        ded_min = ref.refund_credits
        deduction_minutes += ded_min
        refund_lines_data.append({
            'line_type': FacultyPayoutLine.CARRYOVER_DEDUCTION,
            'session': ref.session,
            'refund_request': ref,
            'session_date': ref.session.start_at.date() if ref.session and ref.session.start_at else None,
            'course_subject_name': get_course_subject_display_name(ref.session.course_subject) if (ref.session and ref.session.course_subject) else '',
            'session_type': ref.session.session_type if ref.session else '',
            'minutes': ded_min,
            'student_name': ref.student.name or ref.student.email,
            'refund_reason': ref.reason,
            'is_carryover': True,
            'notes': f"Carry-over deduction from earlier session ({ref.session.start_at.date() if ref.session else 'N/A'})"
        })

    # B) Negative balance carryover from immediate previous month if deductions exceeded minutes
    prev_month_str = get_previous_month_str(month_str)
    prev_payout = FacultyPayout.objects.filter(faculty=faculty, month=prev_month_str).first()
    if prev_payout and prev_payout.deduction_minutes > prev_payout.total_minutes:
        excess_prev_deductions = prev_payout.deduction_minutes - prev_payout.total_minutes
        if excess_prev_deductions > 0:
            deduction_minutes += excess_prev_deductions
            refund_lines_data.append({
                'line_type': FacultyPayoutLine.CARRYOVER_DEDUCTION,
                'session': None,
                'refund_request': None,
                'session_date': None,
                'course_subject_name': '',
                'session_type': '',
                'minutes': excess_prev_deductions,
                'student_name': 'System Carry-over',
                'refund_reason': f"Remaining negative balance from {prev_month_str}",
                'is_carryover': True,
                'notes': f"Negative balance carry-over from {prev_month_str} ({excess_prev_deductions}m)"
            })

    # 4. Final calculations
    payout.total_minutes = total_completed_minutes
    payout.deduction_minutes = deduction_minutes

    if total_completed_minutes >= deduction_minutes:
        payout.payable_minutes = total_completed_minutes - deduction_minutes
    else:
        payout.payable_minutes = 0

    # Payout amount: check if manual override is active, otherwise payable_minutes * per_minute_rate
    if payout.manual_amount_override is not None:
        payout.amount = payout.manual_amount_override
        payout.is_manually_adjusted = True
    else:
        payout.amount = (Decimal(payout.payable_minutes) * payout.per_minute_rate_snapshot).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)

    # 4b. Synchronize paid and remaining balances with the ledger
    if payout.status == FacultyPayout.APPROVED:
        payout.total_paid_amount = payout.amount
        payout.remaining_amount = Decimal('0.00')
    else:
        total_paid = payout.transactions.filter(
            entry_type=FacultyPayoutTransaction.ENTRY_DEBIT
        ).aggregate(total=models.Sum('amount'))['total'] or Decimal('0.00')

        payout.total_paid_amount = total_paid
        payout.remaining_amount = max(Decimal('0.00'), payout.amount - total_paid)

        if total_paid > Decimal('0.00') and payout.remaining_amount > Decimal('0.00'):
            payout.status = FacultyPayout.PARTIALLY_PAID
        elif total_paid >= payout.amount and payout.amount > Decimal('0.00'):
            payout.status = FacultyPayout.PAID

    payout.save()

    # Synchronize earning entry in ledger and update running balances
    sync_payout_earning_transaction(payout)
    recalculate_faculty_running_balances(faculty)

    # 5. Synchronize line items
    with transaction.atomic():
        payout.lines.all().delete()
        new_lines = []
        for s_data in session_lines_data:
            new_lines.append(FacultyPayoutLine(payout=payout, **s_data))
        for r_data in refund_lines_data:
            new_lines.append(FacultyPayoutLine(payout=payout, **r_data))
        FacultyPayoutLine.objects.bulk_create(new_lines)

    return payout


def get_or_create_monthly_payout(faculty, month_str, force_recalculate=False):
    """
    Retrieves or creates a monthly payout for the given faculty and month.
    """
    payout, created = FacultyPayout.objects.get_or_create(
        faculty=faculty,
        month=month_str,
        defaults={
            'status': FacultyPayout.PREVIEW,
            'total_minutes': 0,
            'deduction_minutes': 0,
            'payable_minutes': 0,
            'amount': Decimal('0.00'),
        }
    )

    if created or force_recalculate or payout.status in [FacultyPayout.PREVIEW, FacultyPayout.READY]:
        calculate_and_sync_payout(payout)

    return payout


def get_not_counted_sessions(faculty, month_str):
    """
    Returns past sessions within the given month that were NOT marked COMPLETED
    (e.g., SCHEDULED, MISSED, CANCELLED, etc.), so the admin/faculty knows
    which sessions were excluded and can take corrective action if needed.
    """
    start_dt, end_dt = get_month_date_range(month_str)
    now = timezone.now()

    # Sessions in month whose start_at is in the past and status is not COMPLETED
    uncounted_sessions = Session.objects.filter(
        faculty=faculty,
        start_at__range=(start_dt, end_dt),
        start_at__lte=now
    ).exclude(status='COMPLETED').order_by('start_at')

    tz = timezone.get_current_timezone()
    results = []
    for s in uncounted_sessions:
        duration_min = int((s.end_at - s.start_at).total_seconds() / 60)
        local_start = timezone.localtime(s.start_at, tz)
        local_end = timezone.localtime(s.end_at, tz)
        results.append({
            'session_id': s.id,
            'session_title': (getattr(s, 'title', '') or '').strip(),
            'session_date': local_start.strftime('%d %b %Y'),
            'start_time': local_start.strftime('%I:%M %p'),
            'end_time': local_end.strftime('%I:%M %p'),
            'duration_minutes': duration_min,
            'course_subject_name': get_course_subject_display_name(s.course_subject) if s.course_subject else 'N/A',
            'session_type': s.session_type,
            'status': s.status,
            'warning_reason': f"Session status is {s.status} (only COMPLETED sessions are paid)"
        })
    return results


def record_midway_payout(payout, admin_user, amount, payment_date=None, payment_reference='', payment_mode='BANK_TRANSFER', payment_note='', proof_file=None):
    """
    Records a midway / partial payout disbursement to faculty before full payout cycle completes.
    Validates amount <= remaining_amount.
    Updates payout total_paid_amount and remaining_amount.
    Logs a DEBIT transaction and recalculates running balance.
    """
    if payout.status == FacultyPayout.APPROVED:
        raise ValidationError("Cannot disburse payments on an approved and frozen payout.")

    if amount is None or str(amount).strip() == '':
        raise ValidationError("Payment amount is required.")

    clean_amount_str = re.sub(r'[^\d.]', '', str(amount).strip())
    if not clean_amount_str:
        raise ValidationError("Invalid payment amount format.")

    try:
        amount_dec = Decimal(clean_amount_str).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
    except Exception:
        raise ValidationError("Invalid payment amount format.")

    if amount_dec <= Decimal('0.00'):
        raise ValidationError("Midway payment amount must be greater than zero.")

    with transaction.atomic():
        payout = FacultyPayout.objects.select_for_update().get(id=payout.id)
        calculate_and_sync_payout(payout)

        # Enforce that incomplete or ongoing sessions cannot be included in midway payouts
        if payout.total_minutes <= 0 or payout.amount <= Decimal('0.00'):
            raise ValidationError("Cannot disburse midway payout: there are no completed session earnings for this payout period.")

        # Refresh current remaining balance from transactions
        total_paid = payout.transactions.filter(
            entry_type=FacultyPayoutTransaction.ENTRY_DEBIT
        ).aggregate(total=models.Sum('amount'))['total'] or Decimal('0.00')

        payout.total_paid_amount = total_paid
        payout.remaining_amount = max(Decimal('0.00'), payout.amount - total_paid)

        if payout.remaining_amount <= Decimal('0.00'):
            raise ValidationError("Cannot disburse midway payout: eligible pending balance is ₹0.00.")

        if amount_dec > payout.remaining_amount:
            raise ValidationError(
                f"Midway payment of ₹{amount_dec} exceeds eligible remaining pending amount of ₹{payout.remaining_amount}."
            )

        if proof_file:
            max_size = 10 * 1024 * 1024  # 10MB
            if proof_file.size > max_size:
                raise ValidationError("Proof file size exceeds maximum limit of 10MB.")
            name = proof_file.name.lower()
            valid_extensions = ('.png', '.jpg', '.jpeg', '.webp', '.pdf')
            if not name.endswith(valid_extensions):
                raise ValidationError("Invalid proof file type. Only PNG, JPG, JPEG, WEBP and PDF files are allowed.")

        txn_date = payment_date or timezone.now().date()
        txn = FacultyPayoutTransaction.objects.create(
            faculty=payout.faculty,
            payout=payout,
            transaction_type=FacultyPayoutTransaction.TRANSACTION_MIDWAY,
            entry_type=FacultyPayoutTransaction.ENTRY_DEBIT,
            amount=amount_dec,
            payment_date=txn_date,
            payment_reference=payment_reference or '',
            payment_mode=payment_mode or 'BANK_TRANSFER',
            notes=payment_note or '',
            proof_file=proof_file,
            created_by=admin_user,
        )

        payout.total_paid_amount += amount_dec
        payout.remaining_amount = max(Decimal('0.00'), payout.amount - payout.total_paid_amount)
        if payout.remaining_amount == Decimal('0.00') and payout.amount > Decimal('0.00'):
            payout.status = FacultyPayout.PAID
            payout.paid_date = txn_date
            payout.payment_reference = payment_reference or ''
            payout.payment_note = payment_note or ''
            payout.paid_by = admin_user
            if proof_file and not payout.proof_file:
                payout.proof_file = proof_file
        else:
            payout.status = FacultyPayout.PARTIALLY_PAID

        payout.save()
        sync_payout_earning_transaction(payout)
        recalculate_faculty_running_balances(payout.faculty)

    # Notify faculty
    try:
        from .notifications import notify_faculty_payout_paid
        notify_faculty_payout_paid(payout)
    except Exception as e:
        print(f"[PayoutService] Error notifying faculty of midway payment: {e}")

    return txn, payout


def mark_payout_as_paid(payout, admin_user, paid_date=None, payment_reference='', payment_mode='BANK_TRANSFER', payment_note='', proof_file=None, expected_amount=None, amount=None):
    """
    Admin marks payout as PAID (Final or partial settlement of remaining pending amount).
    Enforces:
    - Month ended (from 1st of next month)
    - Stale amount verification
    - File upload validation (image or PDF, max 10MB)
    - Logs FINAL_PAYOUT (or MIDWAY if partial) transaction in the ledger
    """
    current_month_str = timezone.now().strftime('%Y-%m')
    if payout.month >= current_month_str:
        raise ValidationError("Cannot settle full payout for current or upcoming month. Full payouts can only be paid from the 1st of the next month. (For advance disbursements, please use Midway Payout).")

    if payout.status == FacultyPayout.APPROVED:
        raise ValidationError("This payout is already approved by the faculty and frozen.")

    with transaction.atomic():
        payout = FacultyPayout.objects.select_for_update().get(id=payout.id)
        calculate_and_sync_payout(payout)

        # Enforce that incomplete or ongoing sessions cannot be marked as paid
        if payout.total_minutes <= 0 or payout.amount <= Decimal('0.00'):
            raise ValidationError("Cannot mark payout as paid: there are no completed sessions for this payout period.")

        max_pending = payout.remaining_amount
        if max_pending <= Decimal('0.00'):
            raise ValidationError("This payout has already been paid in full or has no eligible pending balance.")

        if amount is not None and str(amount).strip() != '':
            clean_amount_str = re.sub(r'[^\d.]', '', str(amount).strip())
            if not clean_amount_str:
                raise ValidationError("Invalid payment amount format.")
            try:
                pay_amount = Decimal(clean_amount_str).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
            except Exception:
                raise ValidationError("Invalid payment amount format.")
            if pay_amount <= Decimal('0.00'):
                raise ValidationError("Payment amount must be greater than zero.")
            if pay_amount > max_pending:
                raise ValidationError(f"Payment amount of ₹{pay_amount} cannot exceed pending balance of ₹{max_pending}.")
            settle_amount = pay_amount
        else:
            settle_amount = max_pending

        if expected_amount is not None and str(expected_amount).strip() != '':
            try:
                clean_exp_str = re.sub(r'[^\d.]', '', str(expected_amount).strip())
                if clean_exp_str:
                    exp_amt = Decimal(clean_exp_str).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
                    if exp_amt != max_pending and exp_amt != payout.amount:
                        raise ValidationError({
                            'code': 'STALE_AMOUNT',
                            'detail': f"The pending payout amount has changed to ₹{max_pending}. Please refresh the page and review before proceeding.",
                            'current_amount': str(max_pending)
                        })
            except ValidationError:
                raise
            except (ValueError, TypeError):
                pass

        if proof_file:
            max_size = 10 * 1024 * 1024  # 10MB
            if proof_file.size > max_size:
                raise ValidationError("Proof file size exceeds maximum limit of 10MB.")
            name = proof_file.name.lower()
            valid_extensions = ('.png', '.jpg', '.jpeg', '.webp', '.pdf')
            if not name.endswith(valid_extensions):
                raise ValidationError("Invalid proof file type. Only PNG, JPG, JPEG, WEBP and PDF files are allowed.")
            payout.proof_file = proof_file

        txn_date = paid_date or timezone.now().date()
        is_partial = (settle_amount < max_pending)
        txn_type = FacultyPayoutTransaction.TRANSACTION_MIDWAY if is_partial else FacultyPayoutTransaction.TRANSACTION_FINAL

        FacultyPayoutTransaction.objects.create(
            faculty=payout.faculty,
            payout=payout,
            transaction_type=txn_type,
            entry_type=FacultyPayoutTransaction.ENTRY_DEBIT,
            amount=settle_amount,
            payment_date=txn_date,
            payment_reference=payment_reference or '',
            payment_mode=payment_mode or 'BANK_TRANSFER',
            notes=payment_note or '',
            proof_file=proof_file,
            created_by=admin_user,
        )

        payout.total_paid_amount = (payout.total_paid_amount or Decimal('0.00')) + settle_amount
        payout.remaining_amount = max(Decimal('0.00'), payout.amount - payout.total_paid_amount)
        if payout.remaining_amount == Decimal('0.00'):
            payout.status = FacultyPayout.PAID
        else:
            payout.status = FacultyPayout.PARTIALLY_PAID

        payout.paid_date = txn_date
        payout.payment_reference = payment_reference or ''
        payout.payment_note = payment_note or ''
        payout.paid_by = admin_user
        payout.save()

        sync_payout_earning_transaction(payout)
        recalculate_faculty_running_balances(payout.faculty)

    # Send notification to Faculty
    try:
        from .notifications import notify_faculty_payout_paid
        notify_faculty_payout_paid(payout)
    except Exception as e:
        print(f"[PayoutService] Error notifying faculty of payout #{payout.id}: {e}")

    return payout


def undo_payout_payment(payout, admin_user):
    """
    Optional undo payment: Allowed ONLY if status is PAID and NOT YET APPROVED by faculty.
    Reverts final settlement transaction and restores pending balance.
    """
    if payout.status == FacultyPayout.APPROVED:
        raise ValidationError("Cannot undo payment: Payout has already been approved and frozen by faculty.")

    if payout.status != FacultyPayout.PAID:
        raise ValidationError(f"Cannot undo payment for payout with status '{payout.status}'.")

    with transaction.atomic():
        payout = FacultyPayout.objects.select_for_update().get(id=payout.id)
        # Delete the final settlement transaction
        FacultyPayoutTransaction.objects.filter(
            payout=payout,
            transaction_type=FacultyPayoutTransaction.TRANSACTION_FINAL
        ).delete()

        # Recalculate remaining from remaining midway payments (if any)
        total_paid = payout.transactions.filter(
            entry_type=FacultyPayoutTransaction.ENTRY_DEBIT
        ).aggregate(total=models.Sum('amount'))['total'] or Decimal('0.00')

        payout.total_paid_amount = total_paid
        payout.remaining_amount = max(Decimal('0.00'), payout.amount - total_paid)

        if total_paid > Decimal('0.00'):
            payout.status = FacultyPayout.PARTIALLY_PAID
        else:
            payout.status = FacultyPayout.READY
            payout.paid_date = None
            payout.payment_reference = ''
            payout.payment_note = ''
            payout.paid_by = None
            if payout.proof_file:
                try:
                    payout.proof_file.delete(save=False)
                except Exception:
                    pass
                payout.proof_file = None

        payout.save()
        recalculate_faculty_running_balances(payout.faculty)

    return payout


def approve_payout_by_faculty(payout, faculty_user, remarks=''):
    """
    Faculty approves the payout with optional remarks.
    Status transitions from PAID -> APPROVED.
    After this, payout is frozen permanently.
    """
    if payout.faculty_id != faculty_user.id:
        raise ValidationError("You can only approve your own payouts.")

    if payout.status != FacultyPayout.PAID:
        raise ValidationError("Only paid payouts can be approved.")

    payout.status = FacultyPayout.APPROVED
    payout.faculty_remarks = remarks or ''
    payout.faculty_approved_at = timezone.now()
    payout.save()

    # Send notification to Admins
    try:
        from .notifications import notify_admin_payout_approved
        notify_admin_payout_approved(payout)
    except Exception as e:
        print(f"[PayoutService] Error notifying admin of payout #{payout.id} approval: {e}")

    return payout


def sync_all_payouts_for_month(month_str=None):
    """
    Called by Celery nightly job to calculate/sync payouts for all active faculties
    for the previous month (or specified month).
    """
    if not month_str:
        now = timezone.now()
        # Default to previous month
        current_month = now.strftime('%Y-%m')
        month_str = get_previous_month_str(current_month)

    # Find all faculties: users whose role name is Faculty/Tutor or who have sessions
    faculties = User.objects.filter(
        models.Q(role__name__iexact='faculty') |
        models.Q(role__name__iexact='tutor') |
        models.Q(sessions__isnull=False)
    ).distinct()

    synced_count = 0
    for faculty in faculties:
        get_or_create_monthly_payout(faculty, month_str, force_recalculate=True)
        synced_count += 1

    return synced_count


def sync_payout_for_session(session):
    """
    Syncs the faculty payout corresponding to the given session's faculty and month.
    If payout exists and is not APPROVED, recalculates it.
    If payout does not exist yet, creates it and calculates it.
    """
    if not session.faculty or not session.start_at:
        return None
    month_str = session.start_at.strftime('%Y-%m')
    payout = FacultyPayout.objects.filter(faculty=session.faculty, month=month_str).first()
    if not payout:
        payout = get_or_create_monthly_payout(session.faculty, month_str, force_recalculate=True)
    elif payout.status != FacultyPayout.APPROVED:
        # Clear manual amount override when session minutes change so amount reflects actual minutes
        payout.manual_amount_override = None
        calculate_and_sync_payout(payout)
    return payout


def adjust_session_completed_minutes(session, new_minutes, reason, admin_user, adjust_student_credits=True):
    """
    Adjusts completed minutes for a Session.
    Logs SessionMinutesAdjustment, syncs payout, and logs FacultyPayoutAdjustment if payout exists.
    Also synchronizes student credits to keep credit balance in parity with duration adjustments.
    """
    if session.status != Session.COMPLETED:
        raise ValidationError("Minutes can only be adjusted for completed sessions.")
    if new_minutes is None or int(new_minutes) < 0:
        raise ValidationError("Completed minutes cannot be negative.")
    if not reason or not reason.strip():
        raise ValidationError("Adjustment reason is mandatory.")

    new_minutes_val = int(new_minutes)
    previous_minutes = session.effective_completed_minutes
    scheduled_minutes = session.scheduled_minutes
    delta_m = new_minutes_val - previous_minutes

    session.completed_minutes = new_minutes_val
    session.save(update_fields=['completed_minutes', 'updated_at'])

    # Create SessionMinutesAdjustment
    SessionMinutesAdjustment.objects.create(
        session=session,
        previous_minutes=previous_minutes,
        updated_minutes=new_minutes_val,
        reason=reason.strip(),
        adjustment_source=SessionMinutesAdjustment.SOURCE_MANUAL,
        scheduled_minutes=scheduled_minutes,
        actual_minutes=new_minutes_val,
        delta_minutes=delta_m,
        adjusted_by=admin_user
    )

    # Sync student credits if applicable
    if adjust_student_credits and delta_m != 0:
        from tutoring.models import CreditLedger, SessionParticipant
        booked_participants = session.participants.filter(status=SessionParticipant.BOOKED).select_related('student')
        sign_str = f"+{delta_m}" if delta_m > 0 else f"{delta_m}"
        for part in booked_participants:
            student_user = part.student
            if session.session_type == 'ONE_TO_ONE':
                credits_delta = abs(delta_m)
            else:
                if scheduled_minutes > 0 and part.credits_charged > 0:
                    credits_delta = int(round((float(abs(delta_m)) / float(scheduled_minutes)) * float(part.credits_charged)))
                else:
                    credits_delta = abs(delta_m)

            if credits_delta > 0:
                from tutoring.services import format_session_credit_description
                minutes_detail = f"{new_minutes_val} min (Previous: {previous_minutes} min)"
                if delta_m > 0:
                    CreditLedger.objects.create(
                        student=student_user,
                        amount=-credits_delta,
                        entry_type=CreditLedger.SESSION_CHARGE,
                        reason=format_session_credit_description(
                            session,
                            action=f"Manual Duration Adjustment ({sign_str}m)",
                            minutes_detail=minutes_detail,
                        ),
                        session=session,
                        created_by=admin_user
                    )
                else:
                    CreditLedger.objects.create(
                        student=student_user,
                        amount=credits_delta,
                        entry_type=CreditLedger.REFUND,
                        reason=format_session_credit_description(
                            session,
                            action=f"Manual Duration Refund ({sign_str}m)",
                            minutes_detail=minutes_detail,
                        ),
                        session=session,
                        created_by=admin_user
                    )

    # Sync payout if session is COMPLETED and belongs to a month
    payout = None
    if session.status == 'COMPLETED' and session.faculty and session.start_at:
        month_str = session.start_at.strftime('%Y-%m')
        payout = FacultyPayout.objects.filter(faculty=session.faculty, month=month_str).first()
        if not payout:
            payout = get_or_create_monthly_payout(session.faculty, month_str)

        if payout and payout.status != FacultyPayout.APPROVED:
            prev_payout_amount = payout.amount
            payout.manual_amount_override = None
            payout.is_manually_adjusted = True
            calculate_and_sync_payout(payout)
            sync_payout_earning_transaction(payout)
            recalculate_faculty_running_balances(session.faculty)

            # Create FacultyPayoutAdjustment audit log
            FacultyPayoutAdjustment.objects.create(
                payout=payout,
                session=session,
                adjustment_type=FacultyPayoutAdjustment.ADJUSTMENT_SESSION_MINUTES,
                previous_minutes=previous_minutes,
                updated_minutes=new_minutes_val,
                previous_amount=prev_payout_amount,
                updated_amount=payout.amount,
                reason=reason.strip(),
                adjusted_by=admin_user
            )

    return session, payout


def adjust_faculty_payout(payout, adjustment_type, reason, admin_user, new_amount=None, new_minutes=None, session=None):
    """
    Adjusts a FacultyPayout:
    - AMOUNT: Direct override of payout amount
    - TOTAL_MINUTES: Direct override of total completed minutes
    - SESSION_MINUTES: Adjustment of a specific session's minutes
    """
    if payout.status == FacultyPayout.APPROVED:
        raise ValidationError("Cannot adjust a payout that has already been approved by faculty.")
    if not reason or not reason.strip():
        raise ValidationError("Adjustment reason is mandatory.")

    reason = reason.strip()

    if adjustment_type == FacultyPayoutAdjustment.ADJUSTMENT_AMOUNT:
        clean_new_amount = re.sub(r'[^\d.]', '', str(new_amount).strip()) if new_amount is not None else ''
        if not clean_new_amount or Decimal(clean_new_amount) < Decimal('0.00'):
            raise ValidationError("Valid non-negative payout amount is required.")
        new_amount_dec = Decimal(clean_new_amount).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
        prev_amount = payout.amount

        payout.manual_amount_override = new_amount_dec
        payout.amount = new_amount_dec
        payout.is_manually_adjusted = True
        payout.remaining_amount = max(Decimal('0.00'), payout.amount - payout.total_paid_amount)
        if payout.total_paid_amount > Decimal('0.00') and payout.remaining_amount > Decimal('0.00'):
            payout.status = FacultyPayout.PARTIALLY_PAID
        elif payout.total_paid_amount >= payout.amount and payout.amount > Decimal('0.00'):
            payout.status = FacultyPayout.PAID
        payout.save(update_fields=['manual_amount_override', 'amount', 'is_manually_adjusted', 'remaining_amount', 'status', 'updated_at'])

        sync_payout_earning_transaction(payout)
        recalculate_faculty_running_balances(payout.faculty)

        adj = FacultyPayoutAdjustment.objects.create(
            payout=payout,
            session=None,
            adjustment_type=FacultyPayoutAdjustment.ADJUSTMENT_AMOUNT,
            previous_amount=prev_amount,
            updated_amount=new_amount_dec,
            reason=reason,
            adjusted_by=admin_user
        )
        return payout, adj

    elif adjustment_type == FacultyPayoutAdjustment.ADJUSTMENT_SESSION_MINUTES:
        if not session:
            raise ValidationError("Session is required for session minutes adjustment.")
        if new_minutes is None or int(new_minutes) < 0:
            raise ValidationError("Valid non-negative completed minutes required.")
        
        _, payout = adjust_session_completed_minutes(session, int(new_minutes), reason, admin_user)
        return payout, None

    elif adjustment_type == FacultyPayoutAdjustment.ADJUSTMENT_TOTAL_MINUTES:
        if new_minutes is None or int(new_minutes) < 0:
            raise ValidationError("Valid non-negative minutes required.")
        new_minutes_val = int(new_minutes)
        prev_minutes = payout.total_minutes
        prev_amount = payout.amount

        payout.total_minutes = new_minutes_val
        if new_minutes_val >= payout.deduction_minutes:
            payout.payable_minutes = new_minutes_val - payout.deduction_minutes
        else:
            payout.payable_minutes = 0
        payout.manual_amount_override = None
        payout.amount = (Decimal(payout.payable_minutes) * payout.per_minute_rate_snapshot).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
        payout.is_manually_adjusted = True
        payout.remaining_amount = max(Decimal('0.00'), payout.amount - payout.total_paid_amount)
        if payout.total_paid_amount > Decimal('0.00') and payout.remaining_amount > Decimal('0.00'):
            payout.status = FacultyPayout.PARTIALLY_PAID
        elif payout.total_paid_amount >= payout.amount and payout.amount > Decimal('0.00'):
            payout.status = FacultyPayout.PAID
        payout.save(update_fields=['total_minutes', 'payable_minutes', 'manual_amount_override', 'amount', 'is_manually_adjusted', 'remaining_amount', 'status', 'updated_at'])

        sync_payout_earning_transaction(payout)
        recalculate_faculty_running_balances(payout.faculty)

        adj = FacultyPayoutAdjustment.objects.create(
            payout=payout,
            session=None,
            adjustment_type=FacultyPayoutAdjustment.ADJUSTMENT_TOTAL_MINUTES,
            previous_minutes=prev_minutes,
            updated_minutes=new_minutes_val,
            previous_amount=prev_amount,
            updated_amount=payout.amount,
            reason=reason,
            adjusted_by=admin_user
        )
        return payout, adj
    else:
        raise ValidationError(f"Invalid adjustment type: {adjustment_type}")


def sync_payout_for_session(session):
    """
    Synchronizes monthly FacultyPayout and FacultyPayoutLine entries for a completed session.
    """
    if not session.faculty or not session.start_at:
        return None
    month_str = session.start_at.strftime('%Y-%m')
    payout = FacultyPayout.objects.filter(faculty=session.faculty, month=month_str).first()
    if not payout:
        payout = get_or_create_monthly_payout(session.faculty, month_str)

    if payout and payout.status != FacultyPayout.APPROVED:
        calculate_and_sync_payout(payout)
        sync_payout_earning_transaction(payout)
        recalculate_faculty_running_balances(session.faculty)
    return payout
