import re
from django.db import models
from django.utils import timezone
from rest_framework import serializers

from course_manager.models import CourseSubjects
from user_manager.models import User
from .constants import STUDENT_CANCEL_REFUND_HOURS
from .models import CreditLedger, Session, SessionParticipant, SessionRefundRequest, SessionMinutesAdjustment


def format_credit_ledger_description(obj, include_title=False):
    """
    Remove legacy raw Session IDs (e.g. 'Session #5', 'session 3') from stored
    CreditLedger reason text and optionally prepend the session title.
    """
    raw_reason = (getattr(obj, 'reason', '') or '').strip()
    sess = getattr(obj, 'session', None)
    sess_title = (getattr(sess, 'title', '') or '').strip() if sess else ''

    cs_label = ''
    if sess and getattr(sess, 'course_subject', None):
        course_name = getattr(getattr(sess.course_subject, 'course', None), 'name', '') or ''
        subject_name = getattr(getattr(sess.course_subject, 'subject', None), 'name', '') or ''
        if course_name and subject_name:
            cs_label = f"{course_name} - {subject_name}"
        else:
            cs_label = course_name or subject_name

    display_label = sess_title or cs_label or 'Session'
    cleaned = raw_reason

    if cleaned:
        if sess and getattr(obj, 'session_id', None):
            # Clean patterns like "cancelled one_to_one session 3" or "Session #5"
            cleaned = re.sub(
                rf'\b(?:one_to_one|group)\s+session\s+#?{obj.session_id}\b',
                display_label if sess_title else 'session',
                cleaned,
                flags=re.IGNORECASE,
            )
            cleaned = re.sub(
                rf'\b[Ss]ession\s+#?{obj.session_id}\b',
                display_label,
                cleaned,
            )
        # Fallback for orphaned "#<digits>" references
        cleaned = re.sub(r'\b[Ss]ession\s+#\d+\b', display_label, cleaned)

    if include_title and sess_title and sess_title.lower() not in (cleaned or '').lower():
        return f"{sess_title} | {cleaned}" if cleaned else sess_title
    return cleaned


class CreditLedgerSerializer(models_serializer := serializers.ModelSerializer):
    created_by_name = serializers.CharField(source='created_by.name', read_only=True, default='')
    session_by_name = serializers.SerializerMethodField()
    entry_type_display = serializers.CharField(source='get_entry_type_display', read_only=True)
    cancellation_reason = serializers.SerializerMethodField()
    is_session_adjustment = serializers.SerializerMethodField()
    adjustment_status = serializers.SerializerMethodField()
    session_title = serializers.CharField(source='session.title', read_only=True, default='', allow_null=True)
    session_details = serializers.SerializerMethodField()
    session_time = serializers.SerializerMethodField()
    running_balance = serializers.SerializerMethodField()

    def get_running_balance(self, obj):
        return getattr(obj, 'running_balance', None)

    def get_session_by_name(self, obj):
        if obj.session and obj.session.faculty:
            return obj.session.faculty.name or obj.session.faculty.email or "Faculty"
        if obj.created_by:
            return obj.created_by.name or obj.created_by.email or "Admin"
        return "System"

    class Meta:
        model = CreditLedger
        fields = [
            'id',
            'student_id',
            'amount',
            'entry_type',
            'entry_type_display',
            'reason',
            'cancellation_reason',
            'is_session_adjustment',
            'adjustment_status',
            'session_id',
            'session_title',
            'session_details',
            'session_time',
            'running_balance',
            'created_by_id',
            'created_by_name',
            'session_by_name',
            'created_at',
        ]

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data['reason'] = format_credit_ledger_description(instance, include_title=False)
        return data

    def get_cancellation_reason(self, obj):
        # Only return cancellation reason if the session was actually cancelled
        if obj.session:
            if obj.session.status == Session.CANCELLED:
                return getattr(obj.session, 'cancel_reason', None) or 'Session Cancelled'
            return ''
        if obj.entry_type == CreditLedger.REFUND and obj.reason:
            lower = obj.reason.lower()
            if 'cancel' in lower:
                if ": " in obj.reason:
                    return obj.reason.split(": ", 1)[1].strip()
                return obj.reason
        return ''

    def get_is_session_adjustment(self, obj):
        lower = (obj.reason or '').lower()
        return any(term in lower for term in [
            'duration refund',
            'duration adjustment',
            'duration extension',
            'duration reduction',
            'session duration',
            'attended duration',
        ])

    def get_adjustment_status(self, obj):
        if self.get_is_session_adjustment(obj):
            return "Session Duration Adjusted"
        return ''

    def get_session_time(self, obj):
        if not obj.session or not obj.session.start_at:
            return None
        sess = obj.session
        tz = timezone.get_current_timezone()
        local_start = timezone.localtime(sess.start_at, tz)
        if sess.end_at:
            local_end = timezone.localtime(sess.end_at, tz)
            return f"{local_start.strftime('%d %b %Y')}, {local_start.strftime('%I:%M %p')} - {local_end.strftime('%I:%M %p')}"
        return local_start.strftime('%d %b %Y, %I:%M %p')

    def get_session_details(self, obj):
        if not obj.session:
            return None
        sess = obj.session
        return {
            'id': sess.id,
            'title': getattr(sess, 'title', '') or '',
            'session_type': sess.session_type,
            'status': sess.status,
            'start_at': sess.start_at,
            'end_at': sess.end_at,
            'course_name': getattr(sess.course_subject.course, 'name', '') if sess.course_subject and getattr(sess.course_subject, 'course', None) else '',
            'subject_name': getattr(sess.course_subject.subject, 'name', '') if sess.course_subject and getattr(sess.course_subject, 'subject', None) else '',
            'faculty_name': getattr(sess.faculty, 'name', '') if sess.faculty else '',
            'cancel_reason': getattr(sess, 'cancel_reason', ''),
            'cancelled_at': sess.cancelled_at,
        }


MAX_CREDIT_TRANSACTION_AMOUNT = 60000


class AdjustCreditsSerializer(serializers.Serializer):
    student_id = serializers.IntegerField(required=True)
    amount = serializers.IntegerField(required=False, allow_null=True)
    set_balance_to = serializers.IntegerField(required=False, allow_null=True, min_value=0)
    reason = serializers.CharField(required=True, max_length=255, allow_blank=False)
    entry_type = serializers.CharField(required=False, allow_blank=True, default='')

    def validate(self, data):
        amount = data.get('amount')
        set_balance_to = data.get('set_balance_to')
        if (amount is None and set_balance_to is None) or (amount is not None and set_balance_to is not None):
            raise serializers.ValidationError("Provide either 'amount' or 'set_balance_to', but not both.")
        if amount is not None and (amount == 0 or abs(amount) > MAX_CREDIT_TRANSACTION_AMOUNT):
            raise serializers.ValidationError({"amount": "Amount must be between 1 and 60,000 minutes."})
        if set_balance_to is not None and set_balance_to > MAX_CREDIT_TRANSACTION_AMOUNT:
            raise serializers.ValidationError({"set_balance_to": "Balance cannot exceed 60,000 minutes."})
        if not data.get('reason', '').strip():
            raise serializers.ValidationError({"reason": "A non-empty reason is mandatory for adjustments."})
        return data


class StudentCreditSummarySerializer(serializers.ModelSerializer):
    balance = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = User
        fields = ['id', 'name', 'email', 'phone_number', 'balance']


class SessionParticipantSerializer(serializers.ModelSerializer):
    student_name = serializers.CharField(source='student.name', read_only=True)
    student_email = serializers.CharField(source='student.email', read_only=True)
    credits_charged = serializers.SerializerMethodField()
    initial_credits_charged = serializers.SerializerMethodField()
    extra_credits_used = serializers.SerializerMethodField()
    credits_refunded = serializers.SerializerMethodField()
    net_credits_charged = serializers.SerializerMethodField()
    session_credit_history = serializers.SerializerMethodField()
    student_balance = serializers.SerializerMethodField()
    is_one_to_one = serializers.SerializerMethodField()

    class Meta:
        model = SessionParticipant
        fields = [
            'id',
            'student_id',
            'student_name',
            'student_email',
            'student_balance',
            'is_one_to_one',
            'status',
            'credits_charged',
            'initial_credits_charged',
            'extra_credits_used',
            'credits_refunded',
            'net_credits_charged',
            'session_credit_history',
            'created_at',
        ]

    def _compute_credit_breakdown(self, obj):
        cache_attr = '_cached_credit_breakdown'
        if hasattr(obj, cache_attr):
            return getattr(obj, cache_attr)

        ledger_map = self.context.get('session_ledger_map')
        if ledger_map is not None:
            entries = ledger_map.get(obj.student_id, [])
        elif self.context.get('include_credit_breakdown'):
            entries = list(
                CreditLedger.objects.filter(
                    student_id=obj.student_id,
                    session_id=obj.session_id,
                ).select_related(
                    'session__course_subject__course',
                    'session__course_subject__subject',
                ).order_by('created_at', 'id')
            )
        else:
            entries = None

        if entries is None:
            base = obj.credits_charged or 0
            result = {
                'initial_credits_charged': base,
                'extra_credits_used': 0,
                'credits_refunded': 0,
                'net_credits_charged': base,
                'session_credit_history': [],
            }
            setattr(obj, cache_attr, result)
            return result

        ordered = sorted(entries, key=lambda e: (e.created_at, e.id))
        charge_entries = [e for e in ordered if e.amount < 0]
        refund_entries = [e for e in ordered if e.amount > 0]

        if charge_entries:
            initial_charged = abs(charge_entries[0].amount)
            extra_used = sum(abs(e.amount) for e in charge_entries[1:])
        else:
            initial_charged = obj.credits_charged or 0
            extra_used = 0

        refunded = sum(e.amount for e in refund_entries)
        total_charged = initial_charged + extra_used
        net_charged = max(0, total_charged - refunded)

        history = [
            {
                'id': e.id,
                'amount': e.amount,
                'entry_type': e.entry_type,
                'entry_type_display': e.get_entry_type_display(),
                'reason': format_credit_ledger_description(e),
                'created_at': e.created_at.isoformat() if e.created_at else None,
            }
            for e in ordered
        ]

        result = {
            'initial_credits_charged': initial_charged,
            'extra_credits_used': extra_used,
            'credits_refunded': refunded,
            'net_credits_charged': net_charged,
            'session_credit_history': history,
        }
        setattr(obj, cache_attr, result)
        return result

    def get_initial_credits_charged(self, obj):
        return self._compute_credit_breakdown(obj)['initial_credits_charged']

    def get_extra_credits_used(self, obj):
        return self._compute_credit_breakdown(obj)['extra_credits_used']

    def get_credits_refunded(self, obj):
        return self._compute_credit_breakdown(obj)['credits_refunded']

    def get_net_credits_charged(self, obj):
        return self._compute_credit_breakdown(obj)['net_credits_charged']

    def get_session_credit_history(self, obj):
        return self._compute_credit_breakdown(obj)['session_credit_history']

    def get_credits_charged(self, obj):
        if obj.credits_charged > 0:
            return obj.credits_charged
        charges = CreditLedger.objects.filter(
            student_id=obj.student_id,
            session_id=obj.session_id,
            entry_type=CreditLedger.SESSION_CHARGE
        ).aggregate(total=models.Sum('amount'))['total']
        if charges:
            return abs(charges)
        return obj.credits_charged

    def get_student_balance(self, obj):
        from .services import get_balance
        return get_balance(obj.student)

    def get_is_one_to_one(self, obj):
        from course_manager.models import CourseEnrollment
        enrollment = CourseEnrollment.objects.filter(
            student=obj.student,
            course=obj.session.course_subject.course
        ).first()
        return bool(enrollment and enrollment.is_one_to_one)


class SessionMinutesAdjustmentSerializer(serializers.ModelSerializer):
    adjusted_by_name = serializers.CharField(source='adjusted_by.name', read_only=True, default='')
    adjusted_by_email = serializers.CharField(source='adjusted_by.email', read_only=True, default='')

    class Meta:
        model = SessionMinutesAdjustment
        fields = [
            'id',
            'session_id',
            'previous_minutes',
            'updated_minutes',
            'reason',
            'adjustment_source',
            'scheduled_minutes',
            'actual_minutes',
            'delta_minutes',
            'adjusted_by_id',
            'adjusted_by_name',
            'adjusted_by_email',
            'created_at',
        ]


class SessionSerializer(serializers.ModelSerializer):
    course_id = serializers.IntegerField(source='course_subject.course_id', read_only=True)
    course_name = serializers.CharField(source='course_subject.course.name', read_only=True)
    subject_id = serializers.IntegerField(source='course_subject.subject_id', read_only=True)
    subject_name = serializers.CharField(source='course_subject.subject.name', read_only=True)
    topic_id = serializers.IntegerField(read_only=True, allow_null=True)
    topic_name = serializers.CharField(source='topic.name', read_only=True, default='')
    subtopic_id = serializers.IntegerField(read_only=True, allow_null=True)
    subtopic_name = serializers.CharField(source='subtopic.name', read_only=True, default='')
    faculty_id = serializers.IntegerField(source='faculty.id', read_only=True)
    faculty_name = serializers.CharField(source='faculty.name', read_only=True)
    faculty_email = serializers.CharField(source='faculty.email', read_only=True)
    cancelled_by_name = serializers.CharField(source='cancelled_by.name', read_only=True, default='')
    created_by_name = serializers.SerializerMethodField()
    created_by_id = serializers.IntegerField(read_only=True, allow_null=True, default=None)
    status = serializers.SerializerMethodField()
    raw_status = serializers.CharField(source='status', read_only=True)
    is_started = serializers.SerializerMethodField()
    can_end = serializers.SerializerMethodField()
    participants = serializers.SerializerMethodField()
    participant_count = serializers.SerializerMethodField()
    refundable_now = serializers.SerializerMethodField()
    duration_minutes = serializers.SerializerMethodField()
    completed_minutes = serializers.IntegerField(read_only=True)
    scheduled_minutes = serializers.IntegerField(read_only=True)
    effective_completed_minutes = serializers.IntegerField(read_only=True)
    is_duration_adjusted = serializers.BooleanField(read_only=True)
    minutes_adjustments = serializers.SerializerMethodField()
    refund_request = serializers.SerializerMethodField()
    can_request_refund = serializers.SerializerMethodField()

    class Meta:
        model = Session
        fields = [
            'id',
            'title',
            'course_subject_id',
            'course_id',
            'course_name',
            'subject_id',
            'subject_name',
            'topic_id',
            'topic_name',
            'subtopic_id',
            'subtopic_name',
            'faculty_id',
            'faculty_name',
            'faculty_email',
            'created_by_id',
            'created_by_name',
            'session_type',
            'mode',
            'location',
            'start_at',
            'end_at',
            'status',
            'raw_status',
            'is_started',
            'can_end',
            'cancelled_at',
            'cancelled_by_id',
            'cancelled_by_name',
            'cancel_reason',
            'created_at',
            'updated_at',
            'participant_count',
            'participants',
            'refundable_now',
            'duration_minutes',
            'completed_minutes',
            'scheduled_minutes',
            'effective_completed_minutes',
            'is_duration_adjusted',
            'actual_start_at',
            'actual_end_at',
            'actual_duration_minutes',
            'zoom_reconciled',
            'zoom_reconciled_at',
            'minutes_adjustments',
            'refund_request',
            'can_request_refund',
        ]

    def get_minutes_adjustments(self, obj):
        adjustments = getattr(obj, 'minutes_adjustments', None)
        if adjustments is not None:
            return SessionMinutesAdjustmentSerializer(adjustments.all()[:10], many=True).data
        return []

    def get_is_started(self, obj):
        now = timezone.now()
        if obj.mode == Session.ONLINE:
            meeting = getattr(obj, 'zoom_meeting', None)
            if meeting:
                return bool(meeting.status in ['LIVE', 'ENDED'] or meeting.started_at)
            return False
        else:
            return bool(obj.start_at and now >= obj.start_at)

    def get_can_end(self, obj):
        if obj.status != Session.SCHEDULED:
            return False
        request = self.context.get('request')
        if not request or not request.user or not request.user.is_authenticated:
            return False
        user = request.user
        is_admin = getattr(user, 'is_superuser', False) or (getattr(user, 'role', None) and user.role.name == 'admin')
        is_faculty = (obj.faculty_id == user.id)
        if not (is_admin or is_faculty):
            return False
        return self.get_is_started(obj)

    def get_created_by_name(self, obj):
        try:
            if obj.created_by:
                return obj.created_by.name or obj.created_by.email or f"User #{obj.created_by_id}"
        except Exception:
            pass
        return "Admin"

    def get_status(self, obj):
        # Past sessions that were never completed or cancelled
        if obj.status == Session.SCHEDULED and obj.end_at and obj.end_at < timezone.now():
            return Session.MISSED
        return obj.status

    def get_duration_minutes(self, obj):
        if obj.start_at and obj.end_at:
            return int((obj.end_at - obj.start_at).total_seconds() / 60)
        return 60

    def get_participant_count(self, obj):
        if obj.status == Session.CANCELLED:
            return obj.participants.count()
        return obj.participants.filter(status=SessionParticipant.BOOKED).count()

    def _build_participant_context(self, obj):
        ledger_map = None
        prefetched = getattr(obj, '_prefetched_objects_cache', None) or {}
        if 'credit_entries' in prefetched:
            ledger_map = {}
            for entry in prefetched['credit_entries']:
                ledger_map.setdefault(entry.student_id, []).append(entry)
        elif self.context.get('include_credit_breakdown'):
            ledger_map = {}
            for entry in CreditLedger.objects.filter(session_id=obj.id).select_related(
                'session__course_subject__course',
                'session__course_subject__subject',
            ).order_by('created_at', 'id'):
                ledger_map.setdefault(entry.student_id, []).append(entry)

        ctx = {}
        if ledger_map is not None:
            ctx['session_ledger_map'] = ledger_map
        if self.context.get('include_credit_breakdown'):
            ctx['include_credit_breakdown'] = True
        return ctx

    def get_participants(self, obj):
        p_ctx = self._build_participant_context(obj)
        request = self.context.get('request')
        if not request or not request.user or not request.user.is_authenticated:
            return SessionParticipantSerializer(obj.participants.all().select_related('student'), many=True, context=p_ctx).data

        user = request.user
        is_admin = getattr(user, 'is_superuser', False) or (
            getattr(user, 'role', None) and user.role.name == 'admin'
        )
        is_faculty = (obj.faculty_id == user.id)

        if obj.status == Session.CANCELLED:
            participants_qs = obj.participants.all().select_related('student')
        else:
            participants_qs = obj.participants.filter(status=SessionParticipant.BOOKED).select_related('student')

        # Admin and session faculty see full participant roster
        if is_admin or is_faculty:
            return SessionParticipantSerializer(participants_qs, many=True, context=p_ctx).data

        # Student only sees their own participation
        if getattr(user, 'role', None) and user.role.name == 'student':
            own = [p for p in participants_qs if p.student_id == user.id]
            return SessionParticipantSerializer(own, many=True, context=p_ctx).data

        # Parent only sees their children's participations
        if getattr(user, 'role', None) and user.role.name == 'parent':
            from user_manager.models import StudentMetadata
            from django.db.models import Q
            child_ids = list(StudentMetadata.objects.filter(
                Q(father=user) | Q(mother=user)
            ).values_list('student_id', flat=True))
            own = [p for p in participants_qs if p.student_id in child_ids]
            return SessionParticipantSerializer(own, many=True, context=p_ctx).data

        return []

    def get_refundable_now(self, obj):
        request = self.context.get('request')
        if not request or not request.user or not request.user.is_authenticated:
            return False

        if obj.status != Session.SCHEDULED or obj.start_at <= timezone.now():
            return False

        is_admin = getattr(request.user, 'is_superuser', False) or (
            getattr(request.user, 'role', None) and request.user.role.name == 'admin'
        )
        if is_admin or obj.faculty_id == request.user.id:
            return True

        if obj.session_type == Session.GROUP:
            # Students cannot cancel group sessions
            return False

        # For student in 1:1 session: check if > 1h
        is_participant = any(p.student_id == request.user.id for p in obj.participants.all())
        if is_participant:
            hours_to_start = (obj.start_at - timezone.now()).total_seconds() / 3600.0
            return hours_to_start > STUDENT_CANCEL_REFUND_HOURS

        return False

    def get_refund_request(self, obj):
        request = self.context.get('request')
        if not request or not request.user or not request.user.is_authenticated:
            return None
        user = request.user
        try:
            if getattr(user, 'role', None) and user.role.name == 'student':
                refund = obj.refund_requests.filter(student=user).first()
            else:
                refund = obj.refund_requests.first()
            if refund:
                return {
                    'id': refund.id,
                    'requested_minutes': refund.requested_minutes,
                    'refund_credits': refund.refund_credits,
                    'reason': refund.reason,
                    'status': refund.status,
                    'admin_remarks': refund.admin_remarks,
                    'decided_at': refund.decided_at,
                    'created_at': refund.created_at,
                    'student_name': refund.student.name if refund.student else '',
                    'faculty_name': refund.faculty.name if refund.faculty else '',
                }
        except Exception:
            pass
        return None

    def get_can_request_refund(self, obj):
        if obj.status != Session.COMPLETED:
            return False
        request = self.context.get('request')
        if not request or not request.user or not request.user.is_authenticated:
            return False
        user = request.user
        if not (getattr(user, 'role', None) and user.role.name == 'student'):
            return False
        participant = obj.participants.filter(student=user, status=SessionParticipant.BOOKED).first()
        if not participant:
            participant = obj.participants.filter(student=user).first()
        if not participant or participant.credits_charged <= 0:
            return False
        has_pending = obj.refund_requests.filter(student=user, status=SessionRefundRequest.PENDING).exists()
        if has_pending:
            return False
        approved_refunds = obj.refund_requests.filter(
            student=user,
            status=SessionRefundRequest.APPROVED
        ).aggregate(total=models.Sum('refund_credits'))['total'] or 0
        return approved_refunds < participant.credits_charged



class BookSessionSerializer(serializers.Serializer):
    course_subject_id = serializers.IntegerField(required=True)
    faculty_id = serializers.IntegerField(required=True)
    student_id = serializers.IntegerField(required=False, allow_null=True)
    start_at = serializers.DateTimeField(required=True)
    mode = serializers.ChoiceField(choices=[('ONLINE', 'Online'), ('OFFLINE', 'Offline')], required=True)
    duration_minutes = serializers.ChoiceField(choices=[15, 30, 60, 90, 120], required=False, default=15)
    location = serializers.CharField(required=False, allow_blank=True, default='')
    title = serializers.CharField(required=False, allow_blank=True, max_length=255, default='')
    topic_id = serializers.IntegerField(required=False, allow_null=True, default=None)
    subtopic_id = serializers.IntegerField(required=False, allow_null=True, default=None)
    override_availability = serializers.BooleanField(required=False, default=False)


class CancelSessionSerializer(serializers.Serializer):
    reason = serializers.CharField(required=False, allow_blank=True, default='')


class CreateGroupSessionSerializer(serializers.Serializer):
    course_subject_id = serializers.IntegerField(required=True)
    faculty_id = serializers.IntegerField(required=True)
    start_at = serializers.DateTimeField(required=True)
    duration_minutes = serializers.ChoiceField(choices=[15, 30, 60, 90, 120], required=True)
    mode = serializers.ChoiceField(choices=[('ONLINE', 'Online'), ('OFFLINE', 'Offline')], required=True)
    location = serializers.CharField(required=False, allow_blank=True, default='')
    title = serializers.CharField(required=False, allow_blank=True, max_length=255, default='')
    topic_id = serializers.IntegerField(required=False, allow_null=True, default=None)
    subtopic_id = serializers.IntegerField(required=False, allow_null=True, default=None)
    override_availability = serializers.BooleanField(required=False, default=False)
    student_ids = serializers.ListField(
        child=serializers.IntegerField(),
        required=False,
        default=list
    )
    one_to_one_student_ids = serializers.ListField(
        child=serializers.IntegerField(),
        required=False,
        default=list
    )
    group_student_ids = serializers.ListField(
        child=serializers.IntegerField(),
        required=False,
        default=list
    )

    def validate(self, attrs):
        total_students = (
            set(attrs.get('student_ids', [])) |
            set(attrs.get('one_to_one_student_ids', [])) |
            set(attrs.get('group_student_ids', []))
        )
        if not total_students:
            raise serializers.ValidationError({"students": "At least one student must be selected."})
        return attrs


class AddParticipantSerializer(serializers.Serializer):
    student_id = serializers.IntegerField(required=True)
    credits = serializers.IntegerField(required=False, allow_null=True, min_value=0)


class SessionRequestSerializer(serializers.ModelSerializer):
    student_name = serializers.CharField(source='student.name', read_only=True)
    student_email = serializers.CharField(source='student.email', read_only=True)
    course_id = serializers.IntegerField(source='course_subject.course_id', read_only=True)
    course_name = serializers.CharField(source='course_subject.course.name', read_only=True)
    subject_id = serializers.IntegerField(source='course_subject.subject_id', read_only=True)
    subject_name = serializers.CharField(source='course_subject.subject.name', read_only=True)
    topic_id = serializers.IntegerField(read_only=True, allow_null=True)
    topic_name = serializers.CharField(source='topic.name', read_only=True, default='')
    subtopic_id = serializers.IntegerField(read_only=True, allow_null=True)
    subtopic_name = serializers.CharField(source='subtopic.name', read_only=True, default='')
    session_title = serializers.CharField(source='session.title', read_only=True, default='', allow_null=True)
    session_start_at = serializers.DateTimeField(source='session.start_at', read_only=True, allow_null=True)
    session_end_at = serializers.DateTimeField(source='session.end_at', read_only=True, allow_null=True)
    session_mode = serializers.CharField(source='session.mode', read_only=True, allow_null=True)
    session_faculty_name = serializers.CharField(source='session.faculty.name', read_only=True, allow_null=True)
    decided_by_name = serializers.CharField(source='decided_by.name', read_only=True, default='', allow_null=True)
    request_type_display = serializers.CharField(source='get_request_type_display', read_only=True)
    status_display = serializers.CharField(source='get_status_display', read_only=True)

    class Meta:
        from .models import SessionRequest
        model = SessionRequest
        fields = [
            'id',
            'student_id',
            'student_name',
            'student_email',
            'request_type',
            'request_type_display',
            'course_subject_id',
            'course_id',
            'course_name',
            'subject_id',
            'subject_name',
            'session_id',
            'session_title',
            'session_start_at',
            'session_end_at',
            'session_mode',
            'session_faculty_name',
            'note',
            'status',
            'status_display',
            'decided_by_id',
            'decided_by_name',
            'decided_at',
            'admin_note',
            'credits_applied',
            'created_at',
            'updated_at',
        ]


class CreateSessionRequestSerializer(serializers.Serializer):
    request_type = serializers.ChoiceField(
        choices=[('ONE_TO_ONE_ACCESS', '1 on 1 Access Request'), ('GROUP_JOIN', 'Group Session Join Request')],
        required=True
    )
    course_subject_id = serializers.IntegerField(required=False, allow_null=True)
    session_id = serializers.IntegerField(required=False, allow_null=True)
    note = serializers.CharField(required=False, allow_blank=True, max_length=500, default='')

    def validate(self, data):
        req_type = data.get('request_type')
        if req_type == 'ONE_TO_ONE_ACCESS' and not data.get('course_subject_id'):
            raise serializers.ValidationError({"course_subject_id": "course_subject_id is required for 1 on 1 access requests."})
        if req_type == 'GROUP_JOIN' and not data.get('session_id'):
            raise serializers.ValidationError({"session_id": "session_id is required for group join requests."})
        return data


class ApproveRequestSerializer(serializers.Serializer):
    credits = serializers.IntegerField(required=False, allow_null=True, min_value=0)
    admin_note = serializers.CharField(required=False, allow_blank=True, max_length=500, default='')


class RejectRequestSerializer(serializers.Serializer):
    admin_note = serializers.CharField(required=False, allow_blank=True, max_length=500, default='')


class RescheduleSessionSerializer(serializers.Serializer):
    start_at = serializers.DateTimeField(required=True)
    mode = serializers.ChoiceField(choices=[('ONLINE', 'Online'), ('OFFLINE', 'Offline')], required=False)
    location = serializers.CharField(required=False, allow_blank=True, max_length=255)
    title = serializers.CharField(required=False, allow_blank=True, max_length=255)
    topic_id = serializers.IntegerField(required=False, allow_null=True)
    subtopic_id = serializers.IntegerField(required=False, allow_null=True)
    duration_minutes = serializers.IntegerField(required=False, allow_null=True)
    override_availability = serializers.BooleanField(required=False, default=False)
    faculty_id = serializers.IntegerField(required=False, allow_null=True)
    credit_adjustment_mode = serializers.ChoiceField(
        choices=[('apply', 'Apply'), ('skip', 'Skip'), ('custom', 'Custom')],
        required=False,
        default='apply'
    )
    custom_credit_adjustments = serializers.JSONField(required=False, allow_null=True)


class SessionRefundRequestSerializer(serializers.ModelSerializer):
    student_name = serializers.CharField(source='student.name', read_only=True)
    student_email = serializers.CharField(source='student.email', read_only=True)
    faculty_name = serializers.CharField(source='faculty.name', read_only=True)
    faculty_email = serializers.CharField(source='faculty.email', read_only=True)
    course_name = serializers.CharField(source='session.course_subject.course.name', read_only=True, default='')
    subject_name = serializers.CharField(source='session.course_subject.subject.name', read_only=True, default='')
    session_title = serializers.CharField(source='session.title', read_only=True, default='', allow_null=True)
    session_start_at = serializers.DateTimeField(source='session.start_at', read_only=True)
    session_end_at = serializers.DateTimeField(source='session.end_at', read_only=True)
    session_type = serializers.CharField(source='session.session_type', read_only=True)
    decided_by_name = serializers.CharField(source='decided_by.name', read_only=True, default='')
    session_duration_minutes = serializers.SerializerMethodField()

    def get_session_duration_minutes(self, obj):
        if obj.session and obj.session.start_at and obj.session.end_at:
            return int((obj.session.end_at - obj.session.start_at).total_seconds() / 60)
        return 60

    class Meta:
        model = SessionRefundRequest
        fields = [
            'id',
            'session_id',
            'session_title',
            'session_type',
            'course_name',
            'subject_name',
            'session_start_at',
            'session_end_at',
            'session_duration_minutes',
            'student_id',
            'student_name',
            'student_email',
            'faculty_id',
            'faculty_name',
            'faculty_email',
            'requested_minutes',
            'refund_credits',
            'reason',
            'status',
            'decided_by_id',
            'decided_by_name',
            'decided_at',
            'admin_remarks',
            'credit_ledger_entry_id',
            'payout_deducted',
            'payout_record_id',
            'payout_deducted_at',
            'created_at',
            'updated_at',
        ]


class CreateRefundRequestSerializer(serializers.Serializer):
    session_id = serializers.IntegerField(required=True)
    requested_minutes = serializers.IntegerField(required=True, min_value=1)
    reason = serializers.CharField(required=True, allow_blank=False)


class DecideRefundRequestSerializer(serializers.Serializer):
    decision = serializers.ChoiceField(choices=['APPROVE', 'REJECT'])
    admin_remarks = serializers.CharField(required=False, allow_blank=True, default='')


class SeriesPreviewOrCreateSerializer(serializers.Serializer):
    session_type = serializers.ChoiceField(choices=['ONE_TO_ONE', 'GROUP'])
    mode = serializers.ChoiceField(choices=['ONLINE', 'OFFLINE'])
    location = serializers.CharField(required=False, allow_blank=True, default='', max_length=150)
    duration_minutes = serializers.IntegerField(min_value=1)
    course_subject_id = serializers.IntegerField()
    faculty_id = serializers.IntegerField(required=False, allow_null=True)
    student_id = serializers.IntegerField(required=False, allow_null=True)
    student_ids = serializers.ListField(
        child=serializers.IntegerField(),
        required=False,
        allow_empty=True,
        default=list
    )
    frequency = serializers.ChoiceField(choices=['WEEKLY', 'MONTHLY'])
    weekdays = serializers.ListField(
        child=serializers.IntegerField(min_value=0, max_value=6),
        required=False,
        allow_empty=True,
        default=list
    )
    month_day = serializers.IntegerField(required=False, allow_null=True, min_value=1, max_value=31)
    month_days = serializers.ListField(
        child=serializers.IntegerField(min_value=1, max_value=31),
        required=False,
        allow_empty=True,
        default=list,
    )
    month_day_mode = serializers.ChoiceField(
        choices=['SPECIFIC_DATES', 'LAST_DAY'],
        required=False,
        default='SPECIFIC_DATES',
    )
    monthly_day_policy = serializers.ChoiceField(
        choices=['LAST_DAY', 'SKIP'],
        required=False,
        default='LAST_DAY',
    )
    month_week_ordinal = serializers.IntegerField(required=False, allow_null=True)
    interval = serializers.IntegerField(required=False, default=1, min_value=1, max_value=30)
    title = serializers.CharField(required=False, allow_blank=True, max_length=255, default='')
    topic_id = serializers.IntegerField(required=False, allow_null=True, default=None)
    subtopic_id = serializers.IntegerField(required=False, allow_null=True, default=None)
    start_date = serializers.DateField()
    start_time = serializers.TimeField()
    end_type = serializers.ChoiceField(choices=['END_DATE', 'COUNT'])
    end_date = serializers.DateField(required=False, allow_null=True)
    occurrences_requested = serializers.IntegerField(required=False, allow_null=True)
    override_availability = serializers.BooleanField(required=False, default=False)
    conflict_policy = serializers.ChoiceField(choices=['FAIL', 'SKIP'], required=False, default='SKIP')


class SessionSeriesOccurrenceSerializer(serializers.Serializer):
    id = serializers.IntegerField(read_only=True)
    sequence = serializers.IntegerField(read_only=True)
    original_start_at = serializers.DateTimeField(read_only=True)
    session_id = serializers.IntegerField(read_only=True)
    session_status = serializers.CharField(source='session.status', read_only=True)
    cancel_reason = serializers.CharField(source='session.cancel_reason', read_only=True)
    cancelled_at = serializers.DateTimeField(source='session.cancelled_at', read_only=True)
    start_at = serializers.DateTimeField(source='session.start_at', read_only=True)
    end_at = serializers.DateTimeField(source='session.end_at', read_only=True)
    mode = serializers.CharField(source='session.mode', read_only=True)
    location = serializers.CharField(source='session.location', read_only=True)


class SessionSeriesSerializer(serializers.Serializer):
    id = serializers.IntegerField(read_only=True)
    title = serializers.CharField(read_only=True)
    status = serializers.CharField(read_only=True)
    session_type = serializers.CharField(read_only=True)
    mode = serializers.CharField(read_only=True)
    location = serializers.CharField(read_only=True)
    duration_minutes = serializers.IntegerField(read_only=True)
    frequency = serializers.CharField(read_only=True)
    weekdays = serializers.ListField(child=serializers.IntegerField(), read_only=True)
    month_day = serializers.IntegerField(read_only=True)
    month_days = serializers.ListField(child=serializers.IntegerField(), read_only=True)
    month_day_mode = serializers.CharField(read_only=True)
    monthly_day_policy = serializers.CharField(read_only=True)
    month_week_ordinal = serializers.IntegerField(read_only=True)
    interval = serializers.IntegerField(read_only=True)
    skipped_dates = serializers.ListField(child=serializers.DateField(), read_only=True)
    course_id = serializers.IntegerField(source='course_subject.course_id', read_only=True)
    course_subject_id = serializers.IntegerField(read_only=True)
    faculty_id = serializers.IntegerField(read_only=True)
    start_date = serializers.DateField(read_only=True)
    start_time = serializers.TimeField(read_only=True)
    end_type = serializers.CharField(read_only=True)
    end_date = serializers.DateField(read_only=True)
    occurrences_requested = serializers.IntegerField(read_only=True)
    skipped_dates = serializers.ListField(child=serializers.DateField(), read_only=True)
    faculty_id = serializers.IntegerField(read_only=True)
    faculty_name = serializers.SerializerMethodField()
    course_subject_id = serializers.IntegerField(read_only=True)
    course_name = serializers.CharField(source='course_subject.course.name', read_only=True)
    subject_name = serializers.CharField(source='course_subject.subject.name', read_only=True)
    cancelled_at = serializers.DateTimeField(read_only=True)
    created_at = serializers.DateTimeField(read_only=True)
    occurrences = SessionSeriesOccurrenceSerializer(many=True, read_only=True)

    def get_faculty_name(self, obj):
        return obj.faculty.name if obj.faculty else ''



