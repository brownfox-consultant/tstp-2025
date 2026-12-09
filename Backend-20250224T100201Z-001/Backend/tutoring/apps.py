from django.apps import AppConfig


class TutoringConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'tutoring'

    def ready(self):
        # Connect receiver for one_to_one_enabled signal
        from course_manager.signals import one_to_one_enabled
        from .services import grant_opening_credits
        from .constants import DEFAULT_OPENING_CREDITS

        def on_one_to_one_enabled(sender, student, opening_credits=None, **kwargs):
            if student:
                amount = opening_credits if opening_credits is not None else DEFAULT_OPENING_CREDITS
                if amount and amount > 0:
                    grant_opening_credits(student, amount=amount)

        one_to_one_enabled.connect(on_one_to_one_enabled, weak=False)

