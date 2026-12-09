from django.apps import AppConfig


class CalendarSyncConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'calendarsync'
    verbose_name = 'Google Calendar Sync'

    def ready(self):
        from .signals import register_signal_handlers
        register_signal_handlers()
