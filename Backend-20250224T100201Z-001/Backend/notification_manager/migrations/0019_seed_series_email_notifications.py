from django.db import migrations, connection


def reset_sequences():
    if connection.vendor == 'postgresql':
        with connection.cursor() as cursor:
            cursor.execute("""
                SELECT setval(pg_get_serial_sequence('"notification_manager_notification"','id'), coalesce(max("id"), 1), max("id") IS NOT null) FROM "notification_manager_notification";
                SELECT setval(pg_get_serial_sequence('"notification_manager_notificationtemplate"','id'), coalesce(max("id"), 1), max("id") IS NOT null) FROM "notification_manager_notificationtemplate";
                SELECT setval(pg_get_serial_sequence('"notification_manager_notificationchannel"','id'), coalesce(max("id"), 1), max("id") IS NOT null) FROM "notification_manager_notificationchannel";
            """)


def seed_series_notifications(apps, schema_editor):
    reset_sequences()
    Notification = apps.get_model('notification_manager', 'Notification')
    NotificationTemplate = apps.get_model('notification_manager', 'NotificationTemplate')
    NotificationChannel = apps.get_model('notification_manager', 'NotificationChannel')

    CATEGORY_SESSION = "SESSION"
    CHANNEL_EMAIL = "EMAIL"

    WILDCARDS = [
        "%GREETING%",
        "%INTRO_LINE%",
        "%COURSE_SUBJECT%",
        "%SESSION_TYPE%",
        "%SERIES_PATTERN%",
        "%OCCURRENCE_DATES%",
        "%DURATION%",
        "%MODE%",
        "%LOCATION_BLOCK%",
        "%ACTOR_INFO%",
        "%CHANGES_BLOCK%",
        "%CREDITS_BLOCK%",
        "%NOTE_BLOCK%",
        "%PORTAL_LINK%",
    ]

    HTML_BODY = """<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; color: #1e293b; background: #f8fafc; margin: 0; padding: 24px;">
  <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; padding: 28px;">
    <p style="font-size: 15px; margin: 0 0 12px;">%GREETING%</p>
    <p style="font-size: 15px; margin: 0 0 18px;">%INTRO_LINE%</p>
    <table style="width: 100%; border-collapse: collapse; margin-bottom: 16px; font-size: 14px;">
      <tr><td style="padding: 6px 0; color: #64748b; width: 150px;">Course &amp; Subject:</td><td style="padding: 6px 0; font-weight: 600;">%COURSE_SUBJECT%</td></tr>
      <tr><td style="padding: 6px 0; color: #64748b;">Session Type:</td><td style="padding: 6px 0;">%SESSION_TYPE%</td></tr>
      <tr><td style="padding: 6px 0; color: #64748b;">Schedule Pattern:</td><td style="padding: 6px 0; font-weight: 600;">%SERIES_PATTERN%</td></tr>
      <tr><td style="padding: 6px 0; color: #64748b;">Duration:</td><td style="padding: 6px 0;">%DURATION%</td></tr>
      <tr><td style="padding: 6px 0; color: #64748b;">Mode:</td><td style="padding: 6px 0;">%MODE%</td></tr>
      <tr><td style="padding: 6px 0; color: #64748b;">%LOCATION_LABEL%:</td><td style="padding: 6px 0;">%LOCATION_BLOCK%</td></tr>
      <tr><td style="padding: 6px 0; color: #64748b; vertical-align: top;">Dates:</td><td style="padding: 6px 0;">%OCCURRENCE_DATES%</td></tr>
      <tr><td style="padding: 6px 0; color: #64748b;">Updated By:</td><td style="padding: 6px 0;">%ACTOR_INFO%</td></tr>
    </table>
    %CHANGES_BLOCK%
    %CREDITS_BLOCK%
    %NOTE_BLOCK%
    <div style="margin-top: 22px;">
      <a href="%PORTAL_LINK%" style="display: inline-block; background: #f59e0b; color: #ffffff; text-decoration: none; font-weight: 600; padding: 10px 20px; border-radius: 8px;">View in TSTP Portal</a>
    </div>
  </div>
</body>
</html>"""

    EVENTS = [
        ("SERIES_SCHEDULED", "SERIES_SCHEDULED_EMAIL", "[TSTP] Recurring Series Scheduled: %COURSE_SUBJECT% (%SERIES_PATTERN%)"),
        ("SERIES_UPDATED", "SERIES_UPDATED_EMAIL", "[TSTP] Recurring Series Updated: %COURSE_SUBJECT% (%SERIES_PATTERN%)"),
        ("SERIES_CANCELLED", "SERIES_CANCELLED_EMAIL", "[TSTP] Recurring Series Cancelled: %COURSE_SUBJECT% (%SERIES_PATTERN%)"),
    ]

    for notif_name, template_name, subject in EVENTS:
        notif, created = Notification.objects.get_or_create(
            name=notif_name,
            defaults={'category': CATEGORY_SESSION}
        )
        if not created and notif.category != CATEGORY_SESSION:
            notif.category = CATEGORY_SESSION
            notif.save(update_fields=['category'])

        NotificationTemplate.objects.update_or_create(
            name=template_name,
            defaults={
                'wildcards': WILDCARDS,
                'subject': subject,
                'description': HTML_BODY,
            }
        )

        NotificationChannel.objects.get_or_create(
            channel_name=CHANNEL_EMAIL,
            template_name=template_name,
            defaults={'notification': notif}
        )
    reset_sequences()


def unseed_series_notifications(apps, schema_editor):
    Notification = apps.get_model('notification_manager', 'Notification')
    NotificationTemplate = apps.get_model('notification_manager', 'NotificationTemplate')
    NotificationChannel = apps.get_model('notification_manager', 'NotificationChannel')

    EVENTS = [
        ("SERIES_SCHEDULED", "SERIES_SCHEDULED_EMAIL"),
        ("SERIES_UPDATED", "SERIES_UPDATED_EMAIL"),
        ("SERIES_CANCELLED", "SERIES_CANCELLED_EMAIL"),
    ]
    for notif_name, template_name in EVENTS:
        NotificationChannel.objects.filter(channel_name="EMAIL", template_name=template_name).delete()
        NotificationTemplate.objects.filter(name=template_name).delete()
        Notification.objects.filter(name=notif_name).delete()
    reset_sequences()


class Migration(migrations.Migration):

    dependencies = [
        ('notification_manager', '0018_seed_session_email_notifications'),
    ]

    operations = [
        migrations.RunPython(seed_series_notifications, unseed_series_notifications),
    ]
