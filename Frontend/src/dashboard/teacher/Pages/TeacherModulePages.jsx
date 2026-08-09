import React, { useState, useEffect } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { getMyOfferings, getOfferingStudents, submitFinalMarks } from '../../../services/offeringsService';
import {
    listExaminations, enterMarks, listMarks, requestMarksEdit, getMarksLockStatus,
    createContinuousAssessment, requestOfferingMarksEdit,
} from '../../../services/examinationsService';
import { listAttendance, markAttendance, nextLectureNumber, teacherLeaves, reviewLeave } from '../../../services/attendanceService';
import { listNotifications, markNotificationRead, markAllNotificationsRead, listAnnouncements, createAnnouncement, getAnnouncementTargetOptions } from '../../../services/notificationsService';
import { normalizeList } from '../../../services/api';
import { listDepartments, listPrograms } from '../../../services/academicsService';
import { PageHeader, useTableFilter, TablePagination, LoadingSpinner, EmptyRow, useToast, formatDate, getStatusBadgeClass, TableSearchBar } from '../../shared/helpers';
import ModalPortal from '../../shared/ModalPortal';
import { PlusIcon, BookIcon, ClipboardIcon, FileIcon, BellIcon, XIcon } from '../../Icons';

export const TeacherProfileModal = ({ profile, loading, onClose }) => (
    <div className="modal-overlay" onClick={onClose}>
        <div className="glass-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '560px', width: '95%' }}>
            <div className="modal-header">
                <h3>My Profile</h3>
                <button className="close-btn" onClick={onClose}><XIcon /></button>
            </div>
            <div className="modal-body">
                {loading ? <LoadingSpinner message="Loading profile..." /> : profile ? (
                    <div style={{ display: 'grid', gap: '8px' }}>
                        <p><strong>Employee ID:</strong> {profile.employee_code}</p>
                        <p><strong>Name:</strong> {profile.username}</p>
                        <p><strong>Email:</strong> {profile.email}</p>
                        <p><strong>Department:</strong> {profile.department_name}</p>
                        <p><strong>Program:</strong> {profile.program_name || '—'}</p>
                        <p><strong>Designation:</strong> {profile.designation_title}</p>
                        <p><strong>Qualification:</strong> {profile.qualification}</p>
                        <p><strong>Employment Type:</strong> {profile.employment_type}</p>
                        <p><strong>Office Floor:</strong> {profile.office_floor || '—'}</p>
                        <p><strong>Office Hours:</strong> {profile.office_hours || '—'}</p>
                        {profile.employee_profile && (<>
                            <hr />
                            <p><strong>Phone:</strong> {profile.employee_profile.phone_number || '—'}</p>
                            <p><strong>Address:</strong> {profile.employee_profile.current_address || '—'}</p>
                        </>)}
                    </div>
                ) : <p>Unable to load profile.</p>}
            </div>
            <div className="modal-footer">
                <button className="btn-secondary" onClick={onClose}>Close</button>
            </div>
        </div>
    </div>
);

export const TeacherSectionsPage = () => {
    const { token } = useAuth();
    const { showToast, Toast } = useToast();
    const [items, setItems] = useState([]);
    const [departments, setDepartments] = useState([]);
    const [programs, setPrograms] = useState([]);
    const [filters, setFilters] = useState({ department_id: '', program_id: '' });
    const [loading, setLoading] = useState(true);
    const [tab, setTab] = useState('active');
    const [editModal, setEditModal] = useState(null);
    const [editReason, setEditReason] = useState('');
    const [submittingEdit, setSubmittingEdit] = useState(false);

    const loadCourses = () => {
        if (!token) return;
        setLoading(true);
        const params = new URLSearchParams();
        params.set('active', tab === 'completed' ? 'false' : 'true');
        if (filters.department_id) params.set('department_id', filters.department_id);
        if (filters.program_id) params.set('program_id', filters.program_id);
        getMyOfferings(token, params.toString())
            .then(d => setItems(normalizeList(d)))
            .catch(console.error)
            .finally(() => setLoading(false));
    };

    useEffect(() => {
        if (!token) return;
        listDepartments(token).then(d => setDepartments(normalizeList(d))).catch(console.error);
    }, [token]);

    useEffect(() => {
        if (!token || !filters.department_id) { setPrograms([]); return; }
        listPrograms(token, filters.department_id).then(d => setPrograms(normalizeList(d))).catch(console.error);
    }, [token, filters.department_id]);

    useEffect(() => { loadCourses(); }, [token, tab, filters]);

    const { search, setSearch, paginated, filtered, page, setPage, totalPages, pageSize } = useTableFilter(
        items,
        ['course_code', 'course_name', 'department_name', 'program_code', 'program_name']
    );

    const submitOfferingEditRequest = async () => {
        if (!editModal || !editReason.trim()) {
            alert('Please enter a reason for the edit request.');
            return;
        }
        setSubmittingEdit(true);
        try {
            await requestOfferingMarksEdit({
                offering_id: editModal.offering_id || editModal.section_id,
                reason: editReason.trim(),
            }, token);
            showToast('Marks edit request submitted to admin');
            setEditModal(null);
            setEditReason('');
        } catch (e) {
            alert(e.response?.data?.error || 'Failed to submit request');
        } finally {
            setSubmittingEdit(false);
        }
    };

    if (loading) return <LoadingSpinner />;
    return (
        <div className="page-container fade-in">
            {Toast}
            <PageHeader breadcrumb="DASHBOARD > COURSES" title="My Courses" />
            <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
                <button type="button" className={tab === 'active' ? 'btn-save' : 'btn-secondary'} onClick={() => setTab('active')}>Active</button>
                <button type="button" className={tab === 'completed' ? 'btn-save' : 'btn-secondary'} onClick={() => setTab('completed')}>Completed</button>
            </div>
            <div className="filter-bar" style={{ display: 'flex', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
                <select className="field-input field-select" value={filters.department_id}
                    onChange={e => setFilters({ department_id: e.target.value, program_id: '' })}>
                    <option value="">All departments</option>
                    {departments.map(d => <option key={d.department_id} value={d.department_id}>{d.department_name}</option>)}
                </select>
                <select className="field-input field-select" value={filters.program_id} disabled={!filters.department_id}
                    onChange={e => setFilters(f => ({ ...f, program_id: e.target.value }))}>
                    <option value="">All programs</option>
                    {programs.map(p => <option key={p.program_id} value={p.program_id}>{p.program_name}</option>)}
                </select>
            </div>
            <div className="form-card">
                <TableSearchBar search={search} onSearchChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search course, department, program..." />
                <div className="data-table-wrapper">
                    <table className="data-table">
                        <thead><tr><th>Sr#</th><th>Code</th><th>Course</th><th>Department</th><th>Program</th><th>Enrolled</th><th>Status</th>{tab === 'completed' && <th>Action</th>}</tr></thead>
                        <tbody>
                            {paginated.length === 0 ? <EmptyRow colSpan={tab === 'completed' ? 8 : 7} icon={<BookIcon size={20} />} title={tab === 'completed' ? 'No completed courses' : 'No assigned courses'} subtitle="Courses appear here when assigned by admin." /> : paginated.map((item, i) => (
                                <tr key={item.offering_id || `${item.course_id}-${item.program_code}`}>
                                    <td>{(page-1)*pageSize+i+1}</td>
                                    <td><strong>{item.course_code || '—'}</strong></td>
                                    <td>{item.course_name || '—'}</td>
                                    <td>{item.department_name || '—'}</td>
                                    <td>{item.program_code || item.program_name || '—'}</td>
                                    <td>{item.enrolled_count ?? 0}</td>
                                    <td><span className={getStatusBadgeClass(item.marks_locked ? 'completed' : (item.has_offering === false ? 'pending' : 'active'))}>{item.marks_locked ? 'COMPLETED' : (item.has_offering === false ? 'AWAITING ENROLLMENT' : 'ACTIVE')}</span></td>
                                    {tab === 'completed' && (
                                        <td>
                                            <button type="button" className="action-btn view-btn" onClick={() => { setEditModal(item); setEditReason(''); }}>
                                                Request Edit
                                            </button>
                                        </td>
                                    )}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                {filtered.length > 0 && <TablePagination page={page} totalPages={totalPages} total={filtered.length} pageSize={pageSize} onPageChange={setPage} />}
            </div>

            <ModalPortal isOpen={!!editModal} render={() => (
                <div className="modal-overlay" onClick={() => setEditModal(null)}>
                    <div className="glass-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 480 }}>
                        <div className="modal-header">
                            <h3>Request Marks Edit — {editModal.course_code}</h3>
                            <button className="close-btn" onClick={() => setEditModal(null)}><XIcon /></button>
                        </div>
                        <div className="modal-body">
                            <p style={{ color: 'var(--text-secondary)', marginBottom: 12 }}>
                                Admin approval unlocks this course for editing until you re-submit final marks.
                            </p>
                            <div className="field-group">
                                <label className="field-label">Reason <span className="required">*</span></label>
                                <textarea className="field-input field-textarea" rows={3} value={editReason}
                                    onChange={e => setEditReason(e.target.value)}
                                    placeholder="Explain why marks need correction..." />
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button className="btn-secondary" onClick={() => setEditModal(null)}>Cancel</button>
                            <button className="btn-primary" onClick={submitOfferingEditRequest} disabled={submittingEdit}>
                                {submittingEdit ? 'Submitting...' : 'Submit Request'}
                            </button>
                        </div>
                    </div>
                </div>
            )} />
        </div>
    );
};

export const TeacherAttendancePage = () => {
    const { token } = useAuth();
    const { showToast, Toast } = useToast();
    const [items, setItems] = useState([]);
    const [loading, setLoading] = useState(true);
    const [showModal, setShowModal] = useState(false);
    
    const [sections, setSections] = useState([]);
    const [selectedSection, setSelectedSection] = useState('');
    const [attendanceDate, setAttendanceDate] = useState(new Date().toISOString().split('T')[0]);
    const [lectureNumber, setLectureNumber] = useState(1);
    const [topicCovered, setTopicCovered] = useState('');
    const [students, setStudents] = useState([]);
    const [studentStatuses, setStudentStatuses] = useState({}); // { student_id: 'present' | 'absent' | 'leave' }
    const [fetchingStudents, setFetchingStudents] = useState(false);

    const load = () => listAttendance(token).then(d => setItems(normalizeList(d)));

    useEffect(() => {
        if (token) {
            load().finally(() => setLoading(false));
            getMyOfferings(token).then(d => {
                const list = normalizeList(d);
                setSections(list);
                if (list.length > 0) setSelectedSection(String(list[0].offering_id || list[0].section_id));
            }).catch(console.error);
        }
    }, [token]);

    useEffect(() => {
        if (showModal && selectedSection) {
            fetchSectionStudents(selectedSection);
            nextLectureNumber(selectedSection, token).then(d => {
                if (d?.lecture_number) setLectureNumber(d.lecture_number);
            }).catch(() => {});
        }
    }, [showModal, selectedSection, token]);

    const fetchSectionStudents = async (secId) => {
        if (!secId) return;
        setFetchingStudents(true);
        try {
            const list = await getOfferingStudents(secId, token);
            setStudents(Array.isArray(list) ? list : []);
            const initialMap = {};
            (Array.isArray(list) ? list : []).forEach(s => { initialMap[s.student_id] = 'present'; });
            setStudentStatuses(initialMap);
        } catch (e) {
            console.error(e);
        } finally {
            setFetchingStudents(false);
        }
    };

    const handleStatusChange = (studentId, status) => {
        setStudentStatuses(prev => ({ ...prev, [studentId]: status }));
    };

    const setAllStatuses = (status) => {
        const next = {};
        students.forEach((s) => { next[s.student_id] = status; });
        setStudentStatuses(next);
    };

    const handleSubmit = async () => {
        if (!selectedSection || !attendanceDate) {
            alert('Course and date are required.');
            return;
        }
        const records = Object.keys(studentStatuses).map(stId => ({
            student: parseInt(stId),
            status: studentStatuses[stId],
            remarks: ''
        }));
        
        try {
            await markAttendance({
                offering_id: parseInt(selectedSection, 10),
                attendance_date: attendanceDate,
                lecture_number: lectureNumber,
                topic_covered: topicCovered,
                records: records
            }, token);
            showToast('Attendance marked successfully!');
            setShowModal(false);
            load();
        } catch (e) {
            alert(e.response?.data?.error || e.message || 'Failed to mark attendance');
        }
    };

    const { search, setSearch, paginated, filtered, page, setPage, totalPages, pageSize } = useTableFilter(items, ['course_code', 'course_name', 'topic_covered', 'faculty_name']);

    if (loading) return <LoadingSpinner />;
    return (
        <div className="page-container fade-in">
            {Toast}
            <PageHeader breadcrumb="DASHBOARD > ATTENDANCE" title="Attendance Management" />
            <div className="form-card">
                <div className="table-toolbar">
                    <button className="btn-add" onClick={() => setShowModal(true)}><PlusIcon /> Mark Class Attendance</button>
                </div>
                <TableSearchBar search={search} onSearchChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search course, topic..." />
                <div className="data-table-wrapper">
                    <table className="data-table">
                        <thead><tr><th>Sr#</th><th>Course</th><th>Date</th><th>Lec#</th><th>Topic Covered</th></tr></thead>
                        <tbody>
                            {paginated.length === 0 ? <EmptyRow colSpan={5} icon={<ClipboardIcon size={20} />} title="No attendance sessions marked yet" /> : paginated.map((item, i) => (
                                <tr key={i}>
                                    <td>{(page-1)*pageSize+i+1}</td>
                                    <td>{item.course_code || item.faculty_name || 'Course'}</td>
                                    <td>{formatDate(item.attendance_date || item.date)}</td>
                                    <td>{item.lecture_number || '1'}</td>
                                    <td>{item.topic_covered || '—'}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                {filtered.length > 0 && <TablePagination page={page} totalPages={totalPages} total={filtered.length} pageSize={pageSize} onPageChange={setPage} />}
            </div>

            <ModalPortal isOpen={showModal} render={() => (
                <div className="modal-overlay" onClick={() => setShowModal(false)}>
                    <div className="glass-modal" style={{ maxWidth: '700px', width: '90%' }} onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3>Mark Session Attendance</h3>
                            <button className="close-btn" onClick={() => setShowModal(false)}><XIcon /></button>
                        </div>
                        <div className="modal-body" style={{ maxHeight: '75vh', overflowY: 'auto' }}>
                            <div className="two-column-grid" style={{ marginBottom: '16px' }}>
                                <div className="field-group">
                                    <label className="field-label">Course</label>
                                    <select className="field-input field-select" value={selectedSection} onChange={e => setSelectedSection(e.target.value)}>
                                        <option value="">Select course</option>
                                        {sections.map(s => (
                                            <option key={s.offering_id || s.section_id || s.course_id} value={s.offering_id || s.section_id || ''}>
                                                {s.course_code} — {s.course_name || s.program_code || 'Course'}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div className="field-group">
                                    <label className="field-label">Attendance Date</label>
                                    <input type="date" className="field-input" value={attendanceDate} onChange={e => setAttendanceDate(e.target.value)} />
                                </div>
                                <div className="field-group">
                                    <label className="field-label">Lecture Number</label>
                                    <input type="number" className="field-input" value={lectureNumber} onChange={e => setLectureNumber(parseInt(e.target.value) || 1)} />
                                </div>
                                <div className="field-group">
                                    <label className="field-label">Topic Covered</label>
                                    <input type="text" className="field-input" placeholder="e.g. Introduction to React" value={topicCovered} onChange={e => setTopicCovered(e.target.value)} />
                                </div>
                            </div>

                            <h4 style={{ margin: '16px 0 8px 0', borderBottom: '1px solid #eee', paddingBottom: '6px' }}>Enrolled Students Attendance Status</h4>
                            {students.length > 0 && (
                                <div style={{ display: 'flex', gap: '10px', marginBottom: '12px', flexWrap: 'wrap' }}>
                                    <button type="button" className="btn-secondary" onClick={() => setAllStatuses('present')}>Mark All Present</button>
                                    <button type="button" className="btn-secondary" onClick={() => setAllStatuses('absent')}>Mark All Absent</button>
                                </div>
                            )}

                            {fetchingStudents ? (
                                <LoadingSpinner message="Loading enrolled students..." />
                            ) : students.length === 0 ? (
                                <p style={{ color: '#666', fontStyle: 'italic' }}>No registered students found in this section.</p>
                            ) : (
                                <div className="data-table-wrapper">
                                    <table className="data-table">
                                        <thead><tr><th>Reg #</th><th>Student Name</th><th>Status (Radio)</th></tr></thead>
                                        <tbody>
                                            {students.map(std => (
                                                <tr key={std.student_id}>
                                                    <td>{std.registration_number}</td>
                                                    <td>{std.username}</td>
                                                    <td>
                                                        <div style={{ display: 'flex', gap: '12px' }}>
                                                            <label style={{ cursor: 'pointer', color: 'green', fontWeight: 'bold' }}>
                                                                <input type="radio" name={`status_${std.student_id}`} value="present" checked={studentStatuses[std.student_id] === 'present'} onChange={() => handleStatusChange(std.student_id, 'present')} /> Present
                                                            </label>
                                                            <label style={{ cursor: 'pointer', color: 'red', fontWeight: 'bold' }}>
                                                                <input type="radio" name={`status_${std.student_id}`} value="absent" checked={studentStatuses[std.student_id] === 'absent'} onChange={() => handleStatusChange(std.student_id, 'absent')} /> Absent
                                                            </label>
                                                            <label style={{ cursor: 'pointer', color: 'orange', fontWeight: 'bold' }}>
                                                                <input type="radio" name={`status_${std.student_id}`} value="leave" checked={studentStatuses[std.student_id] === 'leave'} onChange={() => handleStatusChange(std.student_id, 'leave')} /> Leave
                                                            </label>
                                                        </div>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                        <div className="modal-footer">
                            <button className="btn-secondary" onClick={() => setShowModal(false)}>Cancel</button>
                            <button className="btn-primary" onClick={handleSubmit}>Submit Attendance</button>
                        </div>
                    </div>
                </div>
            )} />
        </div>
    );
};

export const TeacherExaminationsPage = () => {
    const { token } = useAuth();
    const { showToast, Toast } = useToast();
    const [items, setItems] = useState([]);
    const [sections, setSections] = useState([]);
    const [loading, setLoading] = useState(true);
    const [selectedExam, setSelectedExam] = useState(null);
    const [marks, setMarks] = useState([]);
    const [students, setStudents] = useState([]);
    const [marksForm, setMarksForm] = useState({});
    const [showMarksModal, setShowMarksModal] = useState(false);
    const [requestingEdit, setRequestingEdit] = useState(false);
    const [lockStatus, setLockStatus] = useState(null);
    const [studentEditMap, setStudentEditMap] = useState({});
    const [editRequestModal, setEditRequestModal] = useState(null);
    const [editRequestForm, setEditRequestForm] = useState({ reason: '', hours: '', minutes: 120 });
    const [showContinuousModal, setShowContinuousModal] = useState(false);
    const [continuousForm, setContinuousForm] = useState({ offering_id: '', assessment_category: 'quiz', exam_name: '', weight_percentage: '', total_marks: 100 });
    const [creatingContinuous, setCreatingContinuous] = useState(false);

    useEffect(() => {
        if (!token) return;
        Promise.all([
            listExaminations(token).then(d => setItems(normalizeList(d))),
            getMyOfferings(token).then(d => setSections(normalizeList(d))),
        ]).finally(() => setLoading(false));
    }, [token]);

    const openMarks = async (exam) => {
        setSelectedExam(exam);
        setShowMarksModal(true);
        setLockStatus(null);
        setStudentEditMap({});
        try {
            const offeringId = exam.offering || exam.section;
            const [marksData, secStudents, lockData] = await Promise.all([
                listMarks(exam.exam_id, token),
                offeringId ? getOfferingStudents(offeringId, token) : Promise.resolve([]),
                getMarksLockStatus({ exam_id: exam.exam_id }, token),
            ]);
            const markList = normalizeList(marksData);
            setMarks(markList);
            setStudents(Array.isArray(secStudents) ? secStudents : []);
            setLockStatus(lockData);
            const editMap = {};
            (lockData.students || []).forEach(s => { editMap[s.student_id] = s.editable; });
            setStudentEditMap(editMap);
            const form = {};
            (Array.isArray(secStudents) ? secStudents : []).forEach(s => {
                const existing = markList.find(m => m.student === s.student_id);
                form[s.student_id] = existing?.obtained_marks ?? '';
            });
            setMarksForm(form);
        } catch (e) {
            alert('Failed to load marks');
        }
    };

    const examNaturallyEditable = lockStatus?.naturally_editable ?? true;
    const examFullyLocked = lockStatus && !lockStatus.naturally_editable;

    const saveMarks = async () => {
        if (!selectedExam) return;
        const entries = Object.keys(marksForm).map(stId => ({
            student: parseInt(stId, 10),
            obtained_marks: marksForm[stId] === '' ? null : parseFloat(marksForm[stId]),
            is_absent: marksForm[stId] === '',
        }));
        try {
            await enterMarks(selectedExam.exam_id, { marks: entries }, token);
            showToast('Marks saved');
            setShowMarksModal(false);
        } catch (e) {
            alert(e.response?.data?.error || 'Failed to save marks');
        }
    };

    const openEditRequestModal = (student) => {
        const offeringId = selectedExam?.offering || selectedExam?.section;
        if (!offeringId) {
            alert('This exam is not linked to a course assignment.');
            return;
        }
        setEditRequestModal({
            student_id: student.student_id,
            student_name: student.username,
            registration_number: student.registration_number,
        });
        setEditRequestForm({ reason: '', hours: '', minutes: 120 });
    };

    const submitEditRequest = async () => {
        if (!editRequestModal || !selectedExam) return;
        if (!editRequestForm.reason.trim()) {
            alert('Please enter a reason for the edit request.');
            return;
        }
        const offeringId = selectedExam.offering || selectedExam.section;
        setRequestingEdit(true);
        try {
            await requestMarksEdit({
                offering_id: offeringId,
                student_id: editRequestModal.student_id,
                exam_id: selectedExam.exam_id,
                reason: editRequestForm.reason.trim(),
                hours: editRequestForm.hours === '' ? 0 : parseInt(editRequestForm.hours, 10) || 0,
                minutes: editRequestForm.minutes === '' ? 0 : parseInt(editRequestForm.minutes, 10) || 0,
            }, token);
            showToast('Marks edit request submitted');
            setEditRequestModal(null);
        } catch (e) {
            alert(e.response?.data?.error || 'Failed to submit request');
        } finally {
            setRequestingEdit(false);
        }
    };

    const handleSubmitFinal = async (sectionId) => {
        if (!confirm('Submit final marks? This will lock the section and compute final grades.')) return;
        try {
            await submitFinalMarks(sectionId, token);
            showToast('Final marks submitted. Section locked.');
            const [exams, secs] = await Promise.all([
                listExaminations(token).then(d => normalizeList(d)),
                getMyOfferings(token).then(d => normalizeList(d)),
            ]);
            setItems(exams);
            setSections(secs);
        } catch (e) {
            alert(e.response?.data?.error || 'Failed to submit final marks');
        }
    };

    const submitContinuousAssessment = async () => {
        const { offering_id, assessment_category, exam_name, weight_percentage, total_marks } = continuousForm;
        if (!offering_id || !exam_name.trim() || weight_percentage === '') {
            alert('Course, assessment name, and weight are required.');
            return;
        }
        setCreatingContinuous(true);
        try {
            await createContinuousAssessment({
                offering_id: parseInt(offering_id, 10),
                assessment_category,
                exam_name: exam_name.trim(),
                weight_percentage: parseFloat(weight_percentage),
                total_marks: parseFloat(total_marks) || 100,
            }, token);
            showToast('Continuous assessment created');
            setShowContinuousModal(false);
            setContinuousForm({ offering_id: '', assessment_category: 'quiz', exam_name: '', weight_percentage: '', total_marks: 100 });
            const exams = await listExaminations(token).then(d => normalizeList(d));
            setItems(exams);
        } catch (e) {
            alert(e.response?.data?.error || 'Failed to create assessment');
        } finally {
            setCreatingContinuous(false);
        }
    };

    const activeSections = sections.filter(s => s.is_active && !s.marks_locked);
    const { search, setSearch, paginated, filtered, page, setPage, totalPages, pageSize } = useTableFilter(items, ['exam_name', 'course_code']);
    if (loading) return <LoadingSpinner />;
    return (
        <div className="page-container fade-in">
            {Toast}
            <PageHeader breadcrumb="DASHBOARD > EXAMINATIONS" title="Examinations & Marks" />
            <div className="form-card">
                {sections.length > 0 && (
                    <div className="table-toolbar" style={{ flexWrap: 'wrap', gap: 8 }}>
                        {activeSections.length > 0 && (
                            <button type="button" className="btn-primary" onClick={() => {
                                setContinuousForm(f => ({ ...f, offering_id: String(activeSections[0].offering_id || activeSections[0].section_id) }));
                                setShowContinuousModal(true);
                            }}>
                                Add Continuous Assessment
                            </button>
                        )}
                        {activeSections.map(s => (
                            <button key={s.offering_id || s.section_id} className="btn-secondary" onClick={() => handleSubmitFinal(s.offering_id || s.section_id)}>
                                Submit Final — {s.course_code}
                            </button>
                        ))}
                    </div>
                )}
                <TableSearchBar search={search} onSearchChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search exam, course..." />
                <div className="data-table-wrapper">
                    <table className="data-table">
                        <thead><tr><th>Sr#</th><th>Exam</th><th>Course</th><th>Type</th><th>Total Marks</th><th>Action</th></tr></thead>
                        <tbody>
                            {paginated.length === 0 ? <EmptyRow colSpan={6} icon={<FileIcon />} title="No examinations" /> : paginated.map((item, i) => (
                                <tr key={i}>
                                    <td>{(page-1)*pageSize+i+1}</td><td>{item.exam_name}</td><td>{item.course_code || '—'}</td><td>{item.exam_type_name || '—'}</td><td>{item.total_marks}</td>
                                    <td><button className="action-btn view-btn" onClick={() => openMarks(item)}>Enter Marks</button></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                {filtered.length > 0 && <TablePagination page={page} totalPages={totalPages} total={filtered.length} pageSize={pageSize} onPageChange={setPage} />}
            </div>

            <ModalPortal isOpen={showMarksModal && !!selectedExam} render={() => (
                <div className="modal-overlay" onClick={() => setShowMarksModal(false)}>
                    <div className="glass-modal" style={{ maxWidth: '650px', width: '90%' }}>
                        <div className="modal-header">
                            <h3>Enter Marks — {selectedExam.exam_name}</h3>
                            <button className="close-btn" onClick={() => setShowMarksModal(false)}><XIcon /></button>
                        </div>
                        <div className="modal-body" style={{ maxHeight: '60vh', overflowY: 'auto' }}>
                            {lockStatus && (
                                <div className="field-hint" style={{ marginBottom: 12, padding: '8px 12px', background: examNaturallyEditable ? 'rgba(34,197,94,0.1)' : 'rgba(239,68,68,0.1)', borderRadius: 6 }}>
                                    {examNaturallyEditable
                                        ? `Editable — semester phase: ${lockStatus.semester_phase?.replace('_', ' ')}`
                                        : `Locked — ${lockStatus.lock_reason} Request admin approval per student.`}
                                </div>
                            )}
                            <table className="data-table">
                                <thead><tr><th>Reg #</th><th>Student</th><th>Obtained Marks</th><th>Request Edit</th></tr></thead>
                                <tbody>
                                    {students.map(s => {
                                        const canEdit = studentEditMap[s.student_id] ?? examNaturallyEditable;
                                        return (
                                        <tr key={s.student_id}>
                                            <td>{s.registration_number}</td>
                                            <td>{s.username}</td>
                                            <td>
                                                <input
                                                    type="number"
                                                    className="field-input"
                                                    style={{ maxWidth: '100px' }}
                                                    value={marksForm[s.student_id] ?? ''}
                                                    onChange={e => setMarksForm({ ...marksForm, [s.student_id]: e.target.value })}
                                                    placeholder="Absent if empty"
                                                    disabled={!canEdit}
                                                />
                                            </td>
                                            <td>
                                                {!canEdit && examFullyLocked && (
                                                    <button className="action-btn" disabled={requestingEdit} onClick={() => openEditRequestModal(s)}>
                                                        Request Edit
                                                    </button>
                                                )}
                                                {canEdit && !examNaturallyEditable && (
                                                    <span className="field-hint">Approved</span>
                                                )}
                                            </td>
                                        </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        <div className="modal-footer">
                            <button className="btn-secondary" onClick={() => setShowMarksModal(false)}>Cancel</button>
                            <button className="btn-primary" onClick={saveMarks} disabled={examFullyLocked && !Object.values(studentEditMap).some(Boolean)}>Save Marks</button>
                        </div>
                    </div>
                </div>
            )} />

            <ModalPortal isOpen={showContinuousModal} render={() => (
                    <div className="modal-overlay" onClick={() => setShowContinuousModal(false)}>
                        <div className="glass-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 480 }}>
                            <div className="modal-header">
                                <h3>Add Continuous Assessment</h3>
                                <button className="close-btn" onClick={() => setShowContinuousModal(false)}><XIcon /></button>
                            </div>
                            <div className="modal-body">
                                <p style={{ color: 'var(--text-secondary)', marginBottom: 12 }}>
                                    Quiz, assignment, and presentation each max 10% (30% continuous total). Mid 30% and Final 40% are fixed.
                                </p>
                                <div className="field-group">
                                    <label className="field-label">Category</label>
                                    <select className="field-input field-select" value={continuousForm.assessment_category}
                                        onChange={e => setContinuousForm({ ...continuousForm, assessment_category: e.target.value })}>
                                        <option value="quiz">Quiz (max 10% total)</option>
                                        <option value="assignment">Assignment (max 10% total)</option>
                                        <option value="presentation">Presentation / Project (max 10% total)</option>
                                    </select>
                                </div>
                                <div className="field-group">
                                    <label className="field-label">Course</label>
                                    <select className="field-input field-select" value={continuousForm.offering_id}
                                        onChange={e => setContinuousForm({ ...continuousForm, offering_id: e.target.value })}>
                                        <option value="">Select course</option>
                                        {activeSections.map(s => (
                                            <option key={s.offering_id || s.section_id} value={s.offering_id || s.section_id}>
                                                {s.course_code}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div className="field-group">
                                    <label className="field-label">Assessment Name</label>
                                    <input className="field-input" placeholder="e.g. Quiz 2, Assignment 3"
                                        value={continuousForm.exam_name}
                                        onChange={e => setContinuousForm({ ...continuousForm, exam_name: e.target.value })} />
                                </div>
                                <div className="two-column-grid">
                                    <div className="field-group">
                                        <label className="field-label">Weight (% of final)</label>
                                        <input type="number" className="field-input" min={1} max={10} step={0.5}
                                            value={continuousForm.weight_percentage}
                                            onChange={e => setContinuousForm({ ...continuousForm, weight_percentage: e.target.value })} />
                                    </div>
                                    <div className="field-group">
                                        <label className="field-label">Total Marks</label>
                                        <input type="number" className="field-input" min={1}
                                            value={continuousForm.total_marks}
                                            onChange={e => setContinuousForm({ ...continuousForm, total_marks: e.target.value })} />
                                    </div>
                                </div>
                            </div>
                            <div className="modal-footer">
                                <button className="btn-secondary" onClick={() => setShowContinuousModal(false)}>Cancel</button>
                                <button className="btn-primary" onClick={submitContinuousAssessment} disabled={creatingContinuous}>
                                    {creatingContinuous ? 'Creating...' : 'Create'}
                                </button>
                            </div>
                        </div>
                    </div>
            )} />

            <ModalPortal isOpen={!!editRequestModal} render={() => (
                <div className="modal-overlay" onClick={() => setEditRequestModal(null)}>
                    <div className="glass-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 480 }}>
                        <div className="modal-header">
                            <h3>Request Marks Edit</h3>
                            <button className="close-btn" onClick={() => setEditRequestModal(null)}><XIcon /></button>
                        </div>
                        <div className="modal-body">
                            <p><strong>Student:</strong> {editRequestModal.registration_number} — {editRequestModal.student_name}</p>
                            <p><strong>Exam:</strong> {selectedExam?.exam_name}</p>
                            {lockStatus?.lock_reason && (
                                <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', marginBottom: 12 }}>{lockStatus.lock_reason}</p>
                            )}
                            <div className="field-group">
                                <label className="field-label">Reason <span className="required">*</span></label>
                                <textarea className="field-input field-textarea" rows={3}
                                    value={editRequestForm.reason}
                                    onChange={e => setEditRequestForm({ ...editRequestForm, reason: e.target.value })}
                                    placeholder="Explain why marks need to be corrected..." />
                            </div>
                            <div className="two-column-grid">
                                <div className="field-group">
                                    <label className="field-label">Hours (optional)</label>
                                    <input type="number" className="field-input" min={0} max={168}
                                        value={editRequestForm.hours}
                                        onChange={e => setEditRequestForm({ ...editRequestForm, hours: e.target.value })} />
                                </div>
                                <div className="field-group">
                                    <label className="field-label">Minutes (optional)</label>
                                    <input type="number" className="field-input" min={0} max={59}
                                        value={editRequestForm.minutes}
                                        onChange={e => setEditRequestForm({ ...editRequestForm, minutes: e.target.value })} />
                                </div>
                            </div>
                            <p className="field-hint">Use hours, minutes, or both. Default is 2 hours if both are empty.</p>
                        </div>
                        <div className="modal-footer">
                            <button className="btn-secondary" onClick={() => setEditRequestModal(null)}>Cancel</button>
                            <button className="btn-primary" onClick={submitEditRequest} disabled={requestingEdit}>
                                {requestingEdit ? 'Submitting...' : 'Submit Request'}
                            </button>
                        </div>
                    </div>
                </div>
            )} />
        </div>
    );
};

export const TeacherNotificationsPage = () => {
    const { token } = useAuth();
    const [items, setItems] = useState([]);
    const [loading, setLoading] = useState(true);
    const [selected, setSelected] = useState(null);
    const load = () => listNotifications(token).then(d => setItems(normalizeList(d)));
    useEffect(() => { if (token) load().finally(() => setLoading(false)); }, [token]);
    const { search, setSearch, paginated, filtered, page, setPage, totalPages, pageSize } = useTableFilter(items, ['title', 'message']);
    const openNotification = async (item) => {
        setSelected(item);
        if (!item.is_read) {
            await markNotificationRead(item.notification_id, token).catch(() => {});
            load();
        }
    };
    const handleMarkAllRead = async () => {
        await markAllNotificationsRead(token).catch(() => {});
        load();
    };
    if (loading) return <LoadingSpinner />;
    return (
        <div className="page-container fade-in">
            <PageHeader breadcrumb="DASHBOARD > NOTIFICATIONS" title="Notifications" />
            <div style={{ marginBottom: 12 }}>
                <button type="button" className="btn-secondary small" onClick={handleMarkAllRead}>Mark all as read</button>
            </div>
            <div className="form-card">
                <TableSearchBar search={search} onSearchChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search notifications..." />
                <div className="data-table-wrapper">
                    <table className="data-table">
                        <thead><tr><th>Sr#</th><th>Title</th><th>Preview</th><th>Date</th><th>Read</th></tr></thead>
                        <tbody>
                            {paginated.length === 0 ? <EmptyRow colSpan={5} icon={<BellIcon size={20} />} title="No notifications" /> : paginated.map((item, i) => (
                                <tr key={i} style={{ cursor: 'pointer' }} onClick={() => openNotification(item)}>
                                    <td>{(page-1)*pageSize+i+1}</td><td>{item.title || item.subject || '—'}</td>
                                    <td>{(item.message || '').substring(0, 50)}...</td>
                                    <td>{formatDate(item.created_at)}</td><td>{item.is_read ? 'Yes' : 'No'}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                {filtered.length > 0 && <TablePagination page={page} totalPages={totalPages} total={filtered.length} pageSize={pageSize} onPageChange={setPage} />}
            </div>
            <ModalPortal isOpen={!!selected} render={() => (
                <div className="modal-overlay" onClick={() => setSelected(null)}>
                    <div className="glass-modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header"><h3>{selected?.title || 'Notification'}</h3><button type="button" className="close-btn" onClick={() => setSelected(null)}><XIcon /></button></div>
                        <div className="modal-body"><p style={{ color: 'var(--text-secondary)' }}>{formatDate(selected?.created_at)}</p><p style={{ whiteSpace: 'pre-wrap' }}>{selected?.message}</p></div>
                    </div>
                </div>
            )} />
        </div>
    );
};

export const TeacherLeavesPage = () => {
    const { token } = useAuth();
    const { showToast, Toast } = useToast();
    const [items, setItems] = useState([]);
    const [loading, setLoading] = useState(true);
    const [remarks, setRemarks] = useState({});

    const load = () => teacherLeaves(token).then(d => setItems(normalizeList(d)));
    useEffect(() => { if (token) load().finally(() => setLoading(false)); }, [token]);

    const handleReview = async (leaveId, action) => {
        const note = remarks[leaveId] || '';
        if (action === 'rejected' && !note.trim()) {
            alert('Remarks required when rejecting leave.');
            return;
        }
        try {
            await reviewLeave(leaveId, { action, teacher_remarks: note }, token);
            showToast(`Leave ${action}`);
            load();
        } catch (e) {
            alert(e.response?.data?.error || 'Failed to review leave');
        }
    };

    if (loading) return <LoadingSpinner />;
    return (
        <div className="page-container fade-in">
            {Toast}
            <PageHeader breadcrumb="DASHBOARD > LEAVES" title="Student Leave Applications" />
            <div className="form-card">
                <div className="data-table-wrapper">
                    <table className="data-table">
                        <thead><tr><th>Sr#</th><th>Student</th><th>Course</th><th>Dates</th><th>Reason</th><th>Action</th></tr></thead>
                        <tbody>
                            {items.length === 0 ? <EmptyRow colSpan={6} title="No pending leave requests" /> : items.map((item, i) => (
                                <tr key={item.leave_id}>
                                    <td>{i + 1}</td>
                                    <td>{item.student_name} ({item.student_reg})</td>
                                    <td>{item.course_code} — {item.faculty_name || '—'}</td>
                                    <td>{formatDate(item.start_date)} – {formatDate(item.end_date)}</td>
                                    <td>{item.reason}</td>
                                    <td>
                                        <input className="field-input" style={{ maxWidth: '120px', marginBottom: '4px' }} placeholder="Remarks" value={remarks[item.leave_id] || ''} onChange={e => setRemarks({ ...remarks, [item.leave_id]: e.target.value })} />
                                        <div style={{ display: 'flex', gap: '4px' }}>
                                            <button className="btn-verify" onClick={() => handleReview(item.leave_id, 'approved')}>Approve</button>
                                            <button className="action-btn danger" onClick={() => handleReview(item.leave_id, 'rejected')}>Reject</button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
};

export const TeacherAnnouncementsPage = () => {
    const { token } = useAuth();
    const { showToast, Toast } = useToast();
    const [items, setItems] = useState([]);
    const [targets, setTargets] = useState([]);
    const [loading, setLoading] = useState(true);
    const [showModal, setShowModal] = useState(false);
    const [form, setForm] = useState({ title: '', content: '', announcement_type: 'academic', target_audience_option: 'students' });

    const load = () => listAnnouncements(token).then(d => setItems(normalizeList(d)));
    useEffect(() => {
        if (!token) return;
        Promise.all([load(), getAnnouncementTargetOptions(token).then(setTargets).catch(() => [])]).finally(() => setLoading(false));
    }, [token]);

    const handleCreate = async () => {
        if (!form.title.trim() || !form.content.trim()) {
            alert('Title and content are required.');
            return;
        }
        try {
            await createAnnouncement(form, token);
            showToast('Announcement published');
            setShowModal(false);
            setForm({ title: '', content: '', announcement_type: 'academic', target_audience_option: 'students' });
            load();
        } catch (e) {
            alert(e.response?.data?.error || 'Failed to create announcement');
        }
    };

    if (loading) return <LoadingSpinner />;
    return (
        <div className="page-container fade-in">
            {Toast}
            <PageHeader breadcrumb="DASHBOARD > ANNOUNCEMENTS" title="Announcements" />
            <div className="form-card">
                <div className="table-toolbar">
                    <button className="btn-add" onClick={() => setShowModal(true)}><PlusIcon /> New Announcement</button>
                </div>
                <div className="data-table-wrapper">
                    <table className="data-table">
                        <thead><tr><th>Sr#</th><th>Title</th><th>Type</th><th>Date</th></tr></thead>
                        <tbody>
                            {items.length === 0 ? <EmptyRow colSpan={4} title="No announcements" /> : items.map((item, i) => (
                                <tr key={item.announcement_id || i}><td>{i + 1}</td><td>{item.title}</td><td>{item.announcement_type}</td><td>{formatDate(item.published_date || item.created_at)}</td></tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
            <ModalPortal isOpen={showModal} render={() => (
                <div className="modal-overlay" onClick={() => setShowModal(false)}>
                    <div className="glass-modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header"><h3>Create Announcement</h3><button className="close-btn" onClick={() => setShowModal(false)}><XIcon /></button></div>
                        <div className="modal-body">
                            <div className="field-group"><label className="field-label">Title</label><input className="field-input" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></div>
                            <div className="field-group"><label className="field-label">Type</label>
                                <select className="field-input field-select" value={form.announcement_type} onChange={e => setForm({ ...form, announcement_type: e.target.value })}>
                                    <option value="academic">Academic</option>
                                    <option value="general">General</option>
                                </select>
                            </div>
                            <div className="field-group"><label className="field-label">Target Audience</label>
                                <select className="field-input field-select" value={form.target_audience_option} onChange={e => setForm({ ...form, target_audience_option: e.target.value })}>
                                    {(targets.length ? targets : [{ value: 'students', label: 'All Students' }]).map(t => (
                                        <option key={t.value} value={t.value}>{t.label}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="field-group"><label className="field-label">Content</label><textarea className="field-input field-textarea" rows={4} value={form.content} onChange={e => setForm({ ...form, content: e.target.value })} /></div>
                        </div>
                        <div className="modal-footer">
                            <button className="btn-secondary" onClick={() => setShowModal(false)}>Cancel</button>
                            <button className="btn-primary" onClick={handleCreate}>Publish</button>
                        </div>
                    </div>
                </div>
            )} />
        </div>
    );
};
