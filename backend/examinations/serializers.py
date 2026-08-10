from rest_framework import serializers
from decimal import Decimal
from .models import (
    ExamType, Examination, Grade, Marks, FinalGrade,
    Result, ResultApproval, MarksEditPermission, OfferingMarksEditRequest,
)


class ExamTypeSerializer(serializers.ModelSerializer):
    class Meta:
        model = ExamType
        fields = '__all__'
        read_only_fields = ['exam_type_id']


class ExaminationSerializer(serializers.ModelSerializer):
    course_code  = serializers.CharField(source='course.course_code', read_only=True)
    exam_type_name = serializers.CharField(source='exam_type.type_name', read_only=True)

    class Meta:
        model = Examination
        fields = '__all__'
        read_only_fields = ['exam_id', 'created_at']


class GradeSerializer(serializers.ModelSerializer):
    class Meta:
        model = Grade
        fields = '__all__'
        read_only_fields = ['grade_id']


class MarksSerializer(serializers.ModelSerializer):
    student_reg  = serializers.CharField(source='student.registration_number', read_only=True)
    exam_name    = serializers.CharField(source='exam.exam_name', read_only=True)

    class Meta:
        model = Marks
        fields = '__all__'
        read_only_fields = ['marks_id', 'entered_at']

    def validate(self, attrs):
        is_absent = attrs.get(
            'is_absent',
            self.instance.is_absent if self.instance else False,
        )
        obtained = attrs.get('obtained_marks')
        if obtained is None and self.instance is not None and 'obtained_marks' not in attrs:
            obtained = self.instance.obtained_marks

        exam = self.instance.exam if self.instance else None
        if exam is None:
            exam_ref = attrs.get('exam') or self.initial_data.get('exam')
            if isinstance(exam_ref, Examination):
                exam = exam_ref
            elif exam_ref:
                exam = Examination.objects.filter(pk=exam_ref).first()

        if not is_absent and obtained is not None and exam is not None:
            if obtained < 0:
                raise serializers.ValidationError(
                    {'obtained_marks': 'Marks cannot be negative.'},
                )
            if Decimal(str(obtained)) > Decimal(str(exam.total_marks)):
                raise serializers.ValidationError(
                    {
                        'obtained_marks': (
                            f'Marks cannot exceed the exam total of {exam.total_marks:g}.'
                        ),
                    },
                )
        return attrs


class StudentMarksSerializer(serializers.ModelSerializer):
    exam_name = serializers.CharField(source='exam.exam_name', read_only=True)
    course_code = serializers.CharField(source='exam.course.course_code', read_only=True)
    course_name = serializers.CharField(source='exam.course.course_name', read_only=True)
    exam_total_marks = serializers.DecimalField(
        source='exam.total_marks', max_digits=6, decimal_places=2, read_only=True,
    )
    assessment_category = serializers.CharField(source='exam.assessment_category', read_only=True)

    class Meta:
        model = Marks
        fields = [
            'marks_id', 'exam_name', 'course_code', 'course_name',
            'exam_total_marks', 'assessment_category',
            'obtained_marks', 'is_absent', 'remarks', 'entered_at',
        ]
        read_only_fields = fields


class FinalGradeSerializer(serializers.ModelSerializer):
    grade_letter = serializers.CharField(source='grade.grade_letter', read_only=True)
    course_code  = serializers.CharField(source='course.course_code', read_only=True)
    course_name  = serializers.CharField(source='course.course_name', read_only=True)

    class Meta:
        model = FinalGrade
        fields = '__all__'
        read_only_fields = ['final_grade_id', 'created_at']


class ResultSerializer(serializers.ModelSerializer):
    student_reg  = serializers.CharField(source='student.registration_number', read_only=True)
    semester_name = serializers.CharField(source='semester.semester_name', read_only=True)

    class Meta:
        model = Result
        fields = '__all__'
        read_only_fields = ['result_id', 'created_at']


class ResultApprovalSerializer(serializers.ModelSerializer):
    class Meta:
        model = ResultApproval
        fields = '__all__'
        read_only_fields = ['approval_id', 'approval_date']


class MarksEditPermissionSerializer(serializers.ModelSerializer):
    student_reg = serializers.CharField(source='student.registration_number', read_only=True)
    student_name = serializers.CharField(source='student.user.username', read_only=True)
    faculty_name = serializers.SerializerMethodField()
    course_code = serializers.CharField(source='offering.course.course_code', read_only=True)
    teacher_name = serializers.CharField(source='granted_to.user.username', read_only=True)
    exam_name = serializers.CharField(source='examination.exam_name', read_only=True)

    class Meta:
        model = MarksEditPermission
        fields = '__all__'
        read_only_fields = ['permission_id', 'created_at', 'granted_by', 'granted_to', 'reviewed_at']

    def get_faculty_name(self, obj):
        from academics.display_utils import offering_teacher_name
        return offering_teacher_name(obj.offering, default='—') if obj.offering_id else '—'


class OfferingMarksEditRequestSerializer(serializers.ModelSerializer):
    course_code = serializers.CharField(source='offering.course.course_code', read_only=True)
    course_name = serializers.CharField(source='offering.course.course_name', read_only=True)
    faculty_name = serializers.CharField(source='faculty.user.username', read_only=True)
    semester_name = serializers.CharField(source='offering.semester.semester_name', read_only=True)
    semester_number = serializers.SerializerMethodField()

    class Meta:
        model = OfferingMarksEditRequest
        fields = '__all__'
        read_only_fields = ['request_id', 'requested_at', 'reviewed_by', 'reviewed_at']

    def get_semester_number(self, obj):
        from academics.models import ProgramCourse
        if not obj.offering_id:
            return None
        nums = list(
            ProgramCourse.objects.filter(course_id=obj.offering.course_id)
            .values_list('semester_number', flat=True)
            .distinct()
        )
        if not nums:
            return None
        return min(nums)
