import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { listSections, createSection, updateSection } from '../../../services/sectionsService';
import { listPrograms, listProgramCourses, getCurrentSemester } from '../../../services/academicsService';
import { listFaculty } from '../../../services/facultyService';
import { normalizeList } from '../../../services/api';
import { PageHeader, useTableFilter, TablePagination, LoadingSpinner, EmptyRow, useToast, getStatusBadgeClass } from '../../shared/helpers';
import { unlockOfferingMarks, lockOfferingMarks } from '../../../services/examinationsService';
import ModalPortal from '../../shared/ModalPortal';
import { PlusIcon, ClipboardIcon, XIcon } from '../../Icons';

const CURRICULUM_SEMESTERS = [1, 2, 3, 4, 5, 6, 7, 8];

const SectionsListingPage = () => {
    const { token } = useAuth();
    const { showToast, Toast } = useToast();
    const [items, setItems] = useState([]);
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [showSectionModal, setShowSectionModal] = useState(false);
    const [editSectionId, setEditSectionId] = useState(null);
    const [sectionForm, setSectionForm] = useState({});
    const [programs, setPrograms] = useState([]);
    const [facultyList, setFacultyList] = useState([]);
    const [currentAcademicSemester, setCurrentAcademicSemester] = useState(null);

    const [filterProgram, setFilterProgram] = useState('');
    const [filterCurriculumSem, setFilterCurriculumSem] = useState('1');
    const [filterCourse, setFilterCourse] = useState('');
    const [filterCourses, setFilterCourses] = useState([]);

    const [modalCourses, setModalCourses] = useState([]);

    const load = async () => {
        setLoading(true);
        try { setItems(normalizeList(await listSections(token, true))); }
        catch (e) { console.error(e); }
        finally { setLoading(false); }
    };

    useEffect(() => {
        if (!token) return;
        load();
        Promise.all([
            listPrograms(token),
            listFaculty(token),
            getCurrentSemester(token),
        ]).then(([prog, fac, currentSem]) => {
            setPrograms(normalizeList(prog));
            setFacultyList(normalizeList(fac));
            setCurrentAcademicSemester(currentSem);
        }).catch(console.error);
    }, [token]);

    useEffect(() => {
        if (!token || !filterProgram) {
            setFilterCourses([]);
            return;
        }
        listProgramCourses(filterProgram, token, filterCurriculumSem)
            .then(d => setFilterCourses(normalizeList(d)))
            .catch(console.error);
    }, [token, filterProgram, filterCurriculumSem]);

    useEffect(() => {
        if (!token || !sectionForm.program) {
            setModalCourses([]);
            return;
        }
        listProgramCourses(sectionForm.program, token, sectionForm.curriculumSemester || '1')
            .then(d => setModalCourses(normalizeList(d)))
            .catch(console.error);
    }, [token, sectionForm.program, sectionForm.curriculumSemester]);

    const filteredItems = useMemo(() => {
        if (!filterProgram) return items;
        const courseIds = filterCourse
            ? new Set([parseInt(filterCourse, 10)])
            : new Set(filterCourses.map(c => c.course_id));
        if (courseIds.size === 0) return [];
        return items.filter(item => courseIds.has(item.course));
    }, [items, filterProgram, filterCourse, filterCourses]);

    const { search, setSearch, page, setPage, paginated, filtered, totalPages, pageSize } =
        useTableFilter(filteredItems, ['course_code', 'faculty_name', 'program_name']);

    const resolveProgramId = (item) => {
        if (!item?.program_name) return '';
        const match = programs.find(p => p.program_name === item.program_name || p.program_code === item.program_code);
        return match ? String(match.program_id) : '';
    };

    const openSectionModal = (item = null) => {
        if (item) {
            const programId = resolveProgramId(item);
            setEditSectionId(item.offering_id || item.section_id);
            setSectionForm({
                program: programId,
                curriculumSemester: String(item.curriculum_semester || '1'),
                course: item.course,
                semester: item.semester,
                faculty: item.faculty || '',
                max_capacity: item.max_capacity,
                is_active: item.is_active,
            });
        } else {
            setEditSectionId(null);
            setSectionForm({
                program: filterProgram || '',
                curriculumSemester: filterCurriculumSem || '1',
                offering_type: 'theory',
                max_capacity: 40,
                is_active: true,
                course: filterCourse || '',
                semester: currentAcademicSemester?.semester_id || '',
                faculty: '',
            });
        }
        setShowSectionModal(true);
    };

    const handleSaveSection = async () => {
        const academicSemesterId = editSectionId
            ? sectionForm.semester
            : (currentAcademicSemester?.semester_id || sectionForm.semester);

        if (!sectionForm.course || !academicSemesterId || !sectionForm.faculty) {
            alert('Program, semester, course, and teacher are required.');
            return;
        }
        setSubmitting(true);
        try {
            const payload = {
                offering_type: sectionForm.offering_type || sectionForm.section_type || 'theory',
                course: parseInt(sectionForm.course, 10),
                semester: parseInt(academicSemesterId, 10),
                faculty: parseInt(sectionForm.faculty, 10),
                max_capacity: parseInt(sectionForm.max_capacity, 10) || 40,
                is_active: sectionForm.is_active !== false,
            };
            if (editSectionId) await updateSection(editSectionId, payload, token);
            else await createSection(payload, token);
            showToast(editSectionId ? 'Assignment updated' : 'Course assigned');
            setShowSectionModal(false);
            load();
        } catch (e) {
            alert(e.response?.data?.error || JSON.stringify(e.response?.data) || 'Failed to save section');
        } finally {
            setSubmitting(false);
        }
    };

    const handleUnlockMarks = async (item) => {
        const hours = parseInt(window.prompt('Unlock marks for how many hours?', '24'), 10);
        if (!hours || hours < 1) return;
        try {
            await unlockOfferingMarks(item.offering_id || item.section_id, { hours }, token);
            showToast(`Marks unlocked for ${hours} hours`);
            load();
        } catch (e) {
            alert(e.response?.data?.error || 'Failed to unlock marks');
        }
    };

    const handleLockMarks = async (item) => {
        if (!confirm(`Re-lock marks for ${item.course_code}? Active edit permissions will be revoked.`)) return;
        try {
            await lockOfferingMarks(item.offering_id || item.section_id, token);
            showToast('Marks locked');
            load();
        } catch (e) {
            alert(e.response?.data?.error || 'Failed to lock marks');
        }
    };

    if (loading) return <LoadingSpinner message="Loading sections..." />;

    return (
        <div className="page-container fade-in">
            {Toast}
            <PageHeader breadcrumb="DASHBOARD > COURSES" title="Course Assignments" />

            <div style={{ display: 'flex', gap: '12px', marginBottom: '12px', flexWrap: 'wrap' }}>
                <select className="field-input field-select" value={filterProgram}
                    onChange={e => { setFilterProgram(e.target.value); setFilterCourse(''); setPage(1); }}>
                    <option value="">All Programs</option>
                    {programs.map(p => <option key={p.program_id} value={p.program_id}>{p.program_name}</option>)}
                </select>
                <select className="field-input field-select" value={filterCurriculumSem}
                    onChange={e => { setFilterCurriculumSem(e.target.value); setFilterCourse(''); setPage(1); }}
                    disabled={!filterProgram}>
                    {CURRICULUM_SEMESTERS.map(n => <option key={n} value={n}>Semester {n}</option>)}
                </select>
                <select className="field-input field-select" value={filterCourse}
                    onChange={e => { setFilterCourse(e.target.value); setPage(1); }}
                    disabled={!filterProgram}>
                    <option value="">All Courses</option>
                    {filterCourses.map(c => (
                        <option key={c.course_id} value={c.course_id}>{c.course_code} — {c.course_name}</option>
                    ))}
                </select>
            </div>

            <div className="form-card">
                <div className="table-toolbar">
                    <div className="table-search search-bar" style={{ maxWidth: 360 }}>
                        <input type="text" placeholder="Search sections..." className="search-input" value={search}
                            onChange={e => { setSearch(e.target.value); setPage(1); }} />
                    </div>
                    <button className="btn-add" onClick={() => openSectionModal()}><PlusIcon /> <span>Assign Course</span></button>
                </div>
                <div className="data-table-wrapper">
                    <table className="data-table">
                        <thead>
                            <tr>
                                <th>Sr#</th><th>Course</th><th>Teacher</th>
                                <th>Program</th><th>Semester</th><th>Enrolled</th><th>Marks</th><th>Status</th><th>Action</th>
                            </tr>
                        </thead>
                        <tbody>
                            {paginated.length === 0 ? (
                                <EmptyRow colSpan={9} icon={<ClipboardIcon size={20} />} title="No course assignments found" />
                            ) : paginated.map((item, i) => (
                                <tr key={item.offering_id || item.section_id || i}>
                                    <td>{(page - 1) * pageSize + i + 1}</td>
                                    <td>{item.course_code} — {item.course_name}</td>
                                    <td>{item.faculty_name || '—'}</td>
                                    <td>{item.program_name || item.program_code || '—'}</td>
                                    <td>{item.curriculum_semester ? `Sem ${item.curriculum_semester}` : item.semester_name || '—'}</td>
                                    <td>{item.enrolled_count}/{item.max_capacity}</td>
                                    <td>
                                        {item.marks_locked ? 'Locked' : 'Open'}
                                        {item.marks_unlock_until && (
                                            <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                                                until {new Date(item.marks_unlock_until).toLocaleString()}
                                            </div>
                                        )}
                                    </td>
                                    <td><span className={getStatusBadgeClass(item.is_active ? 'active' : 'inactive')}>{item.is_active ? 'ACTIVE' : 'INACTIVE'}</span></td>
                                    <td>
                                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                            <button className="action-btn view-btn" onClick={() => openSectionModal(item)}>Edit</button>
                                            {item.marks_locked ? (
                                                <button className="action-btn" onClick={() => handleUnlockMarks(item)}>Unlock</button>
                                            ) : (
                                                <button className="action-btn" onClick={() => handleLockMarks(item)}>Lock</button>
                                            )}
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                {filtered.length > 0 && <TablePagination page={page} totalPages={totalPages} total={filtered.length} pageSize={pageSize} onPageChange={setPage} />}
            </div>

            <ModalPortal isOpen={showSectionModal}>
                <div className="modal-overlay" onClick={() => setShowSectionModal(false)}>
                    <div className="glass-modal" onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3>{editSectionId ? 'Edit' : 'Create'} Course Assignment</h3>
                            <button className="close-btn" onClick={() => setShowSectionModal(false)}><XIcon /></button>
                        </div>
                        <div className="modal-body">
                            <div className="field-group">
                                <label className="field-label">Program</label>
                                <select className="field-input field-select" value={sectionForm.program || ''}
                                    onChange={e => setSectionForm({ ...sectionForm, program: e.target.value, course: '' })}>
                                    <option value="">Select program</option>
                                    {programs.map(p => <option key={p.program_id} value={p.program_id}>{p.program_name}</option>)}
                                </select>
                            </div>
                            <div className="field-group">
                                <label className="field-label">Semester</label>
                                <select className="field-input field-select" value={sectionForm.curriculumSemester || '1'}
                                    onChange={e => setSectionForm({ ...sectionForm, curriculumSemester: e.target.value, course: '' })}
                                    disabled={!sectionForm.program}>
                                    {CURRICULUM_SEMESTERS.map(n => <option key={n} value={n}>Semester {n}</option>)}
                                </select>
                            </div>
                            <div className="field-group">
                                <label className="field-label">Course</label>
                                <select className="field-input field-select" value={sectionForm.course || ''}
                                    onChange={e => setSectionForm({ ...sectionForm, course: e.target.value })}
                                    disabled={!sectionForm.program}>
                                    <option value="">Select course</option>
                                    {modalCourses.map(c => (
                                        <option key={c.course_id} value={c.course_id}>{c.course_code} — {c.course_name}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="field-group">
                                <label className="field-label">Teacher</label>
                                <select className="field-input field-select" value={sectionForm.faculty || ''}
                                    onChange={e => setSectionForm({ ...sectionForm, faculty: e.target.value })}>
                                    <option value="">Select teacher</option>
                                    {facultyList.map(f => <option key={f.faculty_id} value={f.faculty_id}>{f.username || f.employee_code}</option>)}
                                </select>
                            </div>
                            <div className="field-group">
                                <label className="field-label">Academic Term</label>
                                <input type="text" className="field-input" readOnly
                                    value={editSectionId
                                        ? (items.find(i => (i.offering_id || i.section_id) === editSectionId)?.semester_name || '—')
                                        : (currentAcademicSemester?.semester_name || 'Current semester not set')} />
                            </div>
                            <div className="field-group">
                                <label className="field-label">Max Capacity</label>
                                <input type="number" className="field-input" value={sectionForm.max_capacity || 40}
                                    onChange={e => setSectionForm({ ...sectionForm, max_capacity: e.target.value })} />
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button className="btn-secondary" onClick={() => setShowSectionModal(false)}>Cancel</button>
                            <button className="btn-primary" onClick={handleSaveSection} disabled={submitting}>{submitting ? 'Saving...' : 'Save'}</button>
                        </div>
                    </div>
                </div>
            </ModalPortal>
        </div>
    );
};

export default SectionsListingPage;
