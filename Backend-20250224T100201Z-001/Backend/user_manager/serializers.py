import datetime

from dateutil.relativedelta import relativedelta
from django.db import transaction
from rest_framework import serializers

from course_manager.models import Course, CourseEnrollment
from course_manager.serializers import CourseEnrollmentSerializer, CourseEnrollmentUpdateSerializer
from .models import User, Role, TempUser, StudentMetadata
from .utils import generate_secure_password, send_password_reset_link


class UserSerializer(serializers.ModelSerializer):
    role_name = serializers.CharField(source='role.name', read_only=True)
    course_details = serializers.SerializerMethodField()
    role_label = serializers.SerializerMethodField()
    parent_details = serializers.SerializerMethodField()
    faculty_details = serializers.SerializerMethodField()
    mentor_details = serializers.SerializerMethodField()
    course = serializers.SerializerMethodField()
    teaches = serializers.SerializerMethodField()
    user_type = serializers.CharField(read_only=True)

    class Meta:
        model = User
        fields = [
           'id',
    'email',
    'phone_number',
    'alternative_number',
    'name',
    'role',
    'course',
    'role_name',
    'user_type',
    'role_label',
    'created_at',
    'updated_at',
    'course_details',
    'parent_details',
    'faculty_details',
    'mentor_details',
    'teaches',
    'address',
    'dob',
    'blood_group',
    'is_active',
        ]
        read_only_fields = ('created_at', 'updated_at', 'is_active')
        extra_kwargs = {'password': {'write_only': True, 'required': False}}

    
    

    def get_course(self, obj):
        if obj.role.name == 'student':
            enrollment = CourseEnrollment.objects.filter(student=obj).first()
            if enrollment:
                return {
                    "id": enrollment.course.id,
                    "name": enrollment.course.name
                }
        return None

    def get_teaches(self, obj):
        if hasattr(obj, 'role') and obj.role and obj.role.name == 'faculty':
            from course_manager.serializers import FacultyCourseSubjectSerializer
            assignments = obj.teaching_assignments.select_related('course_subject__course', 'course_subject__subject').all()
            return FacultyCourseSubjectSerializer(assignments, many=True).data
        return None

    def get_course_details(self, obj):
        if obj.role.name == 'student':
            course_enrollments = CourseEnrollment.objects.filter(student=obj)
            return CourseEnrollmentSerializer(course_enrollments, many=True).data if course_enrollments else None
        return None

    def get_role_label(self, obj):
        return obj.role.name.replace('_', ' ').capitalize()

    def _get_student_metadata(self, student):
        return StudentMetadata.objects.filter(student=student).first()

    def get_parent_details(self, obj):
        if obj.role.name == 'student':
            student_metadata = self._get_student_metadata(obj)
            if student_metadata:
                return {
                    'father': UserDetailSerializer(student_metadata.father).data if student_metadata.father else None,
                    'mother': UserDetailSerializer(student_metadata.mother).data if student_metadata.mother else None
                }
        return None

    def get_faculty_details(self, obj):
        if obj.role.name == 'student':
            student_metadata = self._get_student_metadata(obj)
            if student_metadata:
                return UserDetailSerializer(student_metadata.faculties.all(), many=True).data
        return None


    def get_mentor_details(self, obj):
        if obj.role.name == 'student':
            student_metadata = self._get_student_metadata(obj)
            return UserDetailSerializer(
                student_metadata.mentor).data if student_metadata and student_metadata.mentor else None
        return None


class UserDetailSerializer(serializers.ModelSerializer):
    role = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ['id', 'name', 'email', 'phone_number', 'role']

    def get_role(self, obj):
        return obj.role.name.replace('_', ' ').capitalize()


class TempUserSerializer(serializers.ModelSerializer):
    class Meta:
        model = TempUser
        fields = ['id', 'email', 'phone_number', 'name', 'courses']



class RoleSerializer(serializers.ModelSerializer):
    label = serializers.SerializerMethodField()

    class Meta:
        model = Role
        fields = ('id', 'name', 'label')

    def get_label(self, obj):
        return obj.name.replace('_', ' ').capitalize()


class UserCreationSerializer(serializers.ModelSerializer):
    id = serializers.CharField(read_only=True, required=False)
    courses = serializers.ListField(
        child=serializers.JSONField(),
        write_only=True,
        required=False
    )
    teaches = serializers.ListField(
        child=serializers.JSONField(),
        write_only=True,
        required=False
    )

    # father_email = serializers.EmailField(write_only=True, required=False, allow_blank=True, allow_null=True)
    # father_phone_number = serializers.CharField(write_only=True, required=False, allow_blank=True, allow_null=True)
    # father_name = serializers.CharField(write_only=True, required=False, allow_blank=True, allow_null=True)
    # mother_email = serializers.EmailField(write_only=True, required=False, allow_blank=True, allow_null=True)
    # mother_phone_number = serializers.CharField(write_only=True, required=False, allow_blank=True, allow_null=True)
    # mother_name = serializers.CharField(write_only=True, required=False, allow_blank=True, allow_null=True)

    class Meta:
        model = User
        fields = ['id', 'email', 'phone_number', 'alternative_number', 'name',
            'role', 'courses', 'teaches', 'address', 'dob', 'blood_group']

    def validate(self, data):
        role = data.get('role')
        role_name = role.name if role else None
        request = self.context.get('request')

        has_session_types = any(isinstance(c, dict) and 'session_types' in c for c in data.get('courses', []))
        has_teaches = 'teaches' in data and bool(data['teaches'])

        if has_session_types or has_teaches:
            if request and hasattr(request, 'user') and request.user.is_authenticated:
                if not (request.user.role and request.user.role.name == 'admin'):
                    raise serializers.ValidationError("Only administrators can configure session types or teaching assignments.")

        if has_teaches and role_name != 'faculty':
            raise serializers.ValidationError({"teaches": "Teaching assignments can only be set for faculty users."})

        if role_name != 'student' and data.get('courses'):
            raise serializers.ValidationError({"courses": "Courses can only be set for student users."})

        if has_session_types and role_name != 'student':
            raise serializers.ValidationError({"session_types": "Session types can only be set for student users."})

        return data

    # def validate(self, data):
    #     role = data.get('role')
    #     if role.name == 'student':
    #         father_details = any([data.get('father_email'), data.get('father_phone_number'), data.get('father_name')])
    #         mother_details = any([data.get('mother_email'), data.get('mother_phone_number'), data.get('mother_name')])
    #
    #         if not father_details and not mother_details:
    #             raise serializers.ValidationError("At least one parent's details must be provided.")
    #
    #     return data

    # def create_parent_user(self, parent_data, role_name):
    #     if not parent_data['email']:
    #         return None
    #
    #     parent_role = Role.objects.get(name='parent')
    #     parent_user = User.objects.create(
    #         email=parent_data['email'],
    #         phone_number=parent_data['phone_number'],
    #         name=parent_data['name'],
    #         role=parent_role,
    #         password=generate_secure_password()
    #     )
    #     parent_user.set_password(generate_secure_password())
    #     parent_user.change_password = True
    #     parent_user.save()
    #     send_password_reset_link(parent_user)
    #     return parent_user

    def create(self, validated_data):
        with transaction.atomic():
            role = validated_data.get('role')
            teaches_data = validated_data.pop('teaches', [])
            address = validated_data.pop('address', '')
            dob = validated_data.pop('dob', None)
            blood_group = validated_data.pop('blood_group', '')
            alternative_number = validated_data.pop('alternative_number', None) 

            user = User.objects.create(
                email=validated_data['email'],
                phone_number=validated_data['phone_number'],
                alternative_number=alternative_number,
                name=validated_data['name'],
                role=role,
                address=address,
                dob=dob,
                blood_group=blood_group,
                
            )
            user.set_password(generate_secure_password())
            user.change_password = True
            user.save()

            if role.name == 'student':
                # father_data = {
                #     'email': validated_data.pop('father_email', None),
                #     'phone_number': validated_data.pop('father_phone_number', None),
                #     'name': validated_data.pop('father_name', None)
                # }
                # mother_data = {
                #     'email': validated_data.pop('mother_email', None),
                #     'phone_number': validated_data.pop('mother_phone_number', None),
                #     'name': validated_data.pop('mother_name', None)
                # }
                #
                # father_user = self.create_parent_user(father_data, 'parent') if father_data['email'] else None
                # mother_user = self.create_parent_user(mother_data, 'parent') if mother_data['email'] else None

                from course_manager.services import set_session_types
                courses_data = validated_data.pop('courses', [])
                for item in courses_data:
                    if isinstance(item, dict):
                        course_id_or_name = item.get('course') or item.get('course_name') or item.get('name') or item.get('course_id')
                        session_types = item.get('session_types', [])
                    else:
                        course_id_or_name = item
                        session_types = []

                    if isinstance(course_id_or_name, int) or (isinstance(course_id_or_name, str) and str(course_id_or_name).isdigit()):
                        course = Course.objects.get(id=int(course_id_or_name))
                    else:
                        course = Course.objects.get(name=str(course_id_or_name))

                    enrollment = CourseEnrollment.objects.create(
                        student=user,
                        course=course,
                        subscription_start_date=datetime.date.today(),
                        subscription_end_date=datetime.date.today() + relativedelta(months=+4),
                        subscription_type=CourseEnrollment.FREE
                    )
                    if session_types:
                        is_one_to_one = "ONE_TO_ONE" in session_types
                        is_group = "GROUP" in session_types
                        set_session_types(enrollment, is_one_to_one, is_group)

                # StudentMetadata.create_metadata(student=user, father=father_user, mother=mother_user)
                StudentMetadata.create_metadata(student=user)

            elif role.name == 'faculty':
                if teaches_data:
                    from course_manager.services import set_faculty_assignments
                    set_faculty_assignments(user, teaches_data)

            send_password_reset_link(user)
            return user


class CourseSubscriptionSerializer(serializers.Serializer):
    course = serializers.CharField(required=True)
    subscription_start_date = serializers.DateField(required=True)
    subscription_end_date = serializers.DateField(required=True)
    subscription_type = serializers.ChoiceField(choices=[('FREE', 'Free'), ('PAID', 'Paid')])
    session_types = serializers.ListField(child=serializers.CharField(), required=False, allow_empty=True)


class ApproveStudentSubscriptionSerializer(serializers.Serializer):
    student = serializers.IntegerField(required=True)
    courses = CourseSubscriptionSerializer(many=True)
    is_temp_user = serializers.BooleanField(required=True)

    faculties = serializers.ListField(
        child=serializers.IntegerField(),
        required=False
    )
    mentor = serializers.IntegerField(required=False)

    # Optional parent fields
    father_id = serializers.IntegerField(required=False)
    father_email = serializers.EmailField(required=False)
    father_phone_number = serializers.CharField(max_length=16, required=False)
    father_name = serializers.CharField(max_length=30, required=False)

    mother_id = serializers.IntegerField(required=False)
    mother_email = serializers.EmailField(required=False)
    mother_phone_number = serializers.CharField(max_length=16, required=False)
    mother_name = serializers.CharField(max_length=30, required=False)

    def validate(self, data):
        if data['is_temp_user'] and not TempUser.objects.filter(pk=data['student']).exists():
            raise serializers.ValidationError({"student": "Invalid student ID."})
        if not data['is_temp_user'] and not User.objects.filter(pk=data['student']).exists():
            raise serializers.ValidationError({"student": "Invalid student ID."})

        if data['is_temp_user']:
            if 'father_id' not in data and 'father_email' not in data and \
               'mother_id' not in data and 'mother_email' not in data:
                raise serializers.ValidationError(
                    {"parent": "At least one of father or mother details are required for a temporary user."}
                )
            if 'father_email' in data or 'mother_email' in data:
                required_parent_fields = ['email', 'phone_number', 'name']
                for parent_type in ['father', 'mother']:
                    if f'{parent_type}_email' in data:
                        for field in required_parent_fields:
                            full_field_name = f'{parent_type}_{field}'
                            if full_field_name not in data:
                                raise serializers.ValidationError(
                                    {full_field_name: f"{full_field_name} is required for a temporary user."}
                                )
        return data



class ChangePasswordSerializer(serializers.Serializer):
    old_password = serializers.CharField(required=True)
    new_password = serializers.CharField(required=True)


class StudentSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ['id', 'name', 'email']


class LoginSerializer(serializers.ModelSerializer):
    role_name = serializers.CharField(source='role.name', read_only=True)
    csrf_token = serializers.CharField(read_only=True)
    subscription_type = serializers.SerializerMethodField()
    is_one_to_one = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            'id',
            'email', 
            'phone_number',
            'name',
            'role',
            'role_name',
            'csrf_token',
            'change_password',
            'subscription_type',
            'is_one_to_one',
        ]

    def get_subscription_type(self, obj):
        if obj.role.name.lower() != "student":
            return None

        return (
            "PAID"
            if CourseEnrollment.objects.filter(
                student=obj,
                subscription_type="PAID"
            ).exists()
            else "FREE"
        )

    def get_is_one_to_one(self, obj):
        if not getattr(obj, 'role', None) or obj.role.name.lower() != "student":
            return False
        return CourseEnrollment.objects.filter(student=obj, is_one_to_one=True).exists()



class UserUpdateSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = [
            'email',
            'phone_number',
            'alternative_number',
            'name',
            'address',
            'dob',
            'blood_group',
        ]

        extra_kwargs = {
            'email': {'required': False},
            'phone_number': {'required': False},
            'alternative_number': {
                'required': False,
                'allow_null': True,
                'allow_blank': True,
            },
            'name': {'required': False},
            'address': {
                'required': False,
                'allow_blank': True,
            },
            'dob': {
                'required': False,
                'allow_null': True,
            },
            'blood_group': {
                'required': False,
                'allow_blank': True,
                'allow_null': True,
            },
        }


class StudentUpdateSerializer(serializers.Serializer):
    faculties = serializers.ListField(
        child=serializers.IntegerField(),
        required=False
    )
    mentor = serializers.IntegerField(required=False, allow_null=True)
    courses = CourseSubscriptionSerializer(many=True, required=False)

    def update(self, instance, validated_data):
        student_metadata = instance.student_metadata

        # ---------- FACULTIES ----------
        if 'faculties' in validated_data:
            faculty_users = User.objects.filter(id__in=validated_data['faculties'])
            student_metadata.faculties.set(faculty_users)

        # ---------- MENTOR (FIXED) ----------
        if 'mentor' in validated_data:
            mentor_id = validated_data['mentor']
            print("Mentor ID:", mentor_id)
            if mentor_id:
                student_metadata.mentor = User.objects.get(id=mentor_id)
                print("Assigned Mentor:", student_metadata.mentor)
            else:
                student_metadata.mentor = None  # explicitly remove mentor

        student_metadata.save()

        # ---------- COURSES ----------
        if 'courses' in validated_data:
            from course_manager.services import set_session_types
            existing_enrollments = {
                e.course.name: e for e in CourseEnrollment.objects.filter(student=instance).select_related('course')
            }
            new_course_names = {c['course'] for c in validated_data['courses']}

            # Remove enrollments for courses that are no longer in the list
            for course_name, enrollment in list(existing_enrollments.items()):
                if course_name not in new_course_names:
                    enrollment.delete()

            # Update existing or create new enrollments in place
            for enrollment_data in validated_data['courses']:
                course_name = enrollment_data['course']
                course = Course.objects.get(name=course_name)
                session_types = enrollment_data.get('session_types')

                if course_name in existing_enrollments:
                    enrollment = existing_enrollments[course_name]
                    enrollment.subscription_start_date = enrollment_data['subscription_start_date']
                    enrollment.subscription_end_date = enrollment_data['subscription_end_date']
                    enrollment.subscription_type = enrollment_data['subscription_type']
                    enrollment.save()
                else:
                    enrollment = CourseEnrollment.objects.create(
                        student=instance,
                        course=course,
                        subscription_start_date=enrollment_data['subscription_start_date'],
                        subscription_end_date=enrollment_data['subscription_end_date'],
                        subscription_type=enrollment_data['subscription_type']
                    )

                # Atomically set session types if explicitly provided
                if session_types is not None:
                    is_one_to_one = "ONE_TO_ONE" in session_types
                    is_group = "GROUP" in session_types
                    set_session_types(enrollment, is_one_to_one, is_group)

        return instance


