"""
Auto-enrollment: students are enrolled by the system after results are published.
No self-service course registration.
"""
from __future__ import annotations

import uuid
from datetime import timedelta

from django.utils import timezone

from academics.models import ProgramCourse, Semester, CourseOffering
from enrollments.models import Enrollment, CourseRegistration, RepeatCourseRequest
from examinations.models import FinalGrade
from fees.models import FeeStructure, Challan
from notifications.models import Notification, NotificationType
from faculty.assignment_utils import pick_offering_for_student, resolve_offering_for_enrollment
from academics.prerequisite_utils import check_course_prerequisites


def _can_enroll_in_course(student, course) -> tuple[bool, list]:
    """Return (allowed, missing_prerequisites)."""
    ok, missing = check_course_prerequisites(student, course)
    return ok, missing


def _semester_fee_paid(student, semester) -> bool:
    challan = Challan.objects.filter(student=student, semester=semester).first()
    return bool(challan and challan.status == 'paid')


def _failed_course_ids(student, semester) -> set:
    return set(
        FinalGrade.objects.filter(
            student=student, semester=semester, status='fail',
        ).values_list('course_id', flat=True)
    )


def enroll_student_for_semester(student, target_semester, performed_by=None) -> dict:
    """
    Enroll student in curriculum courses for their current_semester number.
    Failed courses require admin-approved repeat requests (not auto-enrolled).
    If semester fee is unpaid, promotion stands but course registration is blocked.
    """
    from students.models import Student

    if isinstance(student, int):
        student = Student.objects.select_related('program').get(student_id=student)

    sem_num = student.current_semester
    program = student.program
    performed_by = performed_by or student.user

    enrollment, _ = Enrollment.objects.get_or_create(
        student=student,
        semester=target_semester,
        defaults={'status': 'enrolled'},
    )

    if not _semester_fee_paid(student, target_semester):
        _ensure_semester_challan(student, program, target_semester, sem_num, performed_by)
        return {
            'enrolled_courses': [],
            'warnings': ['Registration blocked — outstanding semester fee. Contact the Finance Office.'],
            'blocked_courses': [],
            'registration_blocked': True,
        }

    enrolled = []
    warnings = []
    blocked = []

    program_courses = ProgramCourse.objects.filter(
        program=program, semester_number=sem_num,
    ).select_related('course')

    for pc in program_courses:
        if CourseRegistration.objects.filter(enrollment=enrollment, course=pc.course).exists():
            continue
        allowed, missing = _can_enroll_in_course(student, pc.course)
        if not allowed:
            blocked.append({
                'course_code': pc.course.course_code,
                'reason': '; '.join(missing),
            })
            warnings.append(
                f'{pc.course.course_code} blocked — prerequisites not met: {"; ".join(missing)}'
            )
            continue
        offering = pick_offering_for_student(
            pc.course, program, target_semester, student, warnings,
        )
        if not offering:
            continue
        CourseRegistration.objects.create(
            enrollment=enrollment,
            course=pc.course,
            offering=offering,
            student=student,
        )
        offering.enrolled_count += 1
        offering.save(update_fields=['enrolled_count'])
        enrolled.append(pc.course.course_code)

    approved_repeats = RepeatCourseRequest.objects.filter(
        student=student,
        semester=target_semester,
        status='approved',
    ).select_related('course')
    for repeat_req in approved_repeats:
        if CourseRegistration.objects.filter(enrollment=enrollment, course=repeat_req.course).exists():
            continue
        allowed, missing = _can_enroll_in_course(student, repeat_req.course)
        if not allowed:
            blocked.append({
                'course_code': repeat_req.course.course_code,
                'reason': '; '.join(missing),
            })
            warnings.append(
                f'Repeat {repeat_req.course.course_code} blocked — {"; ".join(missing)}'
            )
            continue
        offering = pick_offering_for_student(
            repeat_req.course, program, target_semester, student, warnings,
        )
        if not offering:
            continue
        CourseRegistration.objects.create(
            enrollment=enrollment,
            course=repeat_req.course,
            offering=offering,
            student=student,
        )
        offering.enrolled_count += 1
        offering.save(update_fields=['enrolled_count'])
        enrolled.append(f'{repeat_req.course.course_code} (repeat)')

    enrollment.total_credit_hours_registered = sum(
        r.course.credit_hours for r in CourseRegistration.objects.filter(
            enrollment=enrollment, status='registered',
        ).select_related('course')
    )
    enrollment.save(update_fields=['total_credit_hours_registered'])

    _ensure_semester_challan(student, program, target_semester, sem_num, performed_by)

    notif_type, _ = NotificationType.objects.get_or_create(
        type_name='Academic',
        defaults={'description': 'Academic updates'},
    )
    course_list = ', '.join(enrolled) if enrolled else 'pending course assignment'
    Notification.objects.create(
        notification_type=notif_type,
        recipient=student.user,
        title=f'Enrolled — {target_semester.semester_name}',
        message=f'You have been enrolled for semester {sem_num}: {course_list}.',
        priority='high',
    )

    return {'enrolled_courses': enrolled, 'warnings': warnings, 'blocked_courses': blocked}


def promote_student_after_published_result(student, completed_semester, performed_by=None) -> dict:
    """
    After a semester result is published: advance semester counter and enroll
    in the next term if the student passed or is on probation.
    """
    from examinations.results_pipeline import ensure_semester_result
    from examinations.models import Result

    result = Result.objects.filter(
        student=student, semester=completed_semester, is_published=True,
    ).first()
    if not result:
        return {'promoted': False, 'reason': 'Result not published.'}

    if result.status == 'fail':
        return {'promoted': False, 'reason': 'Student failed semester; manual review required.'}

    next_sem_num = student.current_semester + 1
    max_sem = ProgramCourse.objects.filter(program=student.program).order_by(
        '-semester_number',
    ).values_list('semester_number', flat=True).first()

    if max_sem and next_sem_num > max_sem:
        from students.degree_audit import run_degree_audit
        audit = run_degree_audit(student)
        if not audit['eligible']:
            return {
                'promoted': False,
                'reason': 'Degree audit incomplete — admin must confirm graduation.',
                'graduation_blocked': True,
                'audit': audit,
            }
        student.status = 'graduated'
        student.graduation_date = timezone.now().date()
        student.save(update_fields=['status', 'graduation_date'])
        return {'promoted': False, 'reason': 'Program completed.', 'graduated': True}

    student.current_semester = next_sem_num
    student.save(update_fields=['current_semester'])

    next_semester = Semester.objects.filter(is_current=True).first()
    if not next_semester:
        return {
            'promoted': True,
            'current_semester': next_sem_num,
            'enrollment': None,
            'reason': 'No current semester set for enrollment.',
        }

    enroll_stats = enroll_student_for_semester(student, next_semester, performed_by)
    return {
        'promoted': True,
        'current_semester': next_sem_num,
        'registration_blocked': enroll_stats.get('registration_blocked', False),
        **enroll_stats,
    }


def _ensure_semester_challan(student, program, semester, sem_num, performed_by):
    if Challan.objects.filter(student=student, semester=semester).exists():
        return
    fee_structure = FeeStructure.objects.filter(
        program=program, semester_number=sem_num, fee_type='semester_fee',
    ).order_by('-effective_from').first()
    amount = fee_structure.amount if fee_structure else (program.fee_per_semester or 75000)
    Challan.objects.create(
        challan_number=f"CH-{timezone.now().year}-{str(uuid.uuid4().int)[:6]}",
        student=student,
        semester=semester,
        due_date=timezone.now().date() + timedelta(days=30),
        total_amount=amount,
        generated_by=performed_by,
    )
