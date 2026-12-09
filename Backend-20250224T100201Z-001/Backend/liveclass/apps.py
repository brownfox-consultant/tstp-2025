from django.apps import AppConfig


class LiveclassConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'liveclass'
    verbose_name = 'Live Class & Recordings'

    def ready(self):
        # 1. Connect signal receivers
        import liveclass.signals  # noqa

        # 2. Register capacity validator with tutoring app
        try:
            from tutoring.validators import register_pre_booking_validator
            from liveclass.zoom.host_pool import validate_zoom_host_capacity
            register_pre_booking_validator(validate_zoom_host_capacity)
        except ImportError:
            pass
