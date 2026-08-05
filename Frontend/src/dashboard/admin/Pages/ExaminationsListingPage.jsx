import React, { useState, useEffect } from 'react';
import { useAuth } from '../../../context/AuthContext';
import {
    listExaminations, createExamination, listResults, publishResult, approveResult,
    listExamTypes, addExamSchedule, listMarksEditRequests, reviewMarksEditRequest,
    generateSemesterResults, publishSemesterResults, revokeMarksEditRequest,
    getSemesterAssessmentStatus, initializeSemesterAssessments, bulkScheduleFormalExams,
    listOfferingEditRequests, reviewOfferingMarksEdit,
} from '../../../services/examinationsService';
import { listSections } from '../../../services/sectionsService';
import { listSemesters } from '../../../services/academicsService';
import { normalizeList } from '../../../services/api';
import { PageHeader, useTableFilter, TablePagination, LoadingSpinner, EmptyRow, useToast, formatDate, getStatusBadgeClass } from '../../shared/helpers';
import ModalPortal from '../../shared/ModalPortal';
import { FileTextIcon, XIcon } from '../../Icons';

const ExaminationsListingPage = () => {
    const { token } = useAuth();
    const { showToast, Toast } = useToast();
    const [activeTab, setActiveTab] = useState('exams');
    const [exams, setExams] = useState([]);
    const [results, setResults] = useState([]);
    const [examTypes, setExamTypes] = useState([]);
    const [marksEditRequests, setMarksEditRequests] = useState([]);
    const [offeringEditRequests, setOfferingEditRequests] = useState([]);
    const [activeEditPermissions, setActiveEditPermissions] = useState([]);
    const [promotionSummary, setPromotionSummary] = useState(null);
    const [marksEditSubTab, setMarksEditSubTab] = useState('pending');
    const [loading, setLoading] = useState(true);
    const [showCustomModal, setShowCustomModal] = useState(false);
    const [showBulkScheduleModal, setShowBulkScheduleModal] = useState(false);
    const [setupStatus, setSetupStatus] = useState(null);
    const [filterSemesterId, setFilterSemesterId] = useState('');
    const [initializing, setInitializing] = useState(false);
    const [showScheduleModal, setShowScheduleModal] = useState(false);
    const [selectedExam, setSelectedExam] = useState(null);
    const [reviewModal, setReviewModal] = useState(null);
    const [reviewModalType, setReviewModalType] = useState('student');
    const [reviewForm, setReviewForm] = useState({ action: 'approve', review_notes: '', hours: 48 });
    const [formData, setFormData] = useState({
        exam_name: '', offering: '', exam_type: '', total_marks: 100,
        exam_date: '', duration_minutes: 180, passing_marks: 50,
    });
    const [sections, setSections] = useState([]);
    const [semesters, setSemesters] = useState([]);
    const [genSemesterId, setGenSemesterId] = useState('');
    const [scheduleForm, setScheduleForm] = useState({
        exam_date: '', start_time: '09:00', end_time: '12:00', duration_minutes: 180,
        room_number: '', building_name: '', student_count: '',
    });
    const [bulkScheduleForm, setBulkScheduleForm] = useState({
        mid_exam_date: '', mid_start_time: '09:00', mid_end_time: '12:00', mid_room: '', mid_building: '',
        final_exam_date: '', final_start_time: '09:00', final_end_time: '15:00', final_room: '', final_building: '',
    });
    const [submitting, setSubmitting] = useState(false);

    const load = async (semIdOverride) => {
        setLoading(true);
        const semId = semIdOverride ?? filterSemesterId;
        try {
            const examParams = semId ? `semester=${semId}` : '';
            const [e, r, types, requests, activePerms, offeringReqs, sec, sem] = await Promise.all([
                listExaminations(token, examParams),
                listResults(token),
                listExamTypes(token),
                listMarksEditRequests(token, 'pending'),
                listMarksEditRequests(token, 'approved'),
                listOfferingEditRequests(token, 'pending'),
                listSections(token, true, semId ? `?semester=${semId}` : ''),
                listSemesters(token),
            ]);
            setExams(normalizeList(e));
            setResults(normalizeList(r));
            setExamTypes(normalizeList(types));
            setMarksEditRequests(Array.isArray(requests) ? requests : normalizeList(requests));
            setOfferingEditRequests(Array.isArray(offeringReqs) ? offeringReqs : normalizeList(offeringReqs));
            const activeList = (Array.isArray(activePerms) ? activePerms : normalizeList(activePerms))
                .filter(p => p.is_active && p.request_status === 'approved');
            setActiveEditPermissions(activeList);
            setSections(normalizeList(sec));
            const semList = normalizeList(sem);
            setSemesters(semList);
            const currentSem = semList.find(s => s.is_current) || semList[0];
            const effectiveSemId = semId || (currentSem ? String(currentSem.semester_id) : '');
            if (!filterSemesterId && effectiveSemId) setFilterSemesterId(effectiveSemId);
            if (effectiveSemId) {
                try {
                    const status = await getSemesterAssessmentStatus(token, effectiveSemId);
                    setSetupStatus(status);
                } catch { setSetupStatus(null); }
            }
            if (semList.length && !genSemesterId) {
                setGenSemesterId(String(currentSem?.semester_id || semList[0].semester_id));
            }
        } catch (err) { console.error(err); }
        finally { setLoading(false); }
    };

    useEffect(() => {
        if (token) load(filterSemesterId || undefined);
    }, [token, filterSemesterId]);

    const currentData = activeTab === 'exams' ? exams : activeTab === 'results' ? results
        : marksEditSubTab === 'offering' ? offeringEditRequests
        : (marksEditSubTab === 'pending' ? marksEditRequests : activeEditPermissions);
    const searchFields = activeTab === 'exams'
        ? ['exam_name', 'course_code']
        : activeTab === 'results'
            ? ['student_reg', 'semester_name']
            : marksEditSubTab === 'offering'
                ? ['course_code', 'faculty_name', 'reason']
                : ['student_reg', 'student_name', 'course_code', 'teacher_name'];
    const { search, setSearch, page, setPage, paginated, filtered, totalPages, pageSize } = useTableFilter(currentData, searchFields);

    const handleSubmit = async () => {
        if (!formData.exam_name || !formData.offering || !formData.exam_type || !formData.exam_date) {
            alert('Exam name, course offering, type, and date are required.');
            return;
        }
        const sec = sections.find(s => String(s.offering_id || s.section_id) === String(formData.offering));
        if (!sec) { alert('Invalid course offering'); return; }
        setSubmitting(true);
        try {
            await createExamination({
                exam_name: formData.exam_name,
                course: sec.course,
                semester: sec.semester,
                offering: parseInt(formData.offering, 10),
                exam_type: parseInt(formData.exam_type, 10),
                total_marks: parseFloat(formData.total_marks),
                passing_marks: parseFloat(formData.passing_marks),
                duration_minutes: parseInt(formData.duration_minutes, 10),
                exam_date: formData.exam_date,
            }, token);
            showToast('Examination created');
            setShowCustomModal(false);
            load();
        } catch (e) { alert(e.response?.data?.error || JSON.stringify(e.response?.data) || 'Failed to create examination'); }
        finally { setSubmitting(false); }
    };

    const handleInitializeAssessments = async () => {
        if (!filterSemesterId) { alert('Select a semester'); return; }
        if (!confirm('Create standard assessments (Assignment, Quiz, Mid, Final) for all course assignments in this semester?')) return;
        setInitializing(true);
        try {
            const res = await initializeSemesterAssessments({ semester_id: parseInt(filterSemesterId, 10) }, token);
            showToast(res.message || 'Assessments initialized');
            load(filterSemesterId);
        } catch (e) {
            alert(e.response?.data?.error || 'Failed to initialize assessments');
        } finally {
            setInitializing(false);
        }
    };

    const handleBulkSchedule = async () => {
        if (!filterSemesterId) { alert('Select a semester'); return; }
        if (!bulkScheduleForm.mid_room && !bulkScheduleForm.final_room) {
            alert('Enter at least one room for Mid Term or Final Term.');
            return;
        }
        setSubmitting(true);
        try {
            const payload = { semester_id: parseInt(filterSemesterId, 10) };
            if (bulkScheduleForm.mid_exam_date && bulkScheduleForm.mid_room) {
                payload.mid_term = {
                    exam_date: bulkScheduleForm.mid_exam_date,
                    start_time: bulkScheduleForm.mid_start_time,
                    end_time: bulkScheduleForm.mid_end_time,
                    room_number: bulkScheduleForm.mid_room,
                    building_name: bulkScheduleForm.mid_building,
                };
            }
            if (bulkScheduleForm.final_exam_date && bulkScheduleForm.final_room) {
                payload.final_term = {
                    exam_date: bulkScheduleForm.final_exam_date,
                    start_time: bulkScheduleForm.final_start_time,
                    end_time: bulkScheduleForm.final_end_time,
                    room_number: bulkScheduleForm.final_room,
                    building_name: bulkScheduleForm.final_building,
                };
            }
            const res = await bulkScheduleFormalExams(payload, token);
            showToast(res.message || 'Formal exams scheduled');
            setShowBulkScheduleModal(false);
            load(filterSemesterId);
        } catch (e) {
            alert(e.response?.data?.error || 'Failed to schedule exams');
        } finally {
            setSubmitting(false);
        }
    };

    const handleGenerateResults = async () => {
        if (!genSemesterId) { alert('Select a semester'); return; }
        try {
            await generateSemesterResults({ semester_id: parseInt(genSemesterId, 10) }, token);
            showToast('Results generated from final grades');
            load();
        } catch (e) { alert(e.response?.data?.error || 'Failed to generate results'); }
    };

    const openScheduleModal = (exam) => {
        setSelectedExam(exam);
        setScheduleForm({
            exam_date: exam.exam_date || new Date().toISOString().split('T')[0],
            start_time: '09:00', end_time: '12:00', duration_minutes: 180,
            room_number: '', building_name: '', student_count: '',
        });
        setShowScheduleModal(true);
    };

    const handleScheduleSubmit = async () => {
        if (!selectedExam || !scheduleForm.exam_date || !scheduleForm.room_number) {
            alert('Exam date and room number are required.');
            return;
        }
        setSubmitting(true);
        try {
            await addExamSchedule(selectedExam.exam_id, {
                ...scheduleForm,
                duration_minutes: parseInt(scheduleForm.duration_minutes, 10),
                student_count: scheduleForm.student_count ? parseInt(scheduleForm.student_count, 10) : null,
            }, token);
            showToast('Exam schedule added');
            setShowScheduleModal(false);
            load();
        } catch (e) {
            alert(e.response?.data?.error || 'Failed to add schedule');
        } finally {
            setSubmitting(false);
        }
    };

    const handlePublish = async (id) => {
        try {
            const res = await publishResult(id, token);
            const promo = res?.promotion || {};
            const graduationBlocked = promo.graduation_blocked ? [{
                registration_number: res.registration_number,
                student_name: res.student_name,
                result_status: res.result_status,
                reason: promo.reason,
                audit_issues: promo.audit?.issues || [],
            }] : [];
            setPromotionSummary({
                title: 'Result published',
                single: true,
                student: res.registration_number || res.student_name,
                result_status: res.result_status,
                promoted: promo.promoted ? [{
                    registration_number: res.registration_number,
                    student_name: res.student_name,
                    result_status: res.result_status,
                }] : [],
                held_back: !promo.promoted && !promo.graduated && !promo.graduation_blocked ? [{
                    registration_number: res.registration_number,
                    student_name: res.student_name,
                    result_status: res.result_status,
                    reason: promo.reason,
                }] : [],
                graduated: promo.graduated ? [{
                    registration_number: res.registration_number,
                    student_name: res.student_name,
                }] : [],
                graduation_blocked: graduationBlocked,
            });
            load();
        } catch (e) { alert(e.response?.data?.error || 'Failed to publish result'); }
    };

    const handlePublishSemester = async () => {
        if (!genSemesterId) { alert('Select a semester'); return; }
        if (!confirm('Publish all approved results for this semester? This will promote eligible students.')) return;
        try {
            const res = await publishSemesterResults({ semester_id: parseInt(genSemesterId, 10) }, token);
            setPromotionSummary({
                title: res.message || 'Semester results published',
                single: false,
                promoted: res.promoted || [],
                held_back: res.held_back || [],
                graduated: res.graduated || [],
                graduation_blocked: res.graduation_blocked || [],
                dismissal_review: res.dismissal_review || [],
                published_count: res.published_count,
            });
            load();
        } catch (e) { alert(e.response?.data?.error || 'Failed to publish semester results'); }
    };

    const handleRevokePermission = async (permissionId) => {
        if (!confirm('Revoke this marks edit access immediately?')) return;
        try {
            await revokeMarksEditRequest(permissionId, token);
            showToast('Edit access revoked');
            load();
        } catch (e) {
            alert(e.response?.data?.error || 'Failed to revoke');
        }
    };

    const handleApprove = async (id) => {
        try { await approveResult(id, token); showToast('Result approved'); load(); }
        catch (e) { alert('Failed to approve result'); }
    };

    const handleReviewRequest = async () => {
        if (!reviewModal) return;
        setSubmitting(true);
        try {
            if (reviewModalType === 'offering') {
                await reviewOfferingMarksEdit(
                    reviewModal.request_id,
                    reviewForm.action,
                    token,
                    reviewForm.review_notes,
                );
            } else {
                await reviewMarksEditRequest(reviewModal.permission_id, {
                    action: reviewForm.action,
                    review_notes: reviewForm.review_notes,
                    hours: parseInt(reviewForm.hours, 10) || 48,
                }, token);
            }
            showToast(`Request ${reviewForm.action === 'approve' ? 'approved' : 'rejected'}`);
            setReviewModal(null);
            setReviewModalType('student');
            setReviewForm({ action: 'approve', review_notes: '', hours: 48 });
            load();
        } catch (e) {
            alert(e.response?.data?.error || 'Failed to review request');
        } finally {
            setSubmitting(false);
        }
    };

    if (loading) return <LoadingSpinner message="Loading examinations..." />;

    return (
        <div className="page-container fade-in">
            {Toast}
            <PageHeader breadcrumb="DASHBOARD > EXAMINATIONS" title="Examinations Management" />

            <p style={{ color: 'var(--text-secondary)', marginBottom: 16, maxWidth: 820 }}>
                Standard assessments (assignments, quizzes, mid &amp; final) are created automatically when you assign courses to teachers.
                Use <strong>Initialize Semester</strong> to backfill any missing assessments. Teachers enter marks; you publish results here.
            </p>

            {activeTab === 'exams' && setupStatus && (
                <div className="assessment-status-bar">
                    <div className="assessment-stat-pill">
                        <strong>{setupStatus.offerings_with_assessments}/{setupStatus.total_offerings}</strong> courses ready
                    </div>
                    {setupStatus.offerings_missing_assessments > 0 && (
                        <div className="assessment-stat-pill" style={{ borderColor: '#f59e0b' }}>
                            <strong>{setupStatus.offerings_missing_assessments}</strong> missing assessments
                        </div>
                    )}
                    <div className="assessment-stat-pill">
                        <strong>{setupStatus.awaiting_marks}</strong> awaiting teacher marks
                    </div>
                    <div className="assessment-stat-pill">
                        <strong>{setupStatus.marks_locked}</strong> marks submitted (locked)
                    </div>
                </div>
            )}

            <div className="application-tabs">
                <button className={`app-tab ${activeTab === 'exams' ? 'active' : ''}`} onClick={() => { setActiveTab('exams'); setPage(1); }}>Examinations</button>
                <button className={`app-tab ${activeTab === 'results' ? 'active' : ''}`} onClick={() => { setActiveTab('results'); setPage(1); }}>Results</button>
                <button className={`app-tab ${activeTab === 'marks-edit' ? 'active' : ''}`} onClick={() => { setActiveTab('marks-edit'); setPage(1); }}>
                    Marks Edit {((marksEditRequests.length + offeringEditRequests.length) > 0) && `(${marksEditRequests.length + offeringEditRequests.length})`}
                </button>
            </div>

            <div className="form-card">
                <div className="table-toolbar">
                    <div className="table-search search-bar" style={{ maxWidth: 360 }}>
                        <input type="text" placeholder="Search..." className="search-input" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />
                    </div>
                    {activeTab === 'exams' && (
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                            <select
                                className="field-input field-select"
                                value={filterSemesterId}
                                onChange={e => setFilterSemesterId(e.target.value)}
                            >
                                {semesters.map(s => (
                                    <option key={s.semester_id} value={s.semester_id}>
                                        {s.semester_name}{s.is_current ? ' (Current)' : ''}
                                    </option>
                                ))}
                            </select>
                            <button
                                className="btn-primary"
                                onClick={handleInitializeAssessments}
                                disabled={initializing}
                            >
                                {initializing ? 'Initializing...' : 'Initialize Semester'}
                            </button>
                            <button className="btn-secondary" onClick={() => setShowBulkScheduleModal(true)}>
                                Schedule Mid/Final
                            </button>
                            <button className="btn-secondary" onClick={() => setShowCustomModal(true)} style={{ fontSize: '0.85rem' }}>
                                + Custom Assessment
                            </button>
                        </div>
                    )}
                    {activeTab === 'results' && (
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                            <select className="field-input field-select" value={genSemesterId} onChange={e => setGenSemesterId(e.target.value)}>
                                {semesters.map(s => <option key={s.semester_id} value={s.semester_id}>{s.semester_name}</option>)}
                            </select>
                            <button className="btn-secondary" onClick={handleGenerateResults}>Generate Results</button>
                            <button className="btn-primary" onClick={handlePublishSemester}>Publish Semester</button>
                        </div>
                    )}
                    {activeTab === 'marks-edit' && (
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            <button className={`btn-secondary ${marksEditSubTab === 'pending' ? 'active' : ''}`}
                                onClick={() => { setMarksEditSubTab('pending'); setPage(1); }}>
                                Per-student ({marksEditRequests.length})
                            </button>
                            <button className={`btn-secondary ${marksEditSubTab === 'offering' ? 'active' : ''}`}
                                onClick={() => { setMarksEditSubTab('offering'); setPage(1); }}>
                                Course-level ({offeringEditRequests.length})
                            </button>
                            <button className={`btn-secondary ${marksEditSubTab === 'active' ? 'active' : ''}`}
                                onClick={() => { setMarksEditSubTab('active'); setPage(1); }}>
                                Active access ({activeEditPermissions.length})
                            </button>
                        </div>
                    )}
                </div>
                <div className="data-table-wrapper">
                    {activeTab === 'exams' ? (
                        <table className="data-table">
                            <thead><tr><th>Sr#</th><th>Exam Name</th><th>Course</th><th>Type</th><th>Total Marks</th><th>Date</th><th>Actions</th></tr></thead>
                            <tbody>
                                {paginated.length === 0 ? (
                                    <EmptyRow colSpan={7} icon={<FileTextIcon />} title="No examinations found" />
                                ) : paginated.map((item, i) => (
                                    <tr key={item.exam_id || i}>
                                        <td>{(page - 1) * pageSize + i + 1}</td>
                                        <td>{item.exam_name}</td>
                                        <td>{item.course_code || '—'}</td>
                                        <td>{item.exam_type_name || '—'}</td>
                                        <td>{item.total_marks}</td>
                                        <td>{formatDate(item.exam_date)}</td>
                                        <td>
                                            <button className="action-btn view-btn" onClick={() => openScheduleModal(item)}>Add Schedule</button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    ) : activeTab === 'results' ? (
                        <table className="data-table">
                            <thead><tr><th>Sr#</th><th>Student</th><th>Semester</th><th>CGPA</th><th>Status</th><th>Actions</th></tr></thead>
                            <tbody>
                                {paginated.length === 0 ? (
                                    <EmptyRow colSpan={6} icon={<FileTextIcon />} title="No results found" />
                                ) : paginated.map((item, i) => (
                                    <tr key={item.result_id || i}>
                                        <td>{(page - 1) * pageSize + i + 1}</td>
                                        <td>{item.student_reg || '—'}</td>
                                        <td>{item.semester_name || '—'}</td>
                                        <td>{item.cgpa || '—'}</td>
                                        <td><span className={getStatusBadgeClass(item.status)}>{item.status?.toUpperCase() || 'PENDING'}</span></td>
                                        <td>
                                            <div style={{ display: 'flex', gap: 8 }}>
                                                <button className="action-btn view-btn" onClick={() => handlePublish(item.result_id)}>Publish</button>
                                                <button className="action-btn" onClick={() => handleApprove(item.result_id)}>Approve</button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    ) : marksEditSubTab === 'offering' ? (
                        <table className="data-table">
                            <thead><tr><th>Sr#</th><th>Course</th><th>Teacher</th><th>Semester</th><th>Reason</th><th>Requested</th><th>Status</th><th>Actions</th></tr></thead>
                            <tbody>
                                {paginated.length === 0 ? (
                                    <EmptyRow colSpan={8} icon={<FileTextIcon />} title="No course-level edit requests" />
                                ) : paginated.map((item, i) => (
                                    <tr key={item.request_id || i}>
                                        <td>{(page - 1) * pageSize + i + 1}</td>
                                        <td>{item.course_code || '—'}</td>
                                        <td>{item.faculty_name || '—'}</td>
                                        <td>{item.semester_name || '—'}</td>
                                        <td>{item.reason || '—'}</td>
                                        <td>{formatDate(item.requested_at)}</td>
                                        <td><span className={getStatusBadgeClass(item.status)}>{item.status?.toUpperCase()}</span></td>
                                        <td>
                                            {item.status === 'pending' && (
                                                <button className="action-btn view-btn" onClick={() => {
                                                    setReviewModalType('offering');
                                                    setReviewModal(item);
                                                    setReviewForm({ action: 'approve', review_notes: '', hours: 48 });
                                                }}>Review</button>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    ) : marksEditSubTab === 'pending' ? (
                        <table className="data-table">
                            <thead><tr><th>Sr#</th><th>Student</th><th>Course</th><th>Teacher</th><th>Exam</th><th>Requested By</th><th>Reason</th><th>Status</th><th>Actions</th></tr></thead>
                            <tbody>
                                {paginated.length === 0 ? (
                                    <EmptyRow colSpan={9} icon={<FileTextIcon />} title="No pending marks edit requests" />
                                ) : paginated.map((item, i) => (
                                    <tr key={item.permission_id || i}>
                                        <td>{(page - 1) * pageSize + i + 1}</td>
                                        <td><span className="app-number">{item.student_reg}</span><br /><small>{item.student_name}</small></td>
                                        <td>{item.course_code || '—'}</td>
                                        <td>{item.faculty_name || '—'}</td>
                                        <td>{item.exam_name || '—'}</td>
                                        <td>{item.teacher_name || '—'}</td>
                                        <td>{item.reason || '—'}</td>
                                        <td><span className={getStatusBadgeClass(item.request_status)}>{item.request_status?.toUpperCase()}</span></td>
                                        <td>
                                            <button className="action-btn view-btn" onClick={() => {
                                                setReviewModalType('student');
                                                setReviewModal(item);
                                                setReviewForm({ action: 'approve', review_notes: '', hours: 48 });
                                            }}>Review</button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    ) : (
                        <table className="data-table">
                            <thead><tr><th>Sr#</th><th>Student</th><th>Course</th><th>Exam</th><th>Teacher</th><th>Expires</th><th>Actions</th></tr></thead>
                            <tbody>
                                {paginated.length === 0 ? (
                                    <EmptyRow colSpan={7} icon={<FileTextIcon />} title="No active edit permissions" />
                                ) : paginated.map((item, i) => (
                                    <tr key={item.permission_id || i}>
                                        <td>{(page - 1) * pageSize + i + 1}</td>
                                        <td><span className="app-number">{item.student_reg}</span><br /><small>{item.student_name}</small></td>
                                        <td>{item.course_code || '—'}</td>
                                        <td>{item.exam_name || '—'}</td>
                                        <td>{item.teacher_name || item.faculty_name || '—'}</td>
                                        <td>{item.expires_at ? formatDate(item.expires_at) : '—'}</td>
                                        <td>
                                            <button className="action-btn danger" onClick={() => handleRevokePermission(item.permission_id)}>Revoke</button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>
                {filtered.length > 0 && <TablePagination page={page} totalPages={totalPages} total={filtered.length} pageSize={pageSize} onPageChange={setPage} />}
            </div>

            {showCustomModal && (
                <ModalPortal isOpen={showCustomModal}>
                <div className="modal-overlay" onClick={() => setShowCustomModal(false)}>
                    <div className="glass-modal">
                        <div className="modal-header"><h3>Add Custom Assessment</h3><button className="close-btn" onClick={() => setShowCustomModal(false)}><XIcon /></button></div>
                        <div className="modal-body">
                            <div className="field-group"><label className="field-label">Exam Name</label><input className="field-input" value={formData.exam_name} onChange={e => setFormData({ ...formData, exam_name: e.target.value })} /></div>
                            <div className="field-group">
                                <label className="field-label">Course Assignment</label>
                                <select className="field-input field-select" value={formData.offering} onChange={e => setFormData({ ...formData, offering: e.target.value })}>
                                    <option value="">Select course</option>
                                    {sections.map(s => (
                                        <option key={s.offering_id || s.section_id} value={s.offering_id || s.section_id}>{s.course_code} — {s.faculty_name || 'No teacher'}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="field-group">
                                <label className="field-label">Exam Type</label>
                                <select className="field-input field-select" value={formData.exam_type} onChange={e => setFormData({ ...formData, exam_type: e.target.value })}>
                                    <option value="">Select exam type</option>
                                    {examTypes.map(t => (
                                        <option key={t.exam_type_id} value={t.exam_type_id}>{t.type_name} ({t.weightage_percentage}%)</option>
                                    ))}
                                </select>
                            </div>
                            <div className="two-column-grid">
                                <div className="field-group"><label className="field-label">Exam Date</label><input type="date" className="field-input" value={formData.exam_date} onChange={e => setFormData({ ...formData, exam_date: e.target.value })} /></div>
                                <div className="field-group"><label className="field-label">Duration (min)</label><input type="number" className="field-input" value={formData.duration_minutes} onChange={e => setFormData({ ...formData, duration_minutes: e.target.value })} /></div>
                                <div className="field-group"><label className="field-label">Total Marks</label><input type="number" className="field-input" value={formData.total_marks} onChange={e => setFormData({ ...formData, total_marks: e.target.value })} /></div>
                                <div className="field-group"><label className="field-label">Passing Marks</label><input type="number" className="field-input" value={formData.passing_marks} onChange={e => setFormData({ ...formData, passing_marks: e.target.value })} /></div>
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button className="btn-secondary" onClick={() => setShowCustomModal(false)}>Cancel</button>
                            <button className="btn-primary" onClick={handleSubmit} disabled={submitting}>{submitting ? 'Saving...' : 'Save'}</button>
                        </div>
                    </div>
                </div>
                </ModalPortal>
            )}

            {showBulkScheduleModal && (
                <ModalPortal isOpen={showBulkScheduleModal}>
                <div className="modal-overlay" onClick={() => setShowBulkScheduleModal(false)}>
                    <div className="glass-modal" style={{ maxWidth: 560 }}>
                        <div className="modal-header">
                            <h3>Bulk Schedule — Mid &amp; Final Exams</h3>
                            <button className="close-btn" onClick={() => setShowBulkScheduleModal(false)}><XIcon /></button>
                        </div>
                        <div className="modal-body">
                            <p style={{ color: 'var(--text-secondary)', marginBottom: 16 }}>
                                Applies the same room and time to all Mid Term and Final Term exams in {setupStatus?.semester_name || 'this semester'}.
                            </p>
                            <h4 style={{ marginBottom: 8 }}>Mid Term</h4>
                            <div className="two-column-grid">
                                <div className="field-group"><label className="field-label">Date</label><input type="date" className="field-input" value={bulkScheduleForm.mid_exam_date} onChange={e => setBulkScheduleForm({ ...bulkScheduleForm, mid_exam_date: e.target.value })} /></div>
                                <div className="field-group"><label className="field-label">Room</label><input className="field-input" value={bulkScheduleForm.mid_room} onChange={e => setBulkScheduleForm({ ...bulkScheduleForm, mid_room: e.target.value })} placeholder="A-101" /></div>
                                <div className="field-group"><label className="field-label">Start</label><input type="time" className="field-input" value={bulkScheduleForm.mid_start_time} onChange={e => setBulkScheduleForm({ ...bulkScheduleForm, mid_start_time: e.target.value })} /></div>
                                <div className="field-group"><label className="field-label">End</label><input type="time" className="field-input" value={bulkScheduleForm.mid_end_time} onChange={e => setBulkScheduleForm({ ...bulkScheduleForm, mid_end_time: e.target.value })} /></div>
                                <div className="field-group"><label className="field-label">Building</label><input className="field-input" value={bulkScheduleForm.mid_building} onChange={e => setBulkScheduleForm({ ...bulkScheduleForm, mid_building: e.target.value })} /></div>
                            </div>
                            <h4 style={{ margin: '16px 0 8px' }}>Final Term</h4>
                            <div className="two-column-grid">
                                <div className="field-group"><label className="field-label">Date</label><input type="date" className="field-input" value={bulkScheduleForm.final_exam_date} onChange={e => setBulkScheduleForm({ ...bulkScheduleForm, final_exam_date: e.target.value })} /></div>
                                <div className="field-group"><label className="field-label">Room</label><input className="field-input" value={bulkScheduleForm.final_room} onChange={e => setBulkScheduleForm({ ...bulkScheduleForm, final_room: e.target.value })} placeholder="Hall-A" /></div>
                                <div className="field-group"><label className="field-label">Start</label><input type="time" className="field-input" value={bulkScheduleForm.final_start_time} onChange={e => setBulkScheduleForm({ ...bulkScheduleForm, final_start_time: e.target.value })} /></div>
                                <div className="field-group"><label className="field-label">End</label><input type="time" className="field-input" value={bulkScheduleForm.final_end_time} onChange={e => setBulkScheduleForm({ ...bulkScheduleForm, final_end_time: e.target.value })} /></div>
                                <div className="field-group"><label className="field-label">Building</label><input className="field-input" value={bulkScheduleForm.final_building} onChange={e => setBulkScheduleForm({ ...bulkScheduleForm, final_building: e.target.value })} /></div>
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button className="btn-secondary" onClick={() => setShowBulkScheduleModal(false)}>Cancel</button>
                            <button className="btn-primary" onClick={handleBulkSchedule} disabled={submitting}>{submitting ? 'Scheduling...' : 'Apply to All'}</button>
                        </div>
                    </div>
                </div>
                </ModalPortal>
            )}

            {showScheduleModal && selectedExam && (
                <ModalPortal isOpen={showScheduleModal}>
                <div className="modal-overlay" onClick={() => setShowScheduleModal(false)}>
                    <div className="glass-modal">
                        <div className="modal-header">
                            <h3>Exam Schedule — {selectedExam.exam_name}</h3>
                            <button className="close-btn" onClick={() => setShowScheduleModal(false)}><XIcon /></button>
                        </div>
                        <div className="modal-body">
                            <div className="two-column-grid">
                                <div className="field-group"><label className="field-label">Exam Date</label><input type="date" className="field-input" value={scheduleForm.exam_date} onChange={e => setScheduleForm({ ...scheduleForm, exam_date: e.target.value })} /></div>
                                <div className="field-group"><label className="field-label">Room Number</label><input className="field-input" value={scheduleForm.room_number} onChange={e => setScheduleForm({ ...scheduleForm, room_number: e.target.value })} /></div>
                                <div className="field-group"><label className="field-label">Start Time</label><input type="time" className="field-input" value={scheduleForm.start_time} onChange={e => setScheduleForm({ ...scheduleForm, start_time: e.target.value })} /></div>
                                <div className="field-group"><label className="field-label">End Time</label><input type="time" className="field-input" value={scheduleForm.end_time} onChange={e => setScheduleForm({ ...scheduleForm, end_time: e.target.value })} /></div>
                                <div className="field-group"><label className="field-label">Duration (minutes)</label><input type="number" className="field-input" value={scheduleForm.duration_minutes} onChange={e => setScheduleForm({ ...scheduleForm, duration_minutes: e.target.value })} /></div>
                                <div className="field-group"><label className="field-label">Building</label><input className="field-input" value={scheduleForm.building_name} onChange={e => setScheduleForm({ ...scheduleForm, building_name: e.target.value })} /></div>
                                <div className="field-group"><label className="field-label">Student Count</label><input type="number" className="field-input" value={scheduleForm.student_count} onChange={e => setScheduleForm({ ...scheduleForm, student_count: e.target.value })} /></div>
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button className="btn-secondary" onClick={() => setShowScheduleModal(false)}>Cancel</button>
                            <button className="btn-primary" onClick={handleScheduleSubmit} disabled={submitting}>{submitting ? 'Saving...' : 'Save Schedule'}</button>
                        </div>
                    </div>
                </div>
                </ModalPortal>
            )}

            {reviewModal && (
                <ModalPortal isOpen={!!reviewModal}>
                <div className="modal-overlay" onClick={() => setReviewModal(null)}>
                    <div className="glass-modal">
                        <div className="modal-header">
                            <h3>{reviewModalType === 'offering' ? 'Review Course Marks Edit' : 'Review Marks Edit Request'}</h3>
                            <button className="close-btn" onClick={() => setReviewModal(null)}><XIcon /></button>
                        </div>
                        <div className="modal-body">
                            {reviewModalType === 'offering' ? (
                                <>
                                    <p><strong>Course:</strong> {reviewModal.course_code}</p>
                                    <p><strong>Teacher:</strong> {reviewModal.faculty_name}</p>
                                    <p><strong>Semester:</strong> {reviewModal.semester_name || '—'}</p>
                                    <p><strong>Reason:</strong> {reviewModal.reason || '—'}</p>
                                    <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                                        Approving unlocks the entire course until the teacher re-submits final marks.
                                    </p>
                                </>
                            ) : (
                                <>
                                    <p><strong>Student:</strong> {reviewModal.student_reg} — {reviewModal.student_name}</p>
                                    <p><strong>Course:</strong> {reviewModal.course_code} / {reviewModal.faculty_name}</p>
                                    <p><strong>Exam:</strong> {reviewModal.exam_name || '—'}</p>
                                    <p><strong>Reason:</strong> {reviewModal.reason || '—'}</p>
                                </>
                            )}
                            <div className="field-group">
                                <label className="field-label">Action</label>
                                <select className="field-input field-select" value={reviewForm.action} onChange={e => setReviewForm({ ...reviewForm, action: e.target.value })}>
                                    <option value="approve">Approve</option>
                                    <option value="reject">Reject</option>
                                </select>
                            </div>
                            {reviewForm.action === 'approve' && reviewModalType === 'student' && (
                                <div className="field-group">
                                    <label className="field-label">Unlock Hours</label>
                                    <input type="number" className="field-input" value={reviewForm.hours} onChange={e => setReviewForm({ ...reviewForm, hours: e.target.value })} />
                                </div>
                            )}
                            <div className="field-group">
                                <label className="field-label">Review Notes</label>
                                <textarea className="field-input field-textarea" value={reviewForm.review_notes} onChange={e => setReviewForm({ ...reviewForm, review_notes: e.target.value })} />
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button className="btn-secondary" onClick={() => setReviewModal(null)}>Cancel</button>
                            <button className="btn-primary" onClick={handleReviewRequest} disabled={submitting}>{submitting ? 'Submitting...' : 'Submit Review'}</button>
                        </div>
                    </div>
                </div>
                </ModalPortal>
            )}

            {promotionSummary && (
                <ModalPortal isOpen={!!promotionSummary}>
                <div className="modal-overlay" onClick={() => setPromotionSummary(null)}>
                    <div className="glass-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 640 }}>
                        <div className="modal-header">
                            <h3>{promotionSummary.title}</h3>
                            <button className="close-btn" onClick={() => setPromotionSummary(null)}><XIcon /></button>
                        </div>
                        <div className="modal-body">
                            {!promotionSummary.single && (
                                <p style={{ marginBottom: 12 }}>Published: <strong>{promotionSummary.published_count ?? 0}</strong> result(s)</p>
                            )}
                            {promotionSummary.promoted?.length > 0 && (
                                <>
                                    <h4 style={{ color: 'var(--accent-success)' }}>Promoted ({promotionSummary.promoted.length})</h4>
                                    <ul style={{ marginBottom: 16 }}>
                                        {promotionSummary.promoted.map((s, i) => (
                                            <li key={i}>{s.registration_number} — {s.student_name} ({s.result_status})</li>
                                        ))}
                                    </ul>
                                </>
                            )}
                            {promotionSummary.held_back?.length > 0 && (
                                <>
                                    <h4 style={{ color: 'var(--accent-warning)' }}>Held back ({promotionSummary.held_back.length})</h4>
                                    <ul style={{ marginBottom: 16 }}>
                                        {promotionSummary.held_back.map((s, i) => (
                                            <li key={i}>{s.registration_number} — {s.student_name}: {s.reason || 'Failed semester'}</li>
                                        ))}
                                    </ul>
                                </>
                            )}
                            {promotionSummary.dismissal_review?.length > 0 && (
                                <>
                                    <h4 style={{ color: '#ef4444' }}>Dismissal review flagged ({promotionSummary.dismissal_review.length})</h4>
                                    <ul style={{ marginBottom: 16 }}>
                                        {promotionSummary.dismissal_review.map((s, i) => (
                                            <li key={i}>{s.registration_number} — {s.student_name} (probation #{s.consecutive_probation_count})</li>
                                        ))}
                                    </ul>
                                </>
                            )}
                            {promotionSummary.graduated?.length > 0 && (
                                <>
                                    <h4 style={{ color: 'var(--accent-primary)' }}>Graduated ({promotionSummary.graduated.length})</h4>
                                    <ul>
                                        {promotionSummary.graduated.map((s, i) => (
                                            <li key={i}>{s.registration_number} — {s.student_name}</li>
                                        ))}
                                    </ul>
                                </>
                            )}
                            {promotionSummary.graduation_blocked?.length > 0 && (
                                <>
                                    <h4 style={{ color: '#f59e0b' }}>Graduation blocked — audit required ({promotionSummary.graduation_blocked.length})</h4>
                                    <ul style={{ marginBottom: 16 }}>
                                        {promotionSummary.graduation_blocked.map((s, i) => (
                                            <li key={i}>
                                                {s.registration_number} — {s.student_name}: {s.reason || 'Degree audit incomplete'}
                                                {s.audit_issues?.length > 0 && (
                                                    <ul>{s.audit_issues.map((issue, j) => <li key={j}>{issue}</li>)}</ul>
                                                )}
                                            </li>
                                        ))}
                                    </ul>
                                    <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
                                        Review these students under <strong>Graduation Audit</strong> and confirm graduation manually.
                                    </p>
                                </>
                            )}
                            {!promotionSummary.promoted?.length && !promotionSummary.held_back?.length && !promotionSummary.graduated?.length && !promotionSummary.graduation_blocked?.length && (
                                <p>No promotion changes recorded.</p>
                            )}
                        </div>
                        <div className="modal-footer">
                            <button className="btn-primary" onClick={() => setPromotionSummary(null)}>Close</button>
                        </div>
                    </div>
                </div>
                </ModalPortal>
            )}
        </div>
    );
};

export default ExaminationsListingPage;
