from django.db.models import Count, Sum
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts.permissions import IsAdmin
from academics.models import Semester, CourseOffering
from students.models import Student
from enrollments.models import CourseRegistration
from faculty.models import Faculty
from examinations.models import Examination
from complaints.models import Complaint
from fees.models import Challan


@api_view(['GET'])
@permission_classes([IsAuthenticated, IsAdmin])
def dashboard_stats(request):
    """Aggregated statistics for admin dashboard charts."""
    semester_id = request.query_params.get('semester')
    current_semester = None
    if semester_id:
        current_semester = Semester.objects.filter(semester_id=semester_id).first()
    if not current_semester:
        current_semester = Semester.objects.filter(is_current=True).first()

    active_students = Student.objects.filter(status='active')

    students_by_program = list(
        active_students.values('program_id', 'program__program_name', 'program__program_code')
        .annotate(count=Count('student_id'))
        .order_by('-count')
    )
    students_by_program = [
        {
            'program_id': row['program_id'],
            'program_name': row['program__program_name'],
            'program_code': row['program__program_code'],
            'count': row['count'],
        }
        for row in students_by_program
    ]

    students_by_semester = list(
        active_students.values('current_semester')
        .annotate(count=Count('student_id'))
        .order_by('current_semester')
    )
    students_by_semester = [
        {'semester': row['current_semester'], 'count': row['count']}
        for row in students_by_semester
    ]

    reg_qs = CourseRegistration.objects.filter(status='registered')
    if current_semester:
        reg_qs = reg_qs.filter(enrollment__semester=current_semester)

    enrollments_by_course = list(
        reg_qs.values('course_id', 'course__course_code', 'course__course_name')
        .annotate(count=Count('registration_id'))
        .order_by('-count')[:15]
    )
    enrollments_by_course = [
        {
            'course_id': row['course_id'],
            'course_code': row['course__course_code'],
            'course_name': row['course__course_name'],
            'count': row['count'],
        }
        for row in enrollments_by_course
    ]

    offering_qs = CourseOffering.objects.filter(is_active=True)
    if current_semester:
        offering_qs = offering_qs.filter(semester=current_semester)

    faculty_load = list(
        offering_qs.values(
            'faculty_id', 'faculty__user__username', 'faculty__employee_code',
            'semester_id', 'semester__semester_name',
        )
        .annotate(
            course_count=Count('offering_id'),
            total_enrolled=Sum('enrolled_count'),
        )
        .order_by('-course_count', 'faculty__user__username')
    )
    faculty_load = [
        {
            'faculty_id': row['faculty_id'],
            'faculty_name': row['faculty__user__username'] or 'Unassigned',
            'employee_code': row['faculty__employee_code'] or '',
            'semester_id': row['semester_id'],
            'semester_name': row['semester__semester_name'],
            'course_count': row['course_count'],
            'total_enrolled': row['total_enrolled'] or 0,
        }
        for row in faculty_load
        if row['faculty_id']
    ]

    summary = {
        'students': Student.objects.filter(status='active').count(),
        'faculty': Faculty.objects.count(),
        'course_offerings': offering_qs.count(),
        'enrollments': reg_qs.count(),
        'examinations': Examination.objects.filter(
            semester=current_semester,
        ).count() if current_semester else Examination.objects.count(),
        'complaints_open': Complaint.objects.exclude(status='resolved').count(),
        'challans_pending': Challan.objects.filter(
            status__in=['pending', 'partial', 'overdue'],
        ).count(),
    }

    return Response({
        'semester': {
            'semester_id': current_semester.semester_id if current_semester else None,
            'semester_name': current_semester.semester_name if current_semester else None,
        },
        'summary': summary,
        'students_by_program': students_by_program,
        'students_by_semester': students_by_semester,
        'enrollments_by_course': enrollments_by_course,
        'faculty_load': faculty_load,
    })
