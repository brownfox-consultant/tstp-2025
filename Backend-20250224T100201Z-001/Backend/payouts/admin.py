from django.contrib import admin
from .models import FacultyPayoutRate, FacultyPayout, FacultyPayoutLine


@admin.register(FacultyPayoutRate)
class FacultyPayoutRateAdmin(admin.ModelAdmin):
    list_display = ('id', 'faculty', 'hourly_rate', 'currency', 'effective_from', 'updated_at')
    search_fields = ('faculty__name', 'faculty__email')


class FacultyPayoutLineInline(admin.TabularInline):
    model = FacultyPayoutLine
    extra = 0
    readonly_fields = ('line_type', 'session', 'session_date', 'course_subject_name', 'session_type', 'minutes', 'refund_request', 'student_name', 'refund_reason', 'is_carryover', 'created_at')


@admin.register(FacultyPayout)
class FacultyPayoutAdmin(admin.ModelAdmin):
    list_display = ('id', 'faculty', 'month', 'status', 'total_minutes', 'deduction_minutes', 'payable_minutes', 'hourly_rate_snapshot', 'amount', 'paid_date')
    list_filter = ('month', 'status')
    search_fields = ('faculty__name', 'faculty__email')
    inlines = [FacultyPayoutLineInline]


@admin.register(FacultyPayoutLine)
class FacultyPayoutLineAdmin(admin.ModelAdmin):
    list_display = ('id', 'payout', 'line_type', 'session_date', 'minutes', 'student_name', 'is_carryover')
    list_filter = ('line_type', 'is_carryover')
