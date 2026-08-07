import axios from 'axios';
import { apiGet, apiPost, apiDelete, BASE_URL, getAuthHeader } from './api';

const BASE = '/fees';

export const listFeeStructures = (token, params = '') => apiGet(`${BASE}/structures${params}`, token);
export const createFeeStructure = (data, token) => apiPost(`${BASE}/structures/create/`, data, token);
export const deleteFeeStructure = (structureId, token) => apiDelete(`${BASE}/structures/${structureId}/`, token);

export const listChallans = (token) => apiGet(`${BASE}/challans/`, token);
export const myChallans = (token) => apiGet(`${BASE}/challans/me/`, token);
export const downloadMyChallan = async (challanId, token) => {
  const response = await axios.get(`${BASE_URL}${BASE}/challans/me/${challanId}/download/`, {
    ...getAuthHeader(token),
    responseType: 'blob',
  });
  return response;
};
export const generateChallan = (data, token) => apiPost(`${BASE}/challans/generate/`, data, token);
export const generateSemesterChallans = (data, token) => apiPost(`${BASE}/challans/generate-bulk/`, data, token);

export const listPayments = (token, verified = '') => {
  const qs = verified ? `?verified=${verified}` : '';
  return apiGet(`${BASE}/payments/${qs}`, token);
};
export const recordPayment = (data, token) => apiPost(`${BASE}/payments/record/`, data, token);
export const verifyPayment = (id, data, token) => apiPost(`${BASE}/payments/${id}/verify/`, data, token);
