import { apiGet, apiPost, apiPut, apiDelete } from './api';

const BASE = '/academics/offerings';

export const listSections = (token, all = false, extraParams = '') => {
  const parts = [];
  if (all) parts.push('all=1');
  if (extraParams) {
    const cleaned = extraParams.replace(/^\?/, '');
    if (cleaned) parts.push(cleaned);
  }
  const qs = parts.length ? `?${parts.join('&')}` : '';
  return apiGet(`${BASE}/${qs}`, token);
};
export const createSection = (data, token) => apiPost(`${BASE}/create/`, data, token);
export const updateSection = (id, data, token) => apiPut(`${BASE}/${id}/`, data, token);
export const getSection = (id, token) => apiGet(`${BASE}/${id}/`, token);
export const getMySections = (token, params = '') => apiGet(`${BASE}/me/${params ? `?${params}` : ''}`, token);
export const submitFinalMarks = (sectionId, token) => apiPost(`${BASE}/${sectionId}/submit-marks/`, {}, token);
export const getSectionStudents = (sectionId, token) => apiGet(`${BASE}/${sectionId}/students/`, token);
export const addSchedule = (id, data, token) => apiPost(`${BASE}/${id}/schedules/`, data, token);

export const listOfferings = listSections;
export const createOffering = createSection;
export const updateOffering = updateSection;
export const getOffering = getSection;
export const getMyOfferings = getMySections;
export const getOfferingStudents = getSectionStudents;
