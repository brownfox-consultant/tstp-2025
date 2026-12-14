import datetime
from django.conf import settings
from django.db.models import Q
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from sTest.utils import CustomPageNumberPagination
from user_manager.models import User, StudentMetadata
from .constants import UNAUTHORIZED_ACTION
from .models import (
    FacultyWorkingHours,
    FacultyLeave,
    InstituteHoliday,
    FacultySchedulePreference,
    StudentWorkingHours,
    StudentLeave,
    StudentSchedulePreference,
)
from .serializers import (
    FacultyWorkingHoursSerializer,
    SetWorkingHoursSerializer,
    FacultyLeaveSerializer,
    CreateLeaveSerializer,
    UpdateLeaveSerializer,
    InstituteHolidaySerializer,
    StudentWorkingHoursSerializer,
    SetStudentWorkingHoursSerializer,
    StudentLeaveSerializer,
    CreateStudentLeaveSerializer,
    UpdateStudentLeaveSerializer,
)
from .services import (
    AvailabilityServiceException,
    is_admin_user,
    is_faculty_user,
    is_student_user,
    set_working_hours,
    add_leave,
    update_leave,
    delete_leave,
    add_holiday,
    set_student_working_hours,
    add_student_leave,
    update_student_leave,
    delete_student_leave,
    validate_students_availability,
)


def is_parent_user(user):
    return (getattr(getattr(user, 'role', None), 'name', '') or '').strip().lower() == 'parent'


def service_error_response(e, default_status=status.HTTP_400_BAD_REQUEST):
    if isinstance(e, AvailabilityServiceException):
        data = {
            "error_code": e.code,
            "detail": e.message,
            "error": e.message,
        }
        if hasattr(e, 'extra_data') and isinstance(e.extra_data, dict):
            data.update(e.extra_data)
        if e.code == UNAUTHORIZED_ACTION:
            return Response(data, status=status.HTTP_403_FORBIDDEN)
        return Response(data, status=default_status)
    return Response({
        "error_code": "SERVER_ERROR",
        "detail": str(e),
        "error": str(e),
    }, status=default_status)


class WorkingHoursView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if not is_admin_user(user) and not is_faculty_user(user):
            return Response({
                "error_code": UNAUTHORIZED_ACTION,
                "detail": "Only faculty and administrators can view working hours."
            }, status=status.HTTP_403_FORBIDDEN)

        faculty_id = request.query_params.get('faculty_id')

        if is_faculty_user(user) and not is_admin_user(user):
            if faculty_id and int(faculty_id) != user.id:
                return Response({
                    "error_code": UNAUTHORIZED_ACTION,
                    "detail": "Faculty can only view their own working hours."
                }, status=status.HTTP_403_FORBIDDEN)
            target_faculty_id = user.id
        else:
            if not faculty_id:
                from django.db.models import Min, Max
                from datetime import datetime as dt
                date_str = request.query_params.get('date')
                qs = FacultyWorkingHours.objects.all()
                if date_str:
                    try:
                        d_obj = dt.strptime(date_str, '%Y-%m-%d').date()
                        qs = qs.filter(weekday=d_obj.weekday())
                    except Exception:
                        pass
                min_s = qs.aggregate(Min('start_time'))['start_time__min']
                max_e = qs.aggregate(Max('end_time'))['end_time__max']
                earliest_start = min_s.strftime("%H:%M") if min_s else "09:00"
                latest_end = max_e.strftime("%H:%M") if max_e else "17:00"
                return Response({
                    "earliest_start_time": earliest_start,
                    "latest_end_time": latest_end,
                    "default_start_time": earliest_start,
                    "default_end_time": latest_end,
                }, status=status.HTTP_200_OK)
            target_faculty_id = int(faculty_id)

        try:
            target_faculty = User.objects.get(id=target_faculty_id)
        except User.DoesNotExist:
            return Response({"detail": "Faculty not found."}, status=status.HTTP_404_NOT_FOUND)

        pref = FacultySchedulePreference.objects.filter(faculty=target_faculty).first()
        is_custom = pref.is_custom if pref else False

        hours = FacultyWorkingHours.objects.filter(faculty=target_faculty).order_by('weekday', 'start_time')

        # If schedule has not been manually customized, ensure all 7 days are ON by default
        if not is_custom:
            existing_weekdays = set(hours.values_list('weekday', flat=True))
            missing_weekdays = [w for w in range(7) if w not in existing_weekdays]
            if missing_weekdays:
                default_to_add = [
                    FacultyWorkingHours(
                        faculty=target_faculty,
                        weekday=w,
                        start_time=datetime.time(9, 0),
                        end_time=datetime.time(17, 0)
                    )
                    for w in missing_weekdays
                ]
                FacultyWorkingHours.objects.bulk_create(default_to_add)
                hours = FacultyWorkingHours.objects.filter(faculty=target_faculty).order_by('weekday', 'start_time')

        serializer = FacultyWorkingHoursSerializer(hours, many=True)
        return Response({
            "faculty_id": target_faculty.id,
            "faculty_name": target_faculty.name,
            "timezone": getattr(settings, 'TIME_ZONE', 'Asia/Kolkata'),
            "is_custom": is_custom,
            "working_hours": serializer.data
        }, status=status.HTTP_200_OK)

    def put(self, request):
        user = request.user
        if not is_admin_user(user) and not is_faculty_user(user):
            return Response({
                "error_code": UNAUTHORIZED_ACTION,
                "detail": "Only faculty and administrators can update working hours."
            }, status=status.HTTP_403_FORBIDDEN)

        serializer = SetWorkingHoursSerializer(data=request.data)
        if not serializer.is_valid():
            return Response({
                "error_code": "VALIDATION_ERROR",
                "detail": serializer.errors
            }, status=status.HTTP_400_BAD_REQUEST)

        data = serializer.validated_data
        if is_admin_user(user):
            target_faculty_id = data.get('faculty_id')
            if not target_faculty_id:
                return Response({
                    "error_code": "FACULTY_ID_REQUIRED",
                    "detail": "faculty_id is required in payload for administrators."
                }, status=status.HTTP_400_BAD_REQUEST)
        else:
            target_faculty_id = user.id

        try:
            target_faculty = User.objects.get(id=target_faculty_id)
        except User.DoesNotExist:
            return Response({"detail": "Faculty not found."}, status=status.HTTP_404_NOT_FOUND)

        try:
            created_hours = set_working_hours(
                actor=user,
                faculty=target_faculty,
                ranges=data['ranges']
            )
            # Mark schedule as manually saved / custom so user preferences are preserved
            FacultySchedulePreference.objects.update_or_create(
                faculty=target_faculty,
                defaults={'is_custom': True}
            )
            out_serializer = FacultyWorkingHoursSerializer(created_hours, many=True)
            return Response({
                "faculty_id": target_faculty.id,
                "timezone": getattr(settings, 'TIME_ZONE', 'Asia/Kolkata'),
                "is_custom": True,
                "working_hours": out_serializer.data,
                "message": "Working hours updated successfully."
            }, status=status.HTTP_200_OK)
        except Exception as e:
            return service_error_response(e)


class LeavesView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if not is_admin_user(user) and not is_faculty_user(user):
            return Response({
                "error_code": UNAUTHORIZED_ACTION,
                "detail": "Only faculty and administrators can view leaves."
            }, status=status.HTTP_403_FORBIDDEN)

        faculty_id = request.query_params.get('faculty_id')
        queryset = FacultyLeave.objects.select_related('faculty', 'created_by').all()

        if is_faculty_user(user) and not is_admin_user(user):
            if faculty_id and int(faculty_id) != user.id:
                return Response({
                    "error_code": UNAUTHORIZED_ACTION,
                    "detail": "Faculty can only view their own leaves."
                }, status=status.HTTP_403_FORBIDDEN)
            queryset = queryset.filter(faculty=user)
        else:
            if faculty_id:
                queryset = queryset.filter(faculty_id=faculty_id)

        from_param = request.query_params.get('from')
        to_param = request.query_params.get('to')
        tz = timezone.get_current_timezone()

        if from_param:
            try:
                from_dt = datetime.datetime.fromisoformat(from_param)
                if timezone.is_naive(from_dt):
                    from_dt = timezone.make_aware(from_dt, tz)
                queryset = queryset.filter(end_at__gte=from_dt)
            except ValueError:
                pass

        if to_param:
            try:
                to_dt = datetime.datetime.fromisoformat(to_param)
                if timezone.is_naive(to_dt):
                    to_dt = timezone.make_aware(to_dt, tz)
                queryset = queryset.filter(start_at__lte=to_dt)
            except ValueError:
                pass

        paginator = CustomPageNumberPagination()
        page = paginator.paginate_queryset(queryset, request)
        serializer = FacultyLeaveSerializer(page, many=True)
        return paginator.get_paginated_response(serializer.data)

    def post(self, request):
        user = request.user
        if not is_admin_user(user) and not is_faculty_user(user):
            return Response({
                "error_code": UNAUTHORIZED_ACTION,
                "detail": "Only faculty and administrators can create leaves."
            }, status=status.HTTP_403_FORBIDDEN)

        serializer = CreateLeaveSerializer(data=request.data)
        if not serializer.is_valid():
            return Response({
                "error_code": "VALIDATION_ERROR",
                "detail": serializer.errors
            }, status=status.HTTP_400_BAD_REQUEST)

        data = serializer.validated_data
        if is_admin_user(user):
            target_faculty_id = data.get('faculty_id')
            if not target_faculty_id:
                return Response({
                    "error_code": "FACULTY_ID_REQUIRED",
                    "detail": "faculty_id is required for administrators creating a leave."
                }, status=status.HTTP_400_BAD_REQUEST)
        else:
            target_faculty_id = user.id

        try:
            target_faculty = User.objects.get(id=target_faculty_id)
        except User.DoesNotExist:
            return Response({"detail": "Faculty not found."}, status=status.HTTP_404_NOT_FOUND)

        try:
            leave = add_leave(
                actor=user,
                faculty=target_faculty,
                start_at=data['start_at'],
                end_at=data['end_at'],
                all_day=data.get('all_day', False),
                reason=data.get('reason', '')
            )
            out = FacultyLeaveSerializer(leave)
            resp_data = dict(out.data)
            resp_data['cancelled_sessions_count'] = getattr(leave, 'cancelled_sessions_count', 0)
            return Response(resp_data, status=status.HTTP_201_CREATED)
        except Exception as e:
            return service_error_response(e)


class LeaveDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def _update(self, request, pk):
        user = request.user
        if not is_admin_user(user) and not is_faculty_user(user):
            return Response({
                "error_code": UNAUTHORIZED_ACTION,
                "detail": "Only faculty can edit leaves."
            }, status=status.HTTP_403_FORBIDDEN)

        try:
            leave = FacultyLeave.objects.get(id=pk)
        except FacultyLeave.DoesNotExist:
            return Response({"detail": "Leave not found."}, status=status.HTTP_404_NOT_FOUND)

        serializer = UpdateLeaveSerializer(data=request.data)
        if not serializer.is_valid():
            return Response({
                "error_code": "VALIDATION_ERROR",
                "detail": serializer.errors
            }, status=status.HTTP_400_BAD_REQUEST)

        data = serializer.validated_data
        try:
            updated = update_leave(
                actor=user,
                leave=leave,
                start_at=data['start_at'],
                end_at=data['end_at'],
                all_day=data.get('all_day', False),
                reason=data.get('reason', '')
            )
            out = FacultyLeaveSerializer(updated)
            resp_data = dict(out.data)
            resp_data['cancelled_sessions_count'] = getattr(updated, 'cancelled_sessions_count', 0)
            return Response(resp_data, status=status.HTTP_200_OK)
        except Exception as e:
            return service_error_response(e)

    def put(self, request, pk):
        return self._update(request, pk)

    def patch(self, request, pk):
        return self._update(request, pk)

    def delete(self, request, pk):
        user = request.user
        if not is_admin_user(user) and not is_faculty_user(user):
            return Response({
                "error_code": UNAUTHORIZED_ACTION,
                "detail": "Only faculty and administrators can delete leaves."
            }, status=status.HTTP_403_FORBIDDEN)

        try:
            leave = FacultyLeave.objects.get(id=pk)
        except FacultyLeave.DoesNotExist:
            return Response({"detail": "Leave not found."}, status=status.HTTP_404_NOT_FOUND)

        try:
            delete_leave(actor=user, leave=leave)
            return Response({"message": "Leave deleted successfully."}, status=status.HTTP_200_OK)
        except Exception as e:
            return service_error_response(e)


class HolidaysView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if not is_admin_user(user) and not is_faculty_user(user):
            return Response({
                "error_code": UNAUTHORIZED_ACTION,
                "detail": "Only faculty and administrators can view holidays."
            }, status=status.HTTP_403_FORBIDDEN)

        queryset = InstituteHoliday.objects.select_related('created_by').order_by('date')
        serializer = InstituteHolidaySerializer(queryset, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)

    def post(self, request):
        user = request.user
        if not is_admin_user(user):
            return Response({
                "error_code": UNAUTHORIZED_ACTION,
                "detail": "Only administrators can add institute holidays."
            }, status=status.HTTP_403_FORBIDDEN)

        date_val = request.data.get('date')
        name_val = request.data.get('name')

        if not date_val or not name_val:
            return Response({
                "error_code": "VALIDATION_ERROR",
                "detail": "Both date and name are required."
            }, status=status.HTTP_400_BAD_REQUEST)

        try:
            if isinstance(date_val, str):
                date_val = datetime.date.fromisoformat(date_val)
        except ValueError:
            return Response({
                "error_code": "INVALID_DATE",
                "detail": "Date must be in YYYY-MM-DD format."
            }, status=status.HTTP_400_BAD_REQUEST)

        try:
            holiday = add_holiday(actor=user, date_val=date_val, name=name_val)
            resp_data = dict(InstituteHolidaySerializer(holiday).data)
            resp_data['cancelled_sessions_count'] = getattr(holiday, 'cancelled_sessions_count', 0)
            return Response(resp_data, status=status.HTTP_201_CREATED)
        except Exception as e:
            return service_error_response(e)


class HolidayDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, pk):
        user = request.user
        if not is_admin_user(user):
            return Response({
                "error_code": UNAUTHORIZED_ACTION,
                "detail": "Only administrators can delete institute holidays."
            }, status=status.HTTP_403_FORBIDDEN)

        try:
            holiday = InstituteHoliday.objects.get(id=pk)
        except InstituteHoliday.DoesNotExist:
            return Response({"detail": "Holiday not found."}, status=status.HTTP_404_NOT_FOUND)

        holiday.delete()
        return Response({"message": "Holiday deleted successfully."}, status=status.HTTP_200_OK)


class FacultyListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if not is_admin_user(user):
            return Response({
                "error_code": UNAUTHORIZED_ACTION,
                "detail": "Only administrators can view faculty list."
            }, status=status.HTTP_403_FORBIDDEN)

        faculty_users = User.objects.filter(
            role__name__in=['faculty', 'instructor', 'tutor'],
            is_active=True
        ).order_by('name', 'email')

        data = [
            {
                "id": u.id,
                "name": u.name or u.email,
                "email": u.email,
            }
            for u in faculty_users
        ]
        return Response(data, status=status.HTTP_200_OK)


class StudentListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if not is_admin_user(user) and not is_faculty_user(user):
            return Response({
                "error_code": UNAUTHORIZED_ACTION,
                "detail": "Only faculty and administrators can view student list."
            }, status=status.HTTP_403_FORBIDDEN)

        students = User.objects.filter(
            role__name='student',
            is_active=True
        ).order_by('name', 'email')

        data = [
            {
                "id": u.id,
                "name": u.name or u.email,
                "email": u.email,
            }
            for u in students
        ]
        return Response(data, status=status.HTTP_200_OK)


class StudentWorkingHoursView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        student_id = request.query_params.get('student_id')

        if is_student_user(user):
            target_student_id = user.id
        elif is_parent_user(user):
            target_student_id = (
                StudentMetadata.objects.filter(Q(father=user) | Q(mother=user))
                .values_list('student_id', flat=True)
                .first()
            )
            if not target_student_id:
                return Response({"is_custom": False, "working_hours": []}, status=status.HTTP_200_OK)
        elif is_admin_user(user) or is_faculty_user(user):
            if not student_id:
                return Response({"detail": "student_id parameter is required."}, status=status.HTTP_400_BAD_REQUEST)
            target_student_id = int(student_id)
        else:
            return Response({
                "error_code": UNAUTHORIZED_ACTION,
                "detail": "You do not have permission to view student working hours."
            }, status=status.HTTP_403_FORBIDDEN)

        try:
            target_student = User.objects.get(id=target_student_id)
        except User.DoesNotExist:
            return Response({"detail": "Student not found."}, status=status.HTTP_404_NOT_FOUND)

        pref = StudentSchedulePreference.objects.filter(student=target_student).first()
        is_custom = pref.is_custom if pref else False

        hours = StudentWorkingHours.objects.filter(student=target_student).order_by('weekday', 'start_time')

        # If schedule has not been manually customized, ensure all 7 days are ON by default
        if not is_custom:
            existing_weekdays = set(hours.values_list('weekday', flat=True))
            missing_weekdays = [w for w in range(7) if w not in existing_weekdays]
            if missing_weekdays:
                default_to_add = [
                    StudentWorkingHours(
                        student=target_student,
                        weekday=w,
                        start_time=datetime.time(9, 0),
                        end_time=datetime.time(17, 0)
                    )
                    for w in missing_weekdays
                ]
                StudentWorkingHours.objects.bulk_create(default_to_add)
                hours = StudentWorkingHours.objects.filter(student=target_student).order_by('weekday', 'start_time')

        serializer = StudentWorkingHoursSerializer(hours, many=True)
        return Response({
            "student_id": target_student.id,
            "is_custom": is_custom,
            "working_hours": serializer.data
        }, status=status.HTTP_200_OK)

    def put(self, request):
        user = request.user
        serializer = SetStudentWorkingHoursSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        student_id = serializer.validated_data.get('student_id')
        if is_student_user(user):
            target_student_id = user.id
        elif is_admin_user(user) or is_faculty_user(user):
            if not student_id:
                return Response({"student_id": "student_id is required."}, status=status.HTTP_400_BAD_REQUEST)
            target_student_id = int(student_id)
        else:
            return Response({
                "error_code": UNAUTHORIZED_ACTION,
                "detail": "You do not have permission to update student working hours."
            }, status=status.HTTP_403_FORBIDDEN)

        ranges = serializer.validated_data.get('ranges', [])
        is_custom = serializer.validated_data.get('is_custom', True)

        try:
            updated_hours = set_student_working_hours(
                actor=user,
                student=target_student_id,
                ranges=ranges,
                is_custom=is_custom
            )
            out_serializer = StudentWorkingHoursSerializer(updated_hours, many=True)
            return Response(out_serializer.data, status=status.HTTP_200_OK)
        except Exception as e:
            return service_error_response(e)


class StudentLeavesView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        student_id = request.query_params.get('student_id')

        parent_child_ids = None
        if is_student_user(user):
            target_student_id = user.id
        elif is_parent_user(user):
            parent_child_ids = list(
                StudentMetadata.objects.filter(Q(father=user) | Q(mother=user))
                .values_list('student_id', flat=True)
            )
            target_student_id = None
        elif is_admin_user(user) or is_faculty_user(user):
            target_student_id = int(student_id) if student_id else None
        else:
            return Response({
                "error_code": UNAUTHORIZED_ACTION,
                "detail": "You do not have permission to view student leaves."
            }, status=status.HTTP_403_FORBIDDEN)

        queryset = StudentLeave.objects.select_related('student', 'created_by')
        if parent_child_ids is not None:
            queryset = queryset.filter(student_id__in=parent_child_ids)
        elif target_student_id:
            queryset = queryset.filter(student_id=target_student_id)

        from_date = request.query_params.get('from')
        to_date = request.query_params.get('to')
        if from_date:
            queryset = queryset.filter(end_at__gte=from_date)
        if to_date:
            queryset = queryset.filter(start_at__lte=to_date)

        queryset = queryset.order_by('-start_at')
        paginator = CustomPageNumberPagination()
        page = paginator.paginate_queryset(queryset, request)
        serializer = StudentLeaveSerializer(page, many=True)
        return paginator.get_paginated_response(serializer.data)

    def post(self, request):
        user = request.user
        serializer = CreateStudentLeaveSerializer(data=request.data)
        if not serializer.is_valid():
            return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

        data = serializer.validated_data
        if is_student_user(user):
            target_student_id = user.id
        elif is_admin_user(user) or is_faculty_user(user):
            target_student_id = data.get('student_id')
            if not target_student_id:
                return Response({"student_id": "student_id is required."}, status=status.HTTP_400_BAD_REQUEST)
        else:
            return Response({
                "error_code": UNAUTHORIZED_ACTION,
                "detail": "You do not have permission to create student leaves."
            }, status=status.HTTP_403_FORBIDDEN)

        try:
            leave = add_student_leave(
                actor=user,
                student=target_student_id,
                start_at=data['start_at'],
                end_at=data['end_at'],
                all_day=data.get('all_day', False),
                reason=data.get('reason', '')
            )
            return Response(StudentLeaveSerializer(leave).data, status=status.HTTP_201_CREATED)
        except Exception as e:
            return service_error_response(e)


class StudentLeaveDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def _update(self, request, pk):
        user = request.user
        try:
            leave = StudentLeave.objects.get(id=pk)
        except StudentLeave.DoesNotExist:
            return Response({"detail": "Student leave not found."}, status=status.HTTP_404_NOT_FOUND)

        serializer = UpdateStudentLeaveSerializer(data=request.data)
        if not serializer.is_valid():
            return Response({
                "error_code": "VALIDATION_ERROR",
                "detail": serializer.errors
            }, status=status.HTTP_400_BAD_REQUEST)

        data = serializer.validated_data
        try:
            updated = update_student_leave(
                actor=user,
                leave=leave,
                start_at=data['start_at'],
                end_at=data['end_at'],
                all_day=data.get('all_day', False),
                reason=data.get('reason', '')
            )
            return Response(StudentLeaveSerializer(updated).data, status=status.HTTP_200_OK)
        except Exception as e:
            return service_error_response(e)

    def put(self, request, pk):
        return self._update(request, pk)

    def patch(self, request, pk):
        return self._update(request, pk)

    def delete(self, request, pk):
        user = request.user
        try:
            leave = StudentLeave.objects.get(id=pk)
        except StudentLeave.DoesNotExist:
            return Response({"detail": "Student leave not found."}, status=status.HTTP_404_NOT_FOUND)

        try:
            delete_student_leave(actor=user, leave=leave)
            return Response({"message": "Student leave deleted successfully."}, status=status.HTTP_200_OK)
        except Exception as e:
            return service_error_response(e)


class ValidateStudentsAvailabilityView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        student_ids = request.data.get('student_ids', [])
        start_at = request.data.get('start_at')
        end_at = request.data.get('end_at')
        exclude_session_id = request.data.get('exclude_session_id')

        if not start_at or not end_at:
            return Response({"detail": "start_at and end_at are required."}, status=status.HTTP_400_BAD_REQUEST)

        result = validate_students_availability(student_ids, start_at, end_at, exclude_session_id=exclude_session_id)
        return Response(result, status=status.HTTP_200_OK)

    def get(self, request):
        student_ids_str = request.query_params.get('student_ids', '')
        student_ids = [int(x.strip()) for x in student_ids_str.split(',') if x.strip().isdigit()]
        start_at = request.query_params.get('start_at')
        end_at = request.query_params.get('end_at')
        exclude_session_id = request.query_params.get('exclude_session_id')

        if not start_at or not end_at:
            return Response({"detail": "start_at and end_at are required."}, status=status.HTTP_400_BAD_REQUEST)

        result = validate_students_availability(student_ids, start_at, end_at, exclude_session_id=exclude_session_id)
        return Response(result, status=status.HTTP_200_OK)


class StudentSlotsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        date_str = request.query_params.get("date")
        duration = request.query_params.get("duration", 15)
        student_id = request.query_params.get("student_id")
        student_ids_str = request.query_params.get("student_ids")

        if not date_str:
            return Response(
                {"error_code": "DATE_REQUIRED", "detail": "date parameter is required in YYYY-MM-DD format."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            date_obj = datetime.date.fromisoformat(date_str)
        except ValueError:
            return Response(
                {"error_code": "INVALID_DATE_FORMAT", "detail": "Date must be in YYYY-MM-DD format."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            duration_int = int(duration)
        except (ValueError, TypeError):
            duration_int = 15

        from .services import get_student_slots

        # If multiple student_ids requested (e.g. for group session)
        if student_ids_str:
            clean_ids = [int(x.strip()) for x in student_ids_str.split(",") if x.strip().isdigit()]
            results = []
            for sid in clean_ids:
                data = get_student_slots(student_id=sid, date_obj=date_obj, duration_minutes=duration_int)
                results.append(data)
            return Response({"date": str(date_obj), "students": results}, status=status.HTTP_200_OK)

        # Single student_id
        target_student_id = None
        if student_id:
            try:
                target_student_id = int(student_id)
            except (ValueError, TypeError):
                pass
        elif not is_admin_user(user) and not is_faculty_user(user):
            target_student_id = user.id

        if not target_student_id:
            return Response(
                {"error_code": "STUDENT_ID_REQUIRED", "detail": "student_id is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        data = get_student_slots(student_id=target_student_id, date_obj=date_obj, duration_minutes=duration_int)
        return Response(data, status=status.HTTP_200_OK)



