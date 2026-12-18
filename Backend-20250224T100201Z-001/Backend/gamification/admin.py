from django.contrib import admin

from .models import (
    FullLengthStarRange,
    PracticeStarRule,
    StarLedgerEntry,
    StarRedemption,
    StarSettings,
)


@admin.register(StarSettings)
class StarSettingsAdmin(admin.ModelAdmin):
    list_display = ("id", "max_stars", "practice_min_questions", "updated_at")


@admin.register(FullLengthStarRange)
class FullLengthStarRangeAdmin(admin.ModelAdmin):
    list_display = ("category", "min_score", "max_score", "stars", "updated_at")
    list_filter = ("category",)
    ordering = ("category", "min_score")


@admin.register(PracticeStarRule)
class PracticeStarRuleAdmin(admin.ModelAdmin):
    list_display = ("mode_key", "label", "award_type", "stars", "is_active", "updated_at")


@admin.register(StarLedgerEntry)
class StarLedgerEntryAdmin(admin.ModelAdmin):
    list_display = ("id", "student", "entry_type", "source_type", "stars", "stars_before_cap", "rule_label", "period_anchor_at", "created_at")
    list_filter = ("entry_type", "source_type")
    search_fields = ("student__name", "student__email", "idempotency_key", "rule_label")
    readonly_fields = ("created_at",)


@admin.register(StarRedemption)
class StarRedemptionAdmin(admin.ModelAdmin):
    list_display = ("id", "student", "stars_requested", "status", "reviewed_by", "reviewed_at", "created_at")
    list_filter = ("status",)
    search_fields = ("student__name", "student__email", "reward_note", "admin_note")
    readonly_fields = ("created_at", "updated_at")
