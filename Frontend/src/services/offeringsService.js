import { apiGet, apiPost, apiPut, apiDelete } from './api';

const BASE = '/academics/offerings';

export const listOfferings = (token, all = false) => apiGet(`${BASE}/${all ? '?all=1' : ''}`, token);
export const createOffering = (data, token) => apiPost(`${BASE}/create/`, data, token);
export const updateOffering = (id, data, token) => apiPut(`${BASE}/${id}/`, data, token);
export const getOffering = (id, token) => apiGet(`${BASE}/${id}/`, token);
export const getMyOfferings = (token, params = '') => apiGet(`${BASE}/me/${params ? '?' + params : ''}`, token);
export const submitFinalMarks = (offeringId, token) => apiPost(`${BASE}/${offeringId}/submit-marks/`, {}, token);
export const getOfferingStudents = (offeringId, token) => apiGet(`${BASE}/${offeringId}/students/`, token);
export const addOfferingSchedule = (id, data, token) => apiPost(`${BASE}/${id}/schedules/`, data, token);

// Backward-compatible aliases (deprecated)
export const listSections = listOfferings;
export const createSection = createOffering;
export const updateSection = updateOffering;
export const getSection = getOffering;
export const getMySections = getMyOfferings;
export const getSectionStudents = getOfferingStudents;
export const addSchedule = addOfferingSchedule;
