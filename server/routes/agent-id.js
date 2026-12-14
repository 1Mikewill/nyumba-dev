// An agent's own identity document: upload, status, and viewing their own
// files. See server/agentIdentity.js for the listing rule and
// server/identityDocs.js for how files are stored privately.

import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { reportError } from '../errors.js';
import {
  identityUpload, checkIdentityFiles, saveIdentityFiles, removeIdentityFiles,
  parseIdentityFiles, publicFileList, sendIdentityFile,
} from '../identityDocs.js';
import { AGENT_ID_DOCUMENT_TYPES } from '../agentIdentity.js';

const router = Router();
router.use(requireAuth, requireRole('agent'));

async function earbStatus(userId) {
  const agent = await db('agents').where({ user_id: userId }).first('id');
  if (!agent) return null;
  const licence = await db('agent_licences').where({ agent_id: agent.id }).first('status');
  return licence ? licence.status : null;
}

// GET /api/agent-id — this agent's ID status, plus where their EARB licence
// stands (it decides whether their listings can be featured).
router.get('/', async (req, res) => {
  try {
    const doc = await db('agent_id_documents').where({ user_id: req.user.id }).first();
    res.json({
      document: doc ? {
        document_type: doc.document_type, status: doc.status, rejection_reason: doc.rejection_reason,
        files: publicFileList(doc.files), submitted_at: doc.updated_at, reviewed_at: doc.reviewed_at,
      } : null,
      earb_status: await earbStatus(req.user.id),
    });
  } catch (err) {
    reportError(err, { route: 'GET /api/agent-id', userId: req.user.id });
    res.status(500).json({ error: 'Could not load your ID status. Please try again.' });
  }
});

// POST /api/agent-id — multipart: document_type, files[] (1 to 3 photos or a PDF).
router.post('/', identityUpload('files'), async (req, res) => {
  try {
    const documentType = req.body.document_type;
    if (!AGENT_ID_DOCUMENT_TYPES.includes(documentType)) {
      return res.status(400).json({ error: 'Choose whether this is your national ID card or your passport.' });
    }
    const fileError = checkIdentityFiles(req.files);
    if (fileError) return res.status(400).json({ error: fileError });

    const existing = await db('agent_id_documents').where({ user_id: req.user.id }).first();
    if (existing && existing.status === 'verified') {
      return res.status(409).json({ error: 'Your ID is already verified. Contact OMARI if it needs replacing.' });
    }
    const files = saveIdentityFiles('agents', req.user.id, req.files);
    const row = {
      document_type: documentType, files: JSON.stringify(files), status: 'pending',
      rejection_reason: null, reviewed_by: null, reviewed_at: null, updated_at: new Date(),
    };
    if (existing) {
      await db('agent_id_documents').where({ id: existing.id }).update(row);
      removeIdentityFiles(existing.files);
    } else {
      await db('agent_id_documents').insert({ user_id: req.user.id, ...row });
    }
    res.status(201).json({
      message: 'ID uploaded. You can list now while OMARI reviews it.',
      earb_status: await earbStatus(req.user.id),
    });
  } catch (err) {
    reportError(err, { route: 'POST /api/agent-id', userId: req.user.id });
    res.status(500).json({ error: 'Your ID could not be saved. Please try again.' });
  }
});

// GET /api/agent-id/files/:index — the agent's own file, never anyone else's.
router.get('/files/:index', async (req, res) => {
  try {
    const doc = await db('agent_id_documents').where({ user_id: req.user.id }).first('files');
    const file = doc ? parseIdentityFiles(doc.files)[Number(req.params.index)] : null;
    return sendIdentityFile(res, file);
  } catch (err) {
    reportError(err, { route: 'GET /api/agent-id/files/:index', userId: req.user.id });
    res.status(500).json({ error: 'Could not open the file.' });
  }
});

export default router;
