from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from django.utils import timezone
from django.db.models import Sum
from accounts.permissions import IsAdmin, IsStudent, require_permission
from academics.models import Semester, CourseOffering, ProgramCourse
from academics.prerequisite_utils import check_course_prerequisites
from students.models import Student
from examinations.models import FinalGrade
from fees.models import Challan
from notifications.models import Notification, NotificationType
from .models import Enrollment, CourseRegistration, RepeatCourseRequest
from .serializers import EnrollmentSerializer, CourseRegistrationSerializer, RepeatCourseRequestSerializer
from .promotion import _failed_course_ids, _semester_fee_paid, enroll_student_for_semester

MAX_REPEAT_CREDIT_HOURS = 21


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def my_enrollments(request):
    if request.user.user_type != 'student':
        return Response({'error': 'Only students can access this.'}, status=status.HTTP_403_FORBIDDEN)
    try:
        student = Student.objects.get(user=request.user)
    except Student.DoesNotExist:
        return Response({'error': 'No student record found.'}, status=status.HTTP_404_NOT_FOUND)
    enrollments = Enrollment.objects.select_related('semester').filter(student=student)
    return Response(EnrollmentSerializer(enrollments, many=True).data)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def register_courses(request):
    """Self-service registration is disabled — students are enrolled automatically."""
    return Response(
        {
            'error': (
                'Manual course registration is not available. '
                'Courses are assigned automatically when you are admitted and after each semester result is published.'
            ),
        },
        status=status.HTTP_403_FORBIDDEN,
    )


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def drop_course(request, registration_id):
    if request.user.user_type != 'student':
        return Response({'error': 'Only students can drop courses.'}, status=status.HTTP_403_FORBIDDEN)

    try:
        reg = CourseRegistration.objects.select_related('offering', 'enrollment__semester').get(
            registration_id=registration_id,
            student__user=request.user,
            status='registered'
        )
    except CourseRegistration.DoesNotExist:
        return Response({'error': 'Registration not found.'}, status=status.HTTP_404_NOT_FOUND)

    reg.status = 'dropped'
    reg.dropped_date = timezone.now().date()
    reg.drop_reason = request.data.get('drop_reason', '')
    reg.save(update_fields=['status', 'dropped_date', 'drop_reason'])

    reg.offering.enrolled_count = max(0, reg.offering.enrolled_count - 1)
    reg.offering.save(update_fields=['enrolled_count'])

    return Response({'message': f'{reg.course.course_code} dropped successfully.'})


@api_view(['GET'])
@permission_classes([IsAdmin])
def list_enrollments(request):
    regs = CourseRegistration.objects.select_related(
        'student', 'student__user', 'student__program', 'student__program__department',
        'course', 'offering', 'offering__faculty__user', 'enrollment__semester',
    ).filter(status='registered')

    dept = request.query_params.get('department')
    if dept:
        regs = regs.filter(student__program__department__department_id=dept)
    program = request.query_params.get('program')
    if program:
        regs = regs.filter(student__program__program_id=program)
    course = request.query_params.get('course')
    if course:
        regs = regs.filter(course__course_id=course)
    curriculum_sem = request.query_params.get('curriculum_semester')
    if curriculum_sem:
        try:
            regs = regs.filter(student__current_semester=int(curriculum_sem))
        except (TypeError, ValueError):
            pass

    items = []
    seen_students = set()
    for reg in regs.order_by('student__registration_number', 'course__course_code'):
        seen_students.add(reg.student_id)
        items.append({
            'registration_id': reg.registration_id,
            'registration_number': reg.student.registration_number,
            'student_name': reg.student.user.username,
            'program_name': reg.student.program.program_name,
            'course_code': reg.course.course_code,
            'course_name': reg.course.course_name,
            'faculty_name': reg.offering.faculty.user.username if reg.offering_id else '',
            'semester_name': reg.enrollment.semester.semester_name,
            'curriculum_semester': reg.student.current_semester,
            'status': reg.status,
            'credit_hours': reg.course.credit_hours,
        })

    if not course:
        enrollments = Enrollment.objects.select_related(
            'student', 'student__user', 'student__program', 'student__program__department',
            'semester',
        ).filter(status='enrolled')
        if dept:
            enrollments = enrollments.filter(student__program__department__department_id=dept)
        if program:
            enrollments = enrollments.filter(student__program__program_id=program)
        if curriculum_sem:
            try:
                enrollments = enrollments.filter(student__current_semester=int(curriculum_sem))
            except (TypeError, ValueError):
                pass

        for enr in enrollments.order_by('student__registration_number'):
            if enr.student_id in seen_students:
                continue
            if CourseRegistration.objects.filter(
                enrollment=enr, status='registered',
            ).exists():
                continue
            seen_students.add(enr.student_id)
            items.append({
                'registration_id': None,
                'registration_number': enr.student.registration_number,
                'student_name': enr.student.user.username,
                'program_name': enr.student.program.program_name,
                'course_code': '—',
                'course_name': 'Pending course assignment',
                'faculty_name': '—',
                'semester_name': enr.semester.semester_name,
                'curriculum_semester': enr.student.current_semester,
                'status': 'enrolled',
                'credit_hours': 0,
            })

    items.sort(key=lambda row: (
        row['registration_number'] or '',
        row['course_code'] if row['course_code'] != '—' else 'zzz',
    ))

    course_ids = {item['course_code'] for item in items if item['course_code'] != '—'}

    return Response({
        'stats': {
            'total_registrations': len(items),
            'unique_students': len(seen_students),
            'courses_count': len(course_ids),
        },
        'enrollments': items,
    })


def _notify_admins_repeat_request(student, courses, semester):
    notif_type, _ = NotificationType.objects.get_or_create(
        type_name='Academic',
        defaults={'description': 'Academic updates'},
    )
    from accounts.models import User
    admins = User.objects.filter(user_type='admin', is_active=True)
    course_list = ', '.join(courses)
    for admin in admins:
        Notification.objects.create(
            notification_type=notif_type,
            recipient=admin,
            title='Repeat course request',
            message=(
                f'{student.registration_number} requested repeat courses '
                f'for {semester.semester_name}: {course_list}. Review required.'
            ),
            priority='high',
        )


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def my_failed_courses(request):
    """Failed courses from the previous published semester eligible for repeat."""
    if request.user.user_type != 'student':
        return Response({'error': 'Only students can access this.'}, status=status.HTTP_403_FORBIDDEN)
    try:
        student = Student.objects.select_related('program').get(user=request.user)
    except Student.DoesNotExist:
        return Response({'error': 'No student record found.'}, status=status.HTTP_404_NOT_FOUND)

    current_semester = Semester.objects.filter(is_current=True).first()
    if not current_semester:
        return Response({'failed_courses': [], 'pending_requests': []})

    if not _semester_fee_paid(student, current_semester):
        return Response(
            {'error': 'Semester fee must be paid before requesting repeat courses.'},
            status=status.HTTP_403_FORBIDDEN,
        )

    prev_semester = Semester.objects.filter(
        academic_year__lte=current_semester.academic_year,
    ).exclude(semester_id=current_semester.semester_id).order_by(
        '-academic_year', '-start_date',
    ).first()
    if not prev_semester:
        return Response({'failed_courses': [], 'pending_requests': []})

    failed_ids = _failed_course_ids(student, prev_semester)
    from academics.models import Course
    failed = Course.objects.filter(course_id__in=failed_ids)
    pending = RepeatCourseRequest.objects.filter(
        student=student, semester=current_semester,
    ).select_related('course')

    return Response({
        'failed_courses': [{
            'course_id': c.course_id,
            'course_code': c.course_code,
            'course_name': c.course_name,
            'credit_hours': c.credit_hours,
        } for c in failed],
        'pending_requests': RepeatCourseRequestSerializer(pending, many=True).data,
        'max_repeat_credit_hours': MAX_REPEAT_CREDIT_HOURS,
    })


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def repeat_course_requests(request):
    if request.user.user_type != 'student':
        return Response({'error': 'Only students can access this.'}, status=status.HTTP_403_FORBIDDEN)
    try:
        student = Student.objects.select_related('program').get(user=request.user)
    except Student.DoesNotExist:
        return Response({'error': 'No student record found.'}, status=status.HTTP_404_NOT_FOUND)

    current_semester = Semester.objects.filter(is_current=True).first()
    if not current_semester:
        return Response({'error': 'No active semester.'}, status=status.HTTP_400_BAD_REQUEST)

    if request.method == 'GET':
        qs = RepeatCourseRequest.objects.filter(student=student).select_related(
            'course', 'semester',
        ).order_by('-requested_at')
        return Response(RepeatCourseRequestSerializer(qs, many=True).data)

    if not _semester_fee_paid(student, current_semester):
        return Response(
            {'error': 'Semester fee must be paid before requesting repeat courses.'},
            status=status.HTTP_403_FORBIDDEN,
        )

    course_ids = request.data.get('course_ids') or []
    if not course_ids:
        return Response({'error': 'course_ids is required.'}, status=status.HTTP_400_BAD_REQUEST)

    prev_semester = Semester.objects.filter(
        academic_year__lte=current_semester.academic_year,
    ).exclude(semester_id=current_semester.semester_id).order_by(
        '-academic_year', '-start_date',
    ).first()
    if not prev_semester:
        return Response({'error': 'No previous semester to repeat from.'}, status=status.HTTP_400_BAD_REQUEST)

    allowed_ids = _failed_course_ids(student, prev_semester)
    from academics.models import Course
    courses = list(Course.objects.filter(course_id__in=course_ids))
    invalid = [c.course_id for c in courses if c.course_id not in allowed_ids]
    if invalid:
        return Response({'error': 'One or more courses were not failed last semester.'}, status=status.HTTP_400_BAD_REQUEST)

    existing_ch = RepeatCourseRequest.objects.filter(
        student=student, semester=current_semester, status__in=['pending', 'approved'],
    ).aggregate(total=Sum('course__credit_hours'))['total'] or 0
    new_ch = sum(c.credit_hours for c in courses)
    if existing_ch + new_ch > MAX_REPEAT_CREDIT_HOURS:
        return Response(
            {'error': f'Repeat requests cannot exceed {MAX_REPEAT_CREDIT_HOURS} credit hours.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    created = []
    for course in courses:
        req, was_created = RepeatCourseRequest.objects.get_or_create(
            student=student,
            semester=current_semester,
            course=course,
            defaults={'status': 'pending'},
        )
        if was_created:
            created.append(req)

    if created:
        _notify_admins_repeat_request(
            student, [r.course.course_code for r in created], current_semester,
        )

    return Response({
        'message': f'{len(created)} repeat request(s) submitted. Pending admin approval.',
        'requests': RepeatCourseRequestSerializer(created, many=True).data,
    }, status=status.HTTP_201_CREATED)


@api_view(['GET'])
@permission_classes([IsAuthenticated, require_permission('enrollments.view_enrollment')])
def list_repeat_requests(request):
    """Admin: all repeat course requests (filter ?status=pending)."""
    qs = RepeatCourseRequest.objects.select_related(
        'student__user', 'student__program', 'course', 'semester',
    ).order_by('-requested_at')
    status_filter = request.query_params.get('status')
    if status_filter:
        qs = qs.filter(status=status_filter)
    return Response(RepeatCourseRequestSerializer(qs, many=True).data)


@api_view(['POST'])
@permission_classes([IsAuthenticated, require_permission('enrollments.view_enrollment')])
def review_repeat_request(request, request_id):
    action = request.data.get('action')
    remarks = request.data.get('remarks', '').strip()
    if action not in ('approve', 'reject'):
        return Response({'error': 'action must be approve or reject.'}, status=status.HTTP_400_BAD_REQUEST)

    try:
        repeat_req = RepeatCourseRequest.objects.select_related(
            'student', 'student__user', 'course', 'semester',
        ).get(request_id=request_id)
    except RepeatCourseRequest.DoesNotExist:
        return Response({'error': 'Request not found.'}, status=status.HTTP_404_NOT_FOUND)

    if repeat_req.status != 'pending':
        return Response({'error': 'Request already reviewed.'}, status=status.HTTP_400_BAD_REQUEST)

    repeat_req.status = 'approved' if action == 'approve' else 'rejected'
    repeat_req.reviewed_by = request.user
    repeat_req.reviewed_at = timezone.now()
    repeat_req.admin_remarks = remarks
    repeat_req.save()

    notif_type, _ = NotificationType.objects.get_or_create(
        type_name='Academic',
        defaults={'description': 'Academic updates'},
    )
    if action == 'approve':
        enroll_student_for_semester(repeat_req.student, repeat_req.semester, request.user)
        msg = f'Your repeat request for {repeat_req.course.course_code} was approved.'
    else:
        msg = f'Your repeat request for {repeat_req.course.course_code} was rejected.'
    Notification.objects.create(
        notification_type=notif_type,
        recipient=repeat_req.student.user,
        title='Repeat course decision',
        message=msg + (f' {remarks}' if remarks else ''),
        priority='high',
    )

    return Response({
        'message': f'Repeat request {repeat_req.status}.',
        'request': RepeatCourseRequestSerializer(repeat_req).data,
    })
