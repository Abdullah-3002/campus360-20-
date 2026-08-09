"""Notifications module API tests."""
from accounts.tests.base import Campus360APITestCase, make_user, grant_permissions


class NotificationsAPITests(Campus360APITestCase):
    def setUp(self):
        self.student = make_user('not_stu@test.edu', 'not_stu', 'student')
        grant_permissions(self.student, ['announcements.view_announcement'], role_name='Student')
        self.admin = make_user('not_admin@test.edu', 'not_admin', 'admin')
        grant_permissions(self.admin, [
            'system.admin_access', 'announcements.manage_announcement',
        ], role_name='Admin')

    def test_student_can_list_notifications(self):
        self.auth_as(self.student)
        r = self.client.get('/api/notifications/')
        self.assertEqual(r.status_code, 200)

    def test_student_can_list_announcements(self):
        self.auth_as(self.student)
        r = self.client.get('/api/notifications/announcements/')
        self.assertEqual(r.status_code, 200)

    def test_admin_can_create_announcement_type_endpoint_exists(self):
        self.auth_as(self.admin)
        r = self.client.get('/api/notifications/types/')
        self.assertEqual(r.status_code, 200)
