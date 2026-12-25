// Shared: the customer sees the UI test provider among the job's applicants —
// the application the provider just sent from the app reached the server.
const API = 'http://127.0.0.1:8200/v1';
const PHONE = '+12025550121';

function data(response) {
  if (!response.ok) throw new Error(`${response.status}: ${response.body}`);
  return json(response.body).data;
}
const send = (payload) => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });

data(http.post(`${API}/auth/send-otp`, send({ phone: PHONE, role: 'customer', purpose: 'login' })));
const token = data(http.post(`${API}/auth/verify-otp`,
  send({ phone: PHONE, otp: '123456', role: 'customer', purpose: 'login' }))).tokens.access_token;
const job = data(http.get(`${API}/jobs/${output.jobId}`, { headers: { Authorization: `Bearer ${token}` } }));
// A customer doesn't see an applicant's name before hiring them
// (app/domain/provider_privacy.py), so count instead: the job was just
// posted and the UI test provider is the stack's only provider.
const applicants = job.applicants || [];
if (applicants.length !== 1) {
  throw new Error(`Expected the UI test provider as the job's one applicant, got ${applicants.length}`);
}
