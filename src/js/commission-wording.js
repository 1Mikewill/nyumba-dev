// How the Agent CRM's Commission panel words a deal, for Agora Prasis Group
// agents (paid commission through OMARI) and independent agents (tracking
// their own). Pure, so tests can import it; agent-crm.js touches window at
// load and can't be.

// What a commission record's status means to the agent reading it.
export function commissionStatusLabel(status, companyAgent) {
  if (status === 'pending') return companyAgent ? 'Expected · awaiting OMARI approval' : 'Awaiting admin verification';
  if (status === 'tracked') return 'Your record · collect from your client';
  if (status === 'verified') return companyAgent ? 'Approved · added to your balance' : 'Verified';
  return status;
}

// The note above the Commission panel, and whether Withdraw shows.
export function commissionModeNote(companyAgent) {
  return companyAgent
    ? 'As an Agora Prasis Group agent, OMARI pays your commission. Each deal you record shows here as expected income until OMARI approves it. Approved commission moves to your available balance, ready to withdraw.'
    : 'Deals you record here are your own records of commission your clients owe you. OMARI pays commission only to Agora Prasis Group agents.';
}
