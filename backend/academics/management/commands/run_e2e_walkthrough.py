"""
Run a complete Campus360 demo walkthrough once (ORM-driven).

  python manage.py run_e2e_walkthrough
"""
from __future__ import annotations

import uuid
from decimal import Decimal

from django.core.management.base import BaseCommand
from django.utils import timezone

from accounts.models import User
from admissions.models import (
    AdmissionApplication, Applicant, AcademicRecord, ProgramPreference,
)
from admissions.views import _register_approved_student
from academics.models import DegreeProgram, ProgramCourse, Semester, Department
from enrollments.models import CourseRegistration, Enrollment, RepeatCourseRequest
from examinations.models import Examination, Marks, FinalGrade, Result, ResultApproval
from examinations.results_pipeline import generate_results_for_semester
from examinations.views import _compute_offering_final_grades
from faculty.models import Faculty, FacultyCourseAssignment
from fees.models import Challan
from students.models import Student, StudentProfile


class Command(BaseCommand):
    help = 'Execute one full admission → finance → admin → teach → results → repeat walkthrough.'

    def handle(self, *args, **options):
        log = []
        def step(n, title, detail=''):
            msg = f'[{n}] {title}'
            if detail:
                msg += f' — {detail}'
            log.append(msg)
            self.stdout.write(self.style.SUCCESS(msg))

        def warn(msg):
            log.append(f'WARN: {msg}')
            self.stdout.write(self.style.WARNING(msg))

        # --- Actors ---
        admin = User.objects.filter(user_type='admin', is_active=True).first()
        finance = User.objects.filter(email='finance@campus360.edu').first()
        if not admin or not finance:
            self.stderr.write('Missing admin or finance user. Run seed_erp_data first.')
            return

        semester = Semester.objects.filter(is_current=True).first()
        program = DegreeProgram.objects.filter(program_code='BSCS', is_active=True).first()
        if not program:
            program = DegreeProgram.objects.filter(is_active=True).first()
        fcit_dept = Department.objects.filter(department_code='FCIT').first()
        if not semester or not program or not fcit_dept:
            self.stderr.write('Missing semester, program, or FCIT department. Run seed commands first.')
            return

        from accounts.models import Role, UserRole
        from faculty.models import Designation

        teacher_user, teacher_created = User.objects.get_or_create(
            email='teacher@campus360.edu',
            defaults={
                'username': 'walkthrough.teacher',
                'user_type': 'teacher',
                'is_active': True,
            },
        )
        if teacher_created:
            teacher_user.set_password('Teacher@123')
            teacher_user.save()
            role_obj, _ = Role.objects.get_or_create(role_name='Teacher')
            UserRole.objects.create(user=teacher_user, role=role_obj, assigned_by=admin)

        designation = Designation.objects.first()
        faculty, _ = Faculty.objects.get_or_create(
            user=teacher_user,
            defaults={
                'department': fcit_dept,
                'designation': designation or Designation.objects.create(designation_title='Lecturer'),
                'employee_code': 'WT-FAC-001',
                'qualification': 'PhD Computer Science',
                'specialization': 'Software Engineering',
                'joining_date': timezone.now().date(),
                'employment_type': 'permanent',
                'status': 'active',
            },
        )

        step(1, 'SETUP', f'semester={semester.semester_name}, program={program.program_code}')

        # Assign teacher to all semester-1 courses (required for enrollment)
        sem1 = ProgramCourse.objects.filter(program=program, semester_number=1).select_related('course')
        assigned = 0
        for pc in sem1:
            _, created = FacultyCourseAssignment.objects.get_or_create(
                program=program,
                course=pc.course,
                defaults={'faculty': faculty, 'is_active': True},
            )
            if created:
                assigned += 1
        step(2, 'TEACHER COURSE ASSIGNMENT', f'{assigned} new, {sem1.count()} sem-1 courses for {program.program_code}')

        # --- Applicant ---
        walk_email = 'walkthrough.student@campus360.edu'
        walk_user, user_created = User.objects.get_or_create(
            email=walk_email,
            defaults={
                'username': 'walkthrough.student',
                'user_type': 'applicant',
                'is_active': True,
            },
        )
        if user_created:
            walk_user.set_password('Walk@12345')
            walk_user.save()

        applicant, _ = Applicant.objects.get_or_create(
            user=walk_user,
            defaults={
                'first_name': 'Walk',
                'last_name': 'Through',
                'father_name': 'Demo Father',
                'cnic': '3520212345671',
                'date_of_birth': timezone.now().date().replace(year=2005),
                'gender': 'male',
                'phone': '03001234567',
                'perm_address': 'Demo City',
            },
        )

        app = AdmissionApplication.objects.filter(applicant=applicant).exclude(
            status__in=['rejected'],
        ).first()
        if not app:
            app = AdmissionApplication.objects.create(
                applicant=applicant,
                program=program,
                application_number=f'APP-WT-{uuid.uuid4().hex[:6].upper()}',
                session_type='spring',
                session_year=timezone.now().year,
                status='challan_pending',
                challan_paid=False,
            )
            ProgramPreference.objects.get_or_create(
                application=app,
                program=program,
                defaults={'preference_order': 1},
            )
            AcademicRecord.objects.get_or_create(
                applicant=applicant,
                qualification_level='inter',
                defaults={
                    'authority': 'BISE',
                    'qualification': 'Intermediate',
                    'institute': 'Demo College',
                    'start_year': 2020,
                    'end_year': 2022,
                    'grading_system': 'marks',
                    'obtained': Decimal('850'),
                    'total': Decimal('1100'),
                },
            )
        else:
            app.status = 'challan_pending'
            app.challan_paid = False
            app.program = program
            app.save(update_fields=['status', 'challan_paid', 'program'])

        step(3, 'APPLICANT', f'{applicant.first_name} {applicant.last_name} — app {app.application_number} (challan_pending)')

        # --- Finance: admission fee ---
        app.challan_paid = True
        app.status = 'under_review'
        app.save(update_fields=['challan_paid', 'status'])
        step(4, 'FINANCE', 'Admission challan marked PAID -> status under_review')

        # --- Admin: approve & register ---
        student = Student.objects.filter(user=walk_user).first()
        if not student:
            app.status = 'approved'
            app.save(update_fields=['status'])
            reg = _register_approved_student(app, admin)
            if reg.get('error'):
                warn(reg['error'])
                return
            student = reg['student']
            enrolled = reg['enroll_result'].get('enrolled_courses', [])
            warnings = reg['enroll_result'].get('warnings', [])
            step(5, 'ADMIN APPROVE + REGISTER', f'reg# {student.registration_number}, enrolled: {enrolled or "none"}')
            if warnings:
                warn('; '.join(warnings))
        else:
            step(5, 'ADMIN', f'Student already exists: {student.registration_number}')

        regs = list(
            CourseRegistration.objects.filter(
                student=student, enrollment__semester=semester,
            ).select_related('course', 'offering')
        )
        if not regs:
            warn('No course registrations — cannot continue marks flow.')
            self._print_summary(log)
            return

        step(6, 'ENROLLMENT', f'{len(regs)} courses: {[r.course.course_code for r in regs]}')

        # --- Initialize assessments ---
        from examinations.assessment_setup import initialize_semester_assessments as init_assess
        init_result = init_assess(semester.semester_id, created_by=admin)
        step(7, 'ADMIN INIT ASSESSMENTS', f'created {init_result.get("exams_created", 0)} exams')

        # --- Teacher: enter marks (fail first course, pass rest) ---
        fail_course = regs[0].course
        marks_entered = 0
        for reg in regs:
            offering = reg.offering
            if not offering:
                continue
            exams = Examination.objects.filter(offering=offering)
            pass_marks = reg.course_id != fail_course.course_id
            for exam in exams:
                obtained = Decimal('85') if pass_marks else Decimal('20')
                Marks.objects.update_or_create(
                    exam=exam,
                    student=student,
                    defaults={
                        'registration': reg,
                        'obtained_marks': obtained,
                        'is_absent': False,
                        'entered_by': faculty,
                    },
                )
                marks_entered += 1
        step(8, 'TEACHER MARKS', f'{marks_entered} mark rows — FAIL {fail_course.course_code}, pass others')

        # --- Submit final per offering ---
        for reg in regs:
            if reg.offering:
                _compute_offering_final_grades(reg.offering)
                reg.offering.marks_locked = True
                reg.offering.save(update_fields=['marks_locked'])

        fg_fail = FinalGrade.objects.filter(
            student=student, semester=semester, course=fail_course,
        ).first()
        step(9, 'SUBMIT FINAL MARKS', f'{fail_course.course_code} final status={fg_fail.status if fg_fail else "?"}')

        # --- Generate & publish results ---
        generate_results_for_semester(semester)
        result = Result.objects.filter(student=student, semester=semester).first()
        if not result:
            warn('No result row generated.')
            self._print_summary(log)
            return

        ResultApproval.objects.get_or_create(
            result=result,
            defaults={'approved_by': admin, 'approval_date': timezone.now().date()},
        )

        # Pay semester fee BEFORE promotion (gate)
        challan = Challan.objects.filter(student=student, semester=semester).first()
        if challan and challan.status != 'paid':
            challan.amount_paid = challan.total_amount
            challan.status = 'paid'
            challan.save(update_fields=['amount_paid', 'status'])
            step(10, 'FINANCE', f'Semester challan {challan.challan_number} marked PAID')
        else:
            step(10, 'FINANCE', 'Semester challan already paid or missing')

        result.is_published = True
        result.published_date = timezone.now().date()
        result.published_by = admin
        result.save(update_fields=['is_published', 'published_date', 'published_by'])

        from academics.policy_utils import apply_standing_after_publish
        from enrollments.promotion import promote_student_after_published_result
        standing = apply_standing_after_publish(student, result, performed_by=admin)
        promo = promote_student_after_published_result(student, semester, performed_by=admin)
        student.refresh_from_db()

        step(11, 'PUBLISH RESULTS + PROMOTION', (
            f'SGPA={result.sgpa}, status={result.status}, CGPA={result.cgpa}, '
            f'promoted={promo.get("promoted")}, sem={student.current_semester}, '
            f'probation_count={standing.get("consecutive_probation_count")}'
        ))

        # --- Repeat flow (student failed one course, on probation if SGPA ok) ---
        if fg_fail and fg_fail.status == 'fail':
            next_sem = Semester.objects.filter(is_current=True).first()
            next_challan = Challan.objects.filter(student=student, semester=next_sem).first()
            if next_challan and next_challan.status != 'paid':
                next_challan.amount_paid = next_challan.total_amount
                next_challan.status = 'paid'
                next_challan.save(update_fields=['amount_paid', 'status'])

            repeat_req, created = RepeatCourseRequest.objects.get_or_create(
                student=student,
                semester=next_sem or semester,
                course=fail_course,
                defaults={'status': 'pending'},
            )
            step(12, 'STUDENT REPEAT REQUEST', f'{fail_course.course_code} — pending={repeat_req.status}')

            repeat_req.status = 'approved'
            repeat_req.reviewed_by = admin
            repeat_req.reviewed_at = timezone.now()
            repeat_req.save()

            from enrollments.promotion import enroll_student_for_semester
            enroll_stats = enroll_student_for_semester(student, next_sem or semester, admin)
            repeat_regs = CourseRegistration.objects.filter(
                student=student, course=fail_course,
            ).count()
            step(13, 'ADMIN APPROVE REPEAT', f'repeat enrollments for {fail_course.course_code}, total regs={repeat_regs}')
        else:
            warn('Failed grade not recorded — skipping repeat branch.')

        # --- Profile lock demo ---
        profile, _ = StudentProfile.objects.get_or_create(student=student)
        profile.profile_locked = True
        profile.save(update_fields=['profile_locked'])
        step(14, 'ADMIN PROFILE LOCK', f'{student.registration_number} profile_locked=True')

        self.stdout.write('')
        self.stdout.write(self.style.HTTP_INFO('=== WALKTHROUGH COMPLETE ==='))
        self.stdout.write(f'Login: {walk_email} / Walk@12345')
        self._print_summary(log)

    def _print_summary(self, log):
        self.stdout.write('')
        for line in log:
            self.stdout.write(f'  {line}')
