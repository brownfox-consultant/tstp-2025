from django.contrib import admin
from .models import EmailDeliveryLog

@admin.register(EmailDeliveryLog)
class EmailDeliveryLogAdmin(admin.ModelAdmin):
    list_display = ("id", "event_type", "reference_type", "reference_id", "recipient_email", "status", "skip_reason", "attempts", "created_at", "sent_at")
    list_filter = ("event_type", "reference_type", "status", "created_at")
    search_fields = ("recipient_email", "idempotency_key", "subject", "reference_id")
    readonly_fields = [f.name for f in EmailDeliveryLog._meta.fields]

    def has_add_permission(self, request):
        return False

    def has_delete_permission(self, request, obj=None):
        return False

