from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from accounts.permissions import IsAdmin, IsAdminOrTeacher
from accounts.access_helpers import can_view_offering_roster, user_is_admin, get_faculty_profile
from .models import CourseOffering
from .offering_serializers import (
    CourseOfferingSerializer,
    CourseOfferingCreateSerializer,
    CourseOfferingScheduleSerializer,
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


@api_view(['POST'])
@permission_classes([IsAdmin])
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
        if request.user.user_type != 'admin':
            return Response({'error': 'Only admin can update offerings.'}, status=status.HTTP_403_FORBIDDEN)
        serializer = CourseOfferingCreateSerializer(offering, data=request.data, partial=True)
        if serializer.is_valid():
            serializer.save()
            return Response(CourseOfferingSerializer(offering).data)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    if request.method == 'DELETE':
        if not user_is_admin(request.user):
            return Response({'error': 'Only admin can deactivate offerings.'}, status=status.HTTP_403_FORBIDDEN)
        offering.is_active = False
        offering.save(update_fields=['is_active'])
        return Response({'message': 'Course offering deactivated.'})


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def get_my_offerings(request):
    if request.user.user_type != 'teacher':
        return Response({'error': 'Only teachers can access this.'}, status=status.HTTP_403_FORBIDDEN)
    offerings = CourseOffering.objects.select_related(
        'course', 'semester', 'course__department',
    ).filter(faculty__user=request.user)
    active_only = request.query_params.get('active', 'true')
    if active_only == 'true':
        offerings = offerings.filter(is_active=True)
    elif active_only == 'false':
        offerings = offerings.filter(is_active=False)
    program_id = request.query_params.get('program_id')
    batch_year = request.query_params.get('batch_year')
    if program_id:
        offering_ids = CourseRegistration.objects.filter(
            student__program_id=program_id, status='registered',
        ).values_list('offering_id', flat=True).distinct()
        offerings = offerings.filter(offering_id__in=offering_ids)
    if batch_year:
        offering_ids = CourseRegistration.objects.filter(
            student__batch_year=batch_year, status='registered',
        ).values_list('offering_id', flat=True).distinct()
        offerings = offerings.filter(offering_id__in=offering_ids)
    return Response(CourseOfferingSerializer(offerings, many=True).data)


@api_view(['POST'])
@permission_classes([IsAdmin])
def add_offering_schedule(request, offering_id):
    try:
        offering = CourseOffering.objects.get(offering_id=offering_id)
    except CourseOffering.DoesNotExist:
        return Response({'error': 'Course offering not found.'}, status=status.HTTP_404_NOT_FOUND)

    serializer = CourseOfferingScheduleSerializer(data={**request.data, 'offering': offering.offering_id})
    if serializer.is_valid():
        serializer.save()
        return Response(serializer.data, status=status.HTTP_201_CREATED)
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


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
    data = []
    for reg in registrations:
        data.append({
            'registration_id': reg.registration_id,
            'student_id': reg.student.student_id,
            'registration_number': reg.student.registration_number,
            'username': reg.student.user.username,
            'email': reg.student.user.email,
        })
    return Response(data)


@api_view(['POST'])
@permission_classes([IsAdminOrTeacher])
def submit_final_marks(request, offering_id):
    try:
        offering = CourseOffering.objects.select_related('faculty').get(offering_id=offering_id)
    except CourseOffering.DoesNotExist:
        return Response({'error': 'Course offering not found.'}, status=status.HTTP_404_NOT_FOUND)

    if request.user.user_type == 'teacher':
        if offering.faculty.user_id != request.user.user_id:
            return Response({'error': 'You can only submit marks for your own courses.'}, status=status.HTTP_403_FORBIDDEN)

    from examinations.views import _compute_offering_final_grades
    grade_stats = _compute_offering_final_grades(offering)

    offering.marks_locked = True
    offering.marks_unlock_until = None
    offering.save(update_fields=['marks_locked', 'marks_unlock_until'])

    from examinations.models import OfferingMarksEditRequest
    OfferingMarksEditRequest.objects.filter(
        offering=offering, status='approved',
    ).update(status='rejected', admin_remarks='Closed — teacher re-submitted final marks.')

    return Response({
        'message': 'Final marks submitted. Course marks are now locked.',
        'offering_id': offering_id,
        **grade_stats,
    })
