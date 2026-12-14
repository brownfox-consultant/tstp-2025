from rest_framework import serializers
from .models import (
    FacultyWorkingHours,
    FacultyLeave,
    InstituteHoliday,
    StudentWorkingHours,
    StudentLeave,
)


class FacultyWorkingHoursSerializer(serializers.ModelSerializer):
    class Meta:
        model = FacultyWorkingHours
        fields = ['id', 'faculty', 'weekday', 'start_time', 'end_time']


class WorkingHourRangeSerializer(serializers.Serializer):
    weekday = serializers.IntegerField(min_value=0, max_value=6)
    start_time = serializers.TimeField()
    end_time = serializers.TimeField()


class SetWorkingHoursSerializer(serializers.Serializer):
    faculty_id = serializers.IntegerField(required=False)
    ranges = WorkingHourRangeSerializer(many=True)


class FacultyLeaveSerializer(serializers.ModelSerializer):
    faculty_name = serializers.CharField(source='faculty.name', read_only=True)
    created_by_name = serializers.CharField(source='created_by.name', read_only=True)

    class Meta:
        model = FacultyLeave
        fields = [
            'id',
            'faculty',
            'faculty_name',
            'start_at',
            'end_at',
            'all_day',
            'reason',
            'created_by',
            'created_by_name',
            'created_at',
        ]


class CreateLeaveSerializer(serializers.Serializer):
    faculty_id = serializers.IntegerField(required=False)
    start_at = serializers.DateTimeField()
    end_at = serializers.DateTimeField()
    all_day = serializers.BooleanField(default=False)
    reason = serializers.CharField(max_length=255, required=False, allow_blank=True, default='')


class UpdateLeaveSerializer(serializers.Serializer):
    start_at = serializers.DateTimeField()
    end_at = serializers.DateTimeField()
    all_day = serializers.BooleanField(default=False)
    reason = serializers.CharField(max_length=255, required=False, allow_blank=True, default='')


class InstituteHolidaySerializer(serializers.ModelSerializer):
    created_by_name = serializers.CharField(source='created_by.name', read_only=True)

    class Meta:
        model = InstituteHoliday
        fields = ['id', 'date', 'name', 'created_by', 'created_by_name', 'created_at']


class StudentWorkingHoursSerializer(serializers.ModelSerializer):
    class Meta:
        model = StudentWorkingHours
        fields = ['id', 'student', 'weekday', 'start_time', 'end_time']


class SetStudentWorkingHoursSerializer(serializers.Serializer):
    student_id = serializers.IntegerField(required=False)
    ranges = WorkingHourRangeSerializer(many=True)
    is_custom = serializers.BooleanField(required=False, default=True)


class StudentLeaveSerializer(serializers.ModelSerializer):
    student_name = serializers.CharField(source='student.name', read_only=True)
    created_by_name = serializers.CharField(source='created_by.name', read_only=True)

    class Meta:
        model = StudentLeave
        fields = [
            'id',
            'student',
            'student_name',
            'start_at',
            'end_at',
            'all_day',
            'reason',
            'created_by',
            'created_by_name',
            'created_at',
        ]


class CreateStudentLeaveSerializer(serializers.Serializer):
    student_id = serializers.IntegerField(required=False)
    start_at = serializers.DateTimeField()
    end_at = serializers.DateTimeField()
    all_day = serializers.BooleanField(default=False)
    reason = serializers.CharField(max_length=255, required=False, allow_blank=True, default='')


class UpdateStudentLeaveSerializer(serializers.Serializer):
    start_at = serializers.DateTimeField()
    end_at = serializers.DateTimeField()
    all_day = serializers.BooleanField(default=False)
    reason = serializers.CharField(max_length=255, required=False, allow_blank=True, default='')

