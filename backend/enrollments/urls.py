from django.urls import path
from . import views

urlpatterns = [
    path('me/', views.my_enrollments, name='my-enrollments'),
    path('register/', views.register_courses, name='register-courses'),
    path('drop/<int:registration_id>/', views.drop_course, name='drop-course'),
    path('', views.list_enrollments, name='list-enrollments'),
    path('repeat-requests/', views.repeat_course_requests, name='repeat-course-requests'),
    path('repeat-requests/admin/', views.list_repeat_requests, name='list-repeat-requests'),
    path('repeat-requests/failed/', views.my_failed_courses, name='my-failed-courses'),
    path('repeat-requests/<int:request_id>/review/', views.review_repeat_request, name='review-repeat-request'),
]