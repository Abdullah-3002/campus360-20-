from rest_framework import serializers
from .models import Enrollment, CourseRegistration, RepeatCourseRequest


class CourseRegistrationSerializer(serializers.ModelSerializer):
    course_code   = serializers.CharField(source='course.course_code', read_only=True)
    course_name   = serializers.CharField(source='course.course_name', read_only=True)
    faculty_name  = serializers.CharField(source='offering.faculty.user.username', read_only=True)
    semester_name = serializers.CharField(source='enrollment.semester.semester_name', read_only=True)
    credit_hours  = serializers.IntegerField(source='course.credit_hours', read_only=True)

    class Meta:
        model = CourseRegistration
        fields = '__all__'
        read_only_fields = ['registration_id', 'registration_date', 'student', 'created_at']


class EnrollmentSerializer(serializers.ModelSerializer):
    course_registrations = CourseRegistrationSerializer(many=True, read_only=True)
    semester_name        = serializers.CharField(source='semester.semester_name', read_only=True)

    class Meta:
        model = Enrollment
        fields = '__all__'
        read_only_fields = ['enrollment_id', 'enrollment_date', 'created_at']


class RepeatCourseRequestSerializer(serializers.ModelSerializer):
    course_code = serializers.CharField(source='course.course_code', read_only=True)
    course_name = serializers.CharField(source='course.course_name', read_only=True)
    credit_hours = serializers.IntegerField(source='course.credit_hours', read_only=True)
    semester_name = serializers.CharField(source='semester.semester_name', read_only=True)
    student_name = serializers.CharField(source='student.user.username', read_only=True)
    registration_number = serializers.CharField(source='student.registration_number', read_only=True)

    class Meta:
        model = RepeatCourseRequest
        fields = '__all__'
        read_only_fields = ['request_id', 'requested_at', 'reviewed_by', 'reviewed_at']
