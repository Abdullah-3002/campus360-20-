import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import { PageHeader, useToast, LoadingSpinner } from '../shared/helpers';
import { listDepartments, listPrograms, listSemesters } from '../../services/academicsService';
import { normalizeList } from '../../services/api';
import { getFinanceDashboard, markAdmissionPaid, markChallanPaid } from '../../services/financeService';

const FinanceDashboard = () => {
    const { token, logout } = useAuth();
    const { showToast, Toast } = useToast();
    const [tab, setTab] = useState('admissions');
    const [loading, setLoading] = useState(true);
    const [data, setData] = useState({ new_admissions: [], enrolled_students: [], summary: {} });
    const [departments, setDepartments] = useState([]);
    const [programs, setPrograms] = useState([]);
    const [semesters, setSemesters] = useState([]);
    const [filters, setFilters] = useState({ department: '', program: '', semester: '', curriculum_semester: '' });

    const load = useCallback(async () => {
        if (!token) return;
        setLoading(true);
        try {
            const qs = new URLSearchParams();
            if (filters.department) qs.set('department', filters.department);
            if (filters.program) qs.set('program', filters.program);
            if (filters.semester) qs.set('semester', filters.semester);
            if (filters.curriculum_semester) qs.set('curriculum_semester', filters.curriculum_semester);
            const q = qs.toString() ? `?${qs.toString()}` : '';
            const res = await getFinanceDashboard(token, q);
            setData(res);
        } catch (e) {
            console.error(e);
        } finally {
            setLoading(false);
        }
    }, [token, filters]);

    useEffect(() => { load(); }, [load]);

    useEffect(() => {
        if (!token) return;
        listDepartments(token).then(d => setDepartments(normalizeList(d))).catch(console.error);
        listSemesters(token).then(d => setSemesters(normalizeList(d))).catch(console.error);
    }, [token]);

    useEffect(() => {
        if (!token || !filters.department) { setPrograms([]); return; }
        listPrograms(token, filters.department).then(d => setPrograms(normalizeList(d))).catch(console.error);
    }, [token, filters.department]);

    const handleAdmissionPaid = async (appId, paid) => {
        try {
            const res = await markAdmissionPaid(appId, paid, token);
            showToast(res.message);
            load();
        } catch (err) {
            alert(err.response?.data?.error || 'Failed');
        }
    };

    const handleChallanPaid = async (challanId, paid) => {
        try {
            const res = await markChallanPaid(challanId, paid, token);
            showToast(res.message);
            load();
        } catch (err) {
            alert(err.response?.data?.error || 'Failed');
        }
    };

    const summary = data.summary || {};

    return (
        <div className="dashboard-layout fade-in">
            {Toast}
            <aside className="dashboard-sidebar">
                <div className="sidebar-brand"><h2>Campus360</h2><span>Finance</span></div>
                <nav className="sidebar-nav">
                    <button type="button" className={`nav-item ${tab === 'admissions' ? 'active' : ''}`} onClick={() => setTab('admissions')}>New Admissions</button>
                    <button type="button" className={`nav-item ${tab === 'enrolled' ? 'active' : ''}`} onClick={() => setTab('enrolled')}>Enrolled Students</button>
                </nav>
                <button type="button" className="nav-item logout-btn" onClick={logout}>Logout</button>
            </aside>
            <main className="dashboard-main">
                <PageHeader breadcrumb="FINANCE" title="Finance Officer Dashboard" />
                <div className="stats-grid" style={{ marginBottom: '20px' }}>
                    <div className="stat-card"><span>Pending Admissions</span><strong>{summary.pending_admissions ?? 0}</strong></div>
                    <div className="stat-card"><span>Enrolled Students</span><strong>{summary.enrolled_total ?? 0}</strong></div>
                    <div className="stat-card"><span>Fees Paid</span><strong>{summary.fees_paid ?? 0}</strong></div>
                    <div className="stat-card"><span>Fees Unpaid</span><strong>{summary.fees_unpaid ?? 0}</strong></div>
                </div>

                {tab === 'enrolled' && (
                    <div className="filter-bar" style={{ marginBottom: '16px', display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                        <select className="field-input field-select" value={filters.department}
                            onChange={e => setFilters(f => ({ ...f, department: e.target.value, program: '' }))}>
                            <option value="">All departments</option>
                            {departments.map(d => <option key={d.department_id} value={d.department_id}>{d.department_name}</option>)}
                        </select>
                        <select className="field-input field-select" value={filters.program} disabled={!filters.department}
                            onChange={e => setFilters(f => ({ ...f, program: e.target.value }))}>
                            <option value="">All programs</option>
                            {programs.map(p => <option key={p.program_id} value={p.program_id}>{p.program_name}</option>)}
                        </select>
                        <select className="field-input field-select" value={filters.semester}
                            onChange={e => setFilters(f => ({ ...f, semester: e.target.value }))}>
                            <option value="">All semesters</option>
                            {semesters.map(s => <option key={s.semester_id} value={s.semester_id}>{s.semester_name}</option>)}
                        </select>
                        <input type="number" className="field-input" placeholder="Curriculum sem" min="1" max="8"
                            value={filters.curriculum_semester}
                            onChange={e => setFilters(f => ({ ...f, curriculum_semester: e.target.value }))} />
                    </div>
                )}

                {loading ? <LoadingSpinner message="Loading..." /> : (
                    <div className="table-card">
                        {tab === 'admissions' ? (
                            <table className="data-table">
                                <thead>
                                    <tr><th>Application</th><th>Applicant</th><th>Program</th><th>Challan</th><th>Amount</th><th>Action</th></tr>
                                </thead>
                                <tbody>
                                    {(data.new_admissions || []).length === 0 ? (
                                        <tr><td colSpan={6} style={{ textAlign: 'center' }}>No pending admission fees.</td></tr>
                                    ) : data.new_admissions.map(row => (
                                        <tr key={row.application_id}>
                                            <td>{row.application_number}</td>
                                            <td>{row.applicant_name}</td>
                                            <td>{row.program_name}</td>
                                            <td>{row.challan_number}</td>
                                            <td>{row.challan_amount}</td>
                                            <td>
                                                <button type="button" className="btn-save small" onClick={() => handleAdmissionPaid(row.application_id, true)}>Mark Paid</button>
                                                <button type="button" className="btn-secondary small" style={{ marginLeft: '8px' }} onClick={() => handleAdmissionPaid(row.application_id, false)}>Not Paid</button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        ) : (
                            <table className="data-table">
                                <thead>
                                    <tr><th>Reg #</th><th>Student</th><th>Program</th><th>Sem</th><th>Challan</th><th>Status</th><th>Action</th></tr>
                                </thead>
                                <tbody>
                                    {(data.enrolled_students || []).map(row => (
                                        <tr key={row.student_id}>
                                            <td>{row.registration_number}</td>
                                            <td>{row.student_name}</td>
                                            <td>{row.program_name}</td>
                                            <td>{row.current_semester}</td>
                                            <td>{row.challan_number || '—'}</td>
                                            <td>{row.fee_status}</td>
                                            <td>
                                                {row.challan_id && (
                                                    <>
                                                        <button type="button" className="btn-save small" disabled={row.fee_status === 'paid'}
                                                            onClick={() => handleChallanPaid(row.challan_id, true)}>Paid</button>
                                                        <button type="button" className="btn-secondary small" style={{ marginLeft: '8px' }}
                                                            onClick={() => handleChallanPaid(row.challan_id, false)}>Not Paid</button>
                                                    </>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )}
                    </div>
                )}
            </main>
        </div>
    );
};

export default FinanceDashboard;
