from django.contrib.postgres.fields import ArrayField
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("tutoring", "0009_remove_sessionseries_check_session_series_frequency_fields_and_more"),
    ]

    operations = [
        migrations.AddField(
            model_name="sessionseries",
            name="month_days",
            field=ArrayField(
                base_field=models.SmallIntegerField(),
                blank=True,
                default=list,
                help_text="Intended monthly dates (legacy month_day is retained for existing series)",
                size=None,
            ),
        ),
        migrations.AddField(
            model_name="sessionseries",
            name="month_day_mode",
            field=models.CharField(
                choices=[
                    ("SPECIFIC_DATES", "Specific Dates"),
                    ("LAST_DAY", "Last Day of Every Month"),
                ],
                default="SPECIFIC_DATES",
                max_length=20,
            ),
        ),
        migrations.AddField(
            model_name="sessionseries",
            name="monthly_day_policy",
            field=models.CharField(
                choices=[
                    ("LAST_DAY", "Use Last Day"),
                    ("SKIP", "Skip That Month"),
                ],
                default="LAST_DAY",
                max_length=20,
            ),
        ),
    ]
