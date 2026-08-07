from rest_framework import serializers
from .models import CourseOffering, CourseOfferingSchedule


class CourseOfferingScheduleSerializer(serializers.ModelSerializer):
    class Meta:
        model = CourseOfferingSchedule
        fields = '__all__'
        read_only_fields = ['schedule_id', 'created_at']


class CourseOfferingSerializer(serializers.ModelSerializer):
    schedules       = CourseOfferingScheduleSerializer(many=True, read_only=True)
    course_code     = serializers.CharField(source='course.course_code', read_only=True)
    course_name     = serializers.CharField(source='course.course_name', read_only=True)
    semester_name   = serializers.CharField(source='semester.semester_name', read_only=True)
    faculty_name    = serializers.CharField(source='faculty.user.username', read_only=True)
    department_name = serializers.CharField(source='course.department.department_name', read_only=True)
    department_id = serializers.IntegerField(source='course.department_id', read_only=True)
    program_name    = serializers.SerializerMethodField()
    program_code    = serializers.SerializerMethodField()
    curriculum_semester = serializers.SerializerMethodField()
    batch_years     = serializers.SerializerMethodField()

    class Meta:
        model = CourseOffering
        fields = '__all__'
        read_only_fields = ['offering_id', 'enrolled_count', 'created_at']

    def get_program_name(self, obj):
        pc = obj.course.program_courses.select_related('program').first()
        return pc.program.program_name if pc else obj.course.department.department_name

    def get_program_code(self, obj):
        pc = obj.course.program_courses.select_related('program').first()
        return pc.program.program_code if pc else ''

    def get_curriculum_semester(self, obj):
        pc = obj.course.program_courses.order_by('semester_number').first()
        return pc.semester_number if pc else None

    def get_batch_years(self, obj):
        from enrollments.models import CourseRegistration
        years = CourseRegistration.objects.filter(
            offering=obj, status='registered',
        ).values_list('student__batch_year', flat=True).distinct()
        return sorted(set(y for y in years if y))


class CourseOfferingCreateSerializer(serializers.ModelSerializer):
    class Meta:
        model = CourseOffering
        fields = [
            'course', 'semester', 'faculty', 'offering_type',
            'max_capacity', 'is_active',
        ]
