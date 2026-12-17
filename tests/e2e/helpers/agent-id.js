import 'dotenv/config';
import knex from 'knex';

// Agents must have an ID document on file before they can list
// (server/agentIdentity.js). Browser tests that list as an agent but are
// about something else give the agent one waiting for review first.
export async function giveAgentId(userId) {
  const db = knex({ client: 'pg', connection: process.env.DATABASE_URL });
  try {
    await db('agent_id_documents')
      .insert({ user_id: userId, document_type: 'national_id', files: '[]', status: 'pending' })
      .onConflict('user_id').ignore();
  } finally {
    await db.destroy();
  }
}
