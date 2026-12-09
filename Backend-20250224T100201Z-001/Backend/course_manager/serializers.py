from rest_framework import serializers

from sTest.aws_client import AwsStorageClient
from .models import Course, Question, CourseSubjects, CourseEnrollment, Subject, Material, SubTopic, Topic, FacultyCourseSubject
import json
from .utils import build_question_availability_map


class CourseSubjectsSerializer(serializers.ModelSerializer):
    id = serializers.IntegerField(source='subject.id', read_only=True)
    name = serializers.CharField(source='subject.name', read_only=True)
    course_subject_id = serializers.IntegerField(source='id', read_only=True)
    sections = serializers.SerializerMethodField()

    class Meta:
        model = CourseSubjects
        fields = (
            'id', 'course_subject_id', 'name', 'order', 'correct_answer_marks', 'incorrect_answer_marks', 'sections')

    def get_sections(self, obj):
        return obj.metadata['sections']


class CourseWithSubjectsSerializer(serializers.ModelSerializer):
    subjects = CourseSubjectsSerializer(source='coursesubjects_set', many=True)

    class Meta:
        model = Course
        fields = ['id', 'name', 'subjects']


class CourseSubjectsSerializerForUserDetails(serializers.ModelSerializer):
    id = serializers.IntegerField(source='subject.id', read_only=True)
    name = serializers.CharField(source='subject.name', read_only=True)
    course_subject_id = serializers.IntegerField(source='id', read_only=True)

    class Meta:
        model = CourseSubjects
        fields = ('id', 'course_subject_id', 'name', 'order')


class CourseWithSubjectsSerializerForUserDetails(serializers.ModelSerializer):
    subjects = CourseSubjectsSerializerForUserDetails(source='coursesubjects_set', many=True)

    class Meta:
        model = Course
        fields = ['id', 'name', 'subjects']


class CourseSerializer(serializers.ModelSerializer):
    class Meta:
        model = Course
        fields = ['id', 'name']


class SubjectSerializer(serializers.ModelSerializer):
    course_subject_id = serializers.SerializerMethodField()

    class Meta:
        model = Subject
        fields = ['id', 'name', 'course_subject_id']

    def get_course_subject_id(self, obj):
        course_id = self.context.get("course_id")
        if not course_id:
            return None

        cs = CourseSubjects.objects.filter(
            course_id=course_id,
            subject=obj
        ).first()

        return cs.id if cs else None



class SubjectMiniSerializer(serializers.ModelSerializer):
    class Meta:
        model = Subject
        fields = ['id', 'name']

class CourseMiniSerializer(serializers.ModelSerializer):
    class Meta:
        model = Course
        fields = ['id', 'name']


class CreateOptionSerializer(serializers.Serializer):
    def to_internal_value(self, data):
        # Depending on the context, handle as list of strings or list of dicts
        question_type = self.context.get('question_type')
        if question_type == Question.FILL_IN_BLANKS:
            # Expect data to be just the answer string
            return data
        else:
            # For other question types, expect data as a dictionary
            return {
                'description': data.get('description'),
                'is_correct': data.get('is_correct', False)
            }

    def to_representation(self, instance):
        # Handle representation based on instance type (string or dict)
        if isinstance(instance, str):
            return instance  # for fill in the blanks
        else:
            return {  # for other question types
                'description': instance['description'],
                'is_correct': instance.get('is_correct', False)
            }


class CreateQuestionSerializer(serializers.ModelSerializer):
    options = serializers.JSONField()
    topic = serializers.CharField(write_only=True)
    sub_topic = serializers.CharField(write_only=True, required=False, allow_blank=True, allow_null=True)

    class Meta:
        model = Question
        fields = ['id', 'course_subject', 'description', 'reading_comprehension_passage', 'options', 'question_type',
                  'question_subtype',
                  'topic', 'sub_topic', 'difficulty', 'test_type', 'created_by', 'updated_by', 'is_active',
                  'show_calculator', 'directions', 'explanation','srno']
        read_only_fields = ['id']
    def validate(self, data):
        if data['question_type'] in [Question.MCQ]:

            # Validation logic for different question types
            if data['question_subtype'] == Question.MCQ_READING_COMPREHENSION and not data.get(
                    'reading_comprehension_passage'):
                raise serializers.ValidationError("Reading comprehension passage is required.")
            elif data['question_subtype'] == Question.FILL_IN_BLANKS:
                # Validate that options are a list of strings for fill in the blanks
                if not isinstance(data.get('options', []), list) or not all(
                        isinstance(opt, str) for opt in data['options']):
                    raise serializers.ValidationError("Options for fill in the blanks must be a list of strings.")
            elif data['question_subtype'] in [Question.MCQ_SINGLE_CHOICE_QUESTION, Question.MCQ_MULTI_CHOICE_QUESTION,
                                              Question.MCQ_READING_COMPREHENSION]:
                # Validate that at least one option is marked as correct for choice questions
                correct_options = [opt for opt in data.get('options', []) if opt.get('is_correct')]
                if not correct_options:
                    raise serializers.ValidationError("At least one option must be marked as correct.")

        elif data['question_type'] in [Question.GRIDIN]:
            value = data.get('options', [])

            # Validation logic for different question types
            if data['question_subtype'] == Question.GRIDIN_SINGLE_ANSWER and not value and not len(value) == 1:
                raise serializers.ValidationError(
                    {f"{Question.GRIDIN_SINGLE_ANSWER}": "should have At least single Answer."})

            elif data['question_subtype'] == Question.GRIDIN_MULTI_ANSWER and not value and len(value) < 2:
                raise serializers.ValidationError(
                    {f"{Question.GRIDIN_MULTI_ANSWER}": "At least two or more answer are required."})

            elif data['question_subtype'] == Question.GRIDIN_RANGE_BASED_ANSWER:

                if not isinstance(value, list):
                    raise serializers.ValidationError("Range based answer must be a list of expressions.")

                for expression in value:
                    if not isinstance(expression, dict):
                        raise serializers.ValidationError(
                            {f"{Question.GRIDIN_RANGE_BASED_ANSWER}": "Each expression must be a dictionary"})

                for key in expression:
                    if key not in Question.operator_mapper.keys():
                        formated_operator_str = ",".join(list(Question.operator_mapper.keys()))
                        raise serializers.ValidationError(
                            f"""Invalid expression type '{key}'. Valid expression are {formated_operator_str}""")

        return data

    def create(self, validated_data):
        topic_name = validated_data.pop('topic')
        sub_topic_name = validated_data.pop('sub_topic', None)

        topic, _ = Topic.objects.get_or_create(name=topic_name, course_subject=validated_data['course_subject'])
        sub_topic = None
        if sub_topic_name:
            sub_topic, _ = SubTopic.objects.get_or_create(name=sub_topic_name, topic=topic)

        question = Question.objects.create(**validated_data, topic=topic, sub_topic=sub_topic)
        return question

    def update(self, instance, validated_data):
        topic_value = validated_data.pop('topic', None)
        sub_topic_value = validated_data.pop('sub_topic', None)

        if topic_value:

            # If frontend sends topic ID
            if str(topic_value).isdigit():
                topic = Topic.objects.filter(id=topic_value).first()

            # If frontend sends topic name
            else:
                topic, _ = Topic.objects.get_or_create(
                    name=topic_value,
                    course_subject=validated_data.get(
                        'course_subject', instance.course_subject
                    )
                )

            if topic:
                instance.topic = topic
        if sub_topic_value:

            if str(sub_topic_value).isdigit():
                sub_topic = SubTopic.objects.filter(id=sub_topic_value).first()
            else:
                sub_topic, _ = SubTopic.objects.get_or_create(
                    name=sub_topic_value,
                    topic=instance.topic
                )

            if sub_topic:
                instance.sub_topic = sub_topic

        for attr, value in validated_data.items():
            setattr(instance, attr, value)

        instance.save()
        return instance


class QuestionDetailsSerializer(serializers.ModelSerializer):
    class Meta:
        model = Question
        fields = ['id', 'description', 'reading_comprehension_passage', 'question_type', 'question_subtype', 'options',
                  'show_calculator', 'directions', 'explanation']


class QuestionListSerializer(serializers.ModelSerializer):
    topic = serializers.CharField(source='topic.name')
    sub_topic = serializers.CharField(source='sub_topic.name', allow_null=True)

    available_in_other_courses = serializers.SerializerMethodField()
    available_courses = serializers.SerializerMethodField()

    created_by = serializers.SerializerMethodField()
    created_at = serializers.SerializerMethodField()
    updated_by = serializers.SerializerMethodField()
    updated_at = serializers.SerializerMethodField()

    time_taken = serializers.SerializerMethodField()
    fastest_solve_time = serializers.SerializerMethodField()

    class Meta:
        model = Question
        fields = [
            'srno', 'id', 'description', 'course_subject',
            'reading_comprehension_passage', 'question_type',
            'question_subtype', 'options', 'has_suggestion',
            'topic', 'sub_topic', 'difficulty', 'test_type',
            'is_active', 'show_calculator', 'directions',
            'explanation', 'time_taken', 'fastest_solve_time',
            'created_by', 'created_at',
            'updated_by', 'updated_at',
            'available_in_other_courses',
            'available_courses'
        ]

    # 🔑 SAME QUESTION SIGNATURE
    def _get_signature(self, obj):
        return (
            obj.description,
            json.dumps(obj.options, sort_keys=True),
            obj.topic.name if obj.topic else None,
            obj.sub_topic.name if obj.sub_topic else None
        )

    def get_available_courses(self, obj):
        availability_map = self.context.get('availability_map', {})
        return availability_map.get(self._get_signature(obj), [])

    def get_available_in_other_courses(self, obj):
        return len(self.get_available_courses(obj)) > 1

    # -------- Audit fields --------
    def get_created_by(self, obj):
        log = obj.logs.filter(action="ADD").order_by("timestamp").first()
        return log.user.name if log else None

    def get_created_at(self, obj):
        log = obj.logs.filter(action="ADD").order_by("timestamp").first()
        return log.timestamp if log else None

    def get_updated_by(self, obj):
        log = obj.logs.filter(action="EDIT").order_by("-timestamp").first()
        return log.user.name if log else None

    def get_updated_at(self, obj):
        log = obj.logs.filter(action="EDIT").order_by("-timestamp").first()
        return log.timestamp if log else None

    def get_time_taken(self, obj):
        test_submission_id = self.context.get("test_submission_id")
        practice_test_result_id = self.context.get("practice_test_result_id")

        if test_submission_id:
            from test_manager.models import QuestionAnswer

            ans = QuestionAnswer.objects.filter(
                question=obj,
                result__test_submission_id=test_submission_id,
            ).first()

            return ans.time_taken if ans else 0

        if practice_test_result_id:
            from test_manager.models import PracticeQuestionAnswer

            ans = PracticeQuestionAnswer.objects.filter(
                question=obj,
                practice_test_result_id=practice_test_result_id,
            ).first()

            return ans.time_taken if ans else 0

        return 0

    def get_fastest_solve_time(self, obj):
        test_submission_id = self.context.get("test_submission_id")
        practice_test_result_id = self.context.get("practice_test_result_id")

        if test_submission_id:
            try:
                from test_manager.models import QuestionAnswer, TestSubmission
                from django.db.models import Min

                min_time = QuestionAnswer.objects.filter(
                    question=obj,
                    is_correct=True,
                    is_skipped=False,
                    time_taken__gt=0,
                    result__test_submission__status=TestSubmission.COMPLETED,
                ).aggregate(min_time=Min("time_taken"))["min_time"]

                if min_time is None:
                    min_time = QuestionAnswer.objects.filter(
                        question=obj,
                        is_correct=True,
                        is_skipped=False,
                        time_taken__gt=0,
                    ).aggregate(min_time=Min("time_taken"))["min_time"]

                return min_time if min_time is not None else 0
            except Exception:
                return 0

        if practice_test_result_id:
            try:
                from test_manager.models import PracticeQuestionAnswer
                from django.db.models import Min

                min_time = PracticeQuestionAnswer.objects.filter(
                    question=obj,
                    is_correct=True,
                    is_skipped=False,
                    time_taken__gt=0,
                    practice_test_result__status="COMPLETED",
                ).aggregate(min_time=Min("time_taken"))["min_time"]

                if min_time is None:
                    min_time = PracticeQuestionAnswer.objects.filter(
                        question=obj,
                        is_correct=True,
                        is_skipped=False,
                        time_taken__gt=0,
                    ).aggregate(min_time=Min("time_taken"))["min_time"]

                return min_time if min_time is not None else 0
            except Exception:
                return 0

        return 0



    def get_created_by(self, obj):
        log = obj.logs.filter(action="ADD").order_by("timestamp").first()
        return log.user.name if log else None

    def get_created_at(self, obj):
        log = obj.logs.filter(action="ADD").order_by("timestamp").first()
        return log.timestamp if log else None

    def get_updated_by(self, obj):
        log = obj.logs.filter(action="EDIT").order_by("-timestamp").first()
        return log.user.name if log else None

    def get_updated_at(self, obj):
        log = obj.logs.filter(action="EDIT").order_by("-timestamp").first()
        return log.timestamp if log else None

class CourseEnrollmentSerializer(serializers.ModelSerializer):
    course = CourseWithSubjectsSerializerForUserDetails()
    session_types = serializers.SerializerMethodField()

    class Meta:
        model = CourseEnrollment
        fields = ['course', 'subscription_start_date', 'subscription_end_date', 'subscription_type', 'session_types', 'is_one_to_one', 'is_group']

    def get_session_types(self, obj):
        types = []
        if getattr(obj, 'is_one_to_one', False):
            types.append("ONE_TO_ONE")
        if getattr(obj, 'is_group', False):
            types.append("GROUP")
        return types


class FacultyCourseSubjectSerializer(serializers.ModelSerializer):
    course_id = serializers.IntegerField(source='course_subject.course.id', read_only=True)
    course_name = serializers.CharField(source='course_subject.course.name', read_only=True)
    subject_id = serializers.IntegerField(source='course_subject.subject.id', read_only=True)
    subject_name = serializers.CharField(source='course_subject.subject.name', read_only=True)
    course_subject_id = serializers.IntegerField(source='course_subject.id', read_only=True)

    class Meta:
        model = FacultyCourseSubject
        fields = ['course_id', 'course_name', 'subject_id', 'subject_name', 'course_subject_id', 'created_at']


class SectionSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=30)
    no_of_questions = serializers.IntegerField()
    time_limit = serializers.IntegerField()


class CourseSubjectSerializer(serializers.Serializer):
    course_subject_id = serializers.IntegerField(required=False)
    name = serializers.CharField(max_length=30)
    order = serializers.IntegerField()
    correct_answer_marks = serializers.IntegerField()
    incorrect_answer_marks = serializers.IntegerField()
    sections = SectionSerializer(many=True)


class CreateCourseSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=30)
    subjects = CourseSubjectSerializer(many=True)


# class MaterialSerializer(serializers.ModelSerializer):
#     file = serializers.FileField(read_only=True, required=False)
#     topic = serializers.CharField(write_only=True)
#     sub_topic = serializers.CharField(write_only=True, required=False, allow_blank=True, allow_null=True)

#     class Meta:
#         model = Material
#         fields = ['course_subject', 'name', 'file', 'access_type', 'material_type', 'file_name', 'uploaded_file_name',
#                   'url', 'created_by', 'updated_by', 'topic', 'sub_topic']

#     def create(self, validated_data):
#         topic_name = validated_data.pop('topic')
#         sub_topic_name = validated_data.pop('sub_topic', None)

#         topic, _ = Topic.objects.get_or_create(name=topic_name, course_subject=validated_data['course_subject'])
#         sub_topic = None
#         if sub_topic_name:
#             sub_topic, _ = SubTopic.objects.get_or_create(name=sub_topic_name, topic=topic)

#         material = Material.objects.create(**validated_data, topic=topic, sub_topic=sub_topic)
#         return material

class MaterialSerializer(serializers.ModelSerializer):
    file = serializers.FileField(read_only=True, required=False)
    topic = serializers.CharField(write_only=True)
    sub_topic = serializers.CharField(write_only=True, required=False, allow_blank=True, allow_null=True)

    class Meta:
        model = Material
        fields = ['course_subject', 'name', 'file', 'access_type', 'material_type', 'file_name',
                  'uploaded_file_name', 'url', 'created_by', 'updated_by', 'topic', 'sub_topic']

    def create(self, validated_data):
        topic_name = validated_data.pop('topic')
        sub_topic_name = validated_data.pop('sub_topic', None)

        topic, _ = Topic.objects.get_or_create(name=topic_name, course_subject=validated_data['course_subject'])
        sub_topic = None
        if sub_topic_name:
            sub_topic, _ = SubTopic.objects.get_or_create(name=sub_topic_name, topic=topic)

        return Material.objects.create(**validated_data, topic=topic, sub_topic=sub_topic)

    def update(self, instance, validated_data):
        topic_name = validated_data.pop('topic', None)
        sub_topic_name = validated_data.pop('sub_topic', None)

        if topic_name:
            topic, _ = Topic.objects.get_or_create(name=topic_name, course_subject=validated_data.get(
                'course_subject', instance.course_subject))
            instance.topic = topic

        if sub_topic_name:
            sub_topic, _ = SubTopic.objects.get_or_create(name=sub_topic_name, topic=instance.topic)
            instance.sub_topic = sub_topic

        for attr, value in validated_data.items():
            setattr(instance, attr, value)

        instance.save()
        return instance


class MaterialListSerializer(serializers.ModelSerializer):
    # course = serializers.SerializerMethodField()
    # subject = serializers.SerializerMethodField()
    created_by = serializers.SerializerMethodField()
    topic = serializers.CharField(source='topic.name')
    sub_topic = serializers.CharField(source='sub_topic.name', allow_null=True)

    class Meta:
        model = Material
        fields = ['id', 'course_subject', 'name', 'material_type', 'access_type', 'file_name',
                  'uploaded_at', 'created_by', 'topic', 'sub_topic']

    # def get_course(self, obj):
    #     return obj.course_subject.course.name
    #
    # def get_subject(self, obj):
    #     return obj.course_subject.subject.name

    def get_created_by(self, obj):
        return obj.created_by.name


class MaterialDetailsSerializer(serializers.ModelSerializer):
    material_url = serializers.SerializerMethodField()
    created_by = serializers.SerializerMethodField()
    topic = serializers.CharField(source='topic.name')
    sub_topic = serializers.CharField(source='sub_topic.name', allow_null=True)

    class Meta:
        model = Material
        fields = ['id', 'course_subject', 'name', 'material_type', 'access_type', 'file_name',
                  'material_url', 'uploaded_at', 'created_by', 'topic', 'sub_topic']

    def get_material_url(self, obj):
        if obj.url is None:
            aws_storage_client = AwsStorageClient()
            return aws_storage_client.get_url(source='study_material', filename=obj.uploaded_file_name)
        else:
            return obj.url

    def get_created_by(self, obj):
        return obj.created_by.name


class SubTopicSerializer(serializers.ModelSerializer):
    course = CourseMiniSerializer(
        source='topic.course_subject.course',
        read_only=True
    )
    subject = SubjectMiniSerializer(
        source='topic.course_subject.subject',
        read_only=True
    )

    class Meta:
        model = SubTopic
        fields = ['id', 'name', 'course', 'subject']




class TopicSerializer(serializers.ModelSerializer):
    course = CourseMiniSerializer(
        source='course_subject.course',
        read_only=True
    )
    subject = SubjectMiniSerializer(
        source='course_subject.subject',
        read_only=True
    )
    subtopics = SubTopicSerializer(many=True, read_only=True)

    class Meta:
        model = Topic
        fields = ['id', 'name', 'course', 'subject', 'subtopics']




class CourseEnrollmentUpdateSerializer(serializers.ModelSerializer):
    course_id = serializers.IntegerField()

    class Meta:
        model = CourseEnrollment
        fields = ['course_id', 'subscription_start_date', 'subscription_end_date', 'subscription_type']

    def update(self, instance, validated_data):
        # course_data = validated_data.pop('course', {})
        course_id = validated_data.get('course_id')

        if course_id is not None:
            instance.course = Course.objects.get(id=course_id)

        instance.subscription_start_date = validated_data.get('subscription_start_date',
                                                              instance.subscription_start_date)
        instance.subscription_end_date = validated_data.get('subscription_end_date', instance.subscription_end_date)
        instance.subscription_type = validated_data.get('subscription_type', instance.subscription_type)

        instance.save()
        return instance
