import React, { useState, useEffect } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { getAcademicPolicy, updateAcademicPolicy } from '../../../services/academicsService';
import { PageHeader, LoadingSpinner, useToast } from '../../shared/helpers';
import { ShieldIcon } from '../../Icons';

const AcademicPolicyPage = () => {
    const { token } = useAuth();
    const { showToast, Toast } = useToast();
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [form, setForm] = useState({
        min_sgpa_pass: '2.0',
        min_sgpa_probation: '2.0',
        min_cgpa_graduation: '2.0',
        max_consecutive_probation: '2',
        max_course_attempts: '3',
    });

    useEffect(() => {
        if (!token) return;
        setLoading(true);
        getAcademicPolicy(token)
            .then((data) => {
                setForm({
                    min_sgpa_pass: String(data.min_sgpa_pass ?? '2.0'),
                    min_sgpa_probation: String(data.min_sgpa_probation ?? '2.0'),
                    min_cgpa_graduation: String(data.min_cgpa_graduation ?? '2.0'),
                    max_consecutive_probation: String(data.max_consecutive_probation ?? '2'),
                    max_course_attempts: String(data.max_course_attempts ?? '3'),
                });
            })
            .catch(() => showToast('Failed to load policy', 'error'))
            .finally(() => setLoading(false));
    }, [token]);

    const handleSave = async () => {
        setSaving(true);
        try {
            await updateAcademicPolicy({
                min_sgpa_pass: parseFloat(form.min_sgpa_pass),
                min_sgpa_probation: parseFloat(form.min_sgpa_probation),
                min_cgpa_graduation: parseFloat(form.min_cgpa_graduation),
                max_consecutive_probation: parseInt(form.max_consecutive_probation, 10),
                max_course_attempts: parseInt(form.max_course_attempts, 10),
            }, token);
            showToast('Academic policy saved');
        } catch (e) {
            alert(e.response?.data?.error || JSON.stringify(e.response?.data) || 'Save failed');
        } finally {
            setSaving(false);
        }
    };

    if (loading) return <LoadingSpinner message="Loading academic policy..." />;

    return (
        <div className="page-container fade-in">
            {Toast}
            <PageHeader breadcrumb="DASHBOARD > ACADEMIC POLICY" title="Academic Policy" />

            <p style={{ color: 'var(--text-secondary)', marginBottom: '16px', maxWidth: 720 }}>
                These thresholds apply when generating and publishing semester results.
                Changes affect new result calculations immediately.
            </p>

            <div className="form-card" style={{ maxWidth: 560 }}>
                <div className="section-header" style={{ marginBottom: 16 }}>
                    <div className="section-header-icon"><ShieldIcon /></div>
                    <div>
                        <h2 className="section-title">GPA &amp; standing rules</h2>
                    </div>
                </div>

                <div className="field-group">
                    <label className="field-label">Minimum SGPA (clean pass)</label>
                    <input type="number" step="0.01" min="0" max="4" className="field-input"
                        value={form.min_sgpa_pass}
                        onChange={e => setForm({ ...form, min_sgpa_pass: e.target.value })} />
                    <p className="field-hint">Used when student passes all courses.</p>
                </div>

                <div className="field-group">
                    <label className="field-label">Minimum SGPA for probation (with failed courses)</label>
                    <input type="number" step="0.01" min="0" max="4" className="field-input"
                        value={form.min_sgpa_probation}
                        onChange={e => setForm({ ...form, min_sgpa_probation: e.target.value })} />
                    <p className="field-hint">If SGPA is below this and any course failed → semester fail (held back).</p>
                </div>

                <div className="field-group">
                    <label className="field-label">Minimum CGPA for graduation</label>
                    <input type="number" step="0.01" min="0" max="4" className="field-input"
                        value={form.min_cgpa_graduation}
                        onChange={e => setForm({ ...form, min_cgpa_graduation: e.target.value })} />
                </div>

                <div className="field-group">
                    <label className="field-label">Max consecutive probation semesters</label>
                    <input type="number" min="1" max="8" className="field-input"
                        value={form.max_consecutive_probation}
                        onChange={e => setForm({ ...form, max_consecutive_probation: e.target.value })} />
                    <p className="field-hint">After this many probation semesters in a row, student is flagged for dismissal review.</p>
                </div>

                <div className="field-group">
                    <label className="field-label">Max course attempts</label>
                    <input type="number" min="1" max="10" className="field-input"
                        value={form.max_course_attempts}
                        onChange={e => setForm({ ...form, max_course_attempts: e.target.value })} />
                    <p className="field-hint">Reserved for future enforcement on course repeats.</p>
                </div>

                <div className="form-actions">
                    <button type="button" className="btn-save" onClick={handleSave} disabled={saving}>
                        {saving ? 'Saving...' : 'Save Policy'}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default AcademicPolicyPage;
