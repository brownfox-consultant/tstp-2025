from django.db import migrations


DEFAULT_SINGLE_SUBJECT_RANGES = [
    (0, 400, 0),
    (401, 500, 50),
    (501, 600, 100),
    (601, 650, 150),
    (651, 700, 200),
    (701, 750, 225),
    (751, 800, 250),
]

DEFAULT_SINGLE_SUBJECT_SINGLE_SECTION_RANGES = [
    (0, 200, 0),
    (201, 250, 25),
    (251, 300, 50),
    (301, 325, 75),
    (326, 350, 100),
    (351, 375, 113),
    (376, 400, 125),
]


def seed_category_ranges(apps, schema_editor):
    FullLengthStarRange = apps.get_model("gamification", "FullLengthStarRange")

    if not FullLengthStarRange.objects.filter(category="SINGLE_SUBJECT").exists():
        FullLengthStarRange.objects.bulk_create([
            FullLengthStarRange(
                category="SINGLE_SUBJECT",
                min_score=min_s,
                max_score=max_s,
                stars=stars,
            )
            for min_s, max_s, stars in DEFAULT_SINGLE_SUBJECT_RANGES
        ])

    if not FullLengthStarRange.objects.filter(
        category="SINGLE_SUBJECT_SINGLE_SECTION"
    ).exists():
        FullLengthStarRange.objects.bulk_create([
            FullLengthStarRange(
                category="SINGLE_SUBJECT_SINGLE_SECTION",
                min_score=min_s,
                max_score=max_s,
                stars=stars,
            )
            for min_s, max_s, stars in DEFAULT_SINGLE_SUBJECT_SINGLE_SECTION_RANGES
        ])


def unseed_category_ranges(apps, schema_editor):
    FullLengthStarRange = apps.get_model("gamification", "FullLengthStarRange")
    FullLengthStarRange.objects.filter(
        category__in=["SINGLE_SUBJECT", "SINGLE_SUBJECT_SINGLE_SECTION"]
    ).delete()


class Migration(migrations.Migration):

    dependencies = [
        ("gamification", "0006_alter_fulllengthstarrange_options_and_more"),
    ]

    operations = [
        migrations.RunPython(seed_category_ranges, reverse_code=unseed_category_ranges),
    ]
