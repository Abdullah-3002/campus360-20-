from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from django.utils import timezone
from accounts.permissions import IsAdmin
from accounts.access_helpers import can_view_complaint, can_use_complaint_thread
from accounts.rbac import user_has_permission
from .models import ComplaintCategory, Complaint, ComplaintAssignment, ComplaintLog, CommunicationThread, Message, Feedback
from .serializers import (
    ComplaintCategorySerializer, ComplaintSerializer, ComplaintAssignmentSerializer,
    ComplaintLogSerializer, CommunicationThreadSerializer, MessageSerializer,
    FeedbackSerializer
)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def list_categories(request):
    return Response(ComplaintCategorySerializer(ComplaintCategory.objects.all(), many=True).data)


@api_view(['POST'])
@permission_classes([IsAdmin])
def create_category(request):
    serializer = ComplaintCategorySerializer(data=request.data)
    if serializer.is_valid():
        serializer.save()
        return Response(serializer.data, status=status.HTTP_201_CREATED)
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def submit_complaint(request):
    if not user_has_permission(request.user, 'complaints.create_complaint'):
        return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)
    serializer = ComplaintSerializer(data=request.data)
    if serializer.is_valid():
        complaint = serializer.save(submitted_by=request.user)
        ComplaintLog.objects.create(
            complaint=complaint,
            action_type='submitted',
            performed_by=request.user,
            new_status='pending'
        )
        thread, _ = CommunicationThread.objects.get_or_create(
            complaint=complaint,
            defaults={'subject': complaint.subject, 'created_by': request.user},
        )
        Message.objects.create(
            thread=thread,
            sender=request.user,
            message_text=complaint.description,
        )
        return Response(serializer.data, status=status.HTTP_201_CREATED)
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def my_complaints(request):
    if not user_has_permission(request.user, 'complaints.view_own_complaint'):
        return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)
    complaints = Complaint.objects.select_related('category').filter(submitted_by=request.user)
    return Response(ComplaintSerializer(complaints, many=True).data)


@api_view(['GET'])
@permission_classes([IsAdmin])
def list_all_complaints(request):
    qs = Complaint.objects.select_related('category', 'submitted_by').all()
    status_filter = request.query_params.get('status')
    active_only = request.query_params.get('active') == 'true'
    if active_only:
        qs = qs.exclude(status__in=['resolved', 'rejected', 'closed'])
    if status_filter:
        qs = qs.filter(status=status_filter)
    return Response(ComplaintSerializer(qs, many=True).data)


@api_view(['POST'])
@permission_classes([IsAdmin])
def admin_update_complaint_status(request, complaint_id):
    try:
        complaint = Complaint.objects.select_related('submitted_by').get(complaint_id=complaint_id)
    except Complaint.DoesNotExist:
        return Response({'error': 'Complaint not found.'}, status=status.HTTP_404_NOT_FOUND)

    new_status = request.data.get('status')
    admin_response = request.data.get('admin_response', '').strip()

    if complaint.status in ('resolved', 'rejected', 'closed'):
        return Response({'error': 'This complaint is closed and cannot be modified.'}, status=status.HTTP_400_BAD_REQUEST)

    if new_status not in ('in_progress', 'resolved', 'rejected'):
        return Response({'error': 'Status must be in_progress, resolved, or rejected.'}, status=status.HTTP_400_BAD_REQUEST)

    if new_status in ('resolved', 'rejected') and not admin_response:
        return Response({'error': 'A response message is required when resolving or rejecting.'}, status=status.HTTP_400_BAD_REQUEST)

    old_status = complaint.status
    complaint.status = new_status
    if new_status in ('resolved', 'rejected'):
        complaint.admin_response = admin_response
        complaint.resolved_at = timezone.now()
        complaint.save(update_fields=['status', 'admin_response', 'resolved_at'])
        thread, _ = CommunicationThread.objects.get_or_create(
            complaint=complaint,
            defaults={'subject': complaint.subject, 'created_by': request.user},
        )
        Message.objects.create(
            thread=thread,
            sender=request.user,
            message_text=admin_response,
        )
    else:
        complaint.save(update_fields=['status'])

    ComplaintLog.objects.create(
        complaint=complaint,
        action_type='updated',
        performed_by=request.user,
        previous_status=old_status,
        new_status=new_status,
        remarks=admin_response or 'Status updated to under review.',
    )
    return Response(ComplaintSerializer(complaint).data)


@api_view(['GET', 'PUT', 'DELETE'])
@permission_classes([IsAuthenticated])
def complaint_detail(request, complaint_id):
    try:
        complaint = Complaint.objects.select_related('category').get(complaint_id=complaint_id)
    except Complaint.DoesNotExist:
        return Response({'error': 'Complaint not found.'}, status=status.HTTP_404_NOT_FOUND)

    if request.method == 'GET':
        if not can_view_complaint(request.user, complaint):
            return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)
        return Response(ComplaintSerializer(complaint).data)

    if request.method == 'DELETE':
        if complaint.submitted_by != request.user:
            return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)
        if complaint.status == 'resolved':
            return Response({'error': 'Resolved complaints cannot be deleted.'}, status=status.HTTP_400_BAD_REQUEST)
        complaint.delete()
        return Response({'message': 'Complaint deleted successfully.'})

    if complaint.submitted_by != request.user and not user_has_permission(
        request.user, 'complaints.manage_complaint'
    ):
        return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

    allowed_fields = {'description', 'subject', 'category'}
    data = {k: v for k, v in request.data.items() if k in allowed_fields}
    if not data:
        return Response({'error': 'No editable fields provided.'}, status=status.HTTP_400_BAD_REQUEST)

    old_status = complaint.status
    serializer = ComplaintSerializer(complaint, data=data, partial=True)
    if serializer.is_valid():
        updated = serializer.save()
        if updated.status != old_status:
            ComplaintLog.objects.create(
                complaint=updated,
                action_type='updated',
                performed_by=request.user,
                previous_status=old_status,
                new_status=updated.status
            )
        return Response(serializer.data)
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@api_view(['POST'])
@permission_classes([IsAdmin])
def assign_complaint(request, complaint_id):
    try:
        complaint = Complaint.objects.get(complaint_id=complaint_id)
    except Complaint.DoesNotExist:
        return Response({'error': 'Complaint not found.'}, status=status.HTTP_404_NOT_FOUND)

    data = {**request.data, 'complaint': complaint_id, 'assigned_by': request.user.pk}
    serializer = ComplaintAssignmentSerializer(data=data)
    if serializer.is_valid():
        serializer.save()
        complaint.status = 'assigned'
        complaint.save(update_fields=['status'])
        ComplaintLog.objects.create(
            complaint=complaint,
            action_type='assigned',
            performed_by=request.user,
            previous_status='pending',
            new_status='assigned'
        )
        return Response(serializer.data, status=status.HTTP_201_CREATED)
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def complaint_thread(request, complaint_id):
    try:
        complaint = Complaint.objects.get(complaint_id=complaint_id)
    except Complaint.DoesNotExist:
        return Response({'error': 'Complaint not found.'}, status=status.HTTP_404_NOT_FOUND)

    if request.method == 'GET':
        if not can_use_complaint_thread(request.user, complaint):
            return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)
        try:
            thread = CommunicationThread.objects.prefetch_related('messages__sender').get(complaint=complaint)
        except CommunicationThread.DoesNotExist:
            thread = CommunicationThread.objects.create(
                complaint=complaint, subject=complaint.subject, created_by=complaint.submitted_by,
            )
        return Response(CommunicationThreadSerializer(thread).data)

    if not can_use_complaint_thread(request.user, complaint):
        return Response({'error': 'Permission denied.'}, status=status.HTTP_403_FORBIDDEN)

    message_text = (request.data.get('message_text') or '').strip()
    if not message_text:
        return Response({'error': 'Message text is required.'}, status=status.HTTP_400_BAD_REQUEST)

    thread, _ = CommunicationThread.objects.get_or_create(
        complaint=complaint,
        defaults={'subject': complaint.subject, 'created_by': request.user}
    )
    message = Message.objects.create(
        thread=thread,
        sender=request.user,
        message_text=message_text,
    )
    return Response(MessageSerializer(message).data, status=status.HTTP_201_CREATED)

@api_view(['POST'])
@permission_classes([IsAuthenticated])
def submit_feedback(request, complaint_id):
    """
    Submit feedback for a resolved complaint.
    Only the complaint submitter can give feedback.
    """
    try:
        complaint = Complaint.objects.get(complaint_id=complaint_id)
    except Complaint.DoesNotExist:
        return Response({'error': 'Complaint not found.'}, status=status.HTTP_404_NOT_FOUND)

    # Only the person who submitted the complaint can give feedback
    if complaint.submitted_by != request.user:
        return Response(
            {'error': 'You can only give feedback on your own complaints.'},
            status=status.HTTP_403_FORBIDDEN
        )

    # Optional: Only allow feedback on resolved/closed complaints
    if complaint.status not in ['resolved', 'closed', 'rejected']:
        return Response(
            {'error': 'Feedback can only be submitted for resolved or rejected complaints.'},
            status=status.HTTP_400_BAD_REQUEST
        )

    if Feedback.objects.filter(complaint=complaint, user=request.user).exists():
        return Response({'error': 'You have already submitted feedback for this complaint.'}, status=status.HTTP_400_BAD_REQUEST)

    serializer = FeedbackSerializer(data=request.data)
    if serializer.is_valid():
        serializer.save(
            complaint=complaint,
            user=request.user
        )
        return Response(serializer.data, status=status.HTTP_201_CREATED)
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@api_view(['GET'])
@permission_classes([IsAdmin])
def list_feedback(request, complaint_id):
    """
    Admin view to see all feedback for a complaint.
    """
    try:
        complaint = Complaint.objects.get(complaint_id=complaint_id)
    except Complaint.DoesNotExist:
        return Response({'error': 'Complaint not found.'}, status=status.HTTP_404_NOT_FOUND)

    feedback = Feedback.objects.filter(complaint=complaint)
    return Response(FeedbackSerializer(feedback, many=True).data)