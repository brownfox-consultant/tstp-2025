from django.conf import settings
from django.db import models


class FacultyWorkingHours(models.Model):
    """
    Weekly recurring working hours per faculty.
    Times are naive local time in settings.TIME_ZONE.
    Ranges do not cross midnight (end_time > start_time).
    """
    faculty = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='working_hours'
    )
    weekday = models.SmallIntegerField()  # 0=Monday ... 6=Sunday (Python weekday())
    start_time = models.TimeField()
    end_time = models.TimeField()
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['weekday', 'start_time']
        indexes = [
            models.Index(fields=['faculty', 'weekday'], name='avail_fwh_fac_wkday_idx'),
        ]
        constraints = [
            models.CheckConstraint(
                check=models.Q(end_time__gt=models.F('start_time')),
                name='check_working_hours_end_gt_start'
            ),
        ]

    def __str__(self):
        return f"{self.faculty} - Weekday {self.weekday}: {self.start_time} to {self.end_time}"


class FacultyLeave(models.Model):
    """
    Leaves taken by faculty.
    start_at and end_at are timezone-aware datetimes.
    For all-day leaves: local midnight of first day to local midnight after last day (end exclusive).
    """
    faculty = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='leaves'
    )
    start_at = models.DateTimeField()
    end_at = models.DateTimeField()
    all_day = models.BooleanField(default=False)
    reason = models.CharField(max_length=255, blank=True, default='')
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='created_faculty_leaves'
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-start_at']
        indexes = [
            models.Index(fields=['faculty', 'start_at'], name='avail_leave_fac_start_idx'),
        ]
        constraints = [
            models.CheckConstraint(
                check=models.Q(end_at__gt=models.F('start_at')),
                name='check_leave_end_gt_start'
            ),
        ]

    def __str__(self):
        return f"{self.faculty} Leave: {self.start_at} to {self.end_at} ({'All-day' if self.all_day else 'Partial'})"


class InstituteHoliday(models.Model):
    """
    Institute-wide holidays managed by Admin.
    Blocks all faculty for that whole local date.
    """
    date = models.DateField(unique=True)
    name = models.CharField(max_length=100)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='created_institute_holidays'
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['date']

    def __str__(self):
        return f"Holiday on {self.date}: {self.name}"


class FacultySchedulePreference(models.Model):
    """
    Tracks whether a faculty member's weekly schedule has been customized manually.
    If is_custom is False, default working hours apply (all 7 days ON).
    """
    faculty = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='availability_preference'
    )
    is_custom = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['faculty']

    def __str__(self):
        return f"{self.faculty} schedule preference (custom: {self.is_custom})"


class StudentWorkingHours(models.Model):
    """
    Weekly recurring available hours per student.
    Times are naive local time in settings.TIME_ZONE.
    Ranges do not cross midnight (end_time > start_time).
    """
    student = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='student_working_hours'
    )
    weekday = models.SmallIntegerField()  # 0=Monday ... 6=Sunday
    start_time = models.TimeField()
    end_time = models.TimeField()
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['weekday', 'start_time']
        indexes = [
            models.Index(fields=['student', 'weekday'], name='avail_swh_stud_wkday_idx'),
        ]
        constraints = [
            models.CheckConstraint(
                check=models.Q(end_time__gt=models.F('start_time')),
                name='check_student_hours_end_gt_start'
            ),
        ]

    def __str__(self):
        return f"{self.student} - Weekday {self.weekday}: {self.start_time} to {self.end_time}"


class StudentLeave(models.Model):
    """
    Leaves or unavailability periods scheduled by a student.
    start_at and end_at are timezone-aware datetimes.
    For all-day leaves: local midnight of first day to local midnight after last day.
    """
    student = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='student_leaves'
    )
    start_at = models.DateTimeField()
    end_at = models.DateTimeField()
    all_day = models.BooleanField(default=False)
    reason = models.CharField(max_length=255, blank=True, default='')
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='created_student_leaves'
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-start_at']
        indexes = [
            models.Index(fields=['student', 'start_at'], name='avail_leave_stud_start_idx'),
        ]
        constraints = [
            models.CheckConstraint(
                check=models.Q(end_at__gt=models.F('start_at')),
                name='check_student_leave_end_gt_start'
            ),
        ]

    def __str__(self):
        return f"{self.student} Leave: {self.start_at} to {self.end_at} ({'All-day' if self.all_day else 'Partial'})"


class StudentSchedulePreference(models.Model):
    """
    Tracks whether a student's weekly availability schedule has been customized manually.
    If is_custom is False, default available hours apply (all 7 days ON).
    """
    student = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='student_availability_preference'
    )
    is_custom = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['student']

    def __str__(self):
        return f"{self.student} schedule preference (custom: {self.is_custom})"


