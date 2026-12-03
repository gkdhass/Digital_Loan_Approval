import axios from 'axios';

const DEPLOYED_API_URL = 'https://digital-loan-approval.vercel.app/api';

// Prefer the build-time env var; fall back to the deployed backend so a
// missing VITE_API_URL doesn't silently point production at localhost.
const API_URL = (import.meta.env.VITE_API_URL || DEPLOYED_API_URL).replace(/\/+$/, '');

// Create axios instance
const api = axios.create({
  baseURL: API_URL,
  timeout: 15000, // 15s - fail faster than the browser/network timeout
  withCredentials: true, // Enable credentials for CORS
  headers: {
    'Content-Type': 'application/json'
  }
});

/**
 * Convert low-level axios/network errors into messages that are safe to show
 * directly in the UI (instead of "Request failed with status code 503").
 */
const getFriendlyErrorMessage = (error) => {
  const status = error.response?.status;

  if (!error.response) {
    if (error.code === 'ECONNABORTED' || /timeout/i.test(error.message || '')) {
      return 'The server took too long to respond. Please check your connection and try again.';
    }
    return 'Unable to reach the server. Please check your internet connection and try again.';
  }

  if (status === 503) {
    return 'The service is temporarily unavailable. Please try again in a few seconds.';
  }

  if (status >= 500) {
    return 'Something went wrong on our end. Please try again shortly.';
  }

  return error.response?.data?.message || error.message || 'Request failed. Please try again.';
};

// Request interceptor - attach auth token
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Response interceptor - handle errors
api.interceptors.response.use(
  (response) => {
    // For blob responses (PDF, CSV, etc.), return the full response to preserve the blob
    if (response.config.responseType === 'blob') {
      return response;
    }
    // For JSON responses, return the data
    return response.data;
  },
  (error) => {
    // Handle token expiry
    if (error.response?.status === 401) {
      const errorCode = error.response?.data?.errorCode;
      
      if (errorCode === 'TOKEN_EXPIRED' || errorCode === 'TOKEN_INVALID') {
        // Clear local storage
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        
        // Show user-friendly message
        const message = error.response?.data?.message || 'Session expired, please log in again';
        
        // Store the message for display on login page
        sessionStorage.setItem('authMessage', message);
        
        // Redirect to login page
        window.location.href = '/login';
        
        // Return a custom error to prevent further processing
        return Promise.reject(new Error(message));
      }
    }
    
    // For other errors, attach a friendly message. For network failures and
    // 5xx responses we also replace the raw axios message so existing UI code
    // (`err.response?.data?.message || err.message`) shows something useful.
    const friendlyMessage = getFriendlyErrorMessage(error);
    error.friendlyMessage = friendlyMessage;

    const isNetworkOrServerError =
      !error.response || error.response.status >= 500 || error.code === 'ECONNABORTED';

    if (isNetworkOrServerError) {
      error.originalMessage = error.message;
      error.message = friendlyMessage;

      if (error.response?.data && typeof error.response.data === 'object') {
        error.response.data.originalMessage = error.response.data.message;
        error.response.data.message = friendlyMessage;
      }
    }

    return Promise.reject(error);
  }
);

// Exported for debugging / startup diagnostics.
export { API_URL };

// Auth API
export const authAPI = {
  register: (data) => api.post('/auth/register', data),
  login: (data) => api.post('/auth/login', data),
  getMe: () => api.get('/auth/me'),
  updateProfile: (data) => api.put('/auth/profile', data),
  changePassword: (data) => api.put('/auth/change-password', data),
  uploadProfilePicture: (formData) => api.post('/auth/profile-picture', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  })
};

// Loan Types API
export const loanTypesAPI = {
  getAll: () => api.get('/loan-types'),
  getById: (id) => api.get(`/loan-types/${id}`),
  checkEligibility: (data) => api.post('/loan-types/check-eligibility', data),
  calculateEMI: (data) => api.post('/loan-types/calculate-emi', data)
};

// Applications API
export const applicationsAPI = {
  create: (data) => api.post('/applications', data),
  getUserApplications: () => api.get('/applications'),
  getById: (id) => api.get(`/applications/${id}`),
  getAllApplications: (params) => api.get('/applications/admin/all', { params }),
  updateStatus: (id, data) => api.put(`/applications/${id}/status`, data),
  delete: (id) => api.delete(`/applications/${id}`)
};

// Documents API
export const documentsAPI = {
  upload: (formData) => api.post('/documents/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  }),
  getByApplication: (applicationId) => api.get(`/documents/application/${applicationId}`),
  verify: (id, data) => api.put(`/documents/${id}/verify`, data),
  delete: (id) => api.delete(`/documents/${id}`)
};

// Notifications API
export const notificationsAPI = {
  getAll: (params) => api.get('/notifications', { params }),
  markAsRead: (id) => api.put(`/notifications/${id}/read`),
  markAllAsRead: () => api.put('/notifications/read-all'),
  delete: (id) => api.delete(`/notifications/${id}`)
};

// Dashboard API
export const dashboardAPI = {
  getUserDashboard: () => api.get('/dashboard/user'),
  getAdminDashboard: () => api.get('/dashboard/admin'),
  getAnalytics: (params) => api.get('/dashboard/analytics', { params })
};

// Helper to format currency
export const formatCurrency = (amount) => {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0
  }).format(amount);
};

// Helper to format date
export const formatDate = (date) => {
  // Handle null, undefined, empty string, or invalid dates
  if (!date) {
    return 'N/A';
  }
  
  try {
    const dateObj = new Date(date);
    
    // Check if the date is valid
    if (isNaN(dateObj.getTime())) {
      console.warn('[formatDate] Invalid date value:', date);
      return 'N/A';
    }
    
    return new Intl.DateTimeFormat('en-IN', {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    }).format(dateObj);
  } catch (error) {
    console.error('[formatDate] Error formatting date:', { date, error });
    return 'N/A';
  }
};

// Calculate EMI
export const calculateEMI = (principal, annualRate, months) => {
  const monthlyRate = annualRate / 12 / 100;
  const emi = (principal * monthlyRate * Math.pow(1 + monthlyRate, months)) / 
               (Math.pow(1 + monthlyRate, months) - 1);
  return Math.round(emi);
};

export default api;
