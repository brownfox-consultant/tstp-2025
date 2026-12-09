from django.db import migrations


def update_session_email_templates_ui(apps, schema_editor):
    Notification = apps.get_model('notification_manager', 'Notification')
    NotificationTemplate = apps.get_model('notification_manager', 'NotificationTemplate')
    NotificationChannel = apps.get_model('notification_manager', 'NotificationChannel')

    COMMON_STYLES = """
<style>
  body {
    margin: 0;
    padding: 0;
    background-color: #f4f6f8;
    font-family: Arial, Helvetica, sans-serif;
    color: #333333;
  }
  .details-table {
    width: 100%;
    border-collapse: collapse;
    margin: 20px 0;
    border: 1px solid #e5e7eb;
    border-radius: 5px;
  }
  .details-table td {
    padding: 10px 12px;
    border-bottom: 1px solid #e5e7eb;
    font-size: 14px;
    line-height: 1.5;
    vertical-align: top;
  }
  .details-table tr:last-child td {
    border-bottom: none;
  }
  .details-table .label {
    background-color: #f9fafb;
    width: 160px;
    font-weight: 700;
    color: #1f2937;
  }
  .details-table .val {
    color: #333333;
    font-weight: 500;
  }
  .changes-box {
    background-color: #f9fafb;
    border: 1px solid #e5e7eb;
    border-left: 3px solid #f59403;
    border-radius: 5px;
    padding: 12px 16px;
    margin: 16px 0;
    font-size: 14px;
    color: #1f2937;
  }
  .changes-title {
    font-weight: 700;
    color: #1f2937;
    margin-bottom: 6px;
  }
  .credits-box {
    background-color: #f9fafb;
    border: 1px solid #e5e7eb;
    border-left: 3px solid #f59403;
    border-radius: 5px;
    padding: 12px 16px;
    margin: 16px 0;
    font-size: 14px;
    color: #1f2937;
    font-weight: 600;
  }
  .notes-box {
    background-color: #fef2f2;
    border: 1px solid #fecaca;
    border-left: 3px solid #ef4444;
    border-radius: 5px;
    padding: 12px 16px;
    margin: 16px 0;
    font-size: 14px;
    color: #991b1b;
  }
  .btn-wrapper {
    text-align: center;
    margin: 24px 0 10px 0;
  }
  .btn {
    display: inline-block;
    background-color: #f59403;
    color: #ffffff !important;
    text-decoration: none;
    padding: 11px 26px;
    border-radius: 6px;
    font-weight: 700;
    font-size: 14px;
  }
</style>"""

    def wrap_card(header_title, rows_html):
        return f"""<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{header_title}</title>
{COMMON_STYLES}
</head>
<body style="margin:0; padding:0; background:#f4f6f8; font-family:Arial, Helvetica, sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f6f8; padding:30px 0;">
  <tr>
    <td align="center">
      <table width="650" cellpadding="0" cellspacing="0" border="0" style="background:#ffffff; border-radius:8px; overflow:hidden; max-width:100%;">
        <!-- Header -->
        <tr>
          <td style="background:#1f2937; padding:25px 30px; color:#ffffff;">
            <h2 style="margin:0; font-size:22px; font-weight:700; color:#ffffff;">
              {header_title}
            </h2>
          </td>
        </tr>
        <!-- Content -->
        <tr>
          <td style="padding:30px; color:#333333;">
            <p style="font-size:16px; margin:0 0 12px 0;">
              %GREETING%
            </p>
            <p style="font-size:15px; line-height:1.6; margin:0 0 20px 0;">
              %INTRO_LINE%
            </p>

            <h3 style="margin:24px 0 10px 0; color:#1f2937; font-size:16px;">
              Session Details
            </h3>
            <table class="details-table" width="100%" cellpadding="8" cellspacing="0" border="0">
              {rows_html}
            </table>

            %CHANGES_BLOCK%
            %CREDITS_BLOCK%
            %NOTE_BLOCK%

            <div class="btn-wrapper" style="text-align:center; margin:24px 0 10px 0;">
              <a href="%PORTAL_LINK%" class="btn" target="_blank" rel="noopener noreferrer">View in TSTP Portal</a>
            </div>

            <p style="font-size:15px; margin:25px 0 0 0; color:#333333;">
              Regards,<br>
              <strong>TSTP Team</strong>
            </p>
          </td>
        </tr>
        <!-- Footer -->
        <tr>
          <td style="background:#f9fafb; padding:15px 30px; text-align:center; color:#777777; font-size:12px;">
            This is an automated notification from TSTP.
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>"""

    SESSION_ROWS = """
              <tr><td class="label">Subject:</td><td class="val">%COURSE_SUBJECT%</td></tr>
              <tr><td class="label">Session Type:</td><td class="val">%SESSION_TYPE%</td></tr>
              %SESSION_ID_ROW%
              <tr><td class="label">Date &amp; Time:</td><td class="val">%SESSION_TIME%</td></tr>
              <tr><td class="label">Duration:</td><td class="val">%DURATION%</td></tr>
              <tr><td class="label">Mode:</td><td class="val">%MODE%</td></tr>
              <tr><td class="label">%LOCATION_LABEL%:</td><td class="val">%LOCATION_BLOCK%</td></tr>
              <tr><td class="label">Action by:</td><td class="val">%ACTOR_INFO%</td></tr>"""

    SERIES_ROWS = """
              <tr><td class="label">Subject:</td><td class="val">%COURSE_SUBJECT%</td></tr>
              <tr><td class="label">Session Type:</td><td class="val">%SESSION_TYPE%</td></tr>
              <tr><td class="label">Duration:</td><td class="val">%DURATION%</td></tr>
              <tr><td class="label">Mode:</td><td class="val">%MODE%</td></tr>
              <tr><td class="label">%LOCATION_LABEL%:</td><td class="val">%LOCATION_BLOCK%</td></tr>
              <tr><td class="label">Dates:</td><td class="val">%OCCURRENCE_DATES%</td></tr>
              <tr><td class="label">Action by:</td><td class="val">%ACTOR_INFO%</td></tr>"""

    REQUEST_ROWS = """
              <tr><td class="label">Subject:</td><td class="val">%COURSE_SUBJECT%</td></tr>
              <tr><td class="label">Request Status:</td><td class="val">%REQUEST_STATUS%</td></tr>
              <tr><td class="label">Action by:</td><td class="val">%ACTOR_INFO%</td></tr>"""

    SESSION_TEMPLATES = {
        "SESSION_BOOKED_ONE_TO_ONE_EMAIL": wrap_card("Session Scheduled", SESSION_ROWS),
        "SESSION_GROUP_SCHEDULED_EMAIL": wrap_card("Group Session Scheduled", SESSION_ROWS),
        "SESSION_UPDATED_EMAIL": wrap_card("Session Updated", SESSION_ROWS),
        "SESSION_CANCELLED_EMAIL": wrap_card("Session Cancelled", SESSION_ROWS),
        "GROUP_PARTICIPANT_ADDED_EMAIL": wrap_card("Added to Group Session", SESSION_ROWS),
        "GROUP_PARTICIPANT_REMOVED_EMAIL": wrap_card("Removed from Group Session", SESSION_ROWS),
        "SESSION_REQUEST_RAISED_EMAIL": wrap_card("Session Request Raised", REQUEST_ROWS),
        "SESSION_REQUEST_DECIDED_EMAIL": wrap_card("Session Request Update", REQUEST_ROWS),
        "SERIES_SCHEDULED_EMAIL": wrap_card("Recurring Sessions Scheduled", SERIES_ROWS),
        "SERIES_UPDATED_EMAIL": wrap_card("Recurring Sessions Updated", SERIES_ROWS),
        "SERIES_CANCELLED_EMAIL": wrap_card("Recurring Sessions Cancelled", SERIES_ROWS),
    }

    for tpl_name, html_body in SESSION_TEMPLATES.items():
        NotificationTemplate.objects.filter(name=tpl_name).update(description=html_body)

    # Seed RECURRING_SESSION_REMINDER notification + template + channel
    reminder_html = wrap_card("Upcoming Session Reminder", SESSION_ROWS)
    reminder_tpl, _ = NotificationTemplate.objects.update_or_create(
        name="RECURRING_SESSION_REMINDER_EMAIL",
        defaults={
            "subject": "[TSTP] Reminder: Upcoming Session Tomorrow — %COURSE_SUBJECT% (%SESSION_TIME%)",
            "description": reminder_html,
            "wildcards": [
                "%GREETING%",
                "%INTRO_LINE%",
                "%COURSE_SUBJECT%",
                "%SESSION_TYPE%",
                "%SESSION_ID_ROW%",
                "%SESSION_TIME%",
                "%DURATION%",
                "%MODE%",
                "%LOCATION_LABEL%",
                "%LOCATION_BLOCK%",
                "%ACTOR_INFO%",
                "%CHANGES_BLOCK%",
                "%CREDITS_BLOCK%",
                "%NOTE_BLOCK%",
                "%PORTAL_LINK%",
            ],
        },
    )

    notif, _ = Notification.objects.get_or_create(
        name="RECURRING_SESSION_REMINDER",
        defaults={
            "category": "SESSION",
        },
    )
    NotificationChannel.objects.get_or_create(
        channel_name="EMAIL",
        template_name="RECURRING_SESSION_REMINDER_EMAIL",
        defaults={"notification": notif},
    )


class Migration(migrations.Migration):

    dependencies = [
        ('notification_manager', '0020_update_series_email_templates'),
    ]

    operations = [
        migrations.RunPython(update_session_email_templates_ui, migrations.RunPython.noop),
    ]
