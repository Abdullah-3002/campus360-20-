"""Auto-generate standard semester assessments from ExamType policy templates."""

from datetime import timedelta
from decimal import Decimal

from django.db import transaction

from academics.models import CourseOffering, Semester
from .models import ExamType, Examination, ExamSchedule


# Default marks/duration per assessment category
_EXAM_DEFAULTS = {
    'pre_mid': {'total_marks': Decimal('100'), 'passing_marks': Decimal('50'), 'duration_minutes': 60},
    'mid_term': {'total_marks': Decimal('100'), 'passing_marks': Decimal('50'), 'duration_minutes': 180},
    'post_mid': {'total_marks': Decimal('100'), 'passing_marks': Decimal('50'), 'duration_minutes': 60},
    'final': {'total_marks': Decimal('100'), 'passing_marks': Decimal('50'), 'duration_minutes': 180},
}


def _exam_date_for_period(semester: Semester, period: str):
    """Derive a sensible default exam date from semester calendar."""
    start = semester.start_date
    end = semester.end_date
    mid = semester.mid_term_cutoff_date or (start + timedelta(days=56))
    if period == 'pre_mid':
        return start + timedelta(days=21)
    if period == 'mid_term':
        return mid
    if period == 'post_mid':
        return mid + timedelta(days=28)
    if period == 'final':
        return end - timedelta(days=7)
    return start + timedelta(days=14)


def _defaults_for_exam_type(exam_type: ExamType, semester: Semester) -> dict:
    period = exam_type.marks_period or 'pre_mid'
    base = _EXAM_DEFAULTS.get(period, _EXAM_DEFAULTS['pre_mid'])
    return {
        'exam_name': exam_type.type_name,
        'exam_date': _exam_date_for_period(semester, period),
        'duration_minutes': base['duration_minutes'],
        'total_marks': base['total_marks'],
        'passing_marks': base['passing_marks'],
    }


def ensure_offering_assessments(offering, created_by=None) -> dict:
    """
    Create standard assessments for one course offering if missing.
    Idempotent — skips existing (offering, exam_type) pairs.
    """
    exam_types = list(ExamType.objects.all().order_by('exam_type_id'))
    if not exam_types:
        return {'created': 0, 'skipped': 0, 'error': 'No exam types configured. Run seed_erp_data.'}

    existing_type_ids = set(
        Examination.objects.filter(offering=offering).values_list('exam_type_id', flat=True)
    )
    created = 0
    skipped = 0

    for exam_type in exam_types:
        if exam_type.exam_type_id in existing_type_ids:
            skipped += 1
            continue
        cfg = _defaults_for_exam_type(exam_type, offering.semester)
        Examination.objects.create(
            course=offering.course,
            semester=offering.semester,
            offering=offering,
            exam_type=exam_type,
            created_by=created_by,
            **cfg,
        )
        created += 1

    return {'created': created, 'skipped': skipped, 'offering_id': offering.offering_id}


@transaction.atomic
def initialize_semester_assessments(semester_id, created_by=None) -> dict:
    """Create missing standard assessments for all active offerings in a semester."""
    try:
        semester = Semester.objects.get(semester_id=semester_id)
    except Semester.DoesNotExist:
        return {'error': 'Semester not found.'}

    offerings = CourseOffering.objects.filter(
        semester=semester, is_active=True,
    ).select_related('course', 'semester')

    total_created = 0
    total_skipped = 0
    offerings_processed = 0
    offerings_complete = 0
    exam_type_count = ExamType.objects.count()

    for offering in offerings:
        result = ensure_offering_assessments(offering, created_by=created_by)
        total_created += result['created']
        total_skipped += result['skipped']
        offerings_processed += 1
        exam_count = Examination.objects.filter(offering=offering).count()
        if exam_type_count and exam_count >= exam_type_count:
            offerings_complete += 1

    return {
        'semester_id': semester.semester_id,
        'semester_name': semester.semester_name,
        'offerings_processed': offerings_processed,
        'offerings_complete': offerings_complete,
        'exams_created': total_created,
        'exams_skipped': total_skipped,
        'expected_per_offering': exam_type_count,
    }


def get_semester_assessment_status(semester_id) -> dict:
    """Overview of assessment setup and marks progress for a semester."""
    try:
        semester = Semester.objects.get(semester_id=semester_id)
    except Semester.DoesNotExist:
        return {'error': 'Semester not found.'}

    exam_type_count = ExamType.objects.count()
    offerings = CourseOffering.objects.filter(
        semester=semester, is_active=True,
    ).select_related('course', 'faculty__user')

    offering_rows = []
    ready = 0
    awaiting_marks = 0
    locked = 0

    for off in offerings:
        exam_count = Examination.objects.filter(offering=off).count()
        complete = exam_type_count > 0 and exam_count >= exam_type_count
        if complete:
            ready += 1
        if off.marks_locked:
            locked += 1
        elif complete:
            awaiting_marks += 1
        offering_rows.append({
            'offering_id': off.offering_id,
            'course_code': off.course.course_code,
            'course_name': off.course.course_name,
            'faculty_name': off.faculty.user.username if off.faculty_id else '—',
            'exam_count': exam_count,
            'expected_exams': exam_type_count,
            'assessments_ready': complete,
            'marks_locked': off.marks_locked,
            'enrolled_count': off.enrolled_count,
        })

    total_offerings = offerings.count()
    return {
        'semester_id': semester.semester_id,
        'semester_name': semester.semester_name,
        'total_offerings': total_offerings,
        'offerings_with_assessments': ready,
        'offerings_missing_assessments': max(0, total_offerings - ready),
        'awaiting_marks': awaiting_marks,
        'marks_locked': locked,
        'expected_exams_per_offering': exam_type_count,
        'offerings': offering_rows,
    }


@transaction.atomic
def bulk_schedule_formal_exams(semester_id, schedule_config, created_by=None) -> dict:
    """
    Apply room/time schedule to all Mid Term and Final Term exams in a semester.
    schedule_config: { mid_term: {...}, final_term: {...} }
    Each block: exam_date, start_time, end_time, room_number, building_name (optional)
    """
    try:
        semester = Semester.objects.get(semester_id=semester_id)
    except Semester.DoesNotExist:
        return {'error': 'Semester not found.'}

    period_map = {
        'mid_term': schedule_config.get('mid_term'),
        'final': schedule_config.get('final_term') or schedule_config.get('final'),
    }

    scheduled = 0
    skipped = 0
    errors = []

    for period, cfg in period_map.items():
        if not cfg:
            continue
        if not cfg.get('exam_date') or not cfg.get('room_number'):
            errors.append(f'{period}: exam_date and room_number required.')
            continue

        exams = Examination.objects.filter(
            semester=semester,
            exam_type__marks_period=period,
            offering__is_active=True,
        ).select_related('exam_type')

        for exam in exams:
            if ExamSchedule.objects.filter(exam=exam).exists():
                skipped += 1
                continue
            duration = cfg.get('duration_minutes') or exam.duration_minutes or 180
            ExamSchedule.objects.create(
                exam=exam,
                exam_date=cfg['exam_date'],
                start_time=cfg.get('start_time', '09:00'),
                end_time=cfg.get('end_time', '12:00'),
                duration_minutes=int(duration),
                room_number=cfg['room_number'],
                building_name=cfg.get('building_name', ''),
                student_count=cfg.get('student_count'),
                created_by=created_by,
            )
            scheduled += 1

    return {
        'semester_id': semester.semester_id,
        'scheduled': scheduled,
        'skipped_existing': skipped,
        'errors': errors,
    }
