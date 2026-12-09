import os
import html
from django.core.management.base import BaseCommand, CommandError
from django.conf import settings
from notification_manager.models import NotificationTemplate
from notification_manager.session_email_rules import (
    build_changes_block,
    build_credits_block,
    get_deep_link,
)


class Command(BaseCommand):
    help = "Renders a sample session email template to an HTML file for visual review (dev only)."

    def add_arguments(self, parser):
        parser.add_argument("event_type", type=str, help="Event type, e.g. SESSION_BOOKED_ONE_TO_ONE, SESSION_CANCELLED")
        parser.add_argument("--role", type=str, default="student", choices=["student", "faculty", "admin", "parent"], help="Recipient role")
        parser.add_argument("--out", type=str, default=None, help="Output file path (default: preview_<event_type>_<role>.html)")

    def handle(self, *args, **options):
        event_type = options["event_type"].upper()
        role = options["role"].lower()
        out_file = options["out"] or f"preview_{event_type.lower()}_{role}.html"

        template_name = f"{event_type}_EMAIL"
        template = NotificationTemplate.objects.filter(name=template_name).first()
        if not template:
            raise CommandError(f"NotificationTemplate with name '{template_name}' not found.")

        # Sample mock context
        course_subject = "SAT Math - Advanced Algebra"
        session_time = "Tue, 21 Oct 2026, 04:00 PM - 05:00 PM IST"
        duration = "60 minutes"
        mode = "Online (Zoom)"
        location_block = 'Online (Zoom): <a href="https://zoom.us/j/123456789" style="color: #2563eb; font-weight: 600;">Join Meeting</a>'
        actor_info = "Dr. Jane Smith (faculty)"
        changes_block = build_changes_block({
            "start_at": ("Tue, 21 Oct 2026, 03:00 PM IST", "Tue, 21 Oct 2026, 04:00 PM IST"),
            "location": ("Room 101", "Room 202"),
        })
        credits_block = build_credits_block(event_type, role, credits_charged=40)
        portal_link = get_deep_link(role, 1)

        intro_lines = {
            "SESSION_BOOKED_ONE_TO_ONE": {
                "student": "A new 1 on 1 tutoring session has been scheduled for you.",
                "faculty": "A new 1 on 1 tutoring session has been booked with you.",
                "admin": "A 1 on 1 tutoring session has been booked on TSTP.",
                "parent": "A new 1 on 1 tutoring session has been scheduled for your student.",
            },
            "SESSION_GROUP_SCHEDULED": {
                "student": "You have been enrolled in a scheduled group session.",
                "faculty": "A new group session has been scheduled for you to conduct.",
                "admin": "A new group session has been scheduled on TSTP.",
                "parent": "Your student has been enrolled in a scheduled group session.",
            },
            "SESSION_UPDATED": {
                "student": "Your tutoring session details have been updated.",
                "faculty": "Details for your assigned tutoring session have been updated.",
                "admin": "A tutoring session has been updated on TSTP.",
                "parent": "Your student's tutoring session details have been updated.",
            },
            "SESSION_CANCELLED": {
                "student": "Your tutoring session has been cancelled.",
                "faculty": "Your scheduled tutoring session has been cancelled.",
                "admin": "A tutoring session has been cancelled on TSTP.",
                "parent": "Your student's tutoring session has been cancelled.",
            },
            "GROUP_PARTICIPANT_ADDED": {
                "student": "You have been added as a participant to the following group session.",
                "faculty": "A new participant has been added to your group session.",
                "admin": "A participant has been added to a group session.",
                "parent": "Your student has been added as a participant to the following group session.",
            },
            "GROUP_PARTICIPANT_REMOVED": {
                "student": "You have been removed from the following group session.",
                "faculty": "A participant has been removed from your group session.",
                "admin": "A participant has been removed from a group session.",
                "parent": "Your student has been removed from the following group session.",
            },
            "SESSION_REQUEST_RAISED": {
                "student": "Your session access request has been submitted.",
                "admin": "A new session access request has been submitted and is awaiting your review.",
            },
            "SESSION_REQUEST_DECIDED": {
                "student": "Great news! Your request to join the group session has been approved, and you have been added to the session.",
                "admin": "A session access request decision has been recorded.",
            },
        }

        event_intros = intro_lines.get(event_type, {})
        intro_text = event_intros.get(role, f"Sample notification for {role}: Details regarding your session.")

        context = {
            "%GREETING%": f"Dear Sample {role.capitalize()},",
            "%INTRO_LINE%": intro_text,
            "%COURSE_SUBJECT%": html.escape(course_subject),
            "%SESSION_TIME%": session_time,
            "%DURATION%": duration,
            "%MODE%": mode,
            "%LOCATION_BLOCK%": location_block,
            "%ACTOR_INFO%": html.escape(actor_info),
            "%CHANGES_BLOCK%": changes_block if "UPDATE" in event_type else "",
            "%CREDITS_BLOCK%": credits_block,
            "%NOTE_BLOCK%": '<div class="notes-box"><strong>Sample Note:</strong> Please review this session.</div>',
            "%PORTAL_LINK%": portal_link,
            "%REQUEST_STATUS%": "APPROVED",
        }

        subject = template.subject
        html_body = template.description

        for key, val in context.items():
            subject = subject.replace(key, str(val))
            html_body = html_body.replace(key, str(val))

        output_path = os.path.abspath(out_file)
        with open(output_path, "w", encoding="utf-8") as f:
            f.write(html_body)

        self.stdout.write(self.style.SUCCESS(f"Rendered email preview to {output_path}"))
        self.stdout.write(f"Subject: {subject}")
