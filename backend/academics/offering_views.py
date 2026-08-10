from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from accounts.permissions import IsAdminOrTeacher, IsSuperuser, require_permission
from accounts.access_helpers import can_view_offering_roster, get_faculty_profile
from .models import CourseOffering
from .offering_serializers import (
    CourseOfferingSerializer,
    CourseOfferingCreateSerializer,
)
from enrollments.models import CourseRegistration


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def list_offerings(request):
    offerings = CourseOffering.objects.select_related('course', 'semester', 'faculty__user')
    if request.query_params.get('all') != '1':
        offerings = offerings.filter(is_active=True)
    semester = request.query_params.get('semester')
    course = request.query_params.get('course')
    faculty = request.query_params.get('faculty')
    if semester:
        offerings = offerings.filter(semester__semester_id=semester)
    if course:
        offerings = offerings.filter(course__course_id=course)
    if faculty:
        offerings = offerings.filter(faculty__faculty_id=faculty)
    return Response(CourseOfferingSerializer(offerings, many=True).data)


OFFERING_MANUAL_MSG = (
    'Course offerings are created automatically when students enroll '
    '(after Teacher Course Management assigns faculty). Manual API access is superuser-only.'
)


@api_view(['POST'])
@permission_classes([IsAuthenticated, IsSuperuser])
def create_offering(request):
    serializer = CourseOfferingCreateSerializer(data=request.data)
    if serializer.is_valid():
        offering = serializer.save()
        offering = CourseOffering.objects.select_related('course', 'semester').get(pk=offering.pk)
        from examinations.assessment_setup import ensure_offering_assessments
        assessment_result = ensure_offering_assessments(offering, created_by=request.user)
        data = CourseOfferingSerializer(offering).data
        data['assessments'] = assessment_result
        return Response(data, status=status.HTTP_201_CREATED)
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@api_view(['GET', 'PUT', 'DELETE'])
@permission_classes([IsAdminOrTeacher])
def offering_detail(request, offering_id):
    try:
        offering = CourseOffering.objects.select_related(
            'course', 'semester', 'faculty__user',
        ).get(offering_id=offering_id)
    except CourseOffering.DoesNotExist:
        return Response({'error': 'Course offering not found.'}, status=status.HTTP_404_NOT_FOUND)

    if request.method == 'GET':
        return Response(CourseOfferingSerializer(offering).data)

    if request.method == 'PUT':
        if not request.user.is_superuser:
            return Response({'error': OFFERING_MANUAL_MSG}, status=status.HTTP_403_FORBIDDEN)
        serializer = CourseOfferingCreateSerializer(offering, data=request.data, partial=True)
        if serializer.is_valid():
            serializer.save()
            return Response(CourseOfferingSerializer(offering).data)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    if request.method == 'DELETE':
        if not request.user.is_superuser:
            return Response({'error': OFFERING_MANUAL_MSG}, status=status.HTTP_403_FORBIDDEN)
        offering.is_active = False
        offering.save(update_fields=['is_active'])
        return Response({'message': 'Course offering deactivated.'})


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def get_my_offerings(request):
    """Teacher courses: assigned program courses, with or without enrolled students."""
    if request.user.user_type != 'teacher':
        return Response({'error': 'Only teachers can access this.'}, status=status.HTTP_403_FORBIDDEN)

    from faculty.models import Faculty, FacultyCourseAssignment
    from academics.models import Semester

    try:
        faculty = Faculty.objects.get(user=request.user)
    except Faculty.DoesNotExist:
        return Response({'error': 'Faculty profile not found.'}, status=status.HTTP_404_NOT_FOUND)

    if request.query_params.get('marks_eligible') == '1':
        from examinations.marks_locking import offering_teacher_marks_eligible
        eligible_offerings = CourseOffering.objects.filter(
            faculty=faculty, is_active=True,
        ).select_related('course', 'semester', 'course__department')
        rows = [
            CourseOfferingSerializer(offering).data
            for offering in eligible_offerings
            if offering_teacher_marks_eligible(offering)
        ]
        dept_id = request.query_params.get('department_id')
        program_id = request.query_params.get('program_id')
        if dept_id:
            try:
                dept_id = int(dept_id)
                rows = [r for r in rows if r.get('department_id') == dept_id]
            except (TypeError, ValueError):
                pass
        if program_id:
            try:
                program_id = int(program_id)
                from academics.models import DegreeProgram
                prog = DegreeProgram.objects.filter(program_id=program_id).first()
                if prog:
                    rows = [r for r in rows if r.get('program_code') == prog.program_code]
            except (TypeError, ValueError):
                pass
        return Response(rows)

    current_semester = Semester.objects.filter(is_current=True).first()
    active_only = request.query_params.get('active', 'true')

    assignments = FacultyCourseAssignment.objects.filter(
        faculty=faculty, is_active=True,
    ).select_related('course', 'course__department', 'program', 'program__department')

    offerings_qs = CourseOffering.objects.filter(faculty=faculty).select_related(
        'course', 'semester', 'course__department',
    )
    completed_by_course = {}
    if active_only == 'true':
        offerings_qs = offerings_qs.filter(is_active=True, marks_locked=False)
        completed_by_course = {
            o.course_id: o
            for o in CourseOffering.objects.filter(
                faculty=faculty, marks_locked=True,
            ).select_related('course', 'semester', 'course__department')
        }
    elif active_only == 'false':
        offerings_qs = offerings_qs.filter(marks_locked=True)

    offering_by_course = {o.course_id: o for o in offerings_qs}
    rows = []
    seen_course_ids = set()

    for assignment in assignments.order_by('program__program_code', 'course__course_code'):
        course = assignment.course
        program = assignment.program
        offering = offering_by_course.get(course.course_id)

        if offering:
            data = CourseOfferingSerializer(offering).data
            data['program_code'] = program.program_code
            data['program_name'] = program.program_name
            data['department_name'] = course.department.department_name
            data['department_id'] = course.department_id
            data['has_offering'] = True
        elif active_only == 'true' and course.course_id in completed_by_course:
            continue
        else:
            data = {
                'offering_id': None,
                'section_id': None,
                'course_id': course.course_id,
                'course_code': course.course_code,
                'course_name': course.course_name,
                'department_name': course.department.department_name,
                'department_id': course.department_id,
                'program_code': program.program_code,
                'program_name': program.program_name,
                'semester_name': current_semester.semester_name if current_semester else '—',
                'enrolled_count': 0,
                'is_active': True,
                'marks_locked': False,
                'has_offering': False,
            }
        rows.append(data)
        seen_course_ids.add(course.course_id)

    for offering in offerings_qs:
        if offering.course_id not in seen_course_ids:
            rows.append(CourseOfferingSerializer(offering).data)

    dept_id = request.query_params.get('department_id')
    program_id = request.query_params.get('program_id')
    if dept_id:
        try:
            dept_id = int(dept_id)
            rows = [r for r in rows if r.get('department_id') == dept_id]
        except (TypeError, ValueError):
            pass
    if program_id:
        try:
            program_id = int(program_id)
            from academics.models import DegreeProgram
            prog = DegreeProgram.objects.filter(program_id=program_id).first()
            if prog:
                rows = [r for r in rows if r.get('program_code') == prog.program_code]
        except (TypeError, ValueError):
            pass

    return Response(rows)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def get_offering_students(request, offering_id):
    try:
        offering = CourseOffering.objects.select_related('faculty').get(offering_id=offering_id)
    except CourseOffering.DoesNotExist:
        return Response({'error': 'Course offering not found.'}, status=status.HTTP_404_NOT_FOUND)

    if not can_view_offering_roster(request.user, offering):
        return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

    registrations = CourseRegistration.objects.filter(
        offering_id=offering_id,
        status='registered',
    ).select_related('student__user')
    attendance_date = request.query_params.get('attendance_date')
    approved_leave_ids = set()
    if attendance_date:
        from attendance.models import LeaveApplication
        approved_leave_ids = set(
            LeaveApplication.objects.filter(
                offering_id=offering_id,
                status='approved',
                start_date__lte=attendance_date,
                end_date__gte=attendance_date,
            ).values_list('student_id', flat=True)
        )
    data = []
    for reg in registrations:
        on_approved_leave = reg.student.student_id in approved_leave_ids
        data.append({
            'registration_id': reg.registration_id,
            'student_id': reg.student.student_id,
            'registration_number': reg.student.registration_number,
            'username': reg.student.user.username,
            'email': reg.student.user.email,
            'approved_leave': on_approved_leave,
            'default_status': 'leave' if on_approved_leave else 'present',
        })
    return Response(data)


@api_view(['POST'])
@permission_classes([IsAuthenticated, require_permission('examinations.enter_marks')])
def submit_final_marks(request, offering_id):
    try:
        offering = CourseOffering.objects.select_related('faculty').get(offering_id=offering_id)
    except CourseOffering.DoesNotExist:
        return Response({'error': 'Course offering not found.'}, status=status.HTTP_404_NOT_FOUND)

    if request.user.user_type == 'teacher':
        if not offering.faculty_id or offering.faculty.user_id != request.user.user_id:
            return Response({'error': 'You can only submit marks for your own courses.'}, status=status.HTTP_403_FORBIDDEN)

    from examinations.models import Marks, OfferingMarksEditRequest
    from examinations.views import _compute_offering_final_grades
    from examinations.assessment_setup import (
        get_offering_weight_allocation_status,
        get_promotion_relevant_examinations,
    )

    weight_status = get_offering_weight_allocation_status(offering)
    if not weight_status['weight_complete']:
        return Response(
            {
                'error': (
                    f'Assessment weights must total 100% before submitting final marks '
                    f'(currently {weight_status["total_allocated"]:.0f}%). '
                    'Complete quiz, assignment, presentation (30%), mid (30%), and final (40%) in Step 2.'
                ),
                'weight_status': weight_status,
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    grade_stats = _compute_offering_final_grades(offering)

    regs = CourseRegistration.objects.filter(
        offering=offering, status='registered',
    ).select_related('student')
    missing = []
    exams = get_promotion_relevant_examinations(offering)
    for reg in regs:
        for exam in exams:
            if not Marks.objects.filter(exam=exam, student=reg.student).exists():
                missing.append(f'{reg.student.registration_number} — {exam.exam_name}')
    if missing:
        return Response(
            {
                'error': 'Cannot submit final marks — missing entries for some students/exams.',
                'missing': missing[:20],
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    offering.marks_locked = True
    offering.marks_unlock_until = None
    offering.save(update_fields=['marks_locked', 'marks_unlock_until'])

    OfferingMarksEditRequest.objects.filter(
        offering=offering, status='approved',
    ).update(status='rejected', admin_remarks='Closed — teacher re-submitted final marks.')

    return Response({
        'message': 'Final marks submitted. Course marks are now locked.',
        'offering_id': offering_id,
        **grade_stats,
    })
