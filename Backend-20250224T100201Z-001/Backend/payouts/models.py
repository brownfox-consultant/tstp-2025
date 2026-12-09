from decimal import Decimal, ROUND_HALF_UP
from django.db import models
from django.conf import settings
from .storage import private_storage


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


class FacultyPayoutRate(models.Model):
    """
    Table 1: Hourly payout rate configured by Admin per faculty.
    INR currency only.
    """
    faculty = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='payout_rate'
    )
    hourly_rate = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        default=Decimal('0.00'),
        help_text="Hourly rate in INR for this faculty"
    )
    currency = models.CharField(
        max_length=10,
        default='INR',
        help_text="Currency code (INR only)"
    )
    effective_from = models.DateField(
        null=True,
        blank=True,
        help_text="Effective start date of this rate"
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='created_payout_rates'
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='updated_payout_rates'
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['faculty__name', 'faculty__email']
        verbose_name = 'Faculty Payout Rate'
        verbose_name_plural = 'Faculty Payout Rates'

    def __str__(self):
        return f"{self.faculty.name or self.faculty.email}: ₹{self.hourly_rate}/hr"


class FacultyPayout(models.Model):
    """
    Table 2: Monthly payout header record per faculty.
    Unique constraint: one payout per faculty per month ('YYYY-MM').
    """
    PREVIEW = 'PREVIEW'      # Current or upcoming month preview; payment disabled
    READY = 'READY'          # Month ended (from 1st of next month), ready for payment
    PARTIALLY_PAID = 'PARTIALLY_PAID'  # One or more midway payments disbursed, pending balance remaining
    PAID = 'PAID'            # Marked paid in full by Admin with proof, awaiting faculty approval
    APPROVED = 'APPROVED'    # Approved by Faculty; frozen, no further edits

    STATUS_CHOICES = [
        (PREVIEW, 'Upcoming'),
        (READY, 'Ready to Pay'),
        (PARTIALLY_PAID, 'Partially Paid'),
        (PAID, 'Paid'),
        (APPROVED, 'Approved'),
    ]

    faculty = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='payouts'
    )
    month = models.CharField(
        max_length=7,
        db_index=True,
        help_text="Format YYYY-MM (e.g. 2026-10)"
    )
    status = models.CharField(
        max_length=20,
        choices=STATUS_CHOICES,
        default=PREVIEW,
        db_index=True
    )
    total_minutes = models.PositiveIntegerField(
        default=0,
        help_text="Total completed session minutes in this month"
    )
    deduction_minutes = models.PositiveIntegerField(
        default=0,
        help_text="Total approved student refund deduction minutes (including carry-overs)"
    )
    payable_minutes = models.PositiveIntegerField(
        default=0,
        help_text="Total minutes minus deduction minutes (0 if deductions exceed total)"
    )
    hourly_rate_snapshot = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        default=Decimal('0.00'),
        help_text="Snapshot of hourly rate used for calculation"
    )
    per_minute_rate_snapshot = models.DecimalField(
        max_digits=10,
        decimal_places=4,
        default=Decimal('0.0000'),
        help_text="Snapshot of per-minute rate (hourly_rate / 60)"
    )
    amount = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        default=Decimal('0.00'),
        help_text="Final payable amount (payable_minutes * per_minute_rate)"
    )
    is_manually_adjusted = models.BooleanField(
        default=False,
        help_text="Indicates whether this payout was manually adjusted"
    )
    manual_amount_override = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        null=True,
        blank=True,
        help_text="Direct override of payable amount if manually set by admin"
    )
    total_paid_amount = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        default=Decimal('0.00'),
        help_text="Cumulative amount paid to faculty for this month (midway + final)"
    )
    remaining_amount = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        default=Decimal('0.00'),
        help_text="Remaining pending payout amount (amount - total_paid_amount)"
    )

    # Payment details (set when marked paid by admin)
    paid_date = models.DateField(
        null=True,
        blank=True,
        help_text="Date when payment was made"
    )
    payment_reference = models.CharField(
        max_length=100,
        blank=True,
        default='',
        help_text="Optional reference/UTR/Transaction number"
    )
    payment_note = models.TextField(
        blank=True,
        default='',
        help_text="Optional payment note from admin"
    )
    paid_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='paid_payouts',
        help_text="Admin user who marked this payout as paid"
    )

    # Proof file (image or PDF up to 10MB in private media storage)
    proof_file = models.FileField(
        storage=private_storage,
        upload_to='payouts/proofs/',
        null=True,
        blank=True,
        help_text="Payment receipt / screenshot (image or PDF, max 10MB, private storage)"
    )

    # Faculty acknowledgement
    faculty_remarks = models.TextField(
        blank=True,
        default='',
        help_text="Remarks written by faculty upon approval"
    )
    faculty_approved_at = models.DateTimeField(
        null=True,
        blank=True,
        help_text="Timestamp when faculty approved this payout"
    )

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = ('faculty', 'month')
        ordering = ['-month', 'faculty__name']
        verbose_name = 'Faculty Payout'
        verbose_name_plural = 'Faculty Payouts'

    def __str__(self):
        return f"{self.faculty.name or self.faculty.email} - {self.month} ({self.status}): ₹{self.amount}"

    def recalculate_balances(self):
        paid_sum = self.transactions.filter(entry_type='DEBIT').aggregate(total=models.Sum('amount'))['total'] or Decimal('0.00')
        self.total_paid_amount = paid_sum
        self.remaining_amount = max(Decimal('0.00'), self.amount - self.total_paid_amount)
        return self.remaining_amount


class FacultyPayoutLine(models.Model):
    """
    Table 3: Line items for a monthly payout:
    - SESSION: completed teaching sessions and duration
    - REFUND_DEDUCTION: approved refund deductions for this month
    - CARRYOVER_DEDUCTION: deductions carried over from earlier months
    """
    SESSION = 'SESSION'
    REFUND_DEDUCTION = 'REFUND_DEDUCTION'
    CARRYOVER_DEDUCTION = 'CARRYOVER_DEDUCTION'

    LINE_TYPE_CHOICES = [
        (SESSION, 'Session Line'),
        (REFUND_DEDUCTION, 'Refund Deduction'),
        (CARRYOVER_DEDUCTION, 'Carry-over Deduction'),
    ]

    payout = models.ForeignKey(
        FacultyPayout,
        on_delete=models.CASCADE,
        related_name='lines'
    )
    line_type = models.CharField(
        max_length=30,
        choices=LINE_TYPE_CHOICES,
        default=SESSION,
        db_index=True
    )

    # For session lines
    session = models.ForeignKey(
        'tutoring.Session',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='payout_lines'
    )
    session_date = models.DateField(
        null=True,
        blank=True
    )
    course_subject_name = models.CharField(
        max_length=255,
        blank=True,
        default=''
    )
    session_type = models.CharField(
        max_length=30,
        blank=True,
        default=''
    )

    # Minutes: positive for teaching session, positive deduction value for deductions
    minutes = models.IntegerField(
        default=0,
        help_text="Duration minutes for session, or deducted minutes for refund"
    )

    # For refund deduction lines
    refund_request = models.ForeignKey(
        'tutoring.SessionRefundRequest',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='payout_deduction_lines'
    )
    student_name = models.CharField(
        max_length=255,
        blank=True,
        default=''
    )
    refund_reason = models.TextField(
        blank=True,
        default=''
    )
    is_carryover = models.BooleanField(
        default=False,
        help_text="True if this deduction was carried over from a prior period"
    )
    notes = models.TextField(
        blank=True,
        default=''
    )

    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['line_type', 'session_date', 'id']
        verbose_name = 'Faculty Payout Line'
        verbose_name_plural = 'Faculty Payout Lines'

    @property
    def session_duration_minutes(self):
        return self.minutes

    @property
    def line_amount(self):
        if self.payout and self.payout.per_minute_rate_snapshot:
            return (Decimal(self.minutes) * self.payout.per_minute_rate_snapshot).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
        return Decimal('0.00')

    def __str__(self):
        return f"[{self.line_type}] Payout #{self.payout_id}: {self.minutes}m ({self.student_name or self.course_subject_name})"


class FacultyPayoutAdjustment(models.Model):
    """
    Audit log of adjustments made directly to a payout or its session components.
    """
    ADJUSTMENT_AMOUNT = 'AMOUNT'
    ADJUSTMENT_TOTAL_MINUTES = 'TOTAL_MINUTES'
    ADJUSTMENT_SESSION_MINUTES = 'SESSION_MINUTES'

    ADJUSTMENT_TYPE_CHOICES = [
        (ADJUSTMENT_AMOUNT, 'Payout Amount Override'),
        (ADJUSTMENT_TOTAL_MINUTES, 'Total Completed Minutes Adjustment'),
        (ADJUSTMENT_SESSION_MINUTES, 'Session Minutes Adjustment'),
    ]

    payout = models.ForeignKey(
        FacultyPayout,
        on_delete=models.CASCADE,
        related_name='adjustments'
    )
    session = models.ForeignKey(
        'tutoring.Session',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='payout_adjustments',
        help_text="Associated session if adjustment was made for a specific session"
    )
    adjustment_type = models.CharField(
        max_length=30,
        choices=ADJUSTMENT_TYPE_CHOICES,
        default=ADJUSTMENT_AMOUNT
    )
    previous_minutes = models.IntegerField(null=True, blank=True)
    updated_minutes = models.IntegerField(null=True, blank=True)
    previous_amount = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    updated_amount = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    reason = models.CharField(max_length=500, help_text="Mandatory reason for adjustment")
    adjusted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='payout_adjustments'
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']
        verbose_name = 'Faculty Payout Adjustment'
        verbose_name_plural = 'Faculty Payout Adjustments'

    def __str__(self):
        return f"Payout #{self.payout_id} ({self.adjustment_type}): by {self.adjusted_by} on {self.created_at}"


class FacultyPayoutTransaction(models.Model):
    """
    Table 4: Double-entry financial transaction ledger for faculty payouts.
    Records every credit (+ earnings, credit adjustments) and debit (- midway payouts, final payouts).
    Maintains transaction safety and accurate running balance.
    """
    TRANSACTION_EARNING = 'EARNING'
    TRANSACTION_MIDWAY = 'MIDWAY_PAYMENT'
    TRANSACTION_FINAL = 'FINAL_PAYOUT'
    TRANSACTION_ADJUSTMENT = 'ADJUSTMENT'

    TRANSACTION_TYPE_CHOICES = [
        (TRANSACTION_EARNING, 'Session Earnings'),
        (TRANSACTION_MIDWAY, 'Midway Payout'),
        (TRANSACTION_FINAL, 'Final Payout'),
        (TRANSACTION_ADJUSTMENT, 'Amount Adjustment'),
    ]

    ENTRY_CREDIT = 'CREDIT'  # Increases payable balance (+)
    ENTRY_DEBIT = 'DEBIT'    # Reduces payable balance (-)

    ENTRY_CHOICES = [
        (ENTRY_CREDIT, 'Credit (+)'),
        (ENTRY_DEBIT, 'Debit (-)'),
    ]

    PAYMENT_MODE_CHOICES = [
        ('BANK_TRANSFER', 'Bank Transfer (NEFT/RTGS/IMPS)'),
        ('UPI', 'UPI'),
        ('CHEQUE', 'Cheque'),
        ('CASH', 'Cash'),
        ('OTHER', 'Other'),
    ]

    faculty = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='payout_transactions'
    )
    payout = models.ForeignKey(
        FacultyPayout,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name='transactions'
    )
    transaction_type = models.CharField(
        max_length=30,
        choices=TRANSACTION_TYPE_CHOICES,
        db_index=True
    )
    entry_type = models.CharField(
        max_length=10,
        choices=ENTRY_CHOICES,
        default=ENTRY_DEBIT,
        db_index=True
    )
    amount = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        help_text="Transaction amount in INR"
    )
    running_balance = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        default=Decimal('0.00'),
        help_text="Faculty remaining pending balance after this transaction"
    )
    payment_date = models.DateField(
        null=True,
        blank=True,
        help_text="Date of payment or accrual"
    )
    payment_reference = models.CharField(
        max_length=100,
        blank=True,
        default='',
        help_text="UTR / Reference / Transaction ID"
    )
    payment_mode = models.CharField(
        max_length=50,
        choices=PAYMENT_MODE_CHOICES,
        default='BANK_TRANSFER',
        blank=True,
        help_text="Payment method"
    )
    notes = models.TextField(
        blank=True,
        default='',
        help_text="Description or admin remarks"
    )
    proof_file = models.FileField(
        storage=private_storage,
        upload_to='payouts/proofs/',
        null=True,
        blank=True,
        help_text="Receipt or proof document (image or PDF, max 10MB)"
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='created_payout_transactions'
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at', '-id']
        verbose_name = 'Faculty Payout Transaction'
        verbose_name_plural = 'Faculty Payout Transactions'

    def __str__(self):
        sign = "+" if self.entry_type == self.ENTRY_CREDIT else "-"
        return f"[{self.transaction_type}] {self.faculty.name or self.faculty.email}: {sign}₹{self.amount} (Balance: ₹{self.running_balance})"
