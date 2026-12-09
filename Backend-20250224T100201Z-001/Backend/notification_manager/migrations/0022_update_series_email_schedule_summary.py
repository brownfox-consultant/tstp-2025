from django.db import migrations


def update_series_schedule_summary_rows(apps, schema_editor):
    NotificationTemplate = apps.get_model('notification_manager', 'NotificationTemplate')

    old_row = '<tr><td class="label">Dates:</td><td class="val">%OCCURRENCE_DATES%</td></tr>'
    new_rows = (
        '<tr><td class="label">Recurrence:</td><td class="val">%SERIES_PATTERN%</td></tr>\n'
        '              <tr><td class="label">Start Date:</td><td class="val">%SERIES_START_DATE%</td></tr>\n'
        '              <tr><td class="label">End Date:</td><td class="val">%SERIES_END_DATE%</td></tr>\n'
        '              <tr><td class="label">Total Sessions:</td><td class="val">%SERIES_TOTAL_SESSIONS%</td></tr>'
    )

    for tpl_name in ("SERIES_SCHEDULED_EMAIL", "SERIES_UPDATED_EMAIL", "SERIES_CANCELLED_EMAIL"):
        tpl = NotificationTemplate.objects.filter(name=tpl_name).first()
        if tpl and tpl.description and old_row in tpl.description:
            tpl.description = tpl.description.replace(old_row, new_rows)
            tpl.subject = tpl.subject.replace("Recurring Series", "Recurring Sessions")
            tpl.save(update_fields=["description", "subject"])


class Migration(migrations.Migration):

    dependencies = [
        ('notification_manager', '0021_update_session_email_templates_ui'),
    ]

    operations = [
        migrations.RunPython(update_series_schedule_summary_rows, migrations.RunPython.noop),
    ]
