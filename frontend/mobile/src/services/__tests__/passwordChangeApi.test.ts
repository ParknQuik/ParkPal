const mockApi = {
  interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } },
  put: jest.fn(),
};
jest.mock('axios', () => ({ __esModule: true, default: { create: () => mockApi } }));
jest.mock('../../config/api.config', () => ({ API_BASE_URL: 'https://example.invalid/api/v1' }));
jest.mock('../sessionStorage', () => ({ sessionStorage: { clear: jest.fn(), getToken: jest.fn() } }));
const { authAPI } = require('../api');
const { sessionStorage } = require('../sessionStorage');

describe('password change API', () => {
  beforeEach(() => { jest.clearAllMocks(); });
  it('uses the authenticated PUT password contract', () => {
    authAPI.changePassword('temporary', 'replacement');
    expect(mockApi.put).toHaveBeenCalledWith('/auth/password', { oldPassword: 'temporary', newPassword: 'replacement' });
  });
  it('does not invalidate the session for an incorrect current password', async () => {
    // Capture the registered handler before clearing mock calls in beforeEach.
    const failure = { response: { status: 401 }, config: { url: '/auth/password', headers: { Authorization: 'Bearer session' } } };
    await expect(responseFailure(failure)).rejects.toBe(failure);
    expect(sessionStorage.clear).not.toHaveBeenCalled();
  });
});
const responseFailure = mockApi.interceptors.response.use.mock.calls[0][1];
