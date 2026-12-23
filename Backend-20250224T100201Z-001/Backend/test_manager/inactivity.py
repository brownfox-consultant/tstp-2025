from zoneinfo import ZoneInfo

from django.conf import settings
from django.utils import timezone
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from sTest.permissions import IsStudent
from test_manager.models import PracticeTest


def format_practice_inactivity_label(inactive_days):
    """Map inactive day count (> 5) to a clear duration label."""
    if inactive_days <= 5:
        return None
    if inactive_days < 7:
        return f"{inactive_days} days without a test"
    if inactive_days < 14:
        return "1 week without a test"
    if inactive_days < 21:
        return "2 weeks without a test"
    if inactive_days < 28:
        return "3 weeks without a test"
    if inactive_days < 30:
        return "4 weeks without a test"
    if inactive_days < 60:
        return "1 month without a test"
    months = inactive_days // 30
    return f"{months} months without a test"


def compute_practice_test_inactivity(student, reference_dt=None):
    """Compute practice test inactivity days and alert status for a student."""
    tz_name = getattr(settings, "TIME_ZONE", "Asia/Kolkata") or "Asia/Kolkata"
    tz = ZoneInfo(tz_name)
    now_local = timezone.localtime(reference_dt or timezone.now(), tz)

    last_pt = (
        PracticeTest.objects.filter(student=student)
        .order_by("-created_at", "-id")
        .only("id", "created_at")
        .first()
    )

    if last_pt is not None:
        has_attempted = True
        last_attempt_at = timezone.localtime(last_pt.created_at, tz)
        ref_local = last_attempt_at
    else:
        has_attempted = False
        last_attempt_at = None
        ref_dt = getattr(student, "created_at", None)
        ref_local = timezone.localtime(ref_dt, tz) if ref_dt else now_local

    inactive_days = max(0, (now_local.date() - ref_local.date()).days)
    duration_label = format_practice_inactivity_label(inactive_days)

    return {
        "has_attempted": has_attempted,
        "last_attempt_at": last_attempt_at.isoformat() if last_attempt_at else None,
        "inactive_days": inactive_days,
        "show_alert": duration_label is not None,
        "duration_label": duration_label,
    }


class PracticeTestInactivityAPIView(APIView):
    """Return days elapsed and alert label since the student's latest Practice Test."""

    permission_classes = [IsStudent]

    def get(self, request):
        return Response(
            compute_practice_test_inactivity(request.user),
            status=status.HTTP_200_OK,
        )
