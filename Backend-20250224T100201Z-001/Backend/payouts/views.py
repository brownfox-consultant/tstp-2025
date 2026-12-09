import os
import mimetypes
import re
from decimal import Decimal, ROUND_HALF_UP
from django.db import models
from django.http import FileResponse, Http404
from django.utils import timezone
from django.core.exceptions import ValidationError

from rest_framework import status
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser

from user_manager.models import User
from tutoring.models import Session
from .models import (
    FacultyPayout,
    FacultyPayoutRate,
    FacultyPayoutLine,
    FacultyPayoutAdjustment,
    FacultyPayoutTransaction,
)
from .serializers import (
    FacultyPayoutListSerializer,
    FacultyPayoutDetailSerializer,
    FacultyPayoutRateSerializer,
    FacultyPayoutTransactionSerializer,
    MarkPaidInputSerializer,
    FacultyApproveInputSerializer,
)
from .permissions import IsAdminUserRole, IsFacultyUserRole, IsAdminOrFacultyOwner, is_admin_user, is_faculty_user
from .services import (
    calculate_and_sync_payout,
    get_or_create_monthly_payout,
    get_not_counted_sessions,
    mark_payout_as_paid,
    record_midway_payout,
    undo_payout_payment,
    approve_payout_by_faculty,
    sync_all_payouts_for_month,
    get_previous_month_str,
)


# ==============================================================================
# ADMIN VIEWS
# ==============================================================================

class AdminPayoutListView(APIView):
    """
    List faculty payouts with tabs and filters:
    - tab: 'payable' (READY), 'all' (all statuses), 'paid', 'approved', 'preview'
    - month: 'YYYY-MM'
    - search: search faculty name/email
    - recalculate: force recompute
    """
    permission_classes = [IsAuthenticated, IsAdminUserRole]

    def get(self, request):
        month = request.query_params.get('month', '').strip()
        tab = request.query_params.get('tab', 'payable').lower().strip()
        search = request.query_params.get('search', '').strip()
        force_recalc = request.query_params.get('recalculate', 'false').lower() == 'true'

        current_month_str = timezone.now().strftime('%Y-%m')
        if not month:
            # Default month: if tab is payable, default to previous month; else 'all'
            if tab == 'payable':
                month = get_previous_month_str(current_month_str)
            else:
                month = 'all'

        if month.lower() != 'all':
            # If recalculation requested or for target month, ensure all faculties have a record
            if force_recalc:
                sync_all_payouts_for_month(month)
            else:
                # If records don't exist yet for active faculties, generate initial
                faculties_with_records = FacultyPayout.objects.filter(month=month).values_list('faculty_id', flat=True)
                missing_faculties = User.objects.filter(
                    models.Q(role__name__iexact='faculty') |
                    models.Q(role__name__iexact='tutor')
                ).exclude(id__in=faculties_with_records)
                for f in missing_faculties:
                    get_or_create_monthly_payout(f, month, force_recalculate=False)

            queryset = FacultyPayout.objects.filter(month=month).select_related('faculty', 'faculty__role')
        else:
            queryset = FacultyPayout.objects.all().select_related('faculty', 'faculty__role')

        if tab == 'payable':
            queryset = queryset.filter(
                models.Q(status=FacultyPayout.READY) |
                models.Q(status=FacultyPayout.PARTIALLY_PAID, remaining_amount__gt=0)
            )
        elif tab == 'paid':
            queryset = queryset.filter(status__in=[FacultyPayout.PAID, FacultyPayout.APPROVED])
        elif tab == 'partially_paid':
            queryset = queryset.filter(status=FacultyPayout.PARTIALLY_PAID)
        elif tab == 'approved':
            queryset = queryset.filter(status=FacultyPayout.APPROVED)
        elif tab == 'preview':
            queryset = queryset.filter(status=FacultyPayout.PREVIEW)
        # tab == 'all' shows all

        if search:
            queryset = queryset.filter(
                models.Q(faculty__name__icontains=search) |
                models.Q(faculty__email__icontains=search)
            )

        queryset = queryset.annotate(
            session_count=models.Count('lines', distinct=True)
        ).order_by('-month', 'faculty__name')
        serializer = FacultyPayoutListSerializer(queryset, many=True)

        # Pending count for badge: previous month READY or PARTIALLY_PAID payouts count
        prev_month = get_previous_month_str(current_month_str)
        pending_count = FacultyPayout.objects.filter(
            month=prev_month,
            status__in=[FacultyPayout.READY, FacultyPayout.PARTIALLY_PAID],
            remaining_amount__gt=0
        ).count()
        if month.lower() == 'all':
            current_tab_pending = pending_count
        else:
            current_tab_pending = FacultyPayout.objects.filter(month=month, status=FacultyPayout.READY).count()

        total_payable_amount = sum(
            (Decimal(str(item.get('remaining_amount') if item.get('remaining_amount') is not None else item['amount']))
             for item in serializer.data
             if item['status'] in [FacultyPayout.READY, FacultyPayout.PARTIALLY_PAID]),
            Decimal('0.00')
        )
        total_paid_amount = sum(
            (Decimal(str(item.get('total_paid_amount') if item.get('total_paid_amount') is not None and Decimal(str(item.get('total_paid_amount', 0))) > 0 else (item['amount'] if item['status'] in [FacultyPayout.PAID, FacultyPayout.APPROVED] else '0.00')))
             for item in serializer.data),
            Decimal('0.00')
        )

        return Response({
            'month': month,
            'tab': tab,
            'count': len(serializer.data),
            'pending_count': pending_count,
            'current_month_pending': current_tab_pending,
            'total_payable_amount': str(total_payable_amount),
            'total_paid_amount': str(total_paid_amount),
            'results': serializer.data
        })


class AdminPayoutDetailView(APIView):
    """
    Get detailed breakdown of a specific payout including lines and not-counted warnings.
    """
    permission_classes = [IsAuthenticated, IsAdminUserRole]

    def get(self, request, pk):
        try:
            payout = FacultyPayout.objects.select_related('faculty').prefetch_related('lines').get(pk=pk)
        except FacultyPayout.DoesNotExist:
            return Response({'error': 'Payout not found'}, status=status.HTTP_404_NOT_FOUND)

        # If payout is not frozen, refresh calculation
        if payout.status in [FacultyPayout.PREVIEW, FacultyPayout.READY]:
            calculate_and_sync_payout(payout)
            payout.refresh_from_db()

        not_counted = get_not_counted_sessions(payout.faculty, payout.month)
        serializer = FacultyPayoutDetailSerializer(payout, context={'not_counted_sessions': not_counted})
        return Response(serializer.data)


class AdminPayoutPayView(APIView):
    """
    Mark payout as PAID with payment details and proof file upload.
    Checks for stale amounts.
    """
    permission_classes = [IsAuthenticated, IsAdminUserRole]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def post(self, request, pk):
        try:
            payout = FacultyPayout.objects.select_related('faculty').get(pk=pk)
        except FacultyPayout.DoesNotExist:
            return Response({'error': 'Payout not found'}, status=status.HTTP_404_NOT_FOUND)

        serializer = MarkPaidInputSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        data = serializer.validated_data
        amount = data.get('amount')
        paid_date = data.get('paid_date')
        payment_reference = data.get('payment_reference', '')
        payment_mode = data.get('payment_mode', 'BANK_TRANSFER')
        payment_note = data.get('payment_note', '')
        expected_amount = data.get('expected_amount')
        proof_file = request.FILES.get('proof_file')

        try:
            updated_payout = mark_payout_as_paid(
                payout=payout,
                admin_user=request.user,
                paid_date=paid_date,
                payment_reference=payment_reference,
                payment_mode=payment_mode,
                payment_note=payment_note,
                proof_file=proof_file,
                expected_amount=expected_amount,
                amount=amount
            )
            detail_serializer = FacultyPayoutDetailSerializer(updated_payout)
            return Response({
                'message': 'Payout marked as paid successfully.',
                'payout': detail_serializer.data
            }, status=status.HTTP_200_OK)
        except ValidationError as e:
            if hasattr(e, 'message_dict') and 'code' in e.message_dict:
                return Response(e.message_dict, status=status.HTTP_409_CONFLICT)
            return Response({'error': str(e.message if hasattr(e, 'message') else e)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class AdminPayoutMidwayPayView(APIView):
    """
    Disburse a midway / partial payout to faculty before full payout cycle completes.
    Validates that the payment does not exceed the faculty's eligible pending amount.
    """
    permission_classes = [IsAuthenticated, IsAdminUserRole]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def post(self, request, pk):
        try:
            payout = FacultyPayout.objects.select_related('faculty').get(pk=pk)
        except FacultyPayout.DoesNotExist:
            return Response({'error': 'Payout not found'}, status=status.HTTP_404_NOT_FOUND)

        if payout.status == FacultyPayout.APPROVED:
            return Response({'error': 'Cannot make payments on an approved and frozen payout.'}, status=status.HTTP_400_BAD_REQUEST)

        amount_raw = request.data.get('amount')
        if amount_raw is None or str(amount_raw).strip() == '':
            return Response({'error': 'Payment amount is required.'}, status=status.HTTP_400_BAD_REQUEST)

        # Sanitize currency symbols (e.g. ₹, $), commas, and spaces
        clean_amount_str = re.sub(r'[^\d.]', '', str(amount_raw).strip())
        if not clean_amount_str:
            return Response({'error': 'Invalid payment amount format.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            amount = Decimal(clean_amount_str).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
        except Exception:
            return Response({'error': 'Invalid payment amount format.'}, status=status.HTTP_400_BAD_REQUEST)

        paid_date = request.data.get('paid_date')
        payment_reference = request.data.get('payment_reference', '').strip()
        payment_mode = request.data.get('payment_mode', 'BANK_TRANSFER').strip()
        payment_note = request.data.get('payment_note', '').strip()
        proof_file = request.FILES.get('proof_file')

        try:
            txn, updated_payout = record_midway_payout(
                payout=payout,
                admin_user=request.user,
                amount=amount,
                payment_date=paid_date,
                payment_reference=payment_reference,
                payment_mode=payment_mode,
                payment_note=payment_note,
                proof_file=proof_file,
            )
            detail_serializer = FacultyPayoutDetailSerializer(updated_payout)
            txn_serializer = FacultyPayoutTransactionSerializer(txn)
            return Response({
                'message': f'Midway payout of ₹{amount} recorded successfully.',
                'payout': detail_serializer.data,
                'transaction': txn_serializer.data,
            }, status=status.HTTP_201_CREATED)
        except ValidationError as e:
            return Response({'error': str(e.message if hasattr(e, 'message') else e)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class AdminPayoutUndoPayView(APIView):
    """
    Undo payment: Allowed only if payout is PAID and NOT YET APPROVED by faculty.
    """
    permission_classes = [IsAuthenticated, IsAdminUserRole]

    def post(self, request, pk):
        try:
            payout = FacultyPayout.objects.select_related('faculty').get(pk=pk)
        except FacultyPayout.DoesNotExist:
            return Response({'error': 'Payout not found'}, status=status.HTTP_404_NOT_FOUND)

        try:
            reverted_payout = undo_payout_payment(payout, request.user)
            detail_serializer = FacultyPayoutDetailSerializer(reverted_payout)
            return Response({
                'message': 'Payment reverted successfully. Status reset to Ready.',
                'payout': detail_serializer.data
            }, status=status.HTTP_200_OK)
        except ValidationError as e:
            return Response({'error': str(e.message if hasattr(e, 'message') else e)}, status=status.HTTP_400_BAD_REQUEST)


class AdminPayoutAdjustView(APIView):
    """
    Adjust a payout directly:
    - adjustment_type: 'AMOUNT' (override amount)
    - adjustment_type: 'TOTAL_MINUTES' (override total completed minutes)
    - adjustment_type: 'SESSION_MINUTES' (adjust completed minutes of a specific session)
    """
    permission_classes = [IsAuthenticated, IsAdminUserRole]

    def post(self, request, pk):
        try:
            payout = FacultyPayout.objects.select_related('faculty').get(pk=pk)
        except FacultyPayout.DoesNotExist:
            return Response({'error': 'Payout not found'}, status=status.HTTP_404_NOT_FOUND)

        if payout.status == FacultyPayout.APPROVED:
            return Response({'error': 'Cannot adjust an approved payout.'}, status=status.HTTP_400_BAD_REQUEST)

        adjustment_type = request.data.get('adjustment_type', 'AMOUNT').upper()
        reason = request.data.get('reason', '').strip()
        new_amount = request.data.get('new_amount')
        new_minutes = request.data.get('new_minutes')
        session_id = request.data.get('session_id')

        if not reason:
            return Response({'error': 'Reason is mandatory for adjustments.'}, status=status.HTTP_400_BAD_REQUEST)

        target_session = None
        if adjustment_type == 'SESSION_MINUTES':
            if not session_id:
                return Response({'error': 'session_id is required for session minutes adjustment.'}, status=status.HTTP_400_BAD_REQUEST)
            try:
                target_session = Session.objects.get(id=session_id)
            except Session.DoesNotExist:
                return Response({'error': 'Session not found'}, status=status.HTTP_404_NOT_FOUND)

        add_on_minutes = request.data.get('add_on_minutes')
        if add_on_minutes is not None:
            try:
                add_on_val = int(add_on_minutes)
                if adjustment_type == 'SESSION_MINUTES' and target_session:
                    new_minutes = max(0, target_session.effective_completed_minutes + add_on_val)
                elif adjustment_type == 'TOTAL_MINUTES':
                    new_minutes = max(0, payout.total_minutes + add_on_val)
            except (ValueError, TypeError):
                return Response({'error': 'add_on_minutes must be an integer.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            from .services import adjust_faculty_payout
            updated_payout, _ = adjust_faculty_payout(
                payout=payout,
                adjustment_type=adjustment_type,
                reason=reason,
                admin_user=request.user,
                new_amount=new_amount,
                new_minutes=new_minutes,
                session=target_session
            )
            detail_serializer = FacultyPayoutDetailSerializer(updated_payout)
            return Response({
                'message': 'Payout adjusted successfully.',
                'payout': detail_serializer.data
            }, status=status.HTTP_200_OK)
        except ValidationError as e:
            return Response({'error': str(e.message if hasattr(e, 'message') else e)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class AdminPayoutRatesView(APIView):
    """
    List and update faculty hourly rates.
    """
    permission_classes = [IsAuthenticated, IsAdminUserRole]

    def get(self, request):
        # Fetch all faculties
        faculties = User.objects.filter(
            models.Q(role__name__iexact='faculty') |
            models.Q(role__name__iexact='tutor')
        ).order_by('name', 'email')

        # Map existing rates
        rates_map = {r.faculty_id: r for r in FacultyPayoutRate.objects.filter(faculty__in=faculties).select_related('faculty', 'updated_by')}

        results = []
        for faculty in faculties:
            rate_obj = rates_map.get(faculty.id)
            if rate_obj:
                results.append(FacultyPayoutRateSerializer(rate_obj).data)
            else:
                results.append({
                    'id': None,
                    'faculty': faculty.id,
                    'faculty_name': faculty.name or faculty.email,
                    'faculty_email': faculty.email,
                    'hourly_rate': '0.00',
                    'currency': 'INR',
                    'effective_from': None,
                    'updated_by': None,
                    'updated_by_name': '',
                    'created_at': None,
                    'updated_at': None,
                })

        return Response(results)

    def post(self, request):
        faculty_id = request.data.get('faculty')
        hourly_rate = request.data.get('hourly_rate')
        effective_from = request.data.get('effective_from')

        if not faculty_id:
            return Response({'error': 'Faculty ID is required.'}, status=status.HTTP_400_BAD_REQUEST)
        if hourly_rate is None:
            return Response({'error': 'Hourly rate is required.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            rate_val = Decimal(str(hourly_rate))
            if rate_val < Decimal('0.00'):
                return Response({'error': 'Hourly rate cannot be negative.'}, status=status.HTTP_400_BAD_REQUEST)
        except Exception:
            return Response({'error': 'Invalid hourly rate format.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            faculty = User.objects.get(pk=faculty_id)
        except User.DoesNotExist:
            return Response({'error': 'Faculty user not found.'}, status=status.HTTP_404_NOT_FOUND)

        rate_obj, created = FacultyPayoutRate.objects.get_or_create(
            faculty=faculty,
            defaults={
                'hourly_rate': rate_val,
                'effective_from': effective_from or None,
                'created_by': request.user,
                'updated_by': request.user,
            }
        )

        if not created:
            rate_obj.hourly_rate = rate_val
            if effective_from:
                rate_obj.effective_from = effective_from
            rate_obj.updated_by = request.user
            rate_obj.save()

        # Update current month preview payout for this faculty with new rate
        current_month = timezone.now().strftime('%Y-%m')
        preview_payout = FacultyPayout.objects.filter(
            faculty=faculty,
            month=current_month,
            status=FacultyPayout.PREVIEW
        ).first()
        if preview_payout:
            calculate_and_sync_payout(preview_payout)

        return Response(FacultyPayoutRateSerializer(rate_obj).data, status=status.HTTP_200_OK)


class AdminPendingPayoutsCountView(APIView):
    """
    Returns pending count for the sidebar menu badge.
    """
    permission_classes = [IsAuthenticated, IsAdminUserRole]

    def get(self, request):
        now = timezone.now()
        current_month = now.strftime('%Y-%m')
        prev_month = get_previous_month_str(current_month)
        pending_count = FacultyPayout.objects.filter(
            month=prev_month,
            status__in=[FacultyPayout.READY, FacultyPayout.PARTIALLY_PAID],
            remaining_amount__gt=0
        ).count()
        return Response({'pending_count': pending_count, 'month': prev_month})


class AdminPayoutLedgerView(APIView):
    """
    Complete double-entry transaction ledger of all faculty payout movements.
    Tracks earnings, midway payments, adjustments, and final payouts with running balances.
    Filters:
    - faculty_id
    - payout_id
    - transaction_type: EARNING, MIDWAY_PAYMENT, FINAL_PAYOUT, ADJUSTMENT
    - entry_type: CREDIT, DEBIT
    - search: faculty name/email, reference, notes
    - start_date, end_date
    """
    permission_classes = [IsAuthenticated, IsAdminUserRole]

    def get(self, request):
        faculty_id = request.query_params.get('faculty_id')
        payout_id = request.query_params.get('payout_id')
        txn_type = request.query_params.get('transaction_type')
        entry_type = request.query_params.get('entry_type')
        search = request.query_params.get('search', '').strip()
        start_date = request.query_params.get('start_date')
        end_date = request.query_params.get('end_date')

        queryset = FacultyPayoutTransaction.objects.select_related(
            'faculty', 'payout', 'created_by'
        ).all().order_by('-payment_date', '-created_at', '-id')

        if faculty_id:
            queryset = queryset.filter(faculty_id=faculty_id)
        if payout_id:
            queryset = queryset.filter(payout_id=payout_id)
        if txn_type:
            queryset = queryset.filter(transaction_type=txn_type)
        if entry_type:
            queryset = queryset.filter(entry_type=entry_type)
        if start_date:
            queryset = queryset.filter(payment_date__gte=start_date)
        if end_date:
            queryset = queryset.filter(payment_date__lte=end_date)
        if search:
            queryset = queryset.filter(
                models.Q(faculty__name__icontains=search) |
                models.Q(faculty__email__icontains=search) |
                models.Q(payment_reference__icontains=search) |
                models.Q(notes__icontains=search)
            )

        # Summary calculations for current filter scope
        credits_sum = queryset.filter(entry_type=FacultyPayoutTransaction.ENTRY_CREDIT).aggregate(s=models.Sum('amount'))['s'] or Decimal('0.00')
        debits_sum = queryset.filter(entry_type=FacultyPayoutTransaction.ENTRY_DEBIT).aggregate(s=models.Sum('amount'))['s'] or Decimal('0.00')
        midway_sum = queryset.filter(transaction_type=FacultyPayoutTransaction.TRANSACTION_MIDWAY).aggregate(s=models.Sum('amount'))['s'] or Decimal('0.00')
        final_sum = queryset.filter(transaction_type=FacultyPayoutTransaction.TRANSACTION_FINAL).aggregate(s=models.Sum('amount'))['s'] or Decimal('0.00')
        pending_balance = credits_sum - debits_sum

        page = int(request.query_params.get('page', 1))
        page_size = int(request.query_params.get('page_size', 20))
        total_count = queryset.count()
        start = (page - 1) * page_size
        end = start + page_size
        page_records = queryset[start:end]

        serializer = FacultyPayoutTransactionSerializer(page_records, many=True)
        return Response({
            'count': total_count,
            'page': page,
            'page_size': page_size,
            'results': serializer.data,
            'summary': {
                'total_earned': str(credits_sum),
                'total_paid': str(debits_sum),
                'total_midway': str(midway_sum),
                'total_final': str(final_sum),
                'pending_balance': str(pending_balance),
            }
        })


class AdminPayoutTransactionsView(APIView):
    """
    Returns transactions belonging specifically to a monthly payout.
    """
    permission_classes = [IsAuthenticated, IsAdminUserRole]

    def get(self, request, pk):
        try:
            payout = FacultyPayout.objects.get(pk=pk)
        except FacultyPayout.DoesNotExist:
            return Response({'error': 'Payout not found.'}, status=status.HTTP_404_NOT_FOUND)

        transactions = FacultyPayoutTransaction.objects.filter(payout=payout).order_by('payment_date', 'created_at', 'id')
        serializer = FacultyPayoutTransactionSerializer(transactions, many=True)
        return Response(serializer.data)


# ==============================================================================
# FACULTY VIEWS
# ==============================================================================

class FacultyMyPayoutsListView(APIView):
    """
    List faculty's own payouts. Restricted strictly to request.user.
    """
    permission_classes = [IsAuthenticated, IsFacultyUserRole]

    def get(self, request):
        month = request.query_params.get('month', '').strip()
        queryset = FacultyPayout.objects.filter(faculty=request.user).order_by('-month')

        if month:
            queryset = queryset.filter(month=month)

        # For any PREVIEW or READY payouts, ensure calculation is fresh
        for p in queryset:
            if p.status in [FacultyPayout.PREVIEW, FacultyPayout.READY]:
                calculate_and_sync_payout(p)

        queryset = FacultyPayout.objects.filter(faculty=request.user).order_by('-month')
        if month:
            queryset = queryset.filter(month=month)

        serializer = FacultyPayoutListSerializer(queryset, many=True)
        return Response(serializer.data)


class FacultyMyPayoutDetailView(APIView):
    """
    View detail of a payout for the authenticated faculty.
    Strictly forbids accessing another faculty's payout (returns 403 / 404).
    """
    permission_classes = [IsAuthenticated, IsFacultyUserRole]

    def get(self, request, pk):
        try:
            payout = FacultyPayout.objects.select_related('faculty').prefetch_related('lines').get(pk=pk)
        except FacultyPayout.DoesNotExist:
            return Response({'error': 'Payout not found.'}, status=status.HTTP_404_NOT_FOUND)

        if payout.faculty_id != request.user.id:
            return Response({'error': 'You do not have permission to view this payout.'}, status=status.HTTP_403_FORBIDDEN)

        if payout.status in [FacultyPayout.PREVIEW, FacultyPayout.READY]:
            calculate_and_sync_payout(payout)
            payout.refresh_from_db()

        not_counted = get_not_counted_sessions(payout.faculty, payout.month)
        serializer = FacultyPayoutDetailSerializer(payout, context={'not_counted_sessions': not_counted})
        return Response(serializer.data)


class FacultyApprovePayoutView(APIView):
    """
    Faculty approves the payout with optional remarks.
    Status transitions to APPROVED (frozen).
    """
    permission_classes = [IsAuthenticated, IsFacultyUserRole]

    def post(self, request, pk):
        try:
            payout = FacultyPayout.objects.select_related('faculty').get(pk=pk)
        except FacultyPayout.DoesNotExist:
            return Response({'error': 'Payout not found.'}, status=status.HTTP_404_NOT_FOUND)

        if payout.faculty_id != request.user.id:
            return Response({'error': 'You do not have permission to approve this payout.'}, status=status.HTTP_403_FORBIDDEN)

        serializer = FacultyApproveInputSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        remarks = serializer.validated_data.get('remarks', '')

        try:
            approved_payout = approve_payout_by_faculty(
                payout=payout,
                faculty_user=request.user,
                remarks=remarks
            )
            detail_serializer = FacultyPayoutDetailSerializer(approved_payout)
            return Response({
                'message': 'Payout approved successfully. Record is now finalized.',
                'payout': detail_serializer.data
            }, status=status.HTTP_200_OK)
        except ValidationError as e:
            return Response({'error': str(e.message if hasattr(e, 'message') else e)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class FacultyMyLedgerView(APIView):
    """
    Faculty views their own transaction ledger history and running balance.
    Strictly limited to request.user transactions.
    """
    permission_classes = [IsAuthenticated, IsFacultyUserRole]

    def get(self, request):
        base_qs = FacultyPayoutTransaction.objects.filter(faculty=request.user)

        # Lifetime / overall summary for faculty
        credits_sum = base_qs.filter(entry_type=FacultyPayoutTransaction.ENTRY_CREDIT).aggregate(s=models.Sum('amount'))['s'] or Decimal('0.00')
        debits_sum = base_qs.filter(entry_type=FacultyPayoutTransaction.ENTRY_DEBIT).aggregate(s=models.Sum('amount'))['s'] or Decimal('0.00')
        midway_sum = base_qs.filter(transaction_type=FacultyPayoutTransaction.TRANSACTION_MIDWAY).aggregate(s=models.Sum('amount'))['s'] or Decimal('0.00')
        final_sum = base_qs.filter(transaction_type=FacultyPayoutTransaction.TRANSACTION_FINAL).aggregate(s=models.Sum('amount'))['s'] or Decimal('0.00')
        pending_balance = max(Decimal('0.00'), credits_sum - debits_sum)

        queryset = base_qs.order_by('-payment_date', '-created_at', '-id')

        # Filters
        txn_type = request.query_params.get('transaction_type', '').strip()
        entry_type = request.query_params.get('entry_type', '').strip()
        search = request.query_params.get('search', '').strip()
        start_date = request.query_params.get('start_date', '').strip()
        end_date = request.query_params.get('end_date', '').strip()

        if txn_type:
            queryset = queryset.filter(transaction_type=txn_type)
        if entry_type:
            queryset = queryset.filter(entry_type=entry_type)
        if start_date:
            queryset = queryset.filter(payment_date__gte=start_date)
        if end_date:
            queryset = queryset.filter(payment_date__lte=end_date)
        if search:
            queryset = queryset.filter(
                models.Q(notes__icontains=search) |
                models.Q(payment_mode__icontains=search) |
                models.Q(payment_reference__icontains=search)
            )

        page = int(request.query_params.get('page', 1))
        page_size = int(request.query_params.get('page_size', 20))
        total_count = queryset.count()
        start = (page - 1) * page_size
        end = start + page_size
        page_records = queryset[start:end]

        serializer = FacultyPayoutTransactionSerializer(page_records, many=True)
        return Response({
            'count': total_count,
            'page': page,
            'page_size': page_size,
            'results': serializer.data,
            'summary': {
                'total_earned': str(credits_sum),
                'total_paid': str(debits_sum),
                'total_midway': str(midway_sum),
                'total_final': str(final_sum),
                'pending_balance': str(pending_balance),
            }
        })


# ==============================================================================
# SECURE PROOF DOWNLOAD VIEW
# ==============================================================================

class SecureProofDownloadView(APIView):
    """
    Authorized proof file download/view endpoint.
    Only Admin or the payout's Faculty can access this endpoint.
    Returns 403 Forbidden for any other user (Students, Parents, other faculties).
    """
    permission_classes = [IsAuthenticated, IsAdminOrFacultyOwner]

    def get(self, request, pk):
        try:
            payout = FacultyPayout.objects.get(pk=pk)
        except FacultyPayout.DoesNotExist:
            raise Http404("Payout record not found")

        # Object-level permission check
        self.check_object_permissions(request, payout)

        if not payout.proof_file:
            raise Http404("No proof file uploaded for this payout")

        proof_path = payout.proof_file.path
        if not os.path.exists(proof_path):
            raise Http404("Proof file not found on disk")

        content_type, _ = mimetypes.guess_type(proof_path)
        if not content_type:
            content_type = 'application/octet-stream'

        filename = os.path.basename(proof_path)
        response = FileResponse(open(proof_path, 'rb'), content_type=content_type)
        response['Content-Disposition'] = f'inline; filename="{filename}"'
        return response


class SecureTransactionProofDownloadView(APIView):
    """
    Authorized proof file download for payout transactions (midway receipts, etc.).
    Only Admin or the transaction's Faculty can access this endpoint.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        try:
            txn = FacultyPayoutTransaction.objects.select_related('faculty').get(pk=pk)
        except FacultyPayoutTransaction.DoesNotExist:
            raise Http404("Transaction record not found")

        if not (is_admin_user(request.user) or txn.faculty_id == request.user.id):
            return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

        if not txn.proof_file:
            raise Http404("No proof file uploaded for this transaction")

        proof_path = txn.proof_file.path
        if not os.path.exists(proof_path):
            raise Http404("Proof file not found on disk")

        content_type, _ = mimetypes.guess_type(proof_path)
        if not content_type:
            content_type = 'application/octet-stream'

        filename = os.path.basename(proof_path)
        response = FileResponse(open(proof_path, 'rb'), content_type=content_type)
        response['Content-Disposition'] = f'inline; filename="{filename}"'
        return response

