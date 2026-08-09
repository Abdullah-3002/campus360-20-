import { apiGet, apiPost } from './api';

const BASE = '/academics/offerings';

export const getMyOfferings = (token, params = '') =>
    apiGet(`${BASE}/me/${params ? `?${params}` : ''}`, token);

export const submitFinalMarks = (offeringId, token) =>
    apiPost(`${BASE}/${offeringId}/submit-marks/`, {}, token);

export const getOfferingStudents = (offeringId, token) =>
    apiGet(`${BASE}/${offeringId}/students/`, token);

/** @deprecated use getMyOfferings */
export const getMySections = getMyOfferings;
/** @deprecated use getOfferingStudents */
export const getSectionStudents = getOfferingStudents;
