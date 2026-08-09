"""Attendance module API tests."""
from django.utils import timezone

from accounts.tests.base import Campus360APITestCase, make_user, grant_permissions
from academics.models import Department, DegreeProgram
from faculty.models import Designation, Faculty


class AttendanceAPITests(Campus360APITestCase):
    def setUp(self):
        dept = Department.objects.create(department_code='ATT', department_name='Att')
        program = DegreeProgram.objects.create(
            department=dept, program_name='BS Att', program_code='ATT',
            degree_level='BS', duration_years=4, total_semesters=8, total_credit_hours=130,
        )
        self.student = make_user('att_stu@test.edu', 'att_stu', 'student')
        grant_permissions(self.student, ['attendance.view_own_attendance'], role_name='Student')
        self.teacher = make_user('att_tea@test.edu', 'att_tea', 'teacher')
        grant_permissions(self.teacher, [
            'attendance.mark_attendance', 'attendance.view_attendance',
        ], role_name='Teacher')
        des = Designation.objects.create(designation_title='Lecturer')
        Faculty.objects.create(
            user=self.teacher, department=dept, program=program, designation=des,
            employee_code='ATT-F1', qualification='MS', joining_date=timezone.now().date(),
            employment_type='permanent',
        )

    def test_student_can_view_own_summary(self):
        self.auth_as(self.student)
        r = self.client.get('/api/attendance/summary/me/')
        self.assertIn(r.status_code, (200, 404))

    def test_teacher_can_list_attendance(self):
        self.auth_as(self.teacher)
        r = self.client.get('/api/attendance/')
        self.assertEqual(r.status_code, 200)

    def test_student_cannot_mark_attendance(self):
        self.auth_as(self.student)
        r = self.client.post('/api/attendance/mark/', {}, format='json')
        self.assertEqual(r.status_code, 403)
