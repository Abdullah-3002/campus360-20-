"""Results pipeline and publish → promotion integration tests."""
from decimal import Decimal

from django.test import TestCase
from django.utils import timezone

from accounts.models import User
from academics.models import AcademicPolicy, Department, DegreeProgram, Semester, Course, ProgramCourse, CourseOffering
from enrollments.models import Enrollment, CourseRegistration
from enrollments.promotion import enroll_student_for_semester, promote_student_after_published_result
from examinations.models import FinalGrade, Grade, Result
from examinations.results_pipeline import generate_results_for_semester, compute_student_sgpa
from faculty.models import Designation, Faculty, FacultyCourseAssignment
from fees.models import Challan, FeeStructure
from students.models import Student


class ResultsPipelineIntegrationTests(TestCase):
    def setUp(self):
        AcademicPolicy.objects.get_or_create(defaults={'max_semester_credit_hours': 21})
        self.dept = Department.objects.create(department_code='RES', department_name='Results')
        self.program = DegreeProgram.objects.create(
            department=self.dept, program_name='BS Res', program_code='RES',
            degree_level='BS', duration_years=4, total_semesters=8, total_credit_hours=130,
        )
        self.semester = Semester.objects.create(
            semester_name='Res Fall', academic_year=2026, semester_type='fall',
            start_date=timezone.now().date(), end_date=timezone.now().date(), is_current=True,
        )
        self.course = Course.objects.create(
            department=self.dept, course_code='RES101', course_name='Res Course',
            credit_hours=3, course_type='core',
        )
        ProgramCourse.objects.create(program=self.program, course=self.course, semester_number=1, is_core=True)
        ProgramCourse.objects.create(
            program=self.program,
            course=Course.objects.create(
                department=self.dept, course_code='RES102', course_name='Res 2',
                credit_hours=3, course_type='core',
            ),
            semester_number=2, is_core=True,
        )
        admin = User.objects.create_user(email='res_admin@test.edu', username='res_admin', password='p', user_type='admin')
        teacher = User.objects.create_user(email='res_tea@test.edu', username='res_tea', password='p', user_type='teacher')
        des = Designation.objects.create(designation_title='Lec')
        self.faculty = Faculty.objects.create(
            user=teacher, department=self.dept, program=self.program, designation=des,
            employee_code='RES-F1', qualification='MS', joining_date=timezone.now().date(),
            employment_type='permanent',
        )
        for pc in ProgramCourse.objects.filter(program=self.program):
            FacultyCourseAssignment.objects.create(faculty=self.faculty, program=self.program, course=pc.course)
            CourseOffering.objects.create(course=pc.course, semester=self.semester, faculty=self.faculty)
        FeeStructure.objects.create(
            program=self.program, semester_number=1, fee_type='semester_fee',
            amount=Decimal('50000'), effective_from=timezone.now().date(),
        )
        user = User.objects.create_user(email='res_stu@test.edu', username='res_stu', password='p', user_type='student')
        self.student = Student.objects.create(
            user=user, program=self.program, registration_number='RES-001',
            batch_year=2026, admission_date=timezone.now().date(), current_semester=1,
        )
        self.admin = admin
        self.grade = Grade.objects.create(
            grade_letter='A', min_percentage=80, max_percentage=100,
            grade_points=Decimal('4.0'), status='pass',
        )

    def test_generate_results_from_final_grades(self):
        enrollment = Enrollment.objects.create(student=self.student, semester=self.semester)
        offering = CourseOffering.objects.filter(course=self.course).first()
        reg = CourseRegistration.objects.create(
            enrollment=enrollment, course=self.course, offering=offering,
            student=self.student, status='registered',
        )
        FinalGrade.objects.create(
            registration=reg, student=self.student, course=self.course, semester=self.semester,
            total_obtained_marks=85, total_marks=100, percentage=85,
            grade=self.grade, status='pass',
        )
        stats = generate_results_for_semester(self.semester)
        self.assertEqual(stats['results_created_or_updated'], 1)
        sgpa = compute_student_sgpa(self.student, self.semester)
        self.assertGreater(float(sgpa['sgpa']), 0)

    def test_publish_result_then_promote_with_fee(self):
        enrollment = Enrollment.objects.create(student=self.student, semester=self.semester, status='completed')
        offering = CourseOffering.objects.filter(course=self.course).first()
        reg = CourseRegistration.objects.create(
            enrollment=enrollment, course=self.course, offering=offering,
            student=self.student, status='completed',
        )
        FinalGrade.objects.create(
            registration=reg, student=self.student, course=self.course, semester=self.semester,
            total_obtained_marks=90, total_marks=100, percentage=90,
            grade=self.grade, status='pass',
        )
        generate_results_for_semester(self.semester)
        result = Result.objects.get(student=self.student, semester=self.semester)
        result.is_published = True
        result.save()

        Challan.objects.create(
            challan_number='CH-RES-1', student=self.student, semester=self.semester,
            due_date=timezone.now().date(), total_amount=Decimal('50000'),
            status='paid', generated_by=self.admin,
        )
        promo = promote_student_after_published_result(self.student, self.semester, self.admin)
        self.assertTrue(promo.get('promoted'), promo)
        self.student.refresh_from_db()
        self.assertEqual(self.student.current_semester, 2)
