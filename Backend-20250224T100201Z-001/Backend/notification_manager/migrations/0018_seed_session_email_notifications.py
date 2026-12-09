from django.db import migrations, connection

def reset_sequences():
    if connection.vendor == 'postgresql':
        with connection.cursor() as cursor:
            cursor.execute("""
                SELECT setval(pg_get_serial_sequence('"notification_manager_notification"','id'), coalesce(max("id"), 1), max("id") IS NOT null) FROM "notification_manager_notification";
                SELECT setval(pg_get_serial_sequence('"notification_manager_notificationtemplate"','id'), coalesce(max("id"), 1), max("id") IS NOT null) FROM "notification_manager_notificationtemplate";
                SELECT setval(pg_get_serial_sequence('"notification_manager_notificationchannel"','id'), coalesce(max("id"), 1), max("id") IS NOT null) FROM "notification_manager_notificationchannel";
            """)

def seed_session_notifications(apps, schema_editor):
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
        "%SESSION_ID_ROW%",
        "%SESSION_TIME%",
        "%DURATION%",
        "%MODE%",
        "%LOCATION_BLOCK%",
        "%ACTOR_INFO%",
        "%CHANGES_BLOCK%",
        "%CREDITS_BLOCK%",
        "%NOTE_BLOCK%",
        "%PORTAL_LINK%",
        "%REQUEST_STATUS%",
    ]

    BASE_HTML_TEMPLATE = """<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>TSTP Notification</title>
<style>
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    background-color: #ffffff;
    margin: 0;
    padding: 0;
    color: #1e293b;
    -webkit-font-smoothing: antialiased;
  }
  .wrapper {
    width: 100%;
    background-color: #ffffff;
    margin: 0;
    padding: 0;
  }
  .top-accent {
    height: 4px;
    background-color: #f59403;
    width: 100%;
  }
  .container {
    max-width: 680px;
    margin: 0 auto;
    background-color: #ffffff;
    padding: 0 24px;
  }
  .header {
    text-align: center;
    padding: 36px 0 24px 0;
    border-bottom: 1px solid #f1f5f9;
  }
  .header img {
    width: 270px;
    max-width: 100%;
    height: auto;
    display: block;
    margin: 0 auto;
    border: 0;
  }
  .content {
    padding: 32px 0 24px 0;
  }
  .greeting {
    font-size: 18px;
    font-weight: 700;
    color: #0f172a;
    margin: 0 0 12px 0;
    line-height: 1.4;
  }
  .intro {
    font-size: 15px;
    line-height: 1.6;
    color: #334155;
    margin: 0 0 24px 0;
  }
  .details-table {
    width: 100%;
    border-collapse: collapse;
    margin: 20px 0 28px 0;
  }
  .details-table tr {
    border-bottom: 1px solid #f1f5f9;
  }
  .details-table td {
    padding: 12px 0;
    vertical-align: top;
    font-size: 14px;
    line-height: 1.5;
  }
  .details-table .label {
    font-weight: 700;
    color: #0f172a;
    width: 140px;
  }
  .details-table .val {
    color: #0f172a;
    font-weight: 700;
  }
  .changes-box {
    background-color: #f8fafc;
    border-left: 3px solid #f59403;
    border-radius: 4px;
    padding: 14px 18px;
    margin: 20px 0;
    font-size: 14px;
    color: #1e293b;
  }
  .changes-title {
    font-weight: 700;
    color: #0f172a;
    margin-bottom: 8px;
    font-size: 14px;
  }
  .credits-box {
    background-color: #f8fafc;
    border-left: 3px solid #f59403;
    border-radius: 4px;
    padding: 14px 18px;
    margin: 20px 0;
    font-size: 14px;
    color: #1e293b;
    font-weight: 600;
  }
  .notes-box {
    background-color: #fef2f2;
    border-left: 3px solid #ef4444;
    border-radius: 4px;
    padding: 14px 18px;
    margin: 20px 0;
    font-size: 14px;
    color: #991b1b;
  }
  .btn-wrapper {
    text-align: center;
    margin: 36px 0 28px 0;
  }
  .btn {
    display: inline-block;
    background-color: #f59403;
    color: #ffffff !important;
    text-decoration: none;
    padding: 13px 36px;
    border-radius: 6px;
    font-weight: 600;
    font-size: 14px;
    letter-spacing: 0.2px;
  }
  .footer {
    border-top: 1px solid #f1f5f9;
    padding: 28px 0 36px 0;
    text-align: center;
    font-size: 12px;
    color: #94a3b8;
    line-height: 1.6;
  }
  .footer p {
    margin: 0;
  }
  .footer .brand {
    font-weight: 600;
    color: #64748b;
    margin-bottom: 4px;
  }
</style>
</head>
<body>
<div class="wrapper">
  <div class="top-accent"></div>
  <div class="container">
    <div class="header">
      <img src="cid:tstp_logo" alt="The Smart Test Prep" width="270" />
    </div>
    <div class="content">
      <div class="greeting">%GREETING%</div>
      <div class="intro">%INTRO_LINE%</div>

      <table class="details-table" role="presentation" cellpadding="0" cellspacing="0">
        <tr><td class="label" style="font-weight: 700; color: #0f172a;">Subject:</td><td class="val" style="font-weight: 700; color: #0f172a;">%COURSE_SUBJECT%</td></tr>
        <tr><td class="label" style="font-weight: 700; color: #0f172a;">Session Type:</td><td class="val" style="font-weight: 700; color: #0f172a;">%SESSION_TYPE%</td></tr>
        %SESSION_ID_ROW%
        <tr><td class="label" style="font-weight: 700; color: #0f172a;">Date & Time:</td><td class="val" style="font-weight: 700; color: #0f172a;">%SESSION_TIME%</td></tr>
        <tr><td class="label" style="font-weight: 700; color: #0f172a;">Duration:</td><td class="val" style="font-weight: 700; color: #0f172a;">%DURATION%</td></tr>
        <tr><td class="label" style="font-weight: 700; color: #0f172a;">Mode:</td><td class="val" style="font-weight: 700; color: #0f172a;">%MODE%</td></tr>
        <tr><td class="label" style="font-weight: 700; color: #0f172a;">%LOCATION_LABEL%:</td><td class="val" style="font-weight: 700; color: #0f172a;">%LOCATION_BLOCK%</td></tr>
        <tr><td class="label" style="font-weight: 700; color: #0f172a;">Action by:</td><td class="val" style="font-weight: 700; color: #0f172a;">%ACTOR_INFO%</td></tr>
      </table>

      %CHANGES_BLOCK%
      %CREDITS_BLOCK%
      %NOTE_BLOCK%

      <div class="btn-wrapper">
        <a href="%PORTAL_LINK%" class="btn" target="_blank" rel="noopener noreferrer">View in TSTP Portal</a>
      </div>
    </div>
    <div class="footer">
      <p class="brand">The Smart Test Prep</p>
      <p>Experience Better Learning &bull; Automated notification from TSTP</p>
    </div>
  </div>
</div>
</body>
</html>"""

    REQUEST_HTML_TEMPLATE = """<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>TSTP Notification</title>
<style>
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    background-color: #ffffff;
    margin: 0;
    padding: 0;
    color: #1e293b;
    -webkit-font-smoothing: antialiased;
  }
  .wrapper {
    width: 100%;
    background-color: #ffffff;
    margin: 0;
    padding: 0;
  }
  .top-accent {
    height: 4px;
    background-color: #f59403;
    width: 100%;
  }
  .container {
    max-width: 680px;
    margin: 0 auto;
    background-color: #ffffff;
    padding: 0 24px;
  }
  .header {
    text-align: center;
    padding: 36px 0 24px 0;
    border-bottom: 1px solid #f1f5f9;
  }
  .header img {
    width: 270px;
    max-width: 100%;
    height: auto;
    display: block;
    margin: 0 auto;
    border: 0;
  }
  .content {
    padding: 32px 0 24px 0;
  }
  .greeting {
    font-size: 18px;
    font-weight: 700;
    color: #0f172a;
    margin: 0 0 12px 0;
    line-height: 1.4;
  }
  .intro {
    font-size: 15px;
    line-height: 1.6;
    color: #334155;
    margin: 0 0 24px 0;
  }
  .details-table {
    width: 100%;
    border-collapse: collapse;
    margin: 20px 0 28px 0;
  }
  .details-table tr {
    border-bottom: 1px solid #f1f5f9;
  }
  .details-table td {
    padding: 12px 0;
    vertical-align: top;
    font-size: 14px;
    line-height: 1.5;
  }
  .details-table .label {
    font-weight: 700;
    color: #0f172a;
    width: 140px;
  }
  .details-table .val {
    color: #0f172a;
    font-weight: 700;
  }
  .credits-box {
    background-color: #f8fafc;
    border-left: 3px solid #f59403;
    border-radius: 4px;
    padding: 14px 18px;
    margin: 20px 0;
    font-size: 14px;
    color: #1e293b;
    font-weight: 600;
  }
  .notes-box {
    background-color: #fef2f2;
    border-left: 3px solid #ef4444;
    border-radius: 4px;
    padding: 14px 18px;
    margin: 20px 0;
    font-size: 14px;
    color: #991b1b;
  }
  .btn-wrapper {
    text-align: center;
    margin: 36px 0 28px 0;
  }
  .btn {
    display: inline-block;
    background-color: #f59403;
    color: #ffffff !important;
    text-decoration: none;
    padding: 13px 36px;
    border-radius: 6px;
    font-weight: 600;
    font-size: 14px;
    letter-spacing: 0.2px;
  }
  .footer {
    border-top: 1px solid #f1f5f9;
    padding: 28px 0 36px 0;
    text-align: center;
    font-size: 12px;
    color: #94a3b8;
    line-height: 1.6;
  }
  .footer p {
    margin: 0;
  }
  .footer .brand {
    font-weight: 600;
    color: #64748b;
    margin-bottom: 4px;
  }
</style>
</head>
<body>
<div class="wrapper">
  <div class="top-accent"></div>
  <div class="container">
    <div class="header">
      <img src="cid:tstp_logo" alt="The Smart Test Prep" width="270" />
    </div>
    <div class="content">
      <div class="greeting">%GREETING%</div>
      <div class="intro">%INTRO_LINE%</div>

      <table class="details-table" role="presentation" cellpadding="0" cellspacing="0">
        <tr><td class="label" style="font-weight: 700; color: #0f172a;">Subject / Course:</td><td class="val" style="font-weight: 700; color: #0f172a;">%COURSE_SUBJECT%</td></tr>
        <tr><td class="label" style="font-weight: 700; color: #0f172a;">Status:</td><td class="val" style="font-weight: 700; color: #0f172a;">%REQUEST_STATUS%</td></tr>
        <tr><td class="label" style="font-weight: 700; color: #0f172a;">Requested by:</td><td class="val" style="font-weight: 700; color: #0f172a;">%ACTOR_INFO%</td></tr>
      </table>

      %CREDITS_BLOCK%
      %NOTE_BLOCK%

      <div class="btn-wrapper">
        <a href="%PORTAL_LINK%" class="btn" target="_blank" rel="noopener noreferrer">View in TSTP Portal</a>
      </div>
    </div>
    <div class="footer">
      <p class="brand">The Smart Test Prep</p>
      <p>Experience Better Learning &bull; Automated notification from TSTP</p>
    </div>
  </div>
</div>
</body>
</html>"""

    EVENTS = [
        (
            "SESSION_BOOKED_ONE_TO_ONE",
            "SESSION_BOOKED_ONE_TO_ONE_EMAIL",
            "[TSTP] 1:1 session booked: %COURSE_SUBJECT%, %SESSION_TIME%",
            BASE_HTML_TEMPLATE
        ),
        (
            "SESSION_GROUP_SCHEDULED",
            "SESSION_GROUP_SCHEDULED_EMAIL",
            "[TSTP] Group session scheduled: %COURSE_SUBJECT%, %SESSION_TIME%",
            BASE_HTML_TEMPLATE
        ),
        (
            "SESSION_UPDATED",
            "SESSION_UPDATED_EMAIL",
            "[TSTP] Session updated: %COURSE_SUBJECT%, %SESSION_TIME%",
            BASE_HTML_TEMPLATE
        ),
        (
            "SESSION_CANCELLED",
            "SESSION_CANCELLED_EMAIL",
            "[TSTP] Session cancelled: %COURSE_SUBJECT%, %SESSION_TIME%",
            BASE_HTML_TEMPLATE
        ),
        (
            "GROUP_PARTICIPANT_ADDED",
            "GROUP_PARTICIPANT_ADDED_EMAIL",
            "[TSTP] Added to session: %COURSE_SUBJECT%, %SESSION_TIME%",
            BASE_HTML_TEMPLATE
        ),
        (
            "GROUP_PARTICIPANT_REMOVED",
            "GROUP_PARTICIPANT_REMOVED_EMAIL",
            "[TSTP] Removed from session: %COURSE_SUBJECT%, %SESSION_TIME%",
            BASE_HTML_TEMPLATE
        ),
        (
            "SESSION_REQUEST_RAISED",
            "SESSION_REQUEST_RAISED_EMAIL",
            "[TSTP] New session request: %COURSE_SUBJECT%",
            REQUEST_HTML_TEMPLATE
        ),
        (
            "SESSION_REQUEST_DECIDED",
            "SESSION_REQUEST_DECIDED_EMAIL",
            "[TSTP] Session request %REQUEST_STATUS%: %COURSE_SUBJECT%",
            REQUEST_HTML_TEMPLATE
        ),
    ]

    for notif_name, template_name, subject, html_desc in EVENTS:
        notif, _ = Notification.objects.get_or_create(
            name=notif_name,
            defaults={'category': CATEGORY_SESSION}
        )
        if notif.category != CATEGORY_SESSION:
            notif.category = CATEGORY_SESSION
            notif.save(update_fields=['category'])

        NotificationTemplate.objects.update_or_create(
            name=template_name,
            defaults={
                'wildcards': WILDCARDS,
                'subject': subject,
                'description': html_desc,
            }
        )

        NotificationChannel.objects.get_or_create(
            channel_name=CHANNEL_EMAIL,
            template_name=template_name,
            defaults={'notification': notif}
        )
    reset_sequences()


def unseed_session_notifications(apps, schema_editor):
    Notification = apps.get_model('notification_manager', 'Notification')
    NotificationTemplate = apps.get_model('notification_manager', 'NotificationTemplate')
    NotificationChannel = apps.get_model('notification_manager', 'NotificationChannel')

    EVENTS = [
        ("SESSION_BOOKED_ONE_TO_ONE", "SESSION_BOOKED_ONE_TO_ONE_EMAIL"),
        ("SESSION_GROUP_SCHEDULED", "SESSION_GROUP_SCHEDULED_EMAIL"),
        ("SESSION_UPDATED", "SESSION_UPDATED_EMAIL"),
        ("SESSION_CANCELLED", "SESSION_CANCELLED_EMAIL"),
        ("GROUP_PARTICIPANT_ADDED", "GROUP_PARTICIPANT_ADDED_EMAIL"),
        ("GROUP_PARTICIPANT_REMOVED", "GROUP_PARTICIPANT_REMOVED_EMAIL"),
        ("SESSION_REQUEST_RAISED", "SESSION_REQUEST_RAISED_EMAIL"),
        ("SESSION_REQUEST_DECIDED", "SESSION_REQUEST_DECIDED_EMAIL"),
    ]

    for notif_name, template_name in EVENTS:
        NotificationChannel.objects.filter(channel_name="EMAIL", template_name=template_name).delete()
        NotificationTemplate.objects.filter(name=template_name).delete()
        Notification.objects.filter(name=notif_name).delete()
    reset_sequences()



class Migration(migrations.Migration):

    dependencies = [
        ('notification_manager', '0017_alter_notification_category_alter_notification_name_and_more'),
    ]

    operations = [
        migrations.RunPython(seed_session_notifications, unseed_session_notifications),
    ]
