from django.contrib import admin
from .models import (
    Homework,
    HomeworkAttachment,
    HomeworkSubmission,
    HomeworkSubmissionFile,
    HomeworkSubmissionHistory,
)


class HomeworkAttachmentInline(admin.TabularInline):
    model = HomeworkAttachment
    extra = 0


class HomeworkSubmissionInline(admin.TabularInline):
    model = HomeworkSubmission
    extra = 0


@admin.register(Homework)
class HomeworkAdmin(admin.ModelAdmin):
    list_display = ("id", "title", "course_subject", "faculty", "status", "due_at", "created_at")
    list_filter = ("status", "grading_mode", "audience_type")
    search_fields = ("title", "description", "faculty__name", "faculty__email")
    inlines = [HomeworkAttachmentInline, HomeworkSubmissionInline]


@admin.register(HomeworkSubmission)
class HomeworkSubmissionAdmin(admin.ModelAdmin):
    list_display = ("id", "homework", "student", "status", "is_late", "marks_obtained", "submitted_at", "resubmitted_at", "evaluated_at")
    list_filter = ("status", "is_late", "is_best_solution")
    search_fields = ("homework__title", "student__name", "student__email")


admin.site.register(HomeworkAttachment)
admin.site.register(HomeworkSubmissionFile)
admin.site.register(HomeworkSubmissionHistory)
