from django.db import migrations


UPDATED_PRACTICE_RULES = [
    {
        "mode_key": "UNANSWERED",
        "label": "Unanswered Only",
        "award_type": "BONUS_PER_CORRECT",
        "bonus_stars": 5,
        "stars": 1,
        "is_active": True,
    },
    {
        "mode_key": "INCORRECT",
        "label": "Reattempt (Incorrectly Answered Only)",
        "award_type": "BONUS_PER_CORRECT",
        "bonus_stars": 5,
        "stars": 1,
        "is_active": True,
    },
    {
        "mode_key": "BOTH",
        "label": "Answered + Unanswered",
        "award_type": "BONUS_PER_CORRECT",
        "bonus_stars": 5,
        "stars": 1,
        "is_active": True,
    },
]


def update_practice_rules_to_10q(apps, schema_editor):
    StarSettings = apps.get_model("gamification", "StarSettings")
    PracticeStarRule = apps.get_model("gamification", "PracticeStarRule")

    settings_obj, _ = StarSettings.objects.get_or_create(id=1)
    settings_obj.practice_min_questions = 10
    settings_obj.save()

    for rule_data in UPDATED_PRACTICE_RULES:
        PracticeStarRule.objects.update_or_create(
            mode_key=rule_data["mode_key"],
            defaults={
                "label": rule_data["label"],
                "award_type": rule_data["award_type"],
                "bonus_stars": rule_data["bonus_stars"],
                "stars": rule_data["stars"],
                "is_active": rule_data["is_active"],
            },
        )


def revert_practice_rules(apps, schema_editor):
    StarSettings = apps.get_model("gamification", "StarSettings")
    PracticeStarRule = apps.get_model("gamification", "PracticeStarRule")

    StarSettings.objects.filter(id=1).update(practice_min_questions=5)
    PracticeStarRule.objects.filter(mode_key="UNANSWERED").update(
        label="Unanswered Only",
        award_type="PER_CORRECT",
        bonus_stars=0,
        stars=1,
        is_active=True,
    )
    PracticeStarRule.objects.filter(mode_key="INCORRECT").update(
        label="Incorrectly Answered Only",
        award_type="FLAT",
        bonus_stars=0,
        stars=5,
        is_active=True,
    )
    PracticeStarRule.objects.filter(mode_key="BOTH").update(
        label="Answered + Unanswered",
        award_type="FLAT",
        bonus_stars=0,
        stars=0,
        is_active=False,
    )


class Migration(migrations.Migration):

    dependencies = [
        ("gamification", "0003_practicestarrule_bonus_stars_and_more"),
    ]

    operations = [
        migrations.RunPython(update_practice_rules_to_10q, reverse_code=revert_practice_rules),
    ]
