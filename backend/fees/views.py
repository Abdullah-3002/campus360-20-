import uuid
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from accounts.permissions import require_permission, require_any_permission, IsFinanceOfficer
from students.models import Student
from .models import FeeStructure, Challan, Payment
from .serializers import FeeStructureSerializer, ChallanSerializer, PaymentSerializer


@api_view(['GET'])
@permission_classes([IsAuthenticated, require_any_permission('fees.manage_fees', 'fees.view_fees')])
def list_fee_structures(request):
    structures = FeeStructure.objects.select_related('program', 'program__department').all().order_by(
        'program__department__department_name', 'program__program_name', 'semester_number', '-effective_from',
    )
    program = request.query_params.get('program')
    fee_type = request.query_params.get('fee_type')
    if program:
        structures = structures.filter(program__program_id=program)
    if fee_type:
        structures = structures.filter(fee_type=fee_type)
    return Response(FeeStructureSerializer(structures, many=True).data)


@api_view(['POST'])
@permission_classes([IsAuthenticated, require_permission('fees.manage_fees')])
def create_fee_structure(request):
    serializer = FeeStructureSerializer(data=request.data)
    if serializer.is_valid():
        serializer.save()
        return Response(serializer.data, status=status.HTTP_201_CREATED)
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@api_view(['DELETE'])
@permission_classes([IsAuthenticated, require_permission('fees.manage_fees')])
def delete_fee_structure(request, structure_id):
    try:
        structure = FeeStructure.objects.get(structure_id=structure_id)
    except FeeStructure.DoesNotExist:
        return Response({'error': 'Fee structure not found.'}, status=status.HTTP_404_NOT_FOUND)
    structure.delete()
    return Response({'message': 'Fee structure deleted.'})


@api_view(['GET'])
@permission_classes([IsAuthenticated, require_permission('fees.view_own_fees')])
def my_challans(request):
    if request.user.user_type != 'student':
        return Response({'error': 'Only students can access this.'}, status=status.HTTP_403_FORBIDDEN)
    try:
        student = Student.objects.get(user=request.user)
    except Student.DoesNotExist:
        return Response({'error': 'Student record not found.'}, status=status.HTTP_404_NOT_FOUND)
    challans = Challan.objects.filter(student=student).select_related('semester')
    return Response(ChallanSerializer(challans, many=True).data)


@api_view(['POST'])
@permission_classes([IsAuthenticated, IsFinanceOfficer])
def generate_challan(request):
    serializer = ChallanSerializer(data=request.data)
    if serializer.is_valid():
        challan_number = f"CH-{timezone.now().year}-{str(uuid.uuid4().int)[:6]}"
        serializer.save(
            challan_number=challan_number,
            generated_by=request.user
        )
        return Response(serializer.data, status=status.HTTP_201_CREATED)
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@api_view(['GET'])
@permission_classes([IsAuthenticated, IsFinanceOfficer])
def list_challans(request):
    challans = Challan.objects.select_related('student', 'semester').all()
    student = request.query_params.get('student')
    status_filter = request.query_params.get('status')
    if student:
        challans = challans.filter(student__student_id=student)
    if status_filter:
        challans = challans.filter(status=status_filter)
    return Response(ChallanSerializer(challans, many=True).data)


@api_view(['POST'])
@permission_classes([IsAuthenticated, IsFinanceOfficer])
def record_payment(request):
    challan_id = request.data.get('challan')
    try:
        challan = Challan.objects.get(challan_id=challan_id)
    except Challan.DoesNotExist:
        return Response({'error': 'Challan not found.'}, status=status.HTTP_404_NOT_FOUND)

    receipt_number = f"RCP-{timezone.now().year}-{str(uuid.uuid4().int)[:6]}"
    serializer = PaymentSerializer(data=request.data)
    if serializer.is_valid():
        payment = serializer.save(
            receipt_number=receipt_number,
            recorded_by=request.user
        )
        challan.amount_paid += payment.amount
        if challan.amount_paid >= challan.total_amount:
            challan.status = 'paid'
        else:
            challan.status = 'partial'
        challan.save(update_fields=['amount_paid', 'status'])
        return Response(PaymentSerializer(payment).data, status=status.HTTP_201_CREATED)
    return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@api_view(['GET'])
@permission_classes([IsAuthenticated, IsFinanceOfficer])
def list_payments(request):
    qs = Payment.objects.select_related('student', 'challan', 'verified_by').order_by('-created_at')
    verified = request.query_params.get('verified')
    if verified == 'true':
        qs = qs.filter(verified_by__isnull=False)
    elif verified == 'false':
        qs = qs.filter(verified_by__isnull=True)
    return Response(PaymentSerializer(qs, many=True).data)


@api_view(['POST'])
@permission_classes([IsAuthenticated, IsFinanceOfficer])
def verify_payment(request, payment_id):
    try:
        payment = Payment.objects.select_related('challan').get(payment_id=payment_id)
    except Payment.DoesNotExist:
        return Response({'error': 'Payment not found.'}, status=status.HTTP_404_NOT_FOUND)
    if payment.verified_by_id:
        return Response({'error': 'Payment already verified.'}, status=status.HTTP_400_BAD_REQUEST)

    payment.verified_by = request.user
    payment.remarks = request.data.get('remarks', payment.remarks)
    payment.save(update_fields=['verified_by', 'remarks'])

    challan = payment.challan
    if challan.amount_paid >= challan.total_amount:
        challan.status = 'paid'
    else:
        challan.status = 'partial'
    challan.save(update_fields=['status'])

    from accounts.audit import log_audit
    log_audit(request, 'verify_payment', 'payment', payment.payment_id)
    return Response(PaymentSerializer(payment).data)


@api_view(['POST'])
@permission_classes([IsAuthenticated, IsFinanceOfficer])
def generate_semester_challans(request):
    """Generate fee challans for all active students in a semester."""
    semester_id = request.data.get('semester_id')
    sem_num = request.data.get('semester_number')
    if not semester_id:
        return Response({'error': 'semester_id is required.'}, status=status.HTTP_400_BAD_REQUEST)

    from academics.models import Semester
    try:
        semester = Semester.objects.get(semester_id=semester_id)
    except Semester.DoesNotExist:
        return Response({'error': 'Semester not found.'}, status=status.HTTP_404_NOT_FOUND)

    from datetime import timedelta
    created = 0
    skipped = 0
    for student in Student.objects.filter(status='active').select_related('program'):
        sn = sem_num or student.current_semester
        if Challan.objects.filter(student=student, semester=semester).exists():
            skipped += 1
            continue
        fee_structure = FeeStructure.objects.filter(
            program=student.program, semester_number=sn, fee_type='semester_fee',
        ).order_by('-effective_from').first()
        amount = fee_structure.amount if fee_structure else (student.program.fee_per_semester or 75000)
        Challan.objects.create(
            challan_number=f"CH-{timezone.now().year}-{str(uuid.uuid4().int)[:6]}",
            student=student,
            semester=semester,
            due_date=timezone.now().date() + timedelta(days=30),
            total_amount=amount,
            generated_by=request.user,
        )
        created += 1

    from accounts.audit import log_audit
    log_audit(request, 'generate_challans', 'semester', semester.semester_id, new_value={'created': created})
    return Response({'message': f'Generated {created} challans.', 'created': created, 'skipped': skipped})


def _user_is_finance(user):
    return user.user_type == 'finance_officer' or user.is_superuser


@api_view(['GET'])
@permission_classes([IsAuthenticated, require_permission('fees.view_own_fees')])
def download_my_challan(request, challan_id):
    if request.user.user_type != 'student':
        return Response({'error': 'Students only.'}, status=status.HTTP_403_FORBIDDEN)
    try:
        student = Student.objects.get(user=request.user)
        challan = Challan.objects.select_related('semester', 'student__program', 'student__user').get(
            challan_id=challan_id, student=student,
        )
    except (Student.DoesNotExist, Challan.DoesNotExist):
        return Response({'error': 'Challan not found.'}, status=status.HTTP_404_NOT_FOUND)

    from django.http import HttpResponse
    from .challan_pdf import generate_semester_challan_pdf
    pdf = generate_semester_challan_pdf(challan)
    response = HttpResponse(pdf, content_type='application/pdf')
    response['Content-Disposition'] = f'attachment; filename="Semester-Challan-{challan.challan_number}.pdf"'
    return response


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def finance_dashboard(request):
    """Finance officer overview: new admissions + enrolled student fee status."""
    if not _user_is_finance(request.user):
        return Response({'error': 'Finance officer access only.'}, status=status.HTTP_403_FORBIDDEN)

    from admissions.models import AdmissionApplication

    semester_id = request.query_params.get('semester')
    dept_id = request.query_params.get('department')
    program_id = request.query_params.get('program')
    sem_num = request.query_params.get('curriculum_semester')

    new_admissions = AdmissionApplication.objects.filter(
        status='challan_pending',
    ).select_related('applicant__user', 'program', 'program__department').order_by('-created_at')

    if dept_id:
        new_admissions = new_admissions.filter(program__department__department_id=dept_id)
    if program_id:
        new_admissions = new_admissions.filter(program__program_id=program_id)

    admissions_rows = [{
        'application_id': app.id,
        'application_number': app.application_number,
        'applicant_name': app.applicant.user.username if app.applicant_id else '',
        'program_name': app.program.program_name if app.program_id else '—',
        'department_name': app.program.department.department_name if app.program_id and app.program.department_id else '—',
        'challan_number': app.admission_challan_number,
        'challan_amount': str(app.admission_challan_amount or ''),
        'challan_paid': app.challan_paid,
        'status': app.status,
    } for app in new_admissions]

    students = Student.objects.filter(status='active').select_related(
        'user', 'program', 'program__department',
    )
    if program_id:
        students = students.filter(program__program_id=program_id)
    if dept_id:
        students = students.filter(program__department__department_id=dept_id)
    if sem_num:
        try:
            students = students.filter(current_semester=int(sem_num))
        except (TypeError, ValueError):
            pass

    enrolled_rows = []
    paid_count = 0
    unpaid_count = 0
    for student in students.order_by('registration_number'):
        challan_qs = Challan.objects.filter(student=student)
        if semester_id:
            challan_qs = challan_qs.filter(semester__semester_id=semester_id)
        challan = challan_qs.order_by('-created_at').first()
        fee_status = challan.status if challan else 'no_challan'
        if fee_status == 'paid':
            paid_count += 1
        else:
            unpaid_count += 1
        enrolled_rows.append({
            'student_id': student.student_id,
            'registration_number': student.registration_number,
            'student_name': student.user.username,
            'program_name': student.program.program_name,
            'department_name': student.program.department.department_name,
            'current_semester': student.current_semester,
            'challan_id': challan.challan_id if challan else None,
            'challan_number': challan.challan_number if challan else '',
            'fee_status': fee_status,
            'total_amount': str(challan.total_amount) if challan else '',
        })

    return Response({
        'new_admissions': admissions_rows,
        'enrolled_students': enrolled_rows,
        'summary': {
            'pending_admissions': len(admissions_rows),
            'enrolled_total': len(enrolled_rows),
            'fees_paid': paid_count,
            'fees_unpaid': unpaid_count,
        },
    })


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def mark_admission_challan_paid(request, application_id):
    """Finance marks admission fee paid → notifies admin for review."""
    if not _user_is_finance(request.user):
        return Response({'error': 'Finance officer access only.'}, status=status.HTTP_403_FORBIDDEN)

    from admissions.models import AdmissionApplication
    from notifications.models import Notification, NotificationType
    from accounts.models import User

    try:
        application = AdmissionApplication.objects.select_related('applicant__user', 'program').get(
            id=application_id,
        )
    except AdmissionApplication.DoesNotExist:
        return Response({'error': 'Application not found.'}, status=status.HTTP_404_NOT_FOUND)

    if application.status != 'challan_pending':
        return Response({'error': 'Application is not awaiting fee payment.'}, status=status.HTTP_400_BAD_REQUEST)

    paid = request.data.get('paid', True)
    if paid:
        application.challan_paid = True
        application.status = 'under_review'
        application.save(update_fields=['challan_paid', 'status'])
        notif_type, _ = NotificationType.objects.get_or_create(
            type_name='Admissions',
            defaults={'description': 'Admission updates'},
        )
        for admin in User.objects.filter(user_type='admin', is_active=True):
            Notification.objects.create(
                notification_type=notif_type,
                recipient=admin,
                title='Admission fee received',
                message=(
                    f'Application {application.application_number} fee marked paid. '
                    'Ready for admin review.'
                ),
                priority='high',
            )
        return Response({'message': 'Admission fee marked paid. Admin notified.'})

    application.challan_paid = False
    application.save(update_fields=['challan_paid'])
    return Response({'message': 'Admission marked not paid.'})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def mark_student_challan_paid(request, challan_id):
    """Finance marks a semester challan as paid."""
    if not _user_is_finance(request.user):
        return Response({'error': 'Finance officer access only.'}, status=status.HTTP_403_FORBIDDEN)

    try:
        challan = Challan.objects.select_related('student').get(challan_id=challan_id)
    except Challan.DoesNotExist:
        return Response({'error': 'Challan not found.'}, status=status.HTTP_404_NOT_FOUND)

    paid = request.data.get('paid', True)
    if paid:
        challan.amount_paid = challan.total_amount
        challan.status = 'paid'
    else:
        challan.amount_paid = 0
        challan.status = 'pending'
    challan.save(update_fields=['amount_paid', 'status'])

    enrollment_result = None
    if paid:
        from enrollments.promotion import enroll_student_for_semester
        enrollment_result = enroll_student_for_semester(
            challan.student, challan.semester, performed_by=request.user,
        )

    return Response({
        'message': f'Challan marked {"paid" if paid else "unpaid"}.',
        'enrollment': enrollment_result,
    })