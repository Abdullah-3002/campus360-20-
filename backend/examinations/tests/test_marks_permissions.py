"""Examination marks permission tests."""
from django.test import TestCase
from django.utils import timezone

from accounts.tests.base import Campus360APITestCase, make_user, grant_permissions
from academics.models import Department, DegreeProgram, Semester, Course, CourseOffering
from faculty.models import Designation, Faculty
from examinations.models import ExamType, Examination


class MarksPermissionAPITests(Campus360APITestCase):
    def setUp(self):
        dept = Department.objects.create(department_code='CS', department_name='CS')
        program = DegreeProgram.objects.create(
            department=dept, program_name='BS CS', program_code='BSCS',
            degree_level='BS', duration_years=4, total_semesters=8, total_credit_hours=130,
        )
        semester = Semester.objects.create(
            semester_name='Fall 2025', academic_year=2025, semester_type='fall',
            start_date=timezone.now().date(), end_date=timezone.now().date(),
        )
        course = Course.objects.create(
            department=dept, course_code='CS101', course_name='Intro', credit_hours=3, course_type='core',
        )
        teacher_user = make_user('teacher@test.edu', 'teacher1', 'teacher')
        grant_permissions(teacher_user, ['examinations.view_examination'])
        designation = Designation.objects.create(designation_title='Lecturer')
        faculty = Faculty.objects.create(
            user=teacher_user, department=dept, program=program, designation=designation,
            employee_code='FAC-001', qualification='MS', joining_date=timezone.now().date(),
            employment_type='permanent',
        )
        offering = CourseOffering.objects.create(
            course=course, semester=semester, faculty=faculty,
        )
        exam_type = ExamType.objects.create(
            type_name='Quiz 1', weightage_percentage=10, marks_period='pre_mid',
        )
        self.exam = Examination.objects.create(
            course=course, semester=semester, offering=offering, exam_type=exam_type,
            exam_name='Quiz 1', total_marks=10, passing_marks=4,
        )
        self.view_only_teacher = teacher_user
        self.enter_teacher = make_user('teacher2@test.edu', 'teacher2', 'teacher')
        grant_permissions(self.enter_teacher, [
            'examinations.view_examination', 'examinations.enter_marks',
        ])
        enter_faculty = Faculty.objects.create(
            user=self.enter_teacher, department=dept, program=program, designation=designation,
            employee_code='FAC-002', qualification='MS', joining_date=timezone.now().date(),
            employment_type='permanent',
        )

    def test_view_only_teacher_cannot_enter_marks(self):
        self.auth_as(self.view_only_teacher)
        response = self.client.post(
            f'/api/examinations/{self.exam.exam_id}/marks/enter/',
            {'marks': []},
            format='json',
        )
        self.assertEqual(response.status_code, 403)
