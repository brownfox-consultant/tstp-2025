from django.contrib.postgres.fields import ArrayField
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("gamification", "0004_seed_practice_10q_rules"),
    ]

    operations = [
        migrations.RemoveField(
            model_name="starsettings",
            name="practice_daily_flat_limit",
        ),
        migrations.RenameField(
            model_name="starsettings",
            old_name="eligible_course_ids",
            new_name="excluded_course_ids",
        ),
        migrations.AlterField(
            model_name="starsettings",
            name="excluded_course_ids",
            field=ArrayField(
                base_field=models.IntegerField(),
                blank=True,
                default=list,
                help_text="Course IDs excluded from earning stars. Empty means all courses earn stars.",
                size=None,
            ),
        ),
    ]
