from django.core.management.base import BaseCommand
from django.core.mail import send_mail
from django.conf import settings


class Command(BaseCommand):
    help = "Sends a test email to verify SMTP configuration and credentials."

    def add_arguments(self, parser):
        parser.add_argument(
            "--to",
            type=str,
            required=True,
            help="Recipient email address to send the test email to.",
        )

    def handle(self, *args, **options):
        recipient = options["to"].strip()
        from_email = getattr(settings, "EMAIL_HOST_USER", None) or getattr(settings, "DEFAULT_FROM_EMAIL", None)
        host = getattr(settings, "EMAIL_HOST", "smtp.gmail.com")
        port = getattr(settings, "EMAIL_PORT", 587)

        self.stdout.write(self.style.NOTICE(f"--- Testing Email Dispatch ---"))
        self.stdout.write(f"SMTP Host: {host}:{port}")
        self.stdout.write(f"From: {from_email}")
        self.stdout.write(f"To: {recipient}")
        self.stdout.write("Connecting and sending...")

        try:
            res = send_mail(
                subject="TSTP Test Email — SMTP Configuration Verified",
                message=(
                    "Hello!\n\n"
                    "This is a confirmation that your email credentials and SMTP settings "
                    "are configured correctly and working in the TSTP application.\n\n"
                    f"Sent from: {from_email}\n"
                    f"Sent to: {recipient}\n"
                ),
                from_email=from_email,
                recipient_list=[recipient],
                fail_silently=False,
            )
            if res:
                self.stdout.write(self.style.SUCCESS(f"✅ Email sent successfully to {recipient}!"))
            else:
                self.stdout.write(self.style.WARNING("⚠️ Email send returned 0."))
        except Exception as e:
            self.stdout.write(self.style.ERROR(f"❌ Failed to send email:\n{e}"))
