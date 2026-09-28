import { Router } from 'express';
import { db } from '../db.js';
import { reportError } from '../errors.js';

const router = Router();

router.post('/', async (req, res) => {
  try {
    const { listing_id, name, email, phone, message } = req.body;
    if (!listing_id || !name || !phone) {
      return res.status(400).json({ error: 'listing_id, name and phone required' });
    }
    const [{ id }] = await db('enquiries').insert({ listing_id, name, email, phone, message }).returning('id');
    res.status(201).json({ id, message: 'Enquiry sent. Agent will contact you within 2 hours.' });
  } catch (err) { reportError(err, { route: 'POST /api/enquiries', userId: req.user?.id }); res.status(500).json({ error: err.message }); }
});

export default router;
