import re
from decimal import Decimal
from rest_framework import serializers
from user_manager.models import User
from .models import (
    FacultyPayoutRate,
    FacultyPayout,
    FacultyPayoutLine,
    FacultyPayoutAdjustment,
    FacultyPayoutTransaction,
)


class FacultyPayoutRateSerializer(serializers.ModelSerializer):
    faculty_name = serializers.CharField(source='faculty.name', read_only=True)
    faculty_email = serializers.CharField(source='faculty.email', read_only=True)
    updated_by_name = serializers.CharField(source='updated_by.name', read_only=True, default='')

    class Meta:
        model = FacultyPayoutRate
        fields = [
            'id',
            'faculty',
            'faculty_name',
            'faculty_email',
            'hourly_rate',
            'currency',
            'effective_from',
            'updated_by',
            'updated_by_name',
            'created_at',
            'updated_at',
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']

    def validate_hourly_rate(self, value):
        if value < Decimal('0.00'):
            raise serializers.ValidationError("Hourly rate cannot be negative.")
        return value


class FacultyPayoutAdjustmentSerializer(serializers.ModelSerializer):
    adjusted_by_name = serializers.CharField(source='adjusted_by.name', read_only=True, default='')
    adjusted_by_email = serializers.CharField(source='adjusted_by.email', read_only=True, default='')
    session_title = serializers.SerializerMethodField()

    class Meta:
        model = FacultyPayoutAdjustment
        fields = [
            'id',
            'payout_id',
            'session_id',
            'session_title',
            'adjustment_type',
            'previous_minutes',
            'updated_minutes',
            'previous_amount',
            'updated_amount',
            'reason',
            'adjusted_by_id',
            'adjusted_by_name',
            'adjusted_by_email',
            'created_at',
        ]

    def get_session_title(self, obj):
        if obj.session:
            course = getattr(obj.session.course_subject, 'course', None)
            course_name = getattr(course, 'name', '') if course else ''
            date_str = obj.session.start_at.strftime('%Y-%m-%d') if obj.session.start_at else ''
            return f"{obj.session.session_type} ({course_name}) on {date_str}"
        return None


class FacultyPayoutLineSerializer(serializers.ModelSerializer):
    is_duration_adjusted = serializers.SerializerMethodField()
    scheduled_minutes = serializers.SerializerMethodField()

    class Meta:
        model = FacultyPayoutLine
        fields = [
            'id',
            'line_type',
            'session',
            'session_date',
            'course_subject_name',
            'session_type',
            'minutes',
            'is_duration_adjusted',
            'scheduled_minutes',
            'refund_request',
            'student_name',
            'refund_reason',
            'is_carryover',
            'notes',
            'created_at',
        ]

    def get_is_duration_adjusted(self, obj):
        if obj.session:
            return obj.session.is_duration_adjusted
        return False

    def get_scheduled_minutes(self, obj):
        if obj.session:
            return obj.session.scheduled_minutes
        return None


class FacultyPayoutTransactionSerializer(serializers.ModelSerializer):
    faculty_name = serializers.CharField(source='faculty.name', read_only=True)
    faculty_email = serializers.CharField(source='faculty.email', read_only=True)
    created_by_name = serializers.CharField(source='created_by.name', read_only=True, default='')
    payout_month = serializers.CharField(source='payout.month', read_only=True, default='')
    has_proof = serializers.SerializerMethodField()
    proof_url = serializers.SerializerMethodField()

    class Meta:
        model = FacultyPayoutTransaction
        fields = [
            'id',
            'faculty',
            'faculty_name',
            'faculty_email',
            'payout',
            'payout_month',
            'transaction_type',
            'entry_type',
            'amount',
            'running_balance',
            'payment_date',
            'payment_reference',
            'payment_mode',
            'notes',
            'has_proof',
            'proof_url',
            'created_by',
            'created_by_name',
            'created_at',
        ]

    def get_has_proof(self, obj):
        return bool(obj.proof_file)

    def get_proof_url(self, obj):
        if obj.proof_file:
            return f"/api/payouts/transactions/{obj.id}/proof/"
        return None


class FacultyPayoutListSerializer(serializers.ModelSerializer):
    faculty_name = serializers.CharField(source='faculty.name', read_only=True)
    faculty_email = serializers.CharField(source='faculty.email', read_only=True)
    has_proof = serializers.SerializerMethodField()
    proof_url = serializers.SerializerMethodField()
    session_count = serializers.SerializerMethodField()

    class Meta:
        model = FacultyPayout
        fields = [
            'id',
            'faculty',
            'faculty_name',
            'faculty_email',
            'month',
            'status',
            'total_minutes',
            'deduction_minutes',
            'payable_minutes',
            'session_count',
            'hourly_rate_snapshot',
            'per_minute_rate_snapshot',
            'amount',
            'total_paid_amount',
            'remaining_amount',
            'is_manually_adjusted',
            'manual_amount_override',
            'paid_date',
            'payment_reference',
            'payment_note',
            'has_proof',
            'proof_url',
            'faculty_remarks',
            'faculty_approved_at',
            'created_at',
            'updated_at',
        ]

    def get_has_proof(self, obj):
        return bool(obj.proof_file)

    def get_proof_url(self, obj):
        if obj.proof_file:
            return f"/api/payouts/{obj.id}/proof/"
        return None

    def get_session_count(self, obj):
        if hasattr(obj, 'session_count'):
            return int(obj.session_count or 0)
        return obj.lines.count()


class FacultyPayoutDetailSerializer(FacultyPayoutListSerializer):
    lines = FacultyPayoutLineSerializer(many=True, read_only=True)
    adjustments = FacultyPayoutAdjustmentSerializer(many=True, read_only=True)
    transactions = FacultyPayoutTransactionSerializer(many=True, read_only=True)
    not_counted_sessions = serializers.SerializerMethodField()

    class Meta(FacultyPayoutListSerializer.Meta):
        fields = FacultyPayoutListSerializer.Meta.fields + ['lines', 'adjustments', 'transactions', 'not_counted_sessions']

    def get_not_counted_sessions(self, obj):
        # Passed via serializer context if provided by view, or calculated
        if 'not_counted_sessions' in self.context:
            return self.context['not_counted_sessions']
        from .services import get_not_counted_sessions
        return get_not_counted_sessions(obj.faculty, obj.month)


class MarkPaidInputSerializer(serializers.Serializer):
    amount = serializers.DecimalField(max_digits=12, decimal_places=2, required=False, allow_null=True)
    paid_date = serializers.DateField(required=False, allow_null=True)
    payment_reference = serializers.CharField(required=False, allow_blank=True, default='')
    payment_mode = serializers.CharField(required=False, allow_blank=True, default='BANK_TRANSFER')
    payment_note = serializers.CharField(required=False, allow_blank=True, default='')
    expected_amount = serializers.DecimalField(max_digits=12, decimal_places=2, required=False, allow_null=True)
    proof_file = serializers.FileField(required=False, allow_null=True)

    def to_internal_value(self, data):
        data = data.copy() if hasattr(data, 'copy') else dict(data)
        for field in ('amount', 'expected_amount'):
            if field in data and data[field] is not None and str(data[field]).strip() != '':
                data[field] = re.sub(r'[^\d.]', '', str(data[field]).strip())
        return super().to_internal_value(data)


class FacultyApproveInputSerializer(serializers.Serializer):
    remarks = serializers.CharField(required=False, allow_blank=True, default='')

