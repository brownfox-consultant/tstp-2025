from django.apps import AppConfig


class NotificationManagerConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "notification_manager"

    def ready(self):
        try:
            import notification_manager.signals  # noqa
        except Exception:
            pass

