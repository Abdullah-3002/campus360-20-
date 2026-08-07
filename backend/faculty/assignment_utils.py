"""Resolve program-scoped teacher assignments for enrollment offerings."""
from __future__ import annotations

from django.db import IntegrityError

from academics.models import CourseOffering
from faculty.models import FacultyCourseAssignment


def assign_faculty_to_course(faculty, program, course, assigned_by=None):
    """
    Assign (or re-assign) a teacher to a program+course.
    Reactivates soft-deleted rows instead of inserting duplicates.
    """
    existing = FacultyCourseAssignment.objects.filter(program=program, course=course).first()
    if existing:
        if existing.is_active and existing.faculty_id != faculty.faculty_id:
            raise ValueError(
                f'{course.course_code} already has a teacher for {program.program_code}.'
            )
        existing.faculty = faculty
        existing.is_active = True
        existing.assigned_by = assigned_by
        existing.save(update_fields=['faculty', 'is_active', 'assigned_by'])
        return existing, False

    try:
        return FacultyCourseAssignment.objects.create(
            faculty=faculty,
            program=program,
            course=course,
            assigned_by=assigned_by,
        ), True
    except IntegrityError:
        existing = FacultyCourseAssignment.objects.get(program=program, course=course)
        if existing.is_active and existing.faculty_id != faculty.faculty_id:
            raise ValueError(
                f'{course.course_code} already has a teacher for {program.program_code}.'
            ) from None
        existing.faculty = faculty
        existing.is_active = True
        existing.assigned_by = assigned_by
        existing.save(update_fields=['faculty', 'is_active', 'assigned_by'])
        return existing, False


def get_assigned_faculty(course, program):
    assignment = FacultyCourseAssignment.objects.filter(
        program=program, course=course, is_active=True,
    ).select_related('faculty').first()
    return assignment.faculty if assignment else None


def resolve_offering_for_enrollment(course, program, semester, warnings, notify_user=None):
    """
    Pick or create a CourseOffering using the teacher assigned to this program+course.
    Returns None and appends to warnings if no teacher is assigned.
    """
    faculty = get_assigned_faculty(course, program)
    if not faculty:
        warnings.append(
            f'No teacher assigned for {course.course_code} ({program.program_code}). '
            'Assign a teacher in Teacher Course Management.'
        )
        if notify_user:
            _notify_missing_teacher(notify_user, course, program)
        return None

    offering, created = CourseOffering.objects.get_or_create(
        course=course,
        semester=semester,
        faculty=faculty,
        defaults={
            'offering_type': 'theory',
            'max_capacity': 40,
            'is_active': True,
        },
    )
    if created:
        from examinations.assessment_setup import ensure_offering_assessments
        ensure_offering_assessments(offering)
    return offering


def pick_offering_for_student(course, program, semester, student, warnings):
    """Prefer offering with assigned faculty."""
    faculty = get_assigned_faculty(course, program)
    if faculty:
        offering = CourseOffering.objects.filter(
            course=course, semester=semester, faculty=faculty, is_active=True,
        ).first()
        if not offering:
            offering = resolve_offering_for_enrollment(
                course, program, semester, warnings,
            )
        if offering:
            return offering

    return CourseOffering.objects.filter(
        course=course, semester=semester, is_active=True,
    ).order_by('offering_id').first()


def _notify_missing_teacher(admin_user, course, program):
    from notifications.models import Notification, NotificationType
    notif_type, _ = NotificationType.objects.get_or_create(
        type_name='Academic',
        defaults={'description': 'Academic updates'},
    )
    Notification.objects.create(
        notification_type=notif_type,
        recipient=admin_user,
        title='Missing teacher assignment',
        message=(
            f'No teacher is assigned for {course.course_code} '
            f'in {program.program_name}. Enrolled students may be pending.'
        ),
        priority='high',
    )
