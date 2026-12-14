from django.db import migrations


DEFAULT_FULL_LENGTH_RANGES = [
    (0, 800, 0),
    (801, 1000, 100),
    (1001, 1200, 200),
    (1201, 1300, 300),
    (1301, 1400, 400),
    (1401, 1500, 450),
    (1501, 1600, 500),
]

DEFAULT_PRACTICE_RULES = [
    {
        "mode_key": "UNANSWERED",
        "label": "Unanswered Only",
        "award_type": "PER_CORRECT",
        "stars": 1,
        "is_active": True,
    },
    {
        "mode_key": "INCORRECT",
        "label": "Incorrectly Answered Only",
        "award_type": "FLAT",
        "stars": 5,
        "is_active": True,
    },
    {
        "mode_key": "BOTH",
        "label": "Answered + Unanswered",
        "award_type": "FLAT",
        "stars": 0,
        "is_active": False,
    },
]


def seed_star_rules(apps, schema_editor):
    StarSettings = apps.get_model("gamification", "StarSettings")
    FullLengthStarRange = apps.get_model("gamification", "FullLengthStarRange")
    PracticeStarRule = apps.get_model("gamification", "PracticeStarRule")

    StarSettings.objects.get_or_create(
        id=1,
        defaults={
            "max_stars": 5000,
            "practice_min_questions": 5,
            "practice_daily_flat_limit": 0,
            "eligible_course_ids": [],
        },
    )

    if not FullLengthStarRange.objects.exists():
        FullLengthStarRange.objects.bulk_create([
            FullLengthStarRange(min_score=min_s, max_score=max_s, stars=stars)
            for min_s, max_s, stars in DEFAULT_FULL_LENGTH_RANGES
        ])

    for rule_data in DEFAULT_PRACTICE_RULES:
        PracticeStarRule.objects.get_or_create(
            mode_key=rule_data["mode_key"],
            defaults={
                "label": rule_data["label"],
                "award_type": rule_data["award_type"],
                "stars": rule_data["stars"],
                "is_active": rule_data["is_active"],
            },
        )


def unseed_star_rules(apps, schema_editor):
    StarSettings = apps.get_model("gamification", "StarSettings")
    FullLengthStarRange = apps.get_model("gamification", "FullLengthStarRange")
    PracticeStarRule = apps.get_model("gamification", "PracticeStarRule")

    FullLengthStarRange.objects.all().delete()
    PracticeStarRule.objects.filter(
        mode_key__in=[r["mode_key"] for r in DEFAULT_PRACTICE_RULES]
    ).delete()
    StarSettings.objects.filter(id=1).delete()


class Migration(migrations.Migration):

    dependencies = [
        ("gamification", "0001_initial"),
    ]

    operations = [
        migrations.RunPython(seed_star_rules, reverse_code=unseed_star_rules),
    ]
