from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("course_manager", "0045_aiquestiongenerationjob"),
    ]

    operations = [
        migrations.AlterField(
            model_name="aiquestiongenerationjob",
            name="status",
            field=models.CharField(
                choices=[
                    ("QUEUED", "Queued"),
                    ("RUNNING", "Running"),
                    ("SUCCEEDED", "Succeeded"),
                    ("FAILED", "Failed"),
                    ("CANCELLED", "Cancelled"),
                ],
                default="QUEUED",
                max_length=10,
            ),
        ),
    ]
