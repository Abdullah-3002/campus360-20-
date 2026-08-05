import { apiGet, apiPost, apiDelete } from './api';

const BASE = '/enrollments';

export const listEnrollments = (token, params = '') => apiGet(`${BASE}/${params}`, token);
export const myEnrollments = (token) => apiGet(`${BASE}/me/`, token);
export const registerCourses = (data, token) => apiPost(`${BASE}/register/`, data, token);
export const dropCourse = (id, token) => apiDelete(`${BASE}/drop/${id}/`, token);
export const getMyFailedCourses = (token) => apiGet(`${BASE}/repeat-requests/failed/`, token);
export const submitRepeatRequests = (courseIds, token) =>
  apiPost(`${BASE}/repeat-requests/`, { course_ids: courseIds }, token);
export const listRepeatRequests = (token, params = '') =>
  apiGet(`${BASE}/repeat-requests/admin${params}`, token);
export const reviewRepeatRequest = (requestId, action, token, remarks = '') =>
  apiPost(`${BASE}/repeat-requests/${requestId}/review/`, { action, remarks }, token);
